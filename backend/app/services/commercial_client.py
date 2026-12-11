"""Synchronous-result image protocols exposed by commercial model channels."""

from __future__ import annotations

import asyncio
import base64
import binascii
from contextlib import ExitStack
from io import BytesIO
from ipaddress import ip_address
from math import gcd
from pathlib import Path
import re
import socket
from tempfile import NamedTemporaryFile
from urllib.parse import quote

import httpx
from PIL import Image, ImageChops

from app.model_endpoints import EndpointUpdate


class CommercialError(RuntimeError):
    """A diagnostic safe to display in the local task record."""


class CommercialSubmissionUncertain(CommercialError):
    """The upstream may have processed the paid request."""


PROTOCOLS = {"openai_images", "openai_chat_image", "gemini_native"}
MAX_IMAGE_BYTES = 64 * 1024 * 1024
DATA_HEADER = re.compile(r"data:image/(?:png|jpe?g|webp|gif|avif|bmp|tiff);base64,", re.I)
MARKDOWN_IMAGE = re.compile(r"!\[[^\]]*\]\(\s*<?(https?://[^\s)>]+|data:image/[^\s)>]+)>?(?:\s+[\"'][^\"']*[\"'])?\s*\)", re.I)
REFERENCE_NAMES = {"base_image": "待处理原图", "style_image": "风格参考图"}


def _source(value):
    if isinstance(value, str):
        value = value.strip()
        if DATA_HEADER.match(value) or value.lower().startswith(("https://", "http://")):
            return value
    return None


def _image_item(item):
    if isinstance(item, str):
        return _source(item)
    if not isinstance(item, dict):
        return None
    if isinstance(item.get("b64_json"), str) and item["b64_json"]:
        return "data:image/png;base64," + item["b64_json"]
    url = item.get("image_url", item.get("url"))
    return _source(url.get("url") if isinstance(url, dict) else url)


def _chat_text(text):
    if not isinstance(text, str):
        return []
    links = MARKDOWN_IMAGE.findall(text)
    if links:
        return links
    bare = _source(text)
    return [bare] if bare and not any(c.isspace() for c in bare) else []


def _chat_sources(payload):
    sources = []
    for choice in payload.get("choices") or []:
        message = choice.get("message") or {}
        for item in message.get("images") or []:
            if image := _image_item(item):
                sources.append(image)
        content = message.get("content")
        if isinstance(content, str):
            sources.extend(_chat_text(content))
        elif isinstance(content, list):
            for part in content:
                if image := _image_item(part):
                    sources.append(image)
                elif isinstance(part, dict):
                    sources.extend(_chat_text(part.get("text")))
    # Some relays put the same image in both images and Markdown content.
    return list(dict.fromkeys(sources))


def _gemini_sources(payload):
    sources = []
    for candidate in payload.get("candidates") or []:
        for part in (candidate.get("content") or {}).get("parts", []):
            if part.get("thought"):
                continue
            inline = part.get("inlineData") or part.get("inline_data") or {}
            if inline.get("data"):
                mime = inline.get("mimeType") or inline.get("mime_type") or ""
                if mime.lower().startswith("image/"):
                    sources.append(f"data:{mime};base64," + inline["data"])
            else:
                file = part.get("fileData") or part.get("file_data") or {}
                if image := _source(file.get("fileUri") or file.get("file_uri")):
                    sources.append(image)
    return sources


def _prompt(inputs):
    lines = [str(inputs["prompt"]).strip()] if inputs.get("prompt") else []
    if inputs.get("strength") is not None and inputs.get("base_image_asset_id"):
        lines.append("保留白模的空间结构，将原图渲染为带材质和灯光的效果图。")
    for key, label in (("style", "风格"), ("background", "背景"), ("strength", "结构还原度（0 至 1）")):
        if inputs.get(key) is not None:
            lines.append(f"{label}：{inputs[key]}")
    if inputs.get("mode") == "global":
        lines.append("全局高清优化，提升材质细节与清晰度。")
    if inputs.get("mode") == "inpaint":
        lines.append("只重绘遮罩选区，保留选区外内容。")
    if not lines and inputs.get("base_image_asset_id"):
        lines.append("根据输入的原图生成图像。")
    if not lines:
        raise CommercialError("请填写画面描述或模板风格。")
    return "\n".join(lines)


