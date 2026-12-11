import pytest

from app.common import ApiError
from app.services import runninghub_presets as presets
from app.services.runninghub_client import RunningHubError


# Independent acceptance fixtures transcribed from docs/03. Exact list
# comparison detects extra control/loader nodes as well as missing overrides.
FLOW_CASES = [
    ("WF1", {"prompt": "展厅"}, [
        ("112", "text", "Design a hall"), ("103", "width", "1280"), ("103", "height", "768"),
        ("103", "batch_size", "1"), ("83", "noise_seed", "42"),
    ]),
    ("WF1B", {"prompt": "更暖", "reference_image_asset_id": "asset-ref", "guidance": 4.9,
              "batch_size": 4, "aspect_ratio": "bogus"}, [
        ("136", "image", "api/REFERENCE.png"), ("112", "text", "Design a hall"), ("81", "denoise", "0.6"),
        ("138", "guidance", "3.5"), ("83", "noise_seed", "42"),
    ]),
    ("WF2", {"prompt": "一枚星星", "style": "磨砂玻璃"}, [
        ("488", "text", "生成一张具有真实透明Alpha通道的RGBA图像。主体是一枚星星，磨砂玻璃。"
         "画面只出现这一个居中主体，四周留出安全空白，轮廓不被裁切。背景以及主体之外的空白区域完全透明，保留细腻的边缘过渡。"
         "不要地面、场景、投影、色块、边框或文字，不要把棋盘格绘制到图像里。输出用于透明PNG素材，背景必须是Alpha透明，而不是白底、黑底或棋盘格图案。"),
        ("13", "aspect_ratio", "1:1 (Square)"), ("476", "seed", "42"),
    ]),
    ("WF3A", {"base_image": "asset-white", "style_image": "asset-style", "prompt": "柔和灯光",
              "resolution": "2k", "aspectRatio": "malformed", "style_weight": 20}, [
        ("12", "image", "api/BASE.png"), ("13", "image", "api/REFERENCE.png"), ("17", "prompt", "柔和灯光"),
        ("2", "aspectRatio", "auto"), ("2", "resolution", "2k"), ("2", "seed", "42"),
    ]),
    ("WF3B", {"base_image_asset_id": "asset-white", "style_image_asset_id": "asset-style", "prompt": "展厅",
              "resolution": "unavailable", "content_weight": 1.5, "structure_weight": 2.0}, [
        ("111", "image", "api/BASE.png"), ("120", "image", "api/REFERENCE.png"), ("99", "text", "Design a hall"),
        ("109", "style_weight", "1.0"), ("118", "seed", "42"),
    ]),
    ("WF4A", {"base_image_asset_id": "asset-main", "prompt": "把地板换成木质"}, [
        ("5", "image", "api/BASE.png"), ("4", "prompt", "把地板换成木质"), ("10", "seed", "42"),
    ]),
    ("WF4B", {"base_image_asset_id": "asset-main", "new_resolution": "3840", "prompt": "隐藏字段"}, [
        ("1076", "image", "api/BASE.png"), ("1017", "new_resolution", "3840"), ("1017", "seed", "42"),
    ]),
]


@pytest.mark.parametrize(("code", "raw", "expected"), FLOW_CASES, ids=[case[0] for case in FLOW_CASES])
def test_exact_node_plan_for_each_workflow(monkeypatch, code, raw, expected):
    monkeypatch.setattr(presets, "randbelow", lambda limit: 41)
    prepared = presets.preset_inputs(code, {**raw, "seed": 9087, "noise_seed": 123, "sampler": "bogus"})
    uploaded = {"base_image": "api/BASE.png", "style_image": "api/REFERENCE.png"}
    assert presets.build_preset_nodes(code, prepared, uploaded, prompt="Design a hall") == [
        {"nodeId": node, "fieldName": field, "fieldValue": value} for node, field, value in expected
    ]
    assert prepared["seed"] == 42 and "sampler" not in prepared and "noise_seed" not in prepared


def test_workflow_ids_and_business_defaults():
    expected_codes = {"WF1", "WF1B", "WF2", "WF3A", "WF3B", "WF4A", "WF4B"}
    assert set(presets.WORKFLOW_IDS) == expected_codes
    assert all(isinstance(v, str) and v.strip() for v in presets.WORKFLOW_IDS.values())
    assert {k: presets.select_workflow(k, {}) for k in presets.DEFAULT_WORKFLOWS} == {
        "concept_generate": "WF1", "graphic_asset_icon": "WF2", "white_model_render": "WF3A", "image_refine_inpaint": "WF4A",
    }
    assert presets.select_workflow("white_model_render", {"engine": "opensource"}) == "WF3B"
    assert presets.select_workflow("image_refine_inpaint", {"mode": "upscale"}) == "WF4B"


