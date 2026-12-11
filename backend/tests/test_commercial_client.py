import asyncio
import base64
from email.parser import BytesParser
from email.policy import default
from io import BytesIO
import json

import httpx
from PIL import Image
import pytest

from app.services import commercial_client as commercial
from app.services.commercial_client import CommercialClient, CommercialError, CommercialSubmissionUncertain


def png(size=(8, 6)):
    data = BytesIO()
    Image.new("RGB", size, "cyan").save(data, "PNG")
    return data.getvalue()


PNG = png()
B64 = base64.b64encode(PNG).decode()
DATA = "data:image/png;base64," + B64


def endpoint(protocol, **changes):
    return {"base_url": "https://channel.example/custom/v1", "provider_type": protocol,
            "api_key": "unit-secret", "model_name": "demo", "supports_reference_image": True, **changes}


def client(protocol, handler, **changes):
    return CommercialClient(endpoint(protocol, **changes), httpx.MockTransport(handler))


def multipart(request):
    message = BytesParser(policy=default).parsebytes(
        b"Content-Type: " + request.headers["content-type"].encode() + b"\r\n\r\n" + request.content
    )
    fields = {}
    for part in message.iter_parts():
        field = part.get_param("name", header="content-disposition")
        fields.setdefault(field, []).append(part.get_payload(decode=True))
    return fields


@pytest.mark.parametrize(("ratio", "size"), [("16:9", "1536x864"), ("3:4", "960x1280"), ("1:1", "1024x1024")])
def test_openai_generations_respects_size_batch_and_saves_b64(tmp_path, ratio, size):
    def handler(request):
        assert request.method == "POST" and request.url.path == "/custom/v1/images/generations"
        assert request.headers["Authorization"] == "Bearer unit-secret"
        assert json.loads(request.content) == {"model": "gpt-image-2", "prompt": "样图", "n": 2, "size": size}
        return httpx.Response(200, json={"data": [{"b64_json": B64}, {"url": "https://files.example/2"}]})

    async def run():
        async with client("openai_images", handler, model_name="gpt-image-2") as api:
            sources = await api.generate({"prompt": "样图", "aspect_ratio": ratio, "batch_size": 2}, {})
            assert sources == [DATA, "https://files.example/2"]
            dest = tmp_path / "a.part"
            await api.save_image(sources[0], dest)
            assert dest.read_bytes() == PNG
    asyncio.run(run())


def test_images_multipart_preserves_originals_and_translates_frontend_mask(tmp_path):
    base, style, mask = [tmp_path / (name + ".png") for name in ("base", "style", "mask")]
    base.write_bytes(PNG)
    style.write_bytes(PNG)
    edited = Image.new("RGBA", (8, 6), (0, 0, 0, 255))
    edited.putpixel((1, 1), (255, 255, 255, 255))
    edited.save(mask)
    original_mask = mask.read_bytes()

    def handler(request):
        assert request.url.path == "/custom/v1/images/edits"
        fields = multipart(request)
        assert fields["image[]"] == [PNG, PNG]
        with Image.open(BytesIO(fields["mask"][0])) as outgoing:
            assert outgoing.getpixel((1, 1))[3] == 0
            assert outgoing.getpixel((0, 0))[3] == 255
        assert "只重绘" in fields["prompt"][0].decode()
        return httpx.Response(200, json={"data": [{"url": "https://cdn.example/p.png"}]})

    async def run():
        async with client("openai_images", handler) as api:
            sources = await api.generate({"mode": "inpaint"}, {"style_image": style, "base_image": base, "mask_image": mask})
            assert sources == ["https://cdn.example/p.png"]
    asyncio.run(run())
    assert mask.read_bytes() == original_mask


