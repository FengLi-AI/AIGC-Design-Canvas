import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Event

from fastapi.testclient import TestClient
import pytest

from app.main import create_app
from app.services import mock_runner, task_manager
from test_tasks import API, await_task, body, png


def configure(client, name, **changes):
    config = {
        "name": name, "provider_type": "openai_images", "model_name": f"{name}-model",
        "base_url": "https://image.example/v1", "api_key": "unit-test-credential",
        "enabled": True, "supports_reference_image": True, **changes,
    }
    response = client.put(f"{API}/models/{name}", json=config)
    assert response.is_success, response.text
    return response.json()["data"]


def live(client):
    # Commercial routes must work without any RunningHub credential.
    response = client.put(f"{API}/settings", json={"mock_mode": False, "api_key": ""})
    assert response.is_success, response.text


def bind(client, mode, target):
    response = client.put(f"{API}/templates/concept_generate/binding", json={
        "execution_mode": mode, "runninghub_id": target, "field_mappings": {},
    })
    assert response.is_success, response.text


class RecordedChannel:
    def __init__(self):
        self.generations = []
        self.block = None
        self.reached_block = Event()

    def connect(self, config):
        calls = self

        class Session:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *excs):
                pass

            async def generate(self, inputs, references):
                calls.generations.append((config.copy(), inputs.copy(), {k: p.read_bytes() for k, p in references.items()}))
                if calls.block == "generate":
                    calls.reached_block.set()
                    await asyncio.Event().wait()
                return ["data:image/png;base64," + base64.b64encode(png()).decode()] * inputs["batch_size"]

            async def save_image(self, source, target):
                assert not config.get("api_key")
                if calls.block == "save_image":
                    calls.reached_block.set()
                    await asyncio.Event().wait()
                target.write_bytes(base64.b64decode(source.split(",", 1)[1], validate=True))

        return Session()


@pytest.fixture
def channel(monkeypatch):
    recorder = RecordedChannel()
    monkeypatch.setattr(task_manager, "CommercialClient", recorder.connect)
    return recorder


def test_global_mock_precedes_even_unconfigured_or_missing_selection(client, project_id, channel, monkeypatch):
    monkeypatch.setattr(mock_runner, "STEP_SECONDS", 0.001)
    payload = {**body(project_id), "model_id": "not-configured"}
    task_id = client.post(f"{API}/tasks", json=payload).json()["data"]["id"]
    task = await_task(client, task_id)
    assert task["execution_mode"] == "mock" and task["model_id"] == "not-configured"
    assert task["status"] == "succeeded" and not channel.generations


def test_hidden_template_model_and_explicit_override(client, project_id, channel):
    configure(client, "hidden", enabled=False)
    configure(client, "selected")
    live(client)
    bind(client, "model_api", "hidden")
    for key, fields, expected in [("auto", {}, "hidden"), ("override", {"model_id": "selected"}, "selected")]:
        created = client.post(f"{API}/tasks", json={**body(project_id, key), **fields})
        assert created.is_success, created.text
        task = await_task(client, created.json()["data"]["id"])
        assert task["status"] == "succeeded"
        assert task["execution_mode"] == "model_api" and task["model_id"] == expected
    assert [config["id"] for config, _, _ in channel.generations] == ["hidden", "selected"]


def test_model_selection_errors_do_not_call_provider(client, project_id, channel):
    configure(client, "disabled", enabled=False)
    configure(client, "text-only", supports_reference_image=False)
    live(client)
    asset = client.post(f"{API}/assets/upload", data={"project_id": project_id, "kind": "upload"},
                        files={"file": ("reference.png", png(), "image/png")}).json()["data"]
    for model, inputs, error in [
        ("disabled", {}, "MODEL_DISABLED"), ("gpt_image", {}, "MODEL_NOT_CONFIGURED"),
        ("text-only", {"style_image": asset["id"]}, "MODEL_REFERENCE_UNSUPPORTED"),
        ("text-only", {"seed": 9}, "UNSUPPORTED_MODEL_INPUT"),
    ]:
        response = client.post(f"{API}/tasks", json={**body(project_id, **inputs), "model_id": model})
        assert response.status_code == 422
        assert response.json()["error"]["code"] == error
    missing = client.post(f"{API}/tasks", json={**body(project_id), "model_id": "absent"})
    assert missing.status_code == 404
    assert not channel.generations


