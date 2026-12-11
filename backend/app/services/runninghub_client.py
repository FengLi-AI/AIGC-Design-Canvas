"""Client for RunningHub's public ComfyUI workflow and AI App task APIs."""

from __future__ import annotations

import mimetypes
from pathlib import Path
from tempfile import NamedTemporaryFile

import httpx


class RunningHubError(RuntimeError):
    """An error whose Chinese message can be shown to the operator."""


class SubmissionUncertain(RunningHubError):
    """A create request might have reached the provider without returning an ID."""


_DENIALS = {
    301: "请检查提交参数",
    380: "请检查工作流 ID",
    412: "请检查接口地址和密钥",
    415: "专属实例已满",
    416: "账户余额不足",
    421: "已达到并发上限",
    433: "请检查工作流及其节点参数",
    435: "找不到可用的专属实例",
    436: "请检查专属实例权限",
    801: "当前账号未开通 API 权限",
    802: "请检查 API Key 是否有效",
    803: "请检查模板的节点字段映射",
    806: "找不到 API Key 对应的用户",
    810: "请先在 RunningHub 保存并运行工作流",
    811: "请检查企业 API Key",
    812: "企业账户余额不足",
    901: "请检查 AI 应用 ID",
}
_ACCOUNT_FIELDS = ("remainCoins", "currentTaskCounts", "remainMoney", "currency", "apiType", "remainPoint")
_COST_FIELDS = ("taskCostTime", "consumeMoney", "consumeCoins", "thirdPartyConsumeMoney", "settleMode", "chargedPoint")
_IMAGE_TYPES = {"png", "jpg", "jpeg", "webp", "gif", "bmp", "tif", "tiff", "avif"}
_SUBMIT_PATHS = {
    "runninghub_workflow": ("/task/openapi/create", "workflowId"),
    "runninghub_webapp": ("/task/openapi/ai-app/run", "webappId"),
}


def build_nodes(field_mappings: dict, inputs: dict) -> list[dict]:
    """Translate provided form values (including uploaded fileName values)."""
    nodes = []
    targets = set()
    for field, binding in field_mappings.items():
        value = inputs.get(field)
        if value is None:
            continue
        node_id = binding.get("nodeId") if isinstance(binding, dict) else None
        field_name = binding.get("fieldName") if isinstance(binding, dict) else None
        if node_id is None or not str(node_id).strip() or not isinstance(field_name, str) or not field_name.strip():
            raise RunningHubError("节点映射缺少 nodeId 或 fieldName，请检查模板绑定。")
        target = (str(node_id).strip(), field_name.strip())
        if target in targets:
            raise RunningHubError("多个输入指向了同一个工作流字段，请检查模板绑定。")
        targets.add(target)
        nodes.append({"nodeId": target[0], "fieldName": target[1], "fieldValue": value})
    return nodes


def _check_result(payload: dict) -> None:
    code = payload.get("code")
    if type(code) is not int:
        raise RunningHubError("RunningHub 响应缺少有效的业务状态码。")
    if code:
        reason = _DENIALS.get(code, "请检查 RunningHub 任务记录和接口配置")
        raise RunningHubError(f"RunningHub 返回错误 {code}，{reason}。")


