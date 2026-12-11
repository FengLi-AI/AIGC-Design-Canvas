"""Validated task snapshots and exact node overrides from the seven-workflow contract."""

import json
import math
import os
from pathlib import Path
from secrets import randbelow

from app.common import ApiError
from app.services.runninghub_client import RunningHubError


_PLACEHOLDER_WORKFLOW_IDS = {
    "WF1": "YOUR_WF1_WORKFLOW_ID",
    "WF1B": "YOUR_WF1B_WORKFLOW_ID",
    "WF2": "YOUR_WF2_WORKFLOW_ID",
    "WF3A": "YOUR_WF3A_WORKFLOW_ID",
    "WF3B": "YOUR_WF3B_WORKFLOW_ID",
    "WF4A": "YOUR_WF4A_WORKFLOW_ID",
    "WF4B": "YOUR_WF4B_WORKFLOW_ID",
}


def _load_workflow_ids() -> dict[str, str]:
    ids = dict(_PLACEHOLDER_WORKFLOW_IDS)
    storage_dir = Path(
        os.environ.get("AIGC_STORAGE_DIR")
        or Path(__file__).resolve().parents[3] / "storage"
    )
    local_file = storage_dir / "workflow_ids.json"
    if local_file.is_file():
        try:
            data = json.loads(local_file.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                for code in ids:
                    val = data.get(code)
                    if isinstance(val, str) and val.strip():
                        ids[code] = val.strip()
        except Exception:
            pass
    for code in ids:
        env_val = os.environ.get(f"AIGC_WORKFLOW_ID_{code}")
        if env_val and env_val.strip():
            ids[code] = env_val.strip()
    return ids


WORKFLOW_IDS = _load_workflow_ids()
DEFAULT_WORKFLOWS = {
    "concept_generate": "WF1",
    "graphic_asset_icon": "WF2",
    "white_model_render": "WF3A",
    "image_refine_inpaint": "WF4A",
}
ENGLISH_WORKFLOWS = frozenset({"WF1", "WF1B", "WF3B"})
# These are the actual dimensions registered in the workflow, including its
# "16:10" preset, whose configured resolution is 1280 x 768.
WF1_SIZES = {"1:1": (1024, 1024), "16:10": (1280, 768), "3:4": (896, 1152), "9:16": (768, 1344)}
WF2_PROMPT = (
    "生成一张具有真实透明Alpha通道的RGBA图像。主体是{prompt}，{style}。"
    "画面只出现这一个居中主体，四周留出安全空白，轮廓不被裁切。"
    "背景以及主体之外的空白区域完全透明，保留细腻的边缘过渡。"
    "不要地面、场景、投影、色块、边框或文字，不要把棋盘格绘制到图像里。"
    "输出用于透明PNG素材，背景必须是Alpha透明，而不是白底、黑底或棋盘格图案。"
)


def _invalid(message: str) -> ApiError:
    return ApiError(422, "INVALID_PRESET_INPUT", message)


def _text(value, label):
    if not isinstance(value, str) or not value.strip():
        raise _invalid(f"请填写「{label}」。")
    return value.strip()


def _asset(inputs, names, label, required=True):
    """Accept the local asset ID or its documented form-field aliases."""
    ids = set()
    for name in names:
        for key in (name + "_asset_id", name):
            value = inputs.get(key)
            if value is None or (isinstance(value, str) and not value.strip()):
                continue
            if not isinstance(value, str):
                raise _invalid(f"「{label}」需要提供本地图片素材 ID。")
            ids.add(value.strip())
    if len(ids) > 1:
        raise _invalid(f"「{label}」包含互相冲突的素材 ID。")
    if required and not ids:
        raise _invalid(f"请上传「{label}」。")
    return next(iter(ids), None)


def _choice(value, choices, label):
    if value not in choices:
        raise _invalid(f"「{label}」支持 " + "、".join(map(str, choices)) + "。")
    return value


def _slider(value, low, high, label):
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        raise _invalid(f"「{label}」应在 {low} 至 {high} 之间。")
    try:
        number = float(value)
    except (ValueError, OverflowError):
        raise _invalid(f"「{label}」应在 {low} 至 {high} 之间。") from None
    if not math.isfinite(number) or not low <= number <= high:
        raise _invalid(f"「{label}」应在 {low} 至 {high} 之间。")
    return number


def select_workflow(template_id: str, inputs: dict) -> str:
    if template_id == "concept_generate":
        ref = _asset(inputs, ("style_image", "reference_image", "base_image"), "参考图", required=False)
        return "WF1B" if ref else "WF1"
    if template_id == "white_model_render":
        engine = _choice(inputs.get("engine", "commercial"), ("commercial", "opensource"), "渲染引擎")
        return "WF3A" if engine == "commercial" else "WF3B"
    if template_id == "image_refine_inpaint":
        mode = _choice(inputs.get("mode", "edit"), ("edit", "upscale"), "调整方式")
        return "WF4A" if mode == "edit" else "WF4B"
    if template_id == "graphic_asset_icon":
        return "WF2"
    raise _invalid("模板没有对应的内置 RunningHub 工作流。")


def preset_inputs(code: str, inputs: dict) -> dict:
    """Prepare once, at task creation. The same snapshot drives every resume."""
    if code not in WORKFLOW_IDS:
        raise _invalid("找不到指定的内置工作流。")
    if _asset(inputs, ("mask_image",), "遮罩", required=False):
        raise _invalid("此预设工作流没有遮罩输入。使用局部指令改图时，请通过文字描述修改区域。")
    result = {}
    if code != "WF4B":
        result["prompt"] = _text(inputs.get("prompt"), "画面或修改描述")
    if code == "WF1":
        ratio = _choice(inputs.get("aspect_ratio", "16:10"), tuple(WF1_SIZES), "画幅比例")
        count = inputs.get("batch_size", 1)
        if type(count) is not int or not 1 <= count <= 4:
            raise _invalid("生成张数应为 1 至 4 的整数。")
        width, height = WF1_SIZES[ratio]
        result.update(aspect_ratio=ratio, width=width, height=height, batch_size=count)
    elif code == "WF1B":
        result["style_image_asset_id"] = _asset(inputs, ("style_image", "reference_image", "base_image"), "参考图")
        result["denoise"] = _slider(inputs.get("denoise", 0.60), 0.35, 0.85, "重绘幅度")
        result["guidance"] = 3.5
    elif code == "WF2":
        _choice(inputs.get("aspect_ratio", "1:1"), ("1:1", "1:1 (Square)"), "画幅比例")
        result["aspect_ratio"] = "1:1"
        result["style"] = _text(inputs.get("style", "扁平 Icon"), "素材风格")
    elif code in ("WF3A", "WF3B"):
        result["base_image_asset_id"] = _asset(inputs, ("base_image",), "白模/线稿图")
        result["style_image_asset_id"] = _asset(inputs, ("style_image", "reference_image"), "风格参考图")
        if code == "WF3A":
            result["engine"] = "commercial"
            result["resolution"] = _choice(inputs.get("resolution", "1k"), ("1k", "2k"), "输出清晰度")
        else:
            result["engine"] = "opensource"
            result["style_weight"] = _slider(inputs.get("style_weight", 1.0), 0.3, 1.2, "风格参考强度")
    else:
        result["base_image_asset_id"] = _asset(inputs, ("base_image",), "待处理原图")
        result["mode"] = "edit" if code == "WF4A" else "upscale"
        if code == "WF4B":
            value = inputs.get("new_resolution", 2048)
            if type(value) not in (int, str) or str(value) not in ("2048", "3840"):
                raise _invalid("目标清晰度请选择 2048 或 3840。")
            result["new_resolution"] = int(value)

    # Use positive signed 32-bit values, accepted by both built-in and custom
    # nodes. Client-supplied seed/noise_seed never enters this plan.
    result["seed"] = 1 + randbelow(2**31 - 1)
    return result


def build_preset_nodes(code: str, inputs: dict, uploaded: dict[str, str], prompt: str | None = None) -> list[dict[str, str]]:
    """Form the exact string-valued overrides using a previously saved snapshot."""
    def file(name):
        filename = uploaded.get(name)
        if not isinstance(filename, str) or not filename.strip():
            raise RunningHubError("RunningHub 上传未返回工作流所需的素材文件名。")
        return filename

    seed = inputs["seed"]
    text = inputs.get("prompt")
    if code in ENGLISH_WORKFLOWS and prompt and prompt.strip():
        text = prompt
    if code == "WF1":
        nodes = [("112", "text", text), ("103", "width", inputs["width"]), ("103", "height", inputs["height"]),
                 ("103", "batch_size", inputs["batch_size"]), ("83", "noise_seed", seed)]
    elif code == "WF1B":
        nodes = [("136", "image", file("style_image")), ("112", "text", text), ("81", "denoise", inputs["denoise"]),
                 ("138", "guidance", "3.5"), ("83", "noise_seed", seed)]
    elif code == "WF2":
        description = WF2_PROMPT.format(prompt=text, style=inputs["style"])
        nodes = [("488", "text", description), ("13", "aspect_ratio", "1:1 (Square)"), ("476", "seed", seed)]
    elif code == "WF3A":
        nodes = [("12", "image", file("base_image")), ("13", "image", file("style_image")), ("17", "prompt", text),
                 ("2", "aspectRatio", "auto"), ("2", "resolution", inputs["resolution"]), ("2", "seed", seed)]
    elif code == "WF3B":
        nodes = [("111", "image", file("base_image")), ("120", "image", file("style_image")), ("99", "text", text),
                 ("109", "style_weight", inputs["style_weight"]), ("118", "seed", seed)]
    elif code == "WF4A":
        nodes = [("5", "image", file("base_image")), ("4", "prompt", text), ("10", "seed", seed)]
    elif code == "WF4B":
        nodes = [("1076", "image", file("base_image")), ("1017", "new_resolution", inputs["new_resolution"]),
                 ("1017", "seed", seed)]
    else:
        raise RunningHubError("找不到指定的内置工作流。")
    return [{"nodeId": node, "fieldName": field, "fieldValue": str(value)} for node, field, value in nodes]