def _dimensions(ratio, model):
    match = re.fullmatch(r"([1-9]\d{0,3}):([1-9]\d{0,3})", ratio)
    if not match:
        raise CommercialError("图片比例应采用 16:9 等格式。")
    w, h = map(int, match.groups())
    common = gcd(w, h)
    w, h = w // common, h // common
    if w == h:
        return "1024x1024"
    if max(w, h) > 3 * min(w, h):
        raise CommercialError("此 Images 渠道支持 1:3 至 3:1 之间的图片比例。")
    if model.startswith("gpt-image-1") and (w, h) not in ((3, 2), (2, 3)):
        raise CommercialError("所选 GPT Image 1 系列模型支持 1:1、3:2、2:3，请调整比例或切换模型。")
    # Integer scale keeps the exact aspect ratio and both sides divisible by 16.
    if (w, h) == (3, 4):
        return "960x1280"
    scale = 16 * (1536 // (16 * max(w, h)))
    if not scale:
        raise CommercialError("该比例无法转换为模型可用的像素尺寸。")
    return f"{w * scale}x{h * scale}"


def _mime(path):
    with Image.open(path) as image:
        mime = Image.MIME.get(image.format or "")
    if not mime:
        raise CommercialError("参考图格式不可识别。")
    return mime


def _openai_mask(path: Path, base: Path) -> bytes:
    # The editor exports opaque black = keep, white = edit. OpenAI edits use
    # fully transparent alpha = edit. Preserve the original stored PNG.
    with Image.open(base) as original, Image.open(path) as image:
        if image.format != "PNG" or image.size != original.size:
            raise CommercialError("局部重绘需要与原图尺寸相同的 PNG 遮罩。")
        rgba = image.convert("RGBA")
        alpha = rgba.getchannel("A")
        if alpha.getextrema()[0] == 255:
            alpha = ImageChops.invert(image.convert("L"))
        rgba.putalpha(alpha)
        buf = BytesIO()
        rgba.save(buf, format="PNG")
        return buf.getvalue()


def _origin(url):
    return url.scheme, url.host, url.port


async def _public_ip(host, port):
    """Pin DNS for untrusted image URLs, keeping the original TLS name."""
    try:
        addr = ip_address(host)
        addresses = [addr]
    except ValueError:
        addresses = [ip_address(row[4][0]) for row in await asyncio.get_running_loop().getaddrinfo(
            host, port, type=socket.SOCK_STREAM
        )]
    if not addresses or any(not ip.is_global or ip.is_multicast for ip in addresses):
        raise CommercialError("成图链接指向非公开网络地址。")
    return str(addresses[0])


class CommercialClient:
    def __init__(self, endpoint: dict, transport=None):
        self.protocol = endpoint["provider_type"]
        self.model = endpoint["model_name"]
        self.key = endpoint.get("api_key") or ""
        self.supports_reference = bool(endpoint.get("supports_reference_image"))
        self.transport = transport
        try:
            root = httpx.URL(EndpointUpdate.validate_base_url(endpoint["base_url"]) or "")
        except (ValueError, httpx.InvalidURL):
            raise CommercialError("模型渠道接口地址无效。") from None
        if self.protocol not in PROTOCOLS or not root.host:
            raise CommercialError("请检查模型协议与接口地址。")
        self.root = root
        path = root.path.rstrip("/")
        if not path:
            path = "/v1beta" if self.protocol == "gemini_native" else "/v1"
        self.http = httpx.AsyncClient(base_url=root.copy_with(path=path + "/"), transport=transport,
                                     timeout=httpx.Timeout(240, connect=15))

    async def __aenter__(self):
        await self.http.__aenter__()
        return self

    async def __aexit__(self, *exc_info):
        await self.http.__aexit__(*exc_info)

    def _gemini_model(self):
        model = self.model.removeprefix("models/")
        if not re.fullmatch(r"[a-zA-Z0-9_.-]+", model) or model in (".", ".."):
            raise CommercialError("Gemini 模型名无效。")
        return "models/" + quote(model, safe="")

    async def _json(self, method, path, **kwargs):
        if not self.key or not self.key.isascii() or not self.key.isprintable():
            raise CommercialError("请填写有效的模型渠道 API Key。")
        headers = {"x-goog-api-key": self.key} if self.protocol == "gemini_native" else {"Authorization": "Bearer " + self.key}
        paid = method == "POST"
        uncertain = "生图请求已发出，渠道未返回可确认的结果，请先核查渠道任务与账单。"
        try:
            response = await self.http.request(method, path, headers=headers, **kwargs)
        except httpx.RequestError:
            if paid:
                raise CommercialSubmissionUncertain(uncertain) from None
            raise CommercialError("无法连接模型渠道，请检查网络和接口地址。") from None
        if not response.is_success:
            code = response.status_code
            if paid and (code >= 500 or code in (408, 504) or response.is_redirect):
                raise CommercialSubmissionUncertain(uncertain)
            advice = {401: "请检查 API Key", 403: "请检查渠道权限", 404: "请检查接口地址和模型名",
                      429: "请求受限，请检查额度和并发限制"}.get(code, "请检查协议、模型和请求参数")
            raise CommercialError(f"模型渠道返回 HTTP {code}，{advice}。")
        try:
            payload = response.json()
        except ValueError:
            payload = None
        if not isinstance(payload, dict):
            if paid:
                raise CommercialSubmissionUncertain(uncertain)
            raise CommercialError("渠道返回的模型元数据格式无效。")
        if payload.get("error"):
            raise CommercialError("渠道返回业务错误，请核对模型名、调用权限和额度。")
        return payload

    async def test(self) -> dict:
        if self.protocol == "gemini_native":
            payload = await self._json("GET", self._gemini_model())
            methods = payload.get("supportedGenerationMethods")
            visible = bool(payload.get("name")) and (methods is None or "generateContent" in methods)
        else:
            payload = await self._json("GET", "models")
            models = payload.get("data")
            if not isinstance(models, list):
                raise CommercialError("此渠道未提供兼容的模型列表，无法通过元数据验证。")
            visible = any(isinstance(item, dict) and item.get("id") == self.model for item in models)
        if not visible:
            raise CommercialError("渠道未列出可用的指定模型，请核对模型名和访问权限。")
        return {"connected": True, "model_name": self.model, "provider_type": self.protocol, "message": "已读取模型元数据。"}

    async def generate(self, inputs: dict, references: dict[str, Path]) -> list[str]:
        if references and not self.supports_reference:
            raise CommercialError("所选渠道未启用参考图。")
        if set(references) - REFERENCE_NAMES.keys() - {"mask_image"}:
            raise CommercialError("渠道无法识别输入图片的用途。")
        if "mask_image" in references and (self.protocol != "openai_images" or "base_image" not in references):
            raise CommercialError("局部遮罩重绘需要原图和支持遮罩的 Images 编辑渠道。")
        if inputs.get("mode") == "inpaint" and "mask_image" not in references:
            raise CommercialError("请提供局部重绘所需的遮罩。")
        count = inputs.get("batch_size", 1)
        if type(count) is not int or not 1 <= count <= 4:
            raise CommercialError("每次出图张数应为 1 至 4。")
        prompt = _prompt(inputs)
        ratio = inputs.get("aspect_ratio")
        if self.protocol == "openai_images":
            payload = await self._images(prompt, ratio, count, references, inputs.get("background"))
            try:
                images = [image for item in payload.get("data", []) if (image := _image_item(item))]
            except TypeError:
                images = []
        else:
            payload = await self._multimodal(prompt, ratio, count, references)
            try:
                images = _chat_sources(payload) if self.protocol == "openai_chat_image" else _gemini_sources(payload)
            except (AttributeError, TypeError):
                images = []
        if not images:
            raise CommercialError("渠道已响应，但没有返回可保存的图片。请核对模型输出能力、内容限制及账单。")
        return images

    async def _images(self, prompt, ratio, count, refs, background):
        ark3 = self.root.host.endswith(".volces.com") and "seedream-3-0-t2i" in self.model
        if ark3 and (count > 1 or refs):
            raise CommercialError("火山 Seedream 3.0 文生图接口仅支持单张文生图。")
        fields = {"model": self.model, "prompt": prompt}
        if count > 1:
            fields["n"] = count
        if ratio:
            fields["size"] = _dimensions(ratio, self.model)
        if background == "尝试抠图透明底" and self.model.startswith("gpt-image-"):
            fields["background"] = "transparent"
        if not refs:
            return await self._json("POST", "images/generations", json=fields)
        images = [refs[key] for key in REFERENCE_NAMES if key in refs]
        field = "image[]" if len(images) > 1 else "image"
        with ExitStack() as stack:
            files = [(field, (path.name, stack.enter_context(path.open("rb")), _mime(path))) for path in images]
            if "mask_image" in refs:
                mask = _openai_mask(refs["mask_image"], refs["base_image"])
                files.append(("mask", ("mask.png", mask, "image/png")))
            return await self._json("POST", "images/edits", data=fields, files=files)

    async def _multimodal(self, prompt, ratio, count, refs):
        gemini = self.protocol == "gemini_native"
        if gemini and count > 1:
            prompt += f"\n请返回 {count} 张独立的成图。"
        parts = [{"text": prompt}] if gemini else [{"type": "text", "text": prompt}]
        for key, label in REFERENCE_NAMES.items():
            if key not in refs:
                continue
            path = refs[key]
            mime = _mime(path)
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            if gemini:
                parts.extend([{"text": label}, {"inlineData": {"mimeType": mime, "data": encoded}}])
            else:
                parts.extend([{"type": "text", "text": label},
                              {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}}])
        if gemini:
            config = {"responseModalities": ["TEXT", "IMAGE"]}
            if ratio:
                config["imageConfig"] = {"aspectRatio": ratio}
            return await self._json("POST", self._gemini_model() + ":generateContent",
                                    json={"contents": [{"role": "user", "parts": parts}], "generationConfig": config})
        body = {"model": self.model, "modalities": ["image", "text"], "messages": [{"role": "user", "content": parts}]}
        if ratio:
            body["image_config"] = {"aspect_ratio": ratio}
        if count > 1:
            body["n"] = count
        return await self._json("POST", "chat/completions", json=body)

    async def save_image(self, source: str, target: Path) -> None:
        tmp = None
        try:
            with NamedTemporaryFile(dir=target.parent, prefix=target.name + ".download-", delete=False) as out:
                tmp = Path(out.name)
                header = DATA_HEADER.match(source)
                if header:
                    data = source[header.end():]
                    if len(data) > 4 * ((MAX_IMAGE_BYTES + 2) // 3):
                        raise CommercialError("模型返回的成图超过单图大小上限。")
                    try:
                        out.write(base64.b64decode(data, validate=True))
                    except (ValueError, binascii.Error):
                        raise CommercialError("模型返回的图片编码无效。") from None
                else:
                    await self._download(source, out)
            try:
                with Image.open(tmp) as image:
                    image.verify()
            except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
                raise CommercialError("渠道返回的内容未通过图片校验。") from None
            tmp.replace(target)
        finally:
            if tmp is not None:
                tmp.unlink(missing_ok=True)

    async def _download(self, source, output):
        try:
            url = httpx.URL(source)
            for hop in range(6):
                if url.scheme not in ("http", "https") or not url.host or url.userinfo:
                    raise CommercialError("模型返回了无效的图片地址。")
                dest = url
                headers, extensions = {}, {}
                if _origin(url) != _origin(self.root):
                    ip = await _public_ip(url.host, url.port or (443 if url.scheme == "https" else 80))
                    dest = url.copy_with(host=ip)
                    headers["Host"] = url.netloc.decode("ascii")
                    extensions["sni_hostname"] = url.host
                # Fresh, credential-free connection per hop. Preserve the signed URL's
                # path/query and verify TLS against the original CDN hostname.
                async with httpx.AsyncClient(transport=self.transport, trust_env=False, timeout=60) as cdn:
                    async with cdn.stream("GET", dest, headers=headers, extensions=extensions) as response:
                        if response.is_redirect and "location" in response.headers and hop < 5:
                            location = url.join(response.headers["location"])
                            if url.scheme == "https" and location.scheme == "http":
                                raise CommercialError("成图下载链接重定向到了不安全的 HTTP 地址。")
                            url = location
                            continue
                        if not response.is_success:
                            raise CommercialError(f"模型成图下载失败（HTTP {response.status_code}）。")
                        async for chunk in response.aiter_bytes():
                            if output.tell() + len(chunk) > MAX_IMAGE_BYTES:
                                raise CommercialError("模型返回的成图超过单图大小上限。")
                            output.write(chunk)
                        return
        except (httpx.InvalidURL, httpx.RequestError, socket.gaierror):
            raise CommercialError("模型成图下载失败，请核对渠道记录和链接有效期。") from None
