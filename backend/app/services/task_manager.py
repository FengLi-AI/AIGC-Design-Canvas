"""SQLite-backed job execution for the local, single-worker service."""

import asyncio
from collections import defaultdict
import json
import logging
import os
from pathlib import Path
import re
import sqlite3

from PIL import Image

from ..common import ApiError, asset_dict, new_id, now, require_project
from ..template_data import LEGACY_FIELDS_BY_TEMPLATE
from . import mock_runner
from .commercial_client import CommercialClient, CommercialError, CommercialSubmissionUncertain
from .model_router import RUNNINGHUB_MODES, endpoint_for_execution, select_route
from .prompt_translation import translate_prompt
from .runninghub_presets import ENGLISH_WORKFLOWS, WORKFLOW_IDS, build_preset_nodes, preset_inputs, select_workflow
from .runninghub_client import RunningHubClient, RunningHubError, SubmissionUncertain, build_nodes

logger = logging.getLogger(__name__)
POLL_SECONDS = 2
UNCERTAIN_MESSAGE = "提交时未能确认 RunningHub 任务号。为避免重复扣费，请先到 RunningHub 核对任务记录。"
COMMERCIAL_UNCERTAIN = "商业模型的提交结果尚未确认，请先到模型服务商核对请求记录，避免重复扣费。"
IMAGE_KEYS = {"base_image", "style_image", "mask_image", "reference_image"}
COMMERCIAL_FIELDS = {"prompt", "style", "background", "strength", "mode", "batch_size", "aspect_ratio"}


def _dump(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False)


def _effective_inputs(task, inputs, binding):
    if "effective_inputs" in binding:
        return binding["effective_inputs"]
    defaults = binding.get("defaults", {})
    values = {**defaults, **inputs}
    if task["execution_mode"] == "mock":
        return values
    return {key: value for key, value in values.items()
            if value is not None and not (isinstance(value, str) and not value.strip())}


def _task_dict(row, outputs):
    task = dict(row)
    task["inputs"] = json.loads(task.pop("params_json"))
    binding = json.loads(task["binding_json"])
    task["effective_inputs"] = _effective_inputs(task, task["inputs"], binding)
    task["workflow_code"] = binding.get("workflow_code")
    task["runninghub_id"] = binding.get("runninghub_id") if task["execution_mode"] in RUNNINGHUB_MODES else None
    task["submitted_prompt"] = binding.get("submitted_prompt")
    task["cost_info"] = json.loads(task.pop("cost_info_json") or "{}")
    task["output_asset_ids"] = json.loads(task.pop("output_asset_ids_json") or "[]")
    task["output_assets"] = outputs
    for internal in ("binding_json", "phase", "provider_base_url"):
        task.pop(internal)
    return task


def read_task(conn, task_id):
    row = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
    if row is None:
        raise ApiError(404, "TASK_NOT_FOUND", "生成任务不存在。")
    outputs = conn.execute("SELECT * FROM assets WHERE source_task_id=? ORDER BY rowid", (task_id,))
    return _task_dict(row, [asset_dict(asset) for asset in outputs])


def list_project_tasks(conn, project_id):
    require_project(conn, project_id)
    outputs = defaultdict(list)
    for asset in conn.execute(
        "SELECT * FROM assets WHERE project_id=? AND source_task_id IS NOT NULL ORDER BY rowid",
        (project_id,),
    ):
        outputs[asset["source_task_id"]].append(asset_dict(asset))
    tasks = conn.execute(
        "SELECT * FROM tasks WHERE project_id=? ORDER BY created_at DESC, rowid DESC", (project_id,)
    )
    return [_task_dict(row, outputs[row["id"]]) for row in tasks]


def _asset_refs(inputs):
    refs = {}
    for key, value in inputs.items():
        if not key.endswith("_asset_id") and key not in IMAGE_KEYS:
            continue
        if isinstance(value, str):
            value = value.strip()
        if value is None or value == "":
            continue
        field = key.removesuffix("_asset_id")
        if not isinstance(value, str) or refs.get(field, value) != value:
            raise ApiError(422, "INVALID_ASSET_REFERENCE", "请为每个图片输入提供一个有效的素材 ID。")
        refs[field] = value
    return refs