def test_gemini_native_reference_types_roles_and_multipart_output(tmp_path):
    style = tmp_path / "style.png"
    style.write_bytes(PNG)

    def handler(request):
        assert request.url.path == "/v1beta/models/nano:generateContent"
        assert request.headers["x-goog-api-key"] == "unit-secret" and "Authorization" not in request.headers
        body = json.loads(request.content)
        assert body["generationConfig"] == {"responseModalities": ["TEXT", "IMAGE"], "imageConfig": {"aspectRatio": "3:4"}}
        part = body["contents"][0]["parts"]
        assert all(value in part[0]["text"] for value in ("叶子", "未来科技", "纯白底", "0.75", "2 张"))
        assert part[1:] == [{"text": "风格参考图"}, {"inlineData": {"mimeType": "image/png", "data": B64}}]
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [
            {"text": "说明"}, {"thought": True, "inlineData": {"mimeType": "image/png", "data": B64}},
            {"inlineData": {"mimeType": "image/png", "data": B64}}, {"fileData": {"fileUri": "https://cdn.example/img.png"}},
        ]}}]})

    async def run():
        async with client("gemini_native", handler, base_url="https://google.example/", model_name="models/nano") as api:
            result = await api.generate({"prompt": "叶子", "style": "未来科技", "background": "纯白底", "strength": 0.75,
                                         "aspect_ratio": "3:4", "batch_size": 2}, {"style_image": style})
            assert result == [DATA, "https://cdn.example/img.png"]
            await api.save_image(result[0], tmp_path / "gemini.part")
            assert (tmp_path / "gemini.part").read_bytes() == PNG
    asyncio.run(run())


def test_chat_multimodal_request_and_relay_image_shapes(tmp_path):
    ref = tmp_path / "base.png"
    ref.write_bytes(PNG)

    def handler(request):
        assert request.url.path == "/custom/v1/chat/completions"
        body = json.loads(request.content)
        assert body["n"] == 2 and body["image_config"] == {"aspect_ratio": "16:9"}
        parts = body["messages"][0]["content"]
        assert parts[-1] == {"type": "image_url", "image_url": {"url": DATA}}
        return httpx.Response(200, json={"choices": [
            {"message": {"images": [{"type": "image_url", "image_url": {"url": DATA}}],
                         "content": "![成图](" + DATA + ")"}},
            {"message": {"content": [{"type": "text", "text": "![图](https://files.example/a.png)"},
                                      {"type": "image_url", "image_url": {"url": "https://files.example/b.png"}}]}},
        ]})

    async def run():
        async with client("openai_chat_image", handler) as api:
            assert await api.generate({"prompt": "透视图", "aspect_ratio": "16:9", "batch_size": 2}, {"base_image": ref}) == [
                DATA, "https://files.example/a.png", "https://files.example/b.png"
            ]
    asyncio.run(run())


@pytest.mark.parametrize(("protocol", "body", "path"), [
    ("openai_images", {"data": [{"id": "demo"}]}, "/v1/models"),
    ("openai_chat_image", {"data": [{"id": "demo"}]}, "/v1/models"),
    ("gemini_native", {"name": "models/demo", "supportedGenerationMethods": ["generateContent"]}, "/v1beta/models/demo"),
])
def test_authenticated_metadata_only(protocol, body, path):
    def handler(request):
        assert request.url.path == path and request.method == "GET" and not request.url.query
        key = "x-goog-api-key" if protocol == "gemini_native" else "Authorization"
        assert "unit-secret" in request.headers[key]
        return httpx.Response(200, json=body)

    async def run():
        async with client(protocol, handler, base_url="https://channel.example") as api:
            result = await api.test()
            assert result["connected"] and result["model_name"] == "demo" and "unit-secret" not in str(result)
    asyncio.run(run())


@pytest.mark.parametrize("response", [httpx.Response(401, text="private"), httpx.Response(200, json={"data": []}),
                                      httpx.Response(200, text="not json")])
def test_model_metadata_errors_are_safe(response):
    async def run():
        async with client("openai_images", lambda req: response) as api:
            with pytest.raises(CommercialError) as exc:
                await api.test()
            assert "unit-secret" not in str(exc.value) and "private" not in str(exc.value)
    asyncio.run(run())


@pytest.mark.parametrize("protocol", ["openai_chat_image", "gemini_native"])
def test_unsupported_native_mask_stops_before_charge(protocol, tmp_path):
    async def run():
        async with client(protocol, lambda request: pytest.fail("unexpected request")) as api:
            with pytest.raises(CommercialError, match="遮罩"):
                await api.generate({"mode": "inpaint"}, {"base_image": tmp_path / "a", "mask_image": tmp_path / "m"})
    asyncio.run(run())


