# AIGC 图像生产平台后端

在 macOS 上双击项目目录中的 `启动-AIGC-Design-Canvas.command`。首次启动需要 Python 3.10+ 和网络来安装依赖。启动窗口按 Ctrl+C 可以停止服务。

当前只有后端时，浏览器会打开 `http://127.0.0.1:8000/docs`，可逐个展开接口、查看字段并发起请求。Gemini 的前端接入后，启动脚本会优先打开已构建的页面；仅有 Vite 源码时会一起启动开发服务器。

## 亲手跑通第一张演示图

默认使用本地 Mock。以下操作均可在接口页点击 **Try it out** 和 **Execute** 完成。

1. 用 `POST /api/v1/projects` 创建项目，例如提交 `{"name":"我的展厅"}`，复制响应里的 `data.id`。
2. 用 `POST /api/v1/tasks` 提交下面的请求，将 `project_id` 替换为刚复制的值。每次新的生成操作用一个新的 `client_request_id`，网络中断后重试同一次操作时复用原值。
3. 用 `GET /api/v1/tasks/{task_id}` 查询返回的任务 ID。约 2～3 秒后看到 `succeeded`，把 `data.output_assets[0].url` 拼到 `http://127.0.0.1:8000` 后打开即可看图。再次提交同一请求号会返回同一个任务。

```json
{
  "client_request_id": "demo-first-image",
  "project_id": "替换为项目 ID",
  "template_id": "concept_generate",
  "inputs": {"prompt": "自然光下的极简展厅", "aspect_ratio": "16:10", "batch_size": 2}
}
```

带图模板先通过 `POST /api/v1/assets/upload` 上传素材，将返回的 ID 填入模板指定的 `base_image_asset_id` 或 `style_image_asset_id`。本地演示图带有 MOCK PREVIEW 标记。

## 前后端联调

默认 API 地址为 `http://127.0.0.1:8000/api/v1`。Vite 使用 `localhost:5173` 或 `127.0.0.1:5173` 均可跨域访问。OpenAPI 契约可从 `/openapi.json` 获取。列表接口的 `data` 是数组，素材文件接口直接返回图片字节。

- `GET /templates` 按 PRD 顺序返回四个模板。`ui_schema.fields[].key` 对应任务 `inputs`，包含控件类型、中文标签、选项、默认值和必填条件。
- `POST /tasks` 先返回已入库的任务。前端可以每两秒查询任务，刷新时通过 `GET /projects/{project_id}/tasks` 恢复。`execution_mode` 是该任务实际使用的模式，`inputs` 是提交原值，`effective_inputs` 包含当次实际采用的默认值。SQLite 保留节点绑定快照、父素材和远端任务号。
- `PUT /projects/{project_id}/canvas` 带上上次读取的 `expected_revision`。遇到 HTTP 409 时应重新取得画布并处理冲突。已有节点或连线时清空整幅画布也会返回 409。
- 原图、遮罩和成图分别保存在项目根目录的 `storage/uploads/`、`storage/masks/` 和 `storage/outputs/`。任务、项目、素材信息和模板映射保存在 `storage/app.db`，RunningHub 的站点、全局 Mock 开关和 RunningHub 密钥保存在 `storage/config.json`。商业渠道及其各自的密钥保存在 SQLite 的 `model_endpoints` 表中。`AIGC_STORAGE_DIR` 可以指定独立的存储目录。一份目录同时由一个后端进程使用。

## 用四个模板调用七个 RunningHub 工作流

打开设置页，保存有工作流访问权限的 RunningHub API Key，关闭全局 Mock，在生成面板使用模板默认路由。首次试跑可选「概念灵感生成」，只填一句中文描述，生成张数选 1。任务详情中的 `execution_mode` 应为 `runninghub_workflow`，`workflow_code` 应为 `WF1`；`runninghub_id` 是工作流 ID，`remote_task_id` 是这一次运行的远端任务号。

| 前台模板 | 输入与路由 |
| --- | --- |
| 概念灵感 | 只填描述走 WF1，支持四档画幅和 1～4 张。添加参考图走 WF1B，可调重绘幅度 0.35～0.85。 |
| 平面素材与 Icon | WF2 将主体描述与所选风格拼入固定透明 PNG 提示词。已登记的画幅选项是 `1:1 (Square)`。 |
| 白模转效果图 | 上传白模与风格参考图，填写设计要求。`engine=commercial` 走 RunningHub 内的 WF3A，可选 1K、2K；`engine=opensource` 走 WF3B，可调风格参考强度。 |
| 效果图优化与局部调整 | `mode=edit` 走 WF4A，用文字指定原图中要修改的区域。`mode=upscale` 走 WF4B，选择 2048 或 3840。WF4A 的输入为原图与文字指令，涂抹遮罩属于其他支持遮罩的绑定方式。 |

