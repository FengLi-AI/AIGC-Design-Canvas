"""生成带有显眼演示标记的本地图片，让设计师能够体验完整的出图流程。"""

import asyncio
import hashlib
from pathlib import Path
from typing import Callable

from PIL import Image, ImageDraw, ImageOps

STEP_SECONDS = 0.55


def _render_preview(target: Path, inputs: dict, template_id: str, source: Path | None, index: int):
    if source:
        with Image.open(source) as original:
            image = ImageOps.exif_transpose(original).convert("RGB")
            image.thumbnail((1024, 1024))
    else:
        numerator, denominator = map(int, inputs.get("aspect_ratio", "1:1").split(":"))
        scale = 768 / max(numerator, denominator)
        size = (max(1, round(numerator * scale)), max(1, round(denominator * scale)))
        image = Image.new("RGB", size, "#edf3f6")
        # Use a stable palette per prompt so different branches are visually distinguishable.
        seed = f"{template_id}|{inputs.get('prompt', '')}|{index}".encode()
        hue = hashlib.sha256(seed).digest()
        color = tuple(70 + value % 135 for value in hue[:3])
        w, h = size
        shapes = ImageDraw.Draw(image)
        shapes.rectangle((w // 8, h // 5, 5 * w // 8, 4 * h // 5), fill=color)
        shapes.ellipse((w // 2, h // 4, 7 * w // 8, 3 * h // 4), fill="#f0bc88")
    draw = ImageDraw.Draw(image)
    label = f"MOCK PREVIEW  /  {template_id}  /  {index + 1}"
    bar_height = min(image.height, 34)
    top = image.height - bar_height
    draw.rectangle((0, top, image.width, image.height), fill="#1f3446")
    draw.text((8, top + 6), label, fill="white")
    image.save(target, format="PNG")


async def render(targets: list[Path], inputs: dict, template_id: str, source: Path | None,
                 on_progress: Callable[[int], None]) -> None:
    for progress in (18, 40, 64, 85):
        await asyncio.sleep(STEP_SECONDS)
        on_progress(progress)
    # All previews are bounded to 1024px; each file write finishes before cancellation
    # can run cleanup of staged files.
    for index, target in enumerate(targets):
        _render_preview(target, inputs, template_id, source, index)
