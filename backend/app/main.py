import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException

from app.common import ApiError
from app.config import SettingsStore
from app.db import Database
from app.responses import Failure
from app.routers import assets, canvas, models, projects, settings, tasks, templates
from app.services.task_manager import TaskManager


PROJECT_ROOT = Path(__file__).resolve().parents[2]
logger = logging.getLogger(__name__)


def error_response(status: int, code: str, message: str, detail=None):
    error = {"code": code, "message": message}
    if detail:
        error["detail"] = detail
    return JSONResponse({"ok": False, "error": error}, status_code=status)


def create_app(storage_dir: str | Path | None = None) -> FastAPI:
    storage = Path(storage_dir or os.environ.get("AIGC_STORAGE_DIR") or PROJECT_ROOT / "storage").resolve()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        for directory in ("uploads", "masks", "outputs"):
            (storage / directory).mkdir(mode=0o700, parents=True, exist_ok=True)
        await app.state.manager.start()
        try:
            projects.cleanup_deleted_files(app.state.db, storage)
            yield
        finally:
            await app.state.manager.stop()

    app = FastAPI(title="AIGC 图像生产平台", version=settings.VERSION, lifespan=lifespan)
    app.state.storage = storage
    app.state.db = Database(storage / "app.db")
    app.state.settings = SettingsStore(storage / "config.json")
    app.state.manager = TaskManager(app)
    app.add_middleware(
        CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
        allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"], allow_headers=["*"],
    )

    @app.exception_handler(ApiError)
    async def api_error(request, exc):
        return error_response(exc.status_code, exc.code, exc.message)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        # 只返回字段路径；Pydantic 的 input 可能含有用户提交的密钥。
        fields = [dict(field=".".join(map(str, e["loc"])), type=e["type"]) for e in exc.errors()]
        return error_response(422, "INVALID_REQUEST", "请求参数无效，请检查对应字段。", fields)

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        message = {404: "找不到请求的资源。", 405: "这个接口不支持该请求方式。"}.get(exc.status_code, "请求未能完成。")
        return error_response(exc.status_code, f"HTTP_{exc.status_code}", message)

    @app.exception_handler(Exception)
    async def unexpected(request: Request, exc: Exception):
        logger.exception("处理 %s %s 时发生异常", request.method, request.url.path)
        return error_response(500, "INTERNAL_ERROR", "本地服务处理失败，请查看启动窗口中的日志。")

    for group in (settings, models, projects, templates, assets, tasks, canvas):
        app.include_router(group.router, prefix="/api/v1",
                           responses={code: {"model": Failure} for code in (400, 404, 409, 422, 500, 502)})
    dist = PROJECT_ROOT / "frontend" / "dist"
    if (dist / "index.html").is_file():
        app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return app


app = create_app()
