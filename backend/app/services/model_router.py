"""Resolve the execution channel once, before a generation request enters the queue."""

from dataclasses import dataclass

from ..common import ApiError
from ..model_endpoints import endpoint_configured, require_endpoint

RUNNINGHUB_MODES = {"runninghub_workflow", "runninghub_webapp"}
_ENDPOINT_FIELDS = ("id", "name", "provider_type", "base_url", "model_name", "supports_reference_image")


@dataclass(frozen=True)
class TaskRoute:
    mode: str
    model_id: str | None = None
    endpoint: dict | None = None


def select_route(conn, settings, template, explicit_model_id, has_reference):
    template_mode = template["execution_mode"]
    target = template["runninghub_id"]
    model_id = explicit_model_id or (target if template_mode == "model_api" else None)
    if settings["mock_mode"]:
        return TaskRoute("mock", model_id)
    if model_id:
        row = require_endpoint(conn, model_id)
        if explicit_model_id and not row["enabled"]:
            raise ApiError(422, "MODEL_DISABLED", "该模型未在画布中启用，请选择其他模型或在设置中启用。")
        if not endpoint_configured(row):
            raise ApiError(422, "MODEL_NOT_CONFIGURED", "请先在设置中补全该模型的地址、名称和 API Key。")
        if has_reference and not row["supports_reference_image"]:
            raise ApiError(422, "MODEL_REFERENCE_UNSUPPORTED", "该模型不支持参考图，请选择支持图生图的渠道。")
        snapshot = {key: row[key] for key in _ENDPOINT_FIELDS}
        return TaskRoute("model_api", model_id, snapshot)
    if template_mode in RUNNINGHUB_MODES and target and settings["api_key"]:
        return TaskRoute(template_mode)
    return TaskRoute("mock")


def endpoint_for_execution(conn, snapshot):
    """Attach the current credential only if it still belongs to the selected API."""
    row = require_endpoint(conn, snapshot["id"])
    if row["base_url"] != snapshot["base_url"] or row["provider_type"] != snapshot["provider_type"]:
        raise ApiError(409, "MODEL_ENDPOINT_CHANGED", "排队期间模型渠道的地址或协议已变更，请重新确认生成设置。")
    if not row["api_key"]:
        raise ApiError(422, "MODEL_NOT_CONFIGURED", "模型渠道的 API Key 已移除，请检查设置。")
    return {**snapshot, "api_key": row["api_key"]}
