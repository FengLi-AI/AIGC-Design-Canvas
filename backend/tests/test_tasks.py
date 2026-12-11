import asyncio
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from threading import Barrier
import time

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from app.main import create_app
from app.services import mock_runner, task_manager

API = "/api/v1"


def body(project_id, key="request-1", **inputs):
    return {
        "client_request_id": key, "project_id": project_id, "template_id": "concept_generate",
        "inputs": {"prompt": "柔和光线的展厅", **inputs},
    }


def await_task(client, task_id, terminal=True):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        task = client.get(f"{API}/tasks/{task_id}").json()["data"]
        if terminal and task["status"] in ("succeeded", "failed"):
            return task
        if not terminal and task["remote_task_id"]:
            return task
        time.sleep(0.015)
    pytest.fail(f"task did not reach expected state: {task}")


def png():
    buf = BytesIO()
    Image.new("RGBA", (32, 24), (82, 76, 14, 188)).save(buf, format="PNG")
    return buf.getvalue()


class FakeProvider:
    """Records all submissions independently of the local database."""
    def __init__(self):
        self.uploaded = []
        self.submissions = []
        self.queries = []
        self.files = [png()]

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    async def upload(self, path):
        self.uploaded.append(path.read_bytes())
        return "remote-file.png"

    async def submit(self, mode, workflow, nodes):
        self.submissions.append((mode, workflow, nodes))
        await asyncio.sleep(0.01)
        return "remote-task"

    async def query(self, remote_id):
        self.queries.append(remote_id)
        return {"status": "succeeded", "urls": list(range(len(self.files))), "cost_info": {"coins": 1}}

    async def download(self, index, target):
        target.write_bytes(self.files[index])


def enable_live(client, mappings):
    response = client.put(f"{API}/settings", json={"api_key": "test-only", "mock_mode": False})
    assert response.is_success, response.text
    response = client.put(f"{API}/templates/concept_generate/binding", json={
        "execution_mode": "runninghub_workflow", "runninghub_id": "workflow-1", "field_mappings": mappings,
    })
    assert response.is_success, response.text


def test_mock_batch_and_history(client, project_id, monkeypatch):
    monkeypatch.setattr(mock_runner, "STEP_SECONDS", 0.01)
    payload = body(project_id, batch_size=2, aspect_ratio="3:4")
    initial = client.post(f"{API}/tasks", json=payload).json()["data"]
    assert initial["status"] == "queued"
    task = await_task(client, initial["id"])
    assert task["status"] == "succeeded" and task["progress"] == 100
    assert task["inputs"] == payload["inputs"]
    assert task["effective_inputs"] == payload["inputs"]
    assert len(task["output_assets"]) == 2
    contents = []
    for asset in task["output_assets"]:
        result = client.get(asset["url"])
        with Image.open(BytesIO(result.content)) as im:
            assert im.format == "PNG"
            assert im.width * 4 == im.height * 3
        contents.append(result.content)
    assert contents[0] != contents[1]
    assert client.get(f"{API}/projects/{project_id}/tasks").json()["data"] == [task]


def test_concurrent_duplicate_is_one_real_submission(client, app, project_id, monkeypatch):
    provider = FakeProvider()
    monkeypatch.setattr(task_manager, "RunningHubClient", lambda *args: provider)
    enable_live(client, {"prompt": {"nodeId": "6", "fieldName": "text"},
                         "style_image": {"nodeId": "8", "fieldName": "image"}})
    image = client.post(f"{API}/assets/upload", data={"project_id": project_id, "kind": "upload"},
                        files={"file": ("test.png", png(), "image/png")}).json()["data"]
    payload = body(project_id, style_image_asset_id=image["id"])
    payload["parent_asset_id"] = image["id"]
    barrier = Barrier(6)

    def duplicate(_):
        barrier.wait(timeout=5)
        return client.post(f"{API}/tasks", json=payload).json()["data"]["id"]

    with ThreadPoolExecutor(max_workers=6) as pool:
        ids = list(pool.map(duplicate, range(6)))
    assert len(set(ids)) == 1
    task = await_task(client, ids[0])
    assert task["status"] == "succeeded"
    assert task["remote_task_id"] == "remote-task" and task["cost_info"] == {"coins": 1}
    assert task["effective_inputs"] == payload["inputs"]
    assert "aspect_ratio" not in task["effective_inputs"]
    assert task["output_assets"][0]["parent_asset_id"] == image["id"]
    assert client.get(task["output_assets"][0]["url"]).content == png()
    assert provider.uploaded == [png()]
    assert len(provider.submissions) == 1
    mode, workflow, nodes = provider.submissions[0]
    assert (mode, workflow) == ("runninghub_workflow", "workflow-1")
    assert {(n["nodeId"], n["fieldName"], n["fieldValue"]) for n in nodes} == {
        ("6", "text", payload["inputs"]["prompt"]), ("8", "image", "remote-file.png"),
    }
    assert client.post(f"{API}/tasks", json=payload).json()["data"]["id"] == task["id"]
    assert client.get(f"{API}/projects/{project_id}/tasks").json()["data"] == [task]