def _validate_form(fields, inputs, defaults, mode, mappings):
    values = {**defaults, **inputs}
    refs = _asset_refs(inputs)
    for key, value in refs.items():
        values[key + "_asset_id"] = value
    for field in fields:
        key = field["key"]
        condition = field.get("required_if", {})
        required = field.get("required") or (condition and all(
            values.get(k) == v for k, v in condition.items()
        ))
        value = values.get(key)
        if required and (value is None or (isinstance(value, str) and not value.strip())):
            raise ApiError(422, "MISSING_TEMPLATE_INPUT", f"请填写或上传「{field['label']}」。")
        if value is not None and field["type"] == "slider":
            if type(value) not in (int, float) or not field["min"] <= value <= field["max"]:
                raise ApiError(422, "INVALID_INPUT_RANGE",
                               f"「{field['label']}」应介于 {field['min']} 与 {field['max']} 之间。")
        if value is not None and field.get("options") and value not in field["options"]:
            raise ApiError(422, "INVALID_OPTION", f"请选择有效的「{field['label']}」。")
        if value is not None and field["type"] == "textarea" and not isinstance(value, str):
            raise ApiError(422, "INVALID_TEMPLATE_INPUT", f"「{field['label']}」需要填写文字。")
    if mode == "model_api":
        if "reference_image" in refs and "style_image" in refs and refs["reference_image"] != refs["style_image"]:
            raise ApiError(422, "INVALID_ASSET_REFERENCE", "风格参考图的两个字段指定了不同素材。")
        for key, value in inputs.items():
            if value is None or (isinstance(value, str) and not value.strip()):
                continue
            if key not in COMMERCIAL_FIELDS and key.removesuffix("_asset_id") not in IMAGE_KEYS:
                raise ApiError(422, "UNSUPPORTED_MODEL_INPUT", f"商业模型渠道不支持参数 {key}。")
    if mode in RUNNINGHUB_MODES:
        for key, value in inputs.items():
            if value is None or (isinstance(value, str) and not value.strip()):
                continue
            field = key.removesuffix("_asset_id")
            if key in mappings or (field in refs and (field in mappings or field + "_asset_id" in mappings)):
                continue
            raise ApiError(422, "MISSING_FIELD_MAPPING",
                           f"请先在模板设置中为 {key} 绑定 RunningHub 节点和字段。")


def _validate_inputs(conn, project_id, inputs, parent):
    refs = _asset_refs(inputs)
    for field, asset_id in [*refs.items(), ("parent", parent)]:
        if asset_id is None:
            continue
        asset = conn.execute(
            "SELECT kind FROM assets WHERE id=? AND project_id=?", (asset_id, project_id)
        ).fetchone()
        if asset is None:
            raise ApiError(422, "INVALID_ASSET_REFERENCE", "输入素材必须属于当前项目。")
        if (field == "mask_image") != (asset["kind"] == "mask"):
            raise ApiError(422, "INVALID_ASSET_KIND", "原图与遮罩需要使用各自对应的素材类型。")
    count = inputs.get("batch_size", 1)
    if type(count) is not int or not 1 <= count <= 4:
        raise ApiError(422, "INVALID_BATCH_SIZE", "每次出图张数应为 1 至 4。")
    ratio = inputs.get("aspect_ratio", "1:1")
    if not isinstance(ratio, str) or not re.fullmatch(r"[1-9]\d{0,3}:[1-9]\d{0,3}", ratio):
        raise ApiError(422, "INVALID_ASPECT_RATIO", "图片比例请使用 16:9、3:4 等格式。")
    return parent or refs.get("base_image") or refs.get("style_image") or refs.get("reference_image")


def _compatible_form(template_id, fields):
    # Older callers can still send legacy controls. The updated form also offers
    # valid new ratios, styles and refinement modes on the same generic controls.
    choices = {field["key"]: field.get("options", []) for field in fields}
    return [
        {**field, "options": [*field["options"], *choices.get(field["key"], [])]}
        if "options" in field else field
        for field in LEGACY_FIELDS_BY_TEMPLATE[template_id]
    ]


