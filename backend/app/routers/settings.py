from fastapi import APIRouter, Request

from app.common import ApiError, ok
from app.config import public_settings
from app.model_endpoints import endpoint_configured
from app.models import SettingsUpdate
from app.services.runninghub_client import RunningHubClient, RunningHubError
from app.responses import Success, ConnectionCheck, Health, Settings


router = APIRouter(tags=["系统和设置"])
VERSION = "1.2.0"


@router.get("/health", response_model=Success[Health])
def health(request: Request):
    settings = request.app.state.settings.get()
    live = False
    if not settings["mock_mode"]:
        if settings["api_key"]:
            live = True
        else:
            with request.app.state.db.read() as db:
                live = any(endpoint_configured(row) for row in db.execute(
                    "SELECT base_url, model_name, api_key FROM model_endpoints"
                ))
    return ok({"version": VERSION, "mode": "live" if live else "mock"})


@router.get("/settings", response_model=Success[Settings])
def get_settings(request: Request):
    return ok(public_settings(request.app.state.settings.get()))


@router.put("/settings", response_model=Success[Settings])
def update_settings(change: SettingsUpdate, request: Request):
    return ok(public_settings(request.app.state.settings.update(change)))


@router.post("/settings/test-runninghub", response_model=Success[ConnectionCheck])
async def test_runninghub(request: Request):
    settings = request.app.state.settings.get()
    if not settings["api_key"]:
        raise ApiError(400, "API_KEY_MISSING", "请先保存 RunningHub API Key。")
    try:
        async with RunningHubClient(settings["base_url"], settings["api_key"]) as client:
            account = await client.account()
    except RunningHubError as exc:
        raise ApiError(502, "RUNNINGHUB_CONNECTION_FAILED", str(exc)) from exc
    return ok({"connected": True, "account": account})
