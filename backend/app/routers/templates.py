import json

from fastapi import APIRouter, Request

from app.common import ApiError, ok
from app.models import TemplateBinding
from app.responses import Success, Template
from app.services.runninghub_presets import DEFAULT_WORKFLOWS, WORKFLOW_IDS
from app.template_data import LEGACY_TEMPLATES, TEMPLATES, TEMPLATE_WORKFLOWS


router = APIRouter(tags=["模板"])


def template_dict(row):
    result = dict(row)
    result["field_mappings"] = json.loads(result.pop("field_mappings_json"))
    result["ui_schema"] = json.loads(result.pop("ui_schema_json"))
    result["is_bound"] = bool(result["runninghub_id"])
    result["model_id"] = result["runninghub_id"] if result["execution_mode"] == "model_api" else None
    result["builtin_routing"] = bool(result["builtin_routing"])
    result["workflow_ids"] = {
        code: WORKFLOW_IDS[code] for code in TEMPLATE_WORKFLOWS.get(result["id"], ())
    } if result["builtin_routing"] else {}
    return result


@router.get("/templates", response_model=Success[list[Template]])
def list_templates(request: Request):
    with request.app.state.db.read() as db:
        rows = db.execute("SELECT * FROM templates ORDER BY rowid").fetchall()
    return ok([template_dict(row) for row in rows])


@router.put("/templates/{template_id}/binding", response_model=Success[Template])
def bind_template(template_id: str, binding: TemplateBinding, request: Request):
    fields = binding.model_dump()["field_mappings"]
    with request.app.state.db.write() as db:
        previous = db.execute("SELECT * FROM templates WHERE id=?", (template_id,)).fetchone()
        if previous is None:
            raise ApiError(404, "TEMPLATE_NOT_FOUND", "找不到这个模板。")
        if binding.execution_mode == "model_api" and db.execute(
            "SELECT 1 FROM model_endpoints WHERE id=?", (binding.runninghub_id,)
        ).fetchone() is None:
            raise ApiError(422, "UNKNOWN_MODEL_BINDING", "找不到要绑定的模型渠道，请先在设置中添加。")
        primary_code = DEFAULT_WORKFLOWS.get(template_id)
        builtin = bool(primary_code and binding.execution_mode == "runninghub_workflow"
                       and binding.runninghub_id == WORKFLOW_IDS[primary_code] and not fields)
        schema = previous["ui_schema_json"]
        description = previous["description"]
        if builtin != bool(previous["builtin_routing"]):
            # Third-party channels use the v1.1 generic form. Restoring the
            # primary workflow with an empty mapping re-enables its branch UI.
            catalog = TEMPLATES if builtin else LEGACY_TEMPLATES
            for key, _, _, text, controls in catalog:
                if key == template_id:
                    description = text
                    schema = json.dumps({"fields": controls}, ensure_ascii=False)
                    break
        db.execute(
            """UPDATE templates SET execution_mode=?, runninghub_id=?, field_mappings_json=?,
                   builtin_routing=?, ui_schema_json=?, description=? WHERE id=?""",
            (binding.execution_mode, binding.runninghub_id, json.dumps(fields, ensure_ascii=False),
             builtin, schema, description, template_id),
        )
        row = db.execute("SELECT * FROM templates WHERE id=?", (template_id,)).fetchone()
    return ok(template_dict(row))
