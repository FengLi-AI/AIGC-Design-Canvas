from typing import Any

from fastapi import APIRouter, Request
from pydantic import Field

from ..common import ok
from ..models import Identifier, StrictModel
from ..services.task_manager import list_project_tasks, read_task
from app.responses import Success, Task


router = APIRouter(tags=["生成任务"])


class TaskCreate(StrictModel):
    client_request_id: Identifier
    project_id: Identifier
    template_id: Identifier
    model_id: Identifier | None = None
    source_node_id: Identifier | None = None
    parent_asset_id: Identifier | None = None
    inputs: dict[str, Any] = Field(default_factory=dict)


@router.post("/tasks", response_model=Success[Task])
async def create_task(body: TaskCreate, request: Request):
    return ok(request.app.state.manager.submit(body.model_dump()))


@router.get("/tasks/{task_id}", response_model=Success[Task])
def get_task(task_id: str, request: Request):
    with request.app.state.db.read() as connection:
        return ok(read_task(connection, task_id))


@router.get("/projects/{project_id}/tasks", response_model=Success[list[Task]])
def project_tasks(project_id: str, request: Request):
    with request.app.state.db.read() as connection:
        return ok(list_project_tasks(connection, project_id))