def _direct_model_inputs(inputs, fields):
    values = dict(inputs)
    if values.get("aspect_ratio") == "1:1 (Square)":
        values["aspect_ratio"] = "1:1"
    if values.get("mode") == "upscale":
        if values.get("new_resolution") is not None:
            raise ApiError(422, "UNSUPPORTED_MODEL_INPUT",
                           "指定像素尺寸的放大需选择模板自动路由；直调模型可使用不指定尺寸的全局优化。")
        values["mode"] = "global"
    if values.get("mode") == "edit":
        # This branch means natural-language edits to the whole reference, not a
        # masked edit. Suppress the legacy 'global' upscale instruction as well.
        values["mode"] = None
    # Generic clients do not accept RH node parameters. Ignore only the
    # unchanged initial widget values sent by the UI, and flag actual overrides.
    values.pop("engine", None)
    for field in fields:
        key = field["key"]
        if key not in {"denoise", "guidance", "resolution", "style_weight", "new_resolution"} or key not in values:
            continue
        if values[key] is not None and values[key] != field.get("default"):
            raise ApiError(422, "UNSUPPORTED_MODEL_INPUT",
                           f"当前直调模型不支持「{field['label']}」，请恢复默认值或选择模板自动路由。")
        values.pop(key)
    return values


def _task_binding(template, route, inputs):
    if template["builtin_routing"] and route.mode == "runninghub_workflow":
        code = select_workflow(template["id"], inputs)
        prepared = preset_inputs(code, inputs)
        used_ids = set(_asset_refs(prepared).values())
        if any(asset_id not in used_ids for asset_id in _asset_refs(inputs).values()):
            raise ApiError(422, "UNUSED_PRESET_IMAGE", "本次工作流没有对应的图片输入，请移除多余的素材。")
        return {"workflow_code": code, "runninghub_id": WORKFLOW_IDS[code], "effective_inputs": prepared}

    schema = json.loads(template["ui_schema_json"])["fields"]
    fields = schema
    values = inputs
    if template["builtin_routing"]:
        if route.mode == "model_api":
            values = _direct_model_inputs(inputs, fields)
        elif route.mode == "mock" and inputs.get("aspect_ratio") == "1:1 (Square)":
            values = {**inputs, "aspect_ratio": "1:1"}
        fields = _compatible_form(template["id"], fields)
    defaults = {field["key"]: field["default"] for field in fields if "default" in field}
    if template["builtin_routing"] and route.mode == "model_api":
        current_keys = {field["key"] for field in schema}
        legacy_keys = {field["key"] for field in fields}
        if inputs.keys() & (current_keys - legacy_keys):
            # An updated template form can be recognized by its new controls.
            # Do not silently inject retired style, strength or background values.
            defaults = {field["key"]: field["default"] for field in schema
                        if field["key"] in COMMERCIAL_FIELDS and "default" in field}
            if template["id"] == "concept_generate" and _asset_refs(inputs):
                defaults.pop("aspect_ratio", None)
            if template["id"] == "graphic_asset_icon":
                defaults["background"] = "尝试抠图透明底"
    mappings = json.loads(template["field_mappings_json"])
    _validate_form(fields, values, defaults, route.mode, mappings)
    if route.endpoint is not None:
        merged = {**defaults, **values}
        effective = {k: v for k, v in merged.items() if v is not None and not (isinstance(v, str) and not v.strip())}
        return {"endpoint": route.endpoint, "effective_inputs": effective}
    if route.mode in RUNNINGHUB_MODES:
        defaults = {key: value for key, value in defaults.items() if key in mappings}
    if values is not inputs:
        return {"effective_inputs": {**defaults, **values}}
    return {"runninghub_id": template["runninghub_id"], "field_mappings": mappings, "defaults": defaults}


