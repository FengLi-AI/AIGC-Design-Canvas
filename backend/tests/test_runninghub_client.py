import asyncio
import json

import httpx
import pytest

from app.services.runninghub_client import RunningHubClient, RunningHubError, SubmissionUncertain, build_nodes


def client(handler, origin="https://www.runninghub.ai"):
    return RunningHubClient(origin, "test-key", transport=httpx.MockTransport(handler))


def test_maps_only_provided_fields_and_preserves_node_values():
    mappings = {
        "base_image": {"nodeId": "10", "fieldName": "image"},
        "prompt": {"nodeId": "6", "fieldName": "text"},
        "strength": {"nodeId": 3, "fieldName": "denoise"},
        "style_image": {"nodeId": "11", "fieldName": "image"},
    }
    inputs = {"base_image": "api/input.png", "prompt": "海报", "strength": 0, "style_image": None, "other": 1}
    assert build_nodes(mappings, inputs) == [
        {"nodeId": "10", "fieldName": "image", "fieldValue": "api/input.png"},
        {"nodeId": "6", "fieldName": "text", "fieldValue": "海报"},
        {"nodeId": "3", "fieldName": "denoise", "fieldValue": 0},
    ]
    with pytest.raises(RunningHubError, match="同一个"):
        build_nodes({"prompt": mappings["prompt"], "other": mappings["prompt"]}, inputs)


@pytest.mark.parametrize(("mode", "path", "id_field"), [
    ("runninghub_workflow", "/task/openapi/create", "workflowId"),
    ("runninghub_webapp", "/task/openapi/ai-app/run", "webappId"),
])
def test_upload_submit_poll_and_download_all_images(tmp_path, mode, path, id_field):
    host = "www.runninghub.cn"
    calls = []
    output_checks = iter([
        {"code": 813, "msg": "APIKEY_TASK_IS_QUEUED"},
        {"code": 804, "msg": "APIKEY_TASK_IS_RUNNING"},
        {"code": 0, "data": [
            {"fileType": "png", "fileUrl": "https://cdn.example/image-a", "chargedPoint": "1.28"},
            {"fileType": "txt", "fileUrl": "https://cdn.example/note"},
            {"fileType": "webp", "fileUrl": "https://cdn.example/image-b", "chargedPoint": "1.28"},
        ]},
    ])

    def handle(request):
        calls.append(request.url.path)
        if request.url.host == "cdn.example":
            assert request.method == "GET"
            assert "Authorization" not in request.headers
            return httpx.Response(200, content=request.url.path.encode())
        assert request.method == "POST" and request.url.host == host
        assert request.headers["Authorization"] == "Bearer test-key"
        if request.url.path == "/uc/openapi/accountStatus":
            assert json.loads(request.content) == {"apikey": "test-key"}
            return httpx.Response(200, json={"code": 0, "data": {"remainCoins": "30", "apiKey": "secret"}})
        if request.url.path == "/task/openapi/upload":
            assert "multipart/form-data" in request.headers["Content-Type"]
            assert b'name="fileType"' in request.content and b"input" in request.content
            assert b'name="apiKey"' in request.content
            assert b'filename="original.png"' in request.content
            assert b"test image contents" in request.content
            return httpx.Response(200, json={"code": 0, "data": {"fileName": "api/in.png"}})
        if request.url.path == path:
            assert json.loads(request.content) == {
                "apiKey": "test-key", id_field: "1234",
                "nodeInfoList": [{"nodeId": "22", "fieldName": "image", "fieldValue": "api/in.png"}],
            }
            return httpx.Response(200, json={"code": 0, "data": {"taskId": "1234567890123456789"}})
        assert request.url.path == "/task/openapi/outputs"
        assert json.loads(request.content) == {"apiKey": "test-key", "taskId": "1234567890123456789"}
        return httpx.Response(200, json=next(output_checks))

    async def exercise():
        async with client(handle, "https://runninghub.cn") as api:
            assert await api.account() == {"remainCoins": "30"}
            original = tmp_path / "original.png"
            original.write_bytes(b"test image contents")
            name = await api.upload(original)
            nodes = build_nodes({"base_image": {"nodeId": "22", "fieldName": "image"}}, {"base_image": name})
            task = await api.submit(mode, "1234", nodes)
            assert (await api.query(task))["status"] == "queued"
            assert (await api.query(task))["status"] == "running"
            result = await api.query(task)
            assert result == {
                "status": "succeeded", "progress": 100, "cost_info": {"chargedPoint": "1.28"},
                "urls": ["https://cdn.example/image-a", "https://cdn.example/image-b"],
            }
            for i, url in enumerate(result["urls"]):
                destination = tmp_path / f"output-{i}"
                await api.download(url, destination)
                assert destination.read_bytes() == httpx.URL(url).path.encode()

    asyncio.run(exercise())
    assert calls.count(path) == 1