def test_local_persistence_failure_discards_partial_outputs(client, app, project_id, monkeypatch):
    provider = FakeProvider()
    provider.files = [png(), b"truncated upstream result"]
    monkeypatch.setattr(task_manager, "RunningHubClient", lambda *args: provider)
    enable_live(client, {"prompt": {"nodeId": "6", "fieldName": "text"}})
    payload = body(project_id)
    initial = client.post(f"{API}/tasks", json=payload).json()["data"]
    task = await_task(client, initial["id"])
    assert task["status"] == "failed" and "保存失败" in task["error_message"]
    assert task["remote_task_id"] == "remote-task" and task["cost_info"]
    assert task["output_assets"] == []
    assert list((app.state.storage / "outputs").iterdir()) == []
    assert client.post(f"{API}/tasks", json=payload).json()["data"] == task
    assert len(provider.submissions) == 1


def test_restarts_resume_polling_and_do_not_resubmit_unconfirmed_requests(tmp_path, monkeypatch):
    store = tmp_path / "storage"
    provider = FakeProvider()
    monkeypatch.setattr(task_manager, "RunningHubClient", lambda *a: provider)
    submitted = []
    normal_query = provider.query

    async def hold_query(remote_id):
        await asyncio.Event().wait()

    async def lost_submission(*args):
        submitted.append(True)
        await asyncio.Event().wait()

    with TestClient(create_app(store)) as client:
        pid = client.post(f"{API}/projects", json={"name": "恢复"}).json()["data"]["id"]
        enable_live(client, {"prompt": {"nodeId": "6", "fieldName": "text"}})
        monkeypatch.setattr(provider, "query", hold_query)
        first = client.post(f"{API}/tasks", json=body(pid, "known")).json()["data"]
        await_task(client, first["id"], terminal=False)
        monkeypatch.setattr(provider, "submit", lost_submission)
        second = client.post(f"{API}/tasks", json=body(pid, "uncertain")).json()["data"]
        deadline = time.monotonic() + 3
        while not submitted and time.monotonic() < deadline:
            time.sleep(0.01)
        assert submitted
    monkeypatch.setattr(provider, "query", normal_query)
    with TestClient(create_app(store)) as client:
        known = await_task(client, first["id"])
        uncertain = await_task(client, second["id"])
        assert known["status"] == "succeeded" and known["remote_task_id"] == "remote-task"
        assert uncertain["status"] == "failed" and "核对" in uncertain["error_message"]
        assert client.post(f"{API}/tasks", json=body(pid, "uncertain")).json()["data"] == uncertain
        assert len(provider.submissions) == 1 and submitted == [True]


def test_live_missing_mapping_and_invalid_input_rejected_before_creation(client, project_id):
    enable_live(client, {})
    response = client.post(f"{API}/tasks", json=body(project_id))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "MISSING_FIELD_MAPPING"
    for inputs in ({"batch_size": True}, {"style_image_asset_id": "unknown"}, {"prompt": "  "}):
        assert client.post(f"{API}/tasks", json=body(project_id, **inputs)).status_code == 422
    assert client.get(f"{API}/projects/{project_id}/tasks").json()["data"] == []


@pytest.mark.parametrize("field,value", [("batch_size", 2), ("aspect_ratio", "16:9"), ("seed", 0)])
def test_live_requires_mapping_for_explicit_parameters(client, project_id, field, value):
    enable_live(client, {"prompt": {"nodeId": "6", "fieldName": "text"}})
    response = client.post(f"{API}/tasks", json=body(project_id, **{field: value}))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "MISSING_FIELD_MAPPING"
    assert field in response.json()["error"]["message"]
    assert client.get(f"{API}/projects/{project_id}/tasks").json()["data"] == []


def test_second_file_rename_fails_and_transaction_rolls_back(client, app, project_id, monkeypatch):
    from errno import ENOSPC
    from pathlib import Path

    provider = FakeProvider()
    provider.files = [png(), png()]
    monkeypatch.setattr(task_manager, "RunningHubClient", lambda *a: provider)
    enable_live(client, {"prompt": {"nodeId": "6", "fieldName": "text"}})
    real_replace = Path.replace

    def disk_full(path, target):
        if path.name.endswith(".1.part"):
            raise OSError(ENOSPC, "simulated disk full")
        return real_replace(path, target)

    monkeypatch.setattr(Path, "replace", disk_full)
    initial = client.post(f"{API}/tasks", json=body(project_id)).json()["data"]
    task = await_task(client, initial["id"])
    assert task["status"] == "failed" and "保存失败" in task["error_message"]
    assert task["remote_task_id"] == "remote-task" and task["output_assets"] == []
    assert client.get(f"{API}/projects/{project_id}/assets").json()["data"] == []
    assert list((app.state.storage / "outputs").iterdir()) == []