class RunningHubClient:
    def __init__(self, base_url: str, api_key: str, transport: httpx.AsyncBaseTransport | None = None):
        origins = {
            "https://runninghub.cn": "https://www.runninghub.cn",
            "https://www.runninghub.cn": "https://www.runninghub.cn",
            "https://runninghub.ai": "https://www.runninghub.ai",
            "https://www.runninghub.ai": "https://www.runninghub.ai",
        }
        origin = origins.get(base_url.rstrip("/").lower())
        if not origin or not api_key.strip():
            raise RunningHubError("请配置 RunningHub 官方 HTTPS 地址和 API Key。")
        self._api_key = api_key.strip()
        self._http = httpx.AsyncClient(
            base_url=origin, transport=transport, timeout=httpx.Timeout(60.0, connect=10.0)
        )

    async def __aenter__(self) -> RunningHubClient:
        await self._http.__aenter__()
        return self

    async def __aexit__(self, *exc_info) -> None:
        await self._http.__aexit__(*exc_info)

    async def _post(self, path: str, *, submitting: bool = False, **kwargs) -> dict:
        # No redirects or retries. An HTTP error from a create endpoint can hide an accepted task.
        uncertain = "RunningHub 的提交结果待核查。请查看平台任务记录，以免重复扣费。"
        try:
            response = await self._http.post(path, headers={"Authorization": f"Bearer {self._api_key}"}, **kwargs)
        except httpx.RequestError:
            if submitting:
                raise SubmissionUncertain(uncertain) from None
            raise RunningHubError("无法连接 RunningHub，请检查网络。") from None
        if not response.is_success:
            if submitting and response.status_code not in (400, 401, 403, 404, 405, 413, 422, 429):
                raise SubmissionUncertain(uncertain)
            if response.status_code in (401, 403):
                raise RunningHubError(f"RunningHub 拒绝访问（HTTP {response.status_code}），请检查 API Key 和账户权限。")
            if response.status_code == 429:
                raise RunningHubError("RunningHub 请求过于频繁（HTTP 429），请稍后查看账户或任务状态。")
            raise RunningHubError(f"RunningHub 请求失败（HTTP {response.status_code}）。")
        try:
            payload = response.json()
        except ValueError:
            payload = None
        if not isinstance(payload, dict):
            if submitting:
                raise SubmissionUncertain(uncertain)
            raise RunningHubError("RunningHub 返回了无法识别的数据。")
        if submitting:
            code = payload.get("code")
            if type(code) is not int or (code and code not in _DENIALS):
                raise SubmissionUncertain(uncertain)
        return payload

    async def account(self) -> dict:
        # The public account API uses lowercase 'apikey', unlike the task APIs.
        payload = await self._post("/uc/openapi/accountStatus", json={"apikey": self._api_key})
        _check_result(payload)
        data = payload.get("data")
        if not isinstance(data, dict) or not any(field in data for field in _ACCOUNT_FIELDS):
            raise RunningHubError("RunningHub 未返回账户状态。")
        return {key: data[key] for key in _ACCOUNT_FIELDS if key in data}

    async def upload(self, path: Path) -> str:
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        with path.open("rb") as source:
            payload = await self._post(
                "/task/openapi/upload",
                files={"file": (path.name, source, mime)},
                data={"apiKey": self._api_key, "fileType": "input"},
            )
        _check_result(payload)
        data = payload.get("data")
        name = data.get("fileName") if isinstance(data, dict) else None
        if not isinstance(name, str) or not name.strip():
            raise RunningHubError("RunningHub 未返回已上传素材的文件名。")
        return name

    async def submit(self, execution_mode: str, runninghub_id: str, nodes: list[dict]) -> str:
        if execution_mode not in _SUBMIT_PATHS or not runninghub_id:
            raise RunningHubError("请为模板绑定有效的工作流或 AI 应用。")
        path, id_field = _SUBMIT_PATHS[execution_mode]
        payload = await self._post(
            path, submitting=True, json={"apiKey": self._api_key, id_field: runninghub_id, "nodeInfoList": nodes}
        )
        _check_result(payload)
        data = payload.get("data")
        task_id = data.get("taskId") if isinstance(data, dict) else None
        if type(task_id) not in (str, int) or not str(task_id).strip():
            raise SubmissionUncertain("RunningHub 未返回任务号，请先在平台核查本次提交。")
        return str(task_id)

    async def query(self, remote_task_id: str) -> dict:
        payload = await self._post(
            "/task/openapi/outputs", json={"apiKey": self._api_key, "taskId": remote_task_id}
        )
        code = payload.get("code")
        data = payload.get("data")
        result = {"urls": [], "cost_info": {}}
        if code in (813, 804):
            return {**result, "status": "queued" if code == 813 else "running"}
        if code == 805 or (isinstance(data, dict) and data.get("failedReason")):
            return {**result, "status": "failed", "error_message": "RunningHub 任务执行失败，请按远程任务号查看平台记录。"}
        _check_result(payload)
        if not isinstance(data, list):
            raise RunningHubError("RunningHub 未返回任务结果列表。")
        for item in data:
            if not isinstance(item, dict):
                raise RunningHubError("RunningHub 返回了不完整的结果项。")
            if not result["cost_info"]:
                result["cost_info"] = {key: item[key] for key in _COST_FIELDS if key in item}
            file_type = str(item.get("fileType") or "").lower().removeprefix("image/")
            if file_type and file_type not in _IMAGE_TYPES:
                continue
            url = item.get("fileUrl")
            if not isinstance(url, str) or not url.strip():
                raise RunningHubError("RunningHub 成图缺少下载地址。")
            result["urls"].append(url)
        if not result["urls"]:
            raise RunningHubError("RunningHub 任务已完成，但没有返回图片。请检查工作流输出节点。")
        return {**result, "status": "succeeded", "progress": 100}

    async def download(self, url: str, path: Path) -> None:
        # Signed result URLs can point to a different CDN. Never attach the API key.
        temporary_path = None
        try:
            target = httpx.URL(url)
            for _ in range(6):
                if target.scheme != "https" or not target.host or target.userinfo:
                    raise RunningHubError("RunningHub 返回了无效的成图下载地址。")
                async with self._http.stream("GET", target) as response:
                    if response.is_redirect and "location" in response.headers:
                        target = target.join(response.headers["location"])
                        continue
                    if not response.is_success:
                        raise RunningHubError(f"RunningHub 成图下载失败（HTTP {response.status_code}）。")
                    with NamedTemporaryFile(dir=path.parent, prefix=f"{path.name}.download-", delete=False) as output:
                        temporary_path = Path(output.name)
                        async for chunk in response.aiter_bytes():
                            output.write(chunk)
                        if not output.tell():
                            raise RunningHubError("RunningHub 返回了空的成图文件。")
                    temporary_path.replace(path)
                    return
            raise RunningHubError("RunningHub 成图下载重定向次数过多。")
        except (httpx.InvalidURL, httpx.RequestError):
            raise RunningHubError("RunningHub 成图下载中断，请检查网络与平台任务记录。") from None
        finally:
            if temporary_path is not None:
                temporary_path.unlink(missing_ok=True)