@pytest.mark.parametrize("key", ["style_image", "base_image", "reference_image", "style_image_asset_id", "reference_image_asset_id"])
def test_concept_reference_aliases_choose_wf1b(key):
    raw = {"prompt": "春天", key: " asset-r ", "batch_size": 4, "aspect_ratio": "9:16"}
    code = presets.select_workflow("concept_generate", raw)
    result = presets.preset_inputs(code, raw)
    assert code == "WF1B" and result["style_image_asset_id"] == "asset-r"
    assert set(result) == {"prompt", "style_image_asset_id", "denoise", "guidance", "seed"}


@pytest.mark.parametrize(("ratio", "dimensions"), [
    ("1:1", (1024, 1024)), ("16:10", (1280, 768)), ("3:4", (896, 1152)), ("9:16", (768, 1344)),
])
def test_all_wf1_aspect_sizes_and_batch_are_taken_from_contract(ratio, dimensions):
    values = presets.preset_inputs("WF1", {"prompt": "p", "aspect_ratio": ratio, "batch_size": 4, "width": 5000})
    assert (values["width"], values["height"], values["batch_size"]) == (*dimensions, 4)


@pytest.mark.parametrize(("code", "raw"), [
    ("WF1", {}), ("WF1", {"prompt": "p", "aspect_ratio": "16:9"}),
    ("WF1", {"prompt": "p", "batch_size": 5}), ("WF1", {"prompt": "p", "batch_size": True}),
    ("WF1B", {"prompt": "p"}), ("WF1B", {"prompt": "p", "style_image": "r", "denoise": "NaN"}),
    ("WF1B", {"prompt": "p", "style_image": "r", "denoise": 0.34}),
    ("WF1B", {"prompt": "p", "style_image": "r", "denoise": 0.86}),
    ("WF2", {"prompt": "p", "aspect_ratio": "16:9"}), ("WF3A", {"prompt": "p", "base_image": "r"}),
    ("WF3A", {"prompt": "p", "base_image": "a", "style_image": "b", "resolution": "4k"}),
    ("WF3B", {"prompt": "p", "base_image": "a", "style_image": "b", "style_weight": 1.21}),
    ("WF3B", {"prompt": "p", "base_image": "a", "style_image": "b", "style_weight": 0.29}),
    ("WF4A", {"base_image": "id"}), ("WF4A", {"base_image": "id", "prompt": "地板", "mask_image_asset_id": "m"}),
    ("WF4B", {"base_image": "a", "new_resolution": 4096}), ("WF4B", {}),
])
def test_validation_before_resolving_remote_images(code, raw):
    with pytest.raises(ApiError) as exc:
        presets.preset_inputs(code, raw)
    assert exc.value.status_code == 422


@pytest.mark.parametrize(("template", "raw"), [
    ("white_model_render", {"engine": "wrong"}), ("image_refine_inpaint", {"mode": "inpaint"}),
    ("concept_generate", {"reference_image": "a", "style_image_asset_id": "b"}),
])
def test_ambiguous_choices_fail_without_guessing(template, raw):
    with pytest.raises(ApiError):
        presets.select_workflow(template, raw)


def test_seed_generated_once_per_new_request_and_fallback_text_is_original(monkeypatch):
    seeds = iter([0, 2**31 - 2])
    def controlled_entropy(limit):
        assert limit == 2**31 - 1
        return next(seeds)
    monkeypatch.setattr(presets, "randbelow", controlled_entropy)
    first = presets.preset_inputs("WF1", {"prompt": "星星", "noise_seed": 33})
    second = presets.preset_inputs("WF1", {"prompt": "星星", "noise_seed": 33})
    assert [first["seed"], second["seed"]] == [1, 2**31 - 1]
    before = presets.build_preset_nodes("WF1", first, {})
    after = presets.build_preset_nodes("WF1", first, {}, prompt=" ")
    assert before == after and before[0]["fieldValue"] == "星星"


@pytest.mark.parametrize(("low", "high"), [(0.35, 0.85), (0.3, 1.2)], ids=["denoise", "style_weight"])
def test_exact_slider_endpoints_accepted(low, high):
    for bound in (low, high):
        if low == 0.35:
            result = presets.preset_inputs("WF1B", {"style_image": "s", "prompt": "p", "denoise": bound})
            assert result["denoise"] == bound
        else:
            result = presets.preset_inputs("WF3B", {"base_image": "b", "style_image": "s", "prompt": "p", "style_weight": bound})
            assert result["style_weight"] == bound


def test_missing_upload_blocks_node_build_and_upscale_has_no_prompt():
    result = presets.preset_inputs("WF4B", {"base_image": "b", "prompt": "旧指令"})
    assert result["new_resolution"] == 2048 and "prompt" not in result
    with pytest.raises(RunningHubError, match="素材文件名"):
        presets.build_preset_nodes("WF4B", result, {"base_image": ""})
