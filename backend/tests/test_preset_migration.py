import json
import sqlite3

from app.db import Database
from app.services.runninghub_presets import DEFAULT_WORKFLOWS, WORKFLOW_IDS
from app.template_data import LEGACY_FIELDS_BY_TEMPLATE


API = "/api/v1/templates"


def stored_templates(db):
    with db.read() as conn:
        return {r["id"]: dict(r) for r in conn.execute("SELECT * FROM templates")}


def by_key(template):
    return {field["key"]: field for field in template["ui_schema"]["fields"]}


def test_registered_template_defaults_and_public_branch_controls(client):
    templates = {t["id"]: t for t in client.get(API).json()["data"]}
    expected_branches = {
        "concept_generate": ["WF1", "WF1B"], "graphic_asset_icon": ["WF2"],
        "white_model_render": ["WF3A", "WF3B"], "image_refine_inpaint": ["WF4A", "WF4B"],
    }
    assert templates.keys() == expected_branches.keys()
    for key, codes in expected_branches.items():
        template = templates[key]
        assert template["builtin_routing"] and template["is_bound"]
        assert template["execution_mode"] == "runninghub_workflow"
        assert template["runninghub_id"] == WORKFLOW_IDS[codes[0]]
        assert template["workflow_ids"] == {code: WORKFLOW_IDS[code] for code in codes}

    concept = by_key(templates["concept_generate"])
    assert concept["aspect_ratio"]["default"] == "16:10"
    assert set(concept["aspect_ratio"]["options"]) == {"1:1", "16:10", "3:4", "9:16"}
    assert concept["aspect_ratio"]["visible_if"] == concept["batch_size"]["visible_if"] == {"style_image_asset_id": False}
    assert concept["denoise"]["visible_if"] == {"style_image_asset_id": True}
    assert [concept["denoise"][k] for k in ("default", "min", "max")] == [0.60, 0.35, 0.85]
    icon = by_key(templates["graphic_asset_icon"])
    assert "background" not in icon and {"style", "prompt", "aspect_ratio"} <= icon.keys()

    white = by_key(templates["white_model_render"])
    assert white["engine"]["default"] == "commercial"
    assert white["base_image_asset_id"]["required"] and white["style_image_asset_id"]["required"]
    assert white["resolution"]["visible_if"] == {"engine": "commercial"}
    assert white["style_weight"]["visible_if"] == {"engine": "opensource"}
    refine = by_key(templates["image_refine_inpaint"])
    assert refine["mode"]["default"] == "edit" and "mask_image_asset_id" not in refine
    assert refine["prompt"]["required_if"] == refine["prompt"]["visible_if"] == {"mode": "edit"}
    assert refine["new_resolution"]["visible_if"] == {"mode": "upscale"}
    assert [int(v) for v in refine["new_resolution"]["options"]] == [2048, 3840]


def test_legacy_migration_updates_untouched_defaults_preserves_custom_bindings(tmp_path):
    path = tmp_path / "app.db"
    with sqlite3.connect(path) as conn:
        conn.execute(
            """CREATE TABLE templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
               description TEXT NOT NULL, execution_mode TEXT NOT NULL DEFAULT 'mock', runninghub_id TEXT,
               field_mappings_json TEXT NOT NULL DEFAULT '{}', ui_schema_json TEXT NOT NULL)"""
        )
        configurations = [
            ("concept_generate", "mock", None, {}),
            ("white_model_render", "model_api", "gpt_image", {}),
            ("graphic_asset_icon", "runninghub_workflow", "old-workflow", {"prompt": {"nodeId": "6", "fieldName": "text"}}),
            ("image_refine_inpaint", "mock", None, {"mask_image": {"nodeId": "10", "fieldName": "image"}}),
        ]
        for key, mode, target, mapping in configurations:
            conn.execute(
                "INSERT INTO templates VALUES (?, '旧名称', 'spatial', '旧说明', ?, ?, ?, ?)",
                (key, mode, target, json.dumps(mapping), json.dumps({"fields": LEGACY_FIELDS_BY_TEMPLATE[key]})),
            )
    db = Database(path)
    db.initialize()
    first = stored_templates(db)
    db.initialize()
    assert stored_templates(db) == first
    upgraded = first["concept_generate"]
    assert upgraded["builtin_routing"] and upgraded["execution_mode"] == "runninghub_workflow"
    assert upgraded["runninghub_id"] == WORKFLOW_IDS["WF1"]
    assert json.loads(upgraded["ui_schema_json"])["fields"] != LEGACY_FIELDS_BY_TEMPLATE["concept_generate"]
    for key, mode, target, mapping in configurations[1:]:
        row = first[key]
        assert not row["builtin_routing"]
        assert (row["execution_mode"], row["runninghub_id"], json.loads(row["field_mappings_json"])) == (mode, target, mapping)
        assert json.loads(row["ui_schema_json"]) == {"fields": LEGACY_FIELDS_BY_TEMPLATE[key]}
        assert row["description"] == "旧说明"


def test_binding_round_trip_rebind_and_restore(client, app):
    url = API + "/concept_generate/binding"
    primary = WORKFLOW_IDS[DEFAULT_WORKFLOWS["concept_generate"]]
    original = {"execution_mode": "runninghub_workflow", "runninghub_id": primary, "field_mappings": {}}
    assert client.put(url, json=original).json()["data"]["builtin_routing"]

    # Supplying a custom mapping for the same workflow still overrides built-in
    # routing; only the empty mapping and default primary ID restore it.
    mapping = {"prompt": {"nodeId": "19", "fieldName": "text"}}
    updated = client.put(url, json={**original, "field_mappings": mapping}).json()["data"]
    assert not updated["builtin_routing"] and updated["workflow_ids"] == {}
    assert "16:9" in by_key(updated)["aspect_ratio"]["options"]
    app.state.db.initialize()
    assert next(t for t in client.get(API).json()["data"] if t["id"] == "concept_generate") == updated

    switched = client.put(url, json={"execution_mode": "model_api", "model_id": "gpt_image"}).json()["data"]
    assert switched["model_id"] == "gpt_image" and not switched["builtin_routing"]
    assert switched["ui_schema"] == updated["ui_schema"]
    restored = client.put(url, json=original).json()["data"]
    assert restored["builtin_routing"] and restored["workflow_ids"]["WF1B"] == WORKFLOW_IDS["WF1B"]
    assert by_key(restored)["aspect_ratio"]["default"] == "16:10"
