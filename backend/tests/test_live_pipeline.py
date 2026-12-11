"""验证公开接口、任务管理器、RunningHub HTTP 适配器与文件存储之间的真实交接。"""

import io
import json
import time

import httpx
from PIL import Image

from app.services import task_manager
from app.services.runninghub_client import RunningHubClient


def test_inpaint_uses_separate_image_mask_and_publishes_local_result(client, project_id, monkeypatch):
    endpoint = "/api/v1"
    originals = []
    assets = []
    for kind, color in (("upload", (50, 100, 150, 255)), ("mask", (255, 0, 100, 77))):
        stream = io.BytesIO()
        Image.new("RGBA", (20, 12), color).save(stream, "PNG")
        originals.append(stream.getvalue())
        upload = client.post(endpoint + "/assets/upload", data={"kind": kind, "project_id": project_id},
                             files={"file": ("source.png", stream.getvalue(), "image/png")})
        assert upload.status_code == 200
        assets.append(upload.json()["data"]["id"])

    submits = []
    uploads = []
    def upstream(request):
        if request.url.path == "/task/openapi/upload":
            index = next(i for i, source in enumerate(originals) if source in request.content)
            uploads.append(index)
            return httpx.Response(200, json={"code": 0, "data": {"fileName": f"in-{index}.png"}})
        if request.url.path == "/task/openapi/ai-app/run":
            submits.append(json.loads(request.content))
            return httpx.Response(200, json={"code": 0, "data": {"taskId": "rh-123"}})
        if request.url.path == "/task/openapi/outputs":
            assert json.loads(request.content)["taskId"] == "rh-123"
            return httpx.Response(200, json={"code": 0, "data": [{
                "fileType": "png", "fileUrl": "https://cdn.example/123.png", "consumeCoins": "3",
            }]})
        assert request.method == "GET" and str(request.url) == "https://cdn.example/123.png"
        return httpx.Response(200, content=originals[0])

    def provider(base_url, api_key):
        return RunningHubClient(base_url, api_key, transport=httpx.MockTransport(upstream))

    monkeypatch.setattr(task_manager, "RunningHubClient", provider)
    client.put(endpoint + "/settings", json={"api_key": "fixture", "mock_mode": False})
    binding = {"execution_mode": "runninghub_webapp", "runninghub_id": "app-2", "field_mappings": {
        "base_image": {"nodeId": "1", "fieldName": "image"},
        "mask_image": {"nodeId": "2", "fieldName": "image"},
        "mode": {"nodeId": "3", "fieldName": "mode"},
    }}
    assert client.put(endpoint + "/templates/image_refine_inpaint/binding", json=binding).is_success
    inputs = {"mode": "inpaint", "base_image_asset_id": assets[0], "mask_image_asset_id": assets[1]}
    payload = {"template_id": "image_refine_inpaint", "project_id": project_id,
               "client_request_id": "inpaint-1", "inputs": inputs}
    job = client.post(endpoint + "/tasks", json=payload).json()["data"]
    deadline = time.monotonic() + 5
    while job["status"] in ("queued", "running") and time.monotonic() < deadline:
        time.sleep(0.01)
        job = client.get(endpoint + "/tasks/" + job["id"]).json()["data"]
    assert job["status"] == "succeeded", job
    assert job["cost_info"] == {"consumeCoins": "3"}
    assert job["output_assets"][0]["parent_asset_id"] == assets[0]
    assert client.get(job["output_assets"][0]["url"]).content == originals[0]
    assert client.post(endpoint + "/tasks", json=payload).json()["data"] == job
    assert sorted(uploads) == [0, 1]
    assert len(submits) == 1 and submits[0]["webappId"] == "app-2"
    fields = {entry["nodeId"]: entry["fieldValue"] for entry in submits[0]["nodeInfoList"]}
    assert fields == {"1": "in-0.png", "2": "in-1.png", "3": "inpaint"}
