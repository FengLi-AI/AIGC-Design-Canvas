"""通过真实的本机 HTTP 连接验证从任务请求到本地素材 URL 的完整链路。"""

import base64
import io
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest
from PIL import Image


API = "/api/v1"


@pytest.fixture
def http_provider():
    image = io.BytesIO()
    Image.new("RGB", (32, 32), (100, 40, 200)).save(image, format="PNG")
    png = image.getvalue()
    encoded = base64.b64encode(png).decode("ascii")
    calls = []

    class Provider(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def reply(self, data, mime):
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            calls.append(("GET", self.path, self.headers, None))
            if self.path == "/result.png":
                self.reply(png, "image/png")
            else:
                payload = ({"data": [{"id": "image-demo"}]} if self.path.endswith("/models")
                           else {"name": "models/image-demo", "supportedGenerationMethods": ["generateContent"]})
                self.reply(json.dumps(payload).encode(), "application/json")

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            calls.append(("POST", self.path, self.headers, body))
            if self.path.endswith("/images/edits"):
                payload = {"data": [{"url": origin + "/result.png"}]}
            elif self.path.endswith("/chat/completions"):
                payload = {"choices": [{"message": {"images": [{"type": "image_url", "image_url": {
                    "url": "data:image/png;base64," + encoded,
                }}]}}]}
            elif self.path.endswith(":generateContent"):
                payload = {"candidates": [{"content": {"parts": [
                    {"inlineData": {"mimeType": "image/png", "data": encoded}}
                ]}}]}
            else:
                self.send_error(404)
                return
            self.reply(json.dumps(payload).encode(), "application/json")

    with ThreadingHTTPServer(("127.0.0.1", 0), Provider) as server:
        origin = f"http://127.0.0.1:{server.server_port}"
        thread = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        thread.start()
        try:
            yield origin, calls, png
        finally:
            server.shutdown()
            thread.join()


@pytest.mark.parametrize(("protocol", "path"), [
    ("openai_images", "/v1/images/edits"),
    ("openai_chat_image", "/v1/chat/completions"),
    ("gemini_native", "/v1beta/models/image-demo:generateContent"),
])
def test_reference_to_local_asset_over_http(client, project_id, http_provider, protocol, path):
    origin, calls, png = http_provider
    base_url = origin + ("/v1beta" if protocol == "gemini_native" else "/v1")
    channel_id = "local-model"
    channel_path = f"{API}/models/{channel_id}"
    key = "fake-for-local-http-only"
    saved = client.put(channel_path, json={"name": "本地测试渠道", "provider_type": protocol,
                       "base_url": base_url, "model_name": "image-demo", "api_key": key,
                       "enabled": True, "supports_reference_image": True})
    assert saved.is_success and key not in saved.text, saved.text
    check = client.post(channel_path + "/test")
    assert check.is_success and check.json()["data"]["connected"], check.text
    assert calls and all(method == "GET" for method, *_ in calls)
    assert client.put(API + "/settings", json={"mock_mode": False}).is_success
    assert client.get(API + "/health").json()["data"]["mode"] == "live"
    reference = client.post(API + "/assets/upload", data={"kind": "upload", "project_id": project_id},
                            files={"file": ("ref.png", png, "image/png")}).json()["data"]
    task = {"project_id": project_id, "template_id": "concept_generate", "client_request_id": "first",
            "parent_asset_id": reference["id"],
            "inputs": {"prompt": "改善自然采光", "style_image_asset_id": reference["id"]}}
    if protocol == "gemini_native":
        binding = {"execution_mode": "model_api", "model_id": channel_id}
        assert client.put(API + "/templates/concept_generate/binding", json=binding).is_success
    else:
        task["model_id"] = channel_id
    initial = client.post(API + "/tasks", json=task)
    assert initial.is_success, initial.text
    task_id = initial.json()["data"]["id"]
    status = client.get(f"{API}/tasks/{task_id}").json()["data"]
    deadline = time.monotonic() + 5
    while status["status"] in ("running", "queued") and time.monotonic() < deadline:
        time.sleep(0.01)
        status = client.get(f"{API}/tasks/{task_id}").json()["data"]
    assert status["status"] == "succeeded", status.get("error_message")
    assert (status["model_id"], status["execution_mode"]) == (channel_id, "model_api")
    output, = status["output_assets"]
    assert output["parent_asset_id"] == reference["id"]
    assert client.get(output["url"]).content == png
    assert client.post(API + "/tasks", json=task).json()["data"] == status
    paid_calls = [(url, body) for method, url, _, body in calls if method == "POST"]
    assert len(paid_calls) == 1
    url, request_body = paid_calls[0]
    assert url == path
    if protocol == "openai_images":
        assert png in request_body
        download = next(headers for method, url, headers, _ in calls if url == "/result.png")
        assert "Authorization" not in download and "x-goog-api-key" not in download
    else:
        assert base64.b64encode(png) in request_body