def test_seeddream_3_official_uses_single_generation_without_n():
    def handler(request):
        assert json.loads(request.content) == {"model": "doubao-seedream-3-0-t2i-250415", "prompt": "test"}
        return httpx.Response(200, json={"data": [{"b64_json": B64}]})

    async def run():
        async with client("openai_images", handler, base_url="https://ark.cn-beijing.volces.com/api/v3",
                          model_name="doubao-seedream-3-0-t2i-250415") as api:
            with pytest.raises(CommercialError, match="单张"):
                await api.generate({"prompt": "test", "batch_size": 2}, {})
            assert await api.generate({"prompt": "test"}, {}) == [DATA]
    asyncio.run(run())


@pytest.mark.parametrize("response", [httpx.Response(307, headers={"location": "https://elsewhere.example"}),
                                      httpx.Response(502), httpx.Response(200, text="malformed"), None])
def test_ambiguous_generation_never_retries(response):
    calls = []
    def handler(request):
        calls.append(request)
        if response is None:
            raise httpx.ReadTimeout("private upstream info")
        return response

    async def run():
        async with client("openai_images", handler) as api:
            with pytest.raises(CommercialSubmissionUncertain):
                await api.generate({"prompt": "test"}, {})
    asyncio.run(run())
    assert len(calls) == 1


def test_save_cdn_pins_public_destination_and_keeps_signed_url_without_credentials(tmp_path, monkeypatch):
    visited = []
    async def resolve(host, port):
        assert host in ("one.example", "two.example") and port == 443
        return "8.8.8.8"
    monkeypatch.setattr(commercial, "_public_ip", resolve)
    def handler(request):
        host = request.headers["host"]
        visited.append(host)
        assert request.url.host == "8.8.8.8" and request.extensions["sni_hostname"] == host
        assert "Authorization" not in request.headers and "x-goog-api-key" not in request.headers
        if host == "one.example":
            return httpx.Response(302, headers={"location": "https://two.example/file?signature=abc%2F1"})
        assert request.url.query == b"signature=abc%2F1"
        return httpx.Response(200, content=PNG)
    async def run():
        async with client("gemini_native", handler, api_key="") as api:
            await api.save_image("https://one.example/image", tmp_path / "output")
    asyncio.run(run())
    assert visited == ["one.example", "two.example"] and (tmp_path / "output").read_bytes() == PNG


@pytest.mark.parametrize("source", ["file:///tmp/output", "http://10.0.0.1/admin",
                                    "http://user:pass@safe.example/file", "https://127.0.0.1/private",
                                    "data:image/png;base64,not_base64", "data:image/png;base64,YWJj"])
def test_failed_image_cannot_replace_existing_file(tmp_path, source):
    dest = tmp_path / "task.part"
    dest.write_bytes(b"existing")
    async def run():
        async with client("openai_images", lambda request: pytest.fail("unexpected request")) as api:
            with pytest.raises(CommercialError):
                await api.save_image(source, dest)
    asyncio.run(run())
    assert dest.read_bytes() == b"existing" and list(tmp_path.iterdir()) == [dest]


@pytest.mark.parametrize("hostname", ["127.0.0.1", "127.0.0.5", "LOCALHOST.", "[::1]"])
def test_download_configured_loopback_origin_sends_no_credentials(tmp_path, hostname):
    base = f"http://{hostname}:1234"
    def handler(request):
        assert request.url == httpx.URL(base + "/asset") and "Authorization" not in request.headers
        return httpx.Response(200, content=PNG)
    async def run():
        async with client("openai_images", handler, base_url=base + "/v1") as api:
            await api.save_image(base + "/asset", tmp_path / "image")
    asyncio.run(run())


def test_https_download_rejects_http_redirect_before_contact(tmp_path):
    def handler(request):
        assert request.url.host == "channel.example"
        return httpx.Response(302, headers={"location": "http://external.example/f?signature=secret"})
    async def run():
        async with client("openai_images", handler) as api:
            with pytest.raises(CommercialError, match="重定向") as error:
                await api.save_image("https://channel.example/image", tmp_path / "output")
            assert "secret" not in str(error.value)
    asyncio.run(run())