WF1 的画幅对应工作流登记的实际像素。`16:10` → 1280×768，`1:1` → 1024×1024，`3:4` → 896×1152，`9:16` → 768×1344。每个新任务生成一个随机正整数种子。任务详情的 `inputs` 保留原始提交，`effective_inputs` 可查实际种子和分支参数，`submitted_prompt` 可查发给工作流的最终提示词。用同一 `client_request_id` 重试会得到原任务。可在本地 `storage/workflow_ids.json`（或环境变量 `AIGC_WORKFLOW_ID_WF1` 等）配置私有工作流 ID。

**可选的中译英**仅用于 WF1、WF1B、WF3B。需要自动翻译时，在启动后端的环境中设置以下变量，然后启动服务。翻译渠道应提供兼容 OpenAI 的 Chat Completions 文字接口。

| 环境变量 | 作用 |
| --- | --- |
| `AIGC_TRANSLATION_BASE_URL` | 翻译服务的 API 根地址，如本地服务 `http://127.0.0.1:1234/v1` |
| `AIGC_TRANSLATION_MODEL` | 服务商提供的文字模型名 |
| `AIGC_TRANSLATION_API_KEY` | 翻译渠道的专用密钥，本地免鉴权服务可留空 |

未配置翻译或服务超时、出错时，继续使用原提示词。英文输入直接使用原文。WF3A 接收中文，由其工作流内部的翻译节点处理。

**自定义绑定**继续使用 `PUT /api/v1/templates/{template_id}/binding`。已有的自定义 RunningHub 或商业模型绑定在升级时保留。`GET /api/v1/templates` 返回的 `builtin_routing` 表示是否使用预设，`workflow_ids` 列出该预设的全部分支。要恢复某个模板的预设，提交 `runninghub_workflow`、该模板的主工作流 ID（WF1、WF2、WF3A 或 WF4A）及空的 `field_mappings`。

## 通过商业模型生成图片（v1.1）

在前端设置页填写渠道地址、密钥和上游模型名。也可以用 `PUT /api/v1/models/{model_id}` 新建或编辑渠道，再用 `GET /api/v1/models` 查看脱敏配置。四个内置渠道初始均未配置，自定义渠道可在解除模板绑定、结束生成任务后删除。

| 渠道协议 | 如何传入参考图 | 上游生图入口 |
| --- | --- | --- |
| `openai_images` | 无图时发送生成请求，有图时以 multipart 上传原图或参考图 | `images/generations`、`images/edits` |
| `openai_chat_image` | 将文字与图片数据 URL 放入同一条多模态消息 | `chat/completions` |
| `gemini_native` | 将文字与图片字节放入请求的 `parts` | `models/{model_name}:generateContent` |

渠道地址填到 API 版本层，例如 OpenAI 兼容中转站的 `https://你的站点/v1`。Nano Banana 与 FLUX 的中转地址由你填写。请用渠道服务商实际提供的模型名。更换站点时需一并填写对应密钥；同一站点内修改展示名称等设置可省略密钥。

**测试连接**（`POST /api/v1/models/{model_id}/test`）只读取模型信息。若中转站未开放模型信息接口，这一步可能失败；实际生图、出图质量和计费需要单独验证。

**选择渠道**时，全局 Mock 优先。关闭 Mock 后，任务请求的 `model_id` 优先于模板绑定。也可以对模板保存 `{"execution_mode":"model_api","model_id":"gpt_image"}`，前端原有的 `runninghub_id` 写法同样有效。商业渠道使用自己的密钥，可独立于 RunningHub 使用。渠道的 `enabled` 控制自由生成列表，隐藏渠道后，已有模板绑定仍可使用它。

**带参考图生成**时，先上传素材，再把素材 ID 传入 `inputs.style_image_asset_id` 或 `inputs.base_image_asset_id`。关闭了参考图能力的渠道会在生成前提示。生成结果通过任务的 `output_assets[].url` 读取；上游返回临时 URL 或 base64 均转存为本地图片。发生断线时，前端应继续用原 `client_request_id` 查询或重试，避免将同一次操作提交为新的付费任务。

Seedream 3.0 文生图预设只接受单张文生图请求。需要局部遮罩编辑时，选择支持遮罩的 Images 渠道。Gemini 原生渠道会在一次请求中说明期望张数，最终保存模型实际返回的所有成图。[火山引擎图像生成文档](https://docs.volcengine.com/docs/lake-ai-service/image-generation-seed-ream-series-models?lang=zh) · [Gemini 图像生成文档](https://ai.google.dev/gemini-api/docs/image-generation)

## 本地开发和测试

在 `backend/` 目录运行以下命令。首次使用时先用 Python 3.10 或以上版本执行 `python3 -m venv .venv`；启动脚本已创建环境时可直接使用它。

```sh
.venv/bin/python -m pip install -r requirements-dev.txt
.venv/bin/python -m pytest -q
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

自动化测试使用各自独立的临时数据库和素材目录。RunningHub 部分通过模拟 HTTP 响应验证请求参数、状态转换、异常处理与多图转存。以账号实际扣费、节点映射生效和生成质量为目标的验证需用真实工作流完成。