def test_concurrent_override_forwards_template_inputs_and_stores_all_images(client, app, project_id, channel):
    configure(client, "selected")
    live(client)
    # Even an existing RH binding (without matching node maps) is overridden.
    bind(client, "runninghub_workflow", "workflow")
    asset = client.post(f"{API}/assets/upload", data={"project_id": project_id, "kind": "upload"},
                        files={"file": ("reference.png", png(), "image/png")}).json()["data"]
    payload = {**body(project_id, style_image_asset_id=asset["id"], batch_size=2, aspect_ratio="3:4"),
               "model_id": "selected"}
    barrier = Barrier(4)

    def send(_):
        barrier.wait(timeout=5)
        response = client.post(f"{API}/tasks", json=payload)
        assert response.is_success, response.text
        return response.json()["data"]["id"]

    with ThreadPoolExecutor(max_workers=4) as pool:
        ids = list(pool.map(send, range(4)))
    assert len(set(ids)) == 1
    task = await_task(client, ids[0])
    assert task["status"] == "succeeded" and task["model_id"] == "selected"
    assert len(channel.generations) == 1
    config, inputs, references = channel.generations[0]
    assert config["model_name"] == "selected-model" and config["api_key"] == "unit-test-credential"
    assert inputs == payload["inputs"] and task["inputs"] == inputs
    assert references == {"style_image": png()}
    assert len(task["output_assets"]) == 2
    for output in task["output_assets"]:
        assert output["parent_asset_id"] == asset["id"]
        assert client.get(output["url"]).content == png()
    with app.state.db.read() as db:
        snapshot = db.execute("SELECT binding_json FROM tasks WHERE id=?", (task["id"],)).fetchone()[0]
    assert "unit-test-credential" not in snapshot
    assert "unit-test-credential" not in client.get(f"{API}/projects/{project_id}/tasks").text


@pytest.mark.parametrize("change,expected", [("model_name", "succeeded"), ("base_url", "failed")])
def test_queue_uses_frozen_model_and_never_mixes_auth_origins(tmp_path, monkeypatch, channel, change, expected):
    store = tmp_path / "storage"
    app = create_app(store)
    monkeypatch.setattr(app.state.manager, "_schedule", lambda _: None)
    with TestClient(app) as client:
        project = client.post(f"{API}/projects", json={"name": "排队"}).json()["data"]["id"]
        configure(client, "selected")
        live(client)
        created = client.post(f"{API}/tasks", json={**body(project), "model_id": "selected"})
        task_id = created.json()["data"]["id"]
        update = {"model_name": "later-model"} if change == "model_name" else {
            "base_url": "https://another.example/v1", "api_key": "unrelated-key",
        }
        assert client.put(f"{API}/models/selected", json=update).is_success
    with TestClient(create_app(store)) as client:
        task = await_task(client, task_id)
        assert task["status"] == expected
    if expected == "succeeded":
        assert [g[0]["model_name"] for g in channel.generations] == ["selected-model"]
    else:
        assert "地址" in task["error_message"] and channel.generations == []


@pytest.mark.parametrize("interrupt_at,expected", [("generate", "failed"), ("save_image", "succeeded")])
def test_restart_does_not_charge_a_second_commercial_generation(tmp_path, channel, interrupt_at, expected):
    store = tmp_path / "storage"
    channel.block = interrupt_at
    with TestClient(create_app(store)) as client:
        project = client.post(f"{API}/projects", json={"name": "中断恢复"}).json()["data"]["id"]
        configure(client, "chosen")
        live(client)
        payload = {**body(project), "model_id": "chosen"}
        task_id = client.post(f"{API}/tasks", json=payload).json()["data"]["id"]
        assert channel.reached_block.wait(timeout=5)
        # No credential will be available to the recovered task.
        assert client.put(f"{API}/models/chosen", json={"api_key": ""}).is_success
    channel.block = None
    with TestClient(create_app(store)) as client:
        task = await_task(client, task_id)
        assert task["status"] == expected
        if expected == "failed":
            assert "核对" in task["error_message"]
        else:
            assert client.get(task["output_assets"][0]["url"]).content == png()
        assert client.post(f"{API}/tasks", json=payload).json()["data"]["id"] == task_id
        assert len(channel.generations) == 1
    assert not list((store / "outputs").glob("*.response.*"))


def test_real_adapter_dispatch_saves_relay_url_and_base64_from_one_call(client, project_id, monkeypatch):
    import httpx
    from app.services.commercial_client import CommercialClient

    configure(client, "relay")
    live(client)
    asset = client.post(f"{API}/assets/upload", data={"project_id": project_id, "kind": "upload"},
                        files={"file": ("input.png", png(), "image/png")}).json()["data"]
    methods = []

    def upstream(request):
        methods.append(request.method)
        if request.method == "POST":
            assert request.url.path == "/v1/images/edits"
            assert request.headers["Authorization"] == "Bearer unit-test-credential"
            assert png() in request.content
            return httpx.Response(200, json={"data": [
                {"url": "https://image.example/stored/output.png"},
                {"b64_json": base64.b64encode(png()).decode()},
            ]})
        assert request.url.path == "/stored/output.png"
        assert "Authorization" not in request.headers
        return httpx.Response(200, content=png(), headers={"Content-Type": "image/png"})

    monkeypatch.setattr(task_manager, "CommercialClient",
                        lambda config: CommercialClient(config, transport=httpx.MockTransport(upstream)))
    payload = {**body(project_id, reference_image_asset_id=asset["id"], batch_size=2), "model_id": "relay"}
    created = client.post(f"{API}/tasks", json=payload)
    assert created.is_success, created.text
    task = await_task(client, created.json()["data"]["id"])
    assert task["status"] == "succeeded", task
    assert methods == ["POST", "GET"]
    assert len(task["output_assets"]) == 2
    assert all(client.get(output["url"]).content == png() for output in task["output_assets"])