@pytest.mark.parametrize("response", [
    httpx.Response(503),
    httpx.Response(307, headers={"Location": "https://other.example/create"}),
    httpx.Response(200, json={"code": 500, "msg": "server error"}),
    httpx.Response(200, json={"code": 0, "data": {}}),
    httpx.Response(200, text="broken response"),
    None,
])
def test_ambiguous_submit_is_not_retried(response):
    attempts = []

    def handle(request):
        attempts.append(request)
        if response is None:
            raise httpx.ReadTimeout("request timed out")
        return response

    async def exercise():
        async with client(handle) as api:
            with pytest.raises(SubmissionUncertain):
                await api.submit("runninghub_workflow", "1234", [])

    asyncio.run(exercise())
    assert len(attempts) == 1


def test_confirmed_denial_and_failed_task_have_actionable_messages():
    def handle(request):
        if request.url.path == "/task/openapi/outputs":
            payload = {"code": 805, "data": {"failedReason": {"exception_message": "provider private detail"}}}
        else:
            payload = {"code": 416, "msg": "potential sensitive detail"}
        return httpx.Response(200, json=payload)

    async def exercise():
        async with client(handle) as api:
            with pytest.raises(RunningHubError, match="余额不足") as exc:
                await api.submit("runninghub_webapp", "1234", [])
            assert type(exc.value) is RunningHubError
            failed = await api.query("12")
            assert failed["status"] == "failed" and "private" not in failed["error_message"]

    asyncio.run(exercise())


@pytest.mark.parametrize(("response", "message"), [
    (httpx.Response(401, text="private"), "API Key"),
    (httpx.Response(200, json={"code": 802, "msg": "private"}), "API Key"),
    (httpx.Response(200, json={"code": 0, "data": {}}), "账户状态"),
])
def test_account_reports_authentication_and_invalid_response_errors(response, message):
    async def exercise():
        async with client(lambda request: response) as api:
            with pytest.raises(RunningHubError, match=message) as exc:
                await api.account()
            assert "private" not in str(exc.value)

    asyncio.run(exercise())


def test_interrupted_download_preserves_existing_file_and_removes_partial(tmp_path):
    class BrokenResponse(httpx.AsyncByteStream):
        async def __aiter__(self):
            yield b"partial file"
            raise httpx.ReadError("signed download URL was interrupted")

    def handle(request):
        assert "Authorization" not in request.headers
        if request.url.host == "cdn.example":
            return httpx.Response(302, headers={"location": "https://storage.example/new?signature=secret"})
        return httpx.Response(200, stream=BrokenResponse())

    target = tmp_path / "result.png"
    target.write_bytes(b"previous output")

    async def exercise():
        async with client(handle) as api:
            with pytest.raises(RunningHubError, match="下载中断") as exc:
                await api.download("https://cdn.example/generated", target)
            assert "secret" not in str(exc.value)

    asyncio.run(exercise())
    assert target.read_bytes() == b"previous output"
    assert list(tmp_path.iterdir()) == [target]