class TaskManager:
    def __init__(self, app):
        self.app = app
        self.db = app.state.db
        self.storage = Path(app.state.storage)
        self.jobs = set()
        self.slots = asyncio.Semaphore(4)
        self.lock_file = None

    async def start(self):
        # A second worker doing startup recovery while the first is submitting a
        # paid job cannot distinguish a live HTTP request from a crashed process.
        lock_file = (self.storage / ".task-worker.lock").open("a+b")
        try:
            if os.name == "nt":
                import msvcrt
                lock_file.seek(0)
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            lock_file.close()
            raise RuntimeError("此 storage 目录已由另一个后端进程使用。") from exc
        self.lock_file = lock_file
        try:
            # Schema migrations change how a running worker interprets its queue.
            # Migrate only after owning the same lock that protects paid submissions.
            self.db.initialize()
            with self.db.write() as conn:
                conn.execute(
                    """UPDATE tasks SET status='failed', phase='uncertain', error_message=?, updated_at=?
                       WHERE status IN ('queued','running') AND phase='submitting' AND remote_task_id IS NULL""",
                    (UNCERTAIN_MESSAGE, now()),
                )
                pending = conn.execute(
                    "SELECT id FROM tasks WHERE status IN ('queued','running') ORDER BY created_at, rowid"
                ).fetchall()
            # A crash immediately after asset publication can leave a temporary
            # provider receipt. Only active tasks still need their receipts.
            active_ids = {row["id"] for row in pending}
            for receipt in (self.storage / "outputs").glob("task_*.response.json"):
                if receipt.name.removesuffix(".response.json") not in active_ids:
                    receipt.unlink(missing_ok=True)
            for row in pending:
                self._schedule(row["id"])
        except BaseException:
            await self.stop()
            raise

    async def stop(self):
        jobs = list(self.jobs)
        for job in jobs:
            job.cancel()
        await asyncio.gather(*jobs, return_exceptions=True)
        if self.lock_file:
            self.lock_file.close()
            self.lock_file = None

    def submit(self, body):
        with self.db.write() as conn:
            previous = conn.execute(
                "SELECT id FROM tasks WHERE client_request_id=?", (body["client_request_id"],)
            ).fetchone()
            if previous:
                return read_task(conn, previous["id"])
            project_id = body["project_id"]
            require_project(conn, project_id)
            template = conn.execute("SELECT * FROM templates WHERE id=?", (body["template_id"],)).fetchone()
            if template is None:
                raise ApiError(404, "TEMPLATE_NOT_FOUND", "生成模板不存在。")
            inputs = body["inputs"]
            try:
                raw_inputs = _dump(inputs)
            except (ValueError, TypeError):
                raise ApiError(422, "INVALID_INPUT", "输入参数包含无效数值。") from None
            settings = self.app.state.settings.get()
            route = select_route(conn, settings, template, body.get("model_id"), bool(_asset_refs(inputs)))
            binding = _task_binding(template, route, inputs)
            parent = _validate_inputs(conn, project_id, binding.get("effective_inputs", inputs), body["parent_asset_id"])
            provider_url = route.endpoint["base_url"] if route.endpoint else settings["base_url"]
            task_id, stamp = new_id("task"), now()
            conn.execute(
                """INSERT INTO tasks
                   (id, client_request_id, project_id, template_id, source_node_id, parent_asset_id,
                    params_json, status, progress, output_asset_ids_json, cost_info_json, execution_mode,
                    binding_json, provider_base_url, model_id, phase, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, '[]', '{}', ?, ?, ?, ?, 'queued', ?, ?)""",
                (task_id, body["client_request_id"], project_id, template["id"], body["source_node_id"],
                 parent, raw_inputs, route.mode, _dump(binding), provider_url, route.model_id, stamp, stamp),
            )
            result = read_task(conn, task_id)
        self._schedule(task_id)
        return result

    def _schedule(self, task_id):
        job = asyncio.create_task(self._run(task_id), name=task_id)
        self.jobs.add(job)
        job.add_done_callback(self.jobs.discard)

    def _update(self, task_id, **fields):
        # Column names come only from this module. All data travels as SQL parameters.
        fields["updated_at"] = now()
        columns = ", ".join(f"{key}=?" for key in fields)
        with self.db.write() as conn:
            conn.execute(f"UPDATE tasks SET {columns} WHERE id=?", (*fields.values(), task_id))

    def _input_paths(self, task, inputs):
        with self.db.read() as conn:
            paths = {}
            for field, asset_id in _asset_refs(inputs).items():
                row = conn.execute(
                    "SELECT file_path FROM assets WHERE id=? AND project_id=?", (asset_id, task["project_id"])
                ).fetchone()
                if row is None:
                    raise ValueError("missing asset")
                paths[field] = self.storage / row["file_path"]
            return paths

    async def _run(self, task_id):
        async with self.slots:
            try:
                with self.db.read() as conn:
                    task = conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
                if task is None or task["status"] in ("succeeded", "failed"):
                    return
                # If the process died between renaming output files and SQLite commit,
                # these files have no asset records. Rebuild them for this task only.
                self._remove_outputs(task_id, keep_receipt=task["execution_mode"] == "model_api")
                inputs = _effective_inputs(task, json.loads(task["params_json"]), json.loads(task["binding_json"]))
                self._update(task_id, status="running")
                if task["execution_mode"] == "mock":
                    targets = self._targets(task_id, inputs.get("batch_size", 1))
                    paths = self._input_paths(task, inputs)
                    await mock_runner.render(
                        targets, inputs, task["template_id"], paths.get("base_image"),
                        lambda p: self._update(task_id, progress=p),
                    )
                elif task["execution_mode"] == "model_api":
                    targets = await self._run_commercial(task, inputs)
                else:
                    targets = await self._run_live(task, inputs)
                self._publish(task, targets)
            except SubmissionUncertain:
                self._update(task_id, status="failed", phase="uncertain", error_message=UNCERTAIN_MESSAGE)
            except CommercialSubmissionUncertain:
                self._update(task_id, status="failed", phase="uncertain", error_message=COMMERCIAL_UNCERTAIN)
            except (ApiError, CommercialError, RunningHubError) as exc:
                self._update(task_id, status="failed", phase="failed", error_message=str(exc))
            except (OSError, ValueError, Image.DecompressionBombError, sqlite3.Error):
                logger.exception("任务 %s 本地处理失败", task_id)
                self._update(task_id, status="failed", phase="failed",
                             error_message="本地图片处理或保存失败，请检查图片和存储空间。")
            except Exception:
                logger.exception("任务 %s 执行失败", task_id)
                self._update(task_id, status="failed", phase="failed", error_message="任务处理失败，请检查后端日志。")
            finally:
                with self.db.read() as conn:
                    row = conn.execute("SELECT status FROM tasks WHERE id=?", (task_id,)).fetchone()
                if row and row["status"] == "succeeded":
                    self._receipt(task_id).unlink(missing_ok=True)
                else:
                    active = row is not None and row["status"] in ("queued", "running")
                    self._remove_outputs(task_id, keep_receipt=active)

    def _targets(self, task_id, count):
        return [self.storage / "outputs" / f"{task_id}.{n}.part" for n in range(count)]

    def _receipt(self, task_id):
        return self.storage / "outputs" / f"{task_id}.response.json"

    def _remove_outputs(self, task_id, keep_receipt=False):
        receipt = self._receipt(task_id)
        for path in receipt.parent.glob(f"{task_id}.*"):
            if not (keep_receipt and path == receipt):
                path.unlink(missing_ok=True)

    async def _run_commercial(self, task, inputs):
        task_id = task["id"]
        snapshot = json.loads(task["binding_json"])["endpoint"]
        receipt = self._receipt(task_id)
        if receipt.exists():
            # The response is already local. Saving it needs neither the channel
            # credential nor another paid request (even if the channel was deleted).
            with receipt.open(encoding="utf-8") as stream:
                sources = json.load(stream)
        else:
            if task["phase"] == "commercial_submitting":
                raise CommercialSubmissionUncertain(COMMERCIAL_UNCERTAIN)
            with self.db.read() as conn:
                endpoint = endpoint_for_execution(conn, snapshot)
            references = self._input_paths(task, inputs)
            # The frontend calls this slot style_image; accept reference_image as
            # an API alias while keeping the submitted key in task history.
            reference = references.pop("reference_image", None)
            if reference is not None:
                references["style_image"] = reference
            async with CommercialClient(endpoint) as provider:
                self._update(task_id, phase="commercial_submitting", progress=10)
                sources = await provider.generate(inputs, references)
                # Keep the submit marker until the SQLite publish commits. A crash
                # before this atomic rename leaves the result unknown, never retried.
                temporary = receipt.with_suffix(".tmp")
                with temporary.open("w", encoding="utf-8") as stream:
                    json.dump(sources, stream, ensure_ascii=False)
                    stream.flush()
                    os.fsync(stream.fileno())
                temporary.replace(receipt)
        if not isinstance(sources, list) or not sources:
            raise CommercialError("模型未返回可保存的图片。")
        self._update(task_id, progress=96)
        targets = self._targets(task_id, len(sources))
        async with CommercialClient({**snapshot, "api_key": ""}) as reader:
            for source, target in zip(sources, targets):
                await reader.save_image(source, target)
        return targets

    async def _run_live(self, task, inputs):
        settings = self.app.state.settings.get()
        if not settings["api_key"] or settings["base_url"] != task["provider_base_url"]:
            raise RunningHubError("请检查任务使用的 RunningHub 站点和 API Key。")
        task_id = task["id"]
        async with RunningHubClient(task["provider_base_url"], settings["api_key"]) as provider:
            remote_id = task["remote_task_id"]
            if not remote_id:
                binding = json.loads(task["binding_json"])
                uploaded_paths, uploaded = {}, {}
                for field, path in self._input_paths(task, inputs).items():
                    if path not in uploaded_paths:
                        uploaded_paths[path] = await provider.upload(path)
                    uploaded[field] = uploaded_paths[path]
                code = binding.get("workflow_code")
                if code:
                    translated = await translate_prompt(inputs["prompt"]) if code in ENGLISH_WORKFLOWS else None
                    nodes = build_preset_nodes(code, inputs, uploaded, prompt=translated)
                    binding["submitted_prompt"] = next(
                        (node["fieldValue"] for node in nodes if node["fieldName"] in ("text", "prompt")), None
                    )
                else:
                    resolved = dict(inputs)
                    for field, filename in uploaded.items():
                        resolved[field] = resolved[field + "_asset_id"] = filename
                    nodes = build_nodes(binding["field_mappings"], resolved)
                self._update(task_id, phase="submitting", progress=5, binding_json=_dump(binding))
                remote_id = await provider.submit(task["execution_mode"], binding["runninghub_id"], nodes)
                # No await between receiving the remote id and persisting it.
                self._update(task_id, remote_task_id=remote_id, phase="polling", progress=10)
            result = await self._poll(provider, task_id, remote_id)
            self._update(task_id, status="running", phase="downloading", progress=96,
                         cost_info_json=_dump(result.get("cost_info") or {}))
            urls = result.get("urls")
            if not urls:
                raise RunningHubError("RunningHub 已完成任务，但未返回可保存的图片。")
            targets = self._targets(task_id, len(urls))
            for url, target in zip(urls, targets):
                await provider.download(url, target)
            return targets

    async def _poll(self, provider, task_id, remote_id):
        failures = 0
        previous = None
        while True:
            try:
                result = await provider.query(remote_id)
            except RunningHubError:
                failures += 1
                if failures >= 4:
                    raise
                await asyncio.sleep(POLL_SECONDS * failures)
                continue
            failures = 0
            if result["status"] == "failed":
                raise RunningHubError(result.get("error_message") or "RunningHub 任务执行失败。")
            if result["status"] == "succeeded":
                return result
            progress = result.get("progress")
            status = result["status"]
            if status not in ("queued", "running"):
                raise RunningHubError("RunningHub 返回了无法识别的任务状态。")
            current = (status, progress)
            if current != previous:
                updates = {"status": status}
                if isinstance(progress, (int, float)):
                    updates["progress"] = max(10, min(95, int(progress)))
                self._update(task_id, **updates)
                previous = current
            await asyncio.sleep(POLL_SECONDS)

    def _publish(self, task, targets):
        # Validate every staged file before any output becomes visible through the API.
        assets = []
        for target in targets:
            with Image.open(target) as image:
                width, height = image.size
                mime = Image.MIME.get(image.format, "")
                if not mime.startswith("image/"):
                    raise ValueError("unsupported output format")
                extension = {"JPEG": "jpg", "TIFF": "tif"}.get(image.format, image.format.lower())
                image.verify()
            # verify() only checks metadata for some formats; force pixel decoding too.
            with Image.open(target) as image:
                image.load()
            path = target.with_suffix("." + extension)
            assets.append((new_id("asset"), path, width, height, mime))
        with self.db.write() as conn:
            stamp = now()
            for target, (asset_id, path, width, height, mime) in zip(targets, assets):
                target.replace(path)
                conn.execute(
                    """INSERT INTO assets
                       (id, project_id, kind, file_path, width, height, mime_type, source_task_id,
                        parent_asset_id, is_adopted, created_at) VALUES (?, ?, 'output', ?, ?, ?, ?, ?, ?, 0, ?)""",
                    (asset_id, task["project_id"], str(path.relative_to(self.storage)), width, height, mime,
                     task["id"], task["parent_asset_id"], stamp),
                )
            ids = [asset[0] for asset in assets]
            conn.execute(
                "UPDATE projects SET cover_asset_id=COALESCE(cover_asset_id,?), updated_at=? WHERE id=?",
                (ids[0], stamp, task["project_id"]),
            )
            conn.execute(
                """UPDATE tasks SET status='succeeded', phase='done', progress=100,
                   output_asset_ids_json=?, error_message=NULL, updated_at=? WHERE id=?""",
                (_dump(ids), stamp, task["id"]),
            )
