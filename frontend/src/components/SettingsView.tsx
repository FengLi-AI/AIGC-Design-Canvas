import React, { useState } from 'react';
import { Check, LinkSimple, Cube, Sparkle, Shapes, PaintBrush, Cpu, PlugsConnected } from '@phosphor-icons/react';
import type { ExecutionMode, ModelEndpoint, ModelProviderType, NodeFieldMapping, SettingsInfo, Template } from '../types';
import { api } from '../api';

interface Props {
  settings: SettingsInfo;
  templates: Template[];
  models: ModelEndpoint[];
  modelsBackendReady: boolean;
  initialTab?: 'models' | 'runninghub';
  onSettingsUpdated: (s: SettingsInfo) => void;
  onTemplateUpdated: (t: Template) => void;
  onModelsUpdated: (m: ModelEndpoint[]) => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

const tplIcons: Record<string, React.ReactNode> = {
  white_model_render: <Cube size={18} weight="regular" />,
  concept_generate: <Sparkle size={18} weight="regular" />,
  graphic_asset_icon: <Shapes size={18} weight="regular" />,
  image_refine_inpaint: <PaintBrush size={18} weight="regular" />,
};

export const SettingsView: React.FC<Props> = ({
  settings,
  templates,
  models,
  modelsBackendReady,
  initialTab = 'models',
  onSettingsUpdated,
  onTemplateUpdated,
  onModelsUpdated,
  onToast,
}) => {
  const [tab, setTab] = useState<'models' | 'runninghub'>(initialTab);
  const [baseUrl, setBaseUrl] = useState(settings.base_url);
  const [apiKey, setApiKey] = useState('');
  const [testingRh, setTestingRh] = useState(false);
  const [testingModelId, setTestingModelId] = useState<string | null>(null);

  const [modelDrafts, setModelDrafts] = useState<
    Record<string, { name: string; provider_type: ModelProviderType; base_url: string; api_key: string; model_name: string; supports_reference_image: boolean; enabled: boolean }>
  >(() => {
    const map: Record<string, any> = {};
    for (const m of models) {
      map[m.id] = {
        name: m.name,
        provider_type: m.provider_type,
        base_url: m.base_url,
        api_key: '',
        model_name: m.model_name,
        supports_reference_image: m.supports_reference_image,
        enabled: m.enabled,
      };
    }
    return map;
  });

  const [bindings, setBindings] = useState<
    Record<string, { mode: ExecutionMode; id: string; fields: Record<string, NodeFieldMapping> }>
  >(() => {
    const init: Record<string, any> = {};
    for (const t of templates) {
      init[t.id] = {
        mode: t.execution_mode,
        id: t.runninghub_id || '',
        fields: { ...(t.field_mappings || {}) },
      };
    }
    return init;
  });

  const handleToggleMock = async () => {
    try {
      const updated = await api.updateSettings({ mock_mode: !settings.mock_mode });
      onSettingsUpdated(updated);
      onToast(updated.mock_mode ? '已切换为本机演示模式（Mock）' : '已切换为真实算力路由模式');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleSaveGlobal = async () => {
    try {
      const payload: any = { base_url: baseUrl };
      if (apiKey.trim()) payload.api_key = apiKey.trim();
      const updated = await api.updateSettings(payload);
      setApiKey('');
      onSettingsUpdated(updated);
      onToast('RunningHub 全局配置已保存');
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  const handleTestRh = async () => {
    setTestingRh(true);
    try {
      await api.testRunningHub();
      onToast('RunningHub 连通成功，账户正常');
    } catch (err: any) {
      onToast(err.message || '连通失败，请检查 API Key 与站点', 'error');
    } finally {
      setTestingRh(false);
    }
  };

  const handleSaveModel = async (modelId: string) => {
    if (!modelsBackendReady) {
      onToast('后端模型路由器尚未升级到 v1.1，请先让 Codex 完成模型路由接口开发', 'error');
      return;
    }
    const d = modelDrafts[modelId];
    if (!d) return;
    try {
      const payload: any = {
        name: d.name.trim(),
        provider_type: d.provider_type,
        base_url: d.base_url.trim(),
        model_name: d.model_name.trim(),
        supports_reference_image: d.supports_reference_image,
        enabled: d.enabled,
      };
      if (d.api_key.trim()) payload.api_key = d.api_key.trim();
      const saved = await api.saveModel(modelId, payload);
      setModelDrafts((prev) => ({ ...prev, [modelId]: { ...prev[modelId], api_key: '' } }));
      onModelsUpdated(models.map((m) => (m.id === modelId ? saved : m)));
      onToast(`模型「${saved.name}」配置已保存`);
    } catch (err: any) {
      onToast(err.message || '保存模型配置失败', 'error');
    }
  };

  const handleTestModel = async (modelId: string) => {
    if (!modelsBackendReady) {
      onToast('请先让 Codex 完成 v1.1 模型路由后端升级', 'error');
      return;
    }
    setTestingModelId(modelId);
    try {
      await api.testModel(modelId);
      onToast('模型 API 连通成功！');
    } catch (err: any) {
      onToast(err.message || '模型连通失败，请检查地址与 Key', 'error');
    } finally {
      setTestingModelId(null);
    }
  };

  const handleSaveBinding = async (tplId: string) => {
    const b = bindings[tplId];
    if (!b) return;
    const cleanFields: Record<string, NodeFieldMapping> = {};
    Object.entries(b.fields).forEach(([k, v]) => {
      if (v?.nodeId?.trim() && v?.fieldName?.trim()) {
        cleanFields[k] = { nodeId: v.nodeId.trim(), fieldName: v.fieldName.trim() };
      }
    });
    try {
      const updated = await api.bindTemplate(tplId, {
        execution_mode: b.mode,
        runninghub_id: b.id.trim() || null,
        field_mappings: b.mode === 'model_api' ? {} : cleanFields,
      });
      onTemplateUpdated(updated);
      onToast(`「${updated.name}」场景路由已保存`);
    } catch (err: any) {
      onToast(err.message, 'error');
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-10 py-9 bg-white dark:bg-[#121214] transition-colors">
      <div className="max-w-[900px] mx-auto space-y-7 pb-20">
        {/* Header + Global Mock Switch */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-[#141414] dark:text-[#F4F4F5]">模型路由器与算力配置</h2>
            <p className="text-xs text-[#8A8A8E] mt-1">
              自由生成区可直调商业/开源模型（Nano Banana、Seedream、GPT-Image、FLUX）；预设模板可按场景路由至 RunningHub 或商业模型。
            </p>
          </div>
          <button onClick={handleToggleMock} className="flex items-center gap-2.5 bg-[#F6F6F7] dark:bg-[#222226] px-3.5 py-2 rounded-full">
            <span className={`text-xs font-medium ${settings.mock_mode ? 'text-[#525252] dark:text-[#A1A1AA]' : 'text-[#175ED9] dark:text-[#60A5FA]'}`}>
              {settings.mock_mode ? '全局演示模式 (Mock)' : '真实算力路由已开启'}
            </span>
            <div className={`w-9 h-5 rounded-full p-0.5 transition-colors ${!settings.mock_mode ? 'bg-[#217EE8]' : 'bg-[#D4D4D8] dark:bg-[#3F3F46]'}`}>
              <div className={`w-4 h-4 rounded-full bg-white shadow transition-transform ${!settings.mock_mode ? 'translate-x-4' : ''}`} />
            </div>
          </button>
        </div>

        {/* Clean 2-Tab Switcher */}
        <div className="inline-flex items-center gap-1 bg-[#F6F6F7] dark:bg-[#222226] p-1 rounded-full">
          <button
            onClick={() => setTab('models')}
            className={`px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
              tab === 'models' ? 'bg-white dark:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] shadow-card' : 'text-[#71717A] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white'
            }`}
          >
            <Cpu size={14} weight={tab === 'models' ? 'fill' : 'regular'} /> 商业 / 开源模型 API
          </button>
          <button
            onClick={() => setTab('runninghub')}
            className={`px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition ${
              tab === 'runninghub' ? 'bg-white dark:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] shadow-card' : 'text-[#71717A] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white'
            }`}
          >
            <PlugsConnected size={14} weight={tab === 'runninghub' ? 'fill' : 'regular'} /> RunningHub 与四大场景路由
          </button>
        </div>

        {/* TAB 1: Commercial / Open-Source Model APIs */}
        {tab === 'models' && (
          <div className="space-y-4">
            {!modelsBackendReady && (
              <div className="rounded-2xl bg-[#EFF6FF] px-4 py-3 text-xs text-[#175ED9] leading-relaxed">
                前端模型路由器界面已就绪。当前后端尚未接入 v1.1 商业模型路由接口（`/api/v1/models`），待 Codex 完成后端 v1.1 升级并重启服务后，填入 Nano Banana / Seedream 等 API Key 即可直接实测出图。
              </div>
            )}

            {models.map((m) => {
              const d = modelDrafts[m.id] || {
                name: m.name,
                provider_type: m.provider_type,
                base_url: m.base_url,
                api_key: '',
                model_name: m.model_name,
                supports_reference_image: m.supports_reference_image,
                enabled: m.enabled,
              };
              return (
                <section key={m.id} className="bg-white dark:bg-[#1A1A1E] rounded-2xl shadow-card hairline p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-[#141414] dark:text-[#F4F4F5] flex items-center gap-2">
                        <span>{m.name}</span>
                        <span className="text-[11px] font-mono text-[#A1A1AA]">({m.id})</span>
                      </div>
                      <div className="text-xs text-[#8A8A8E] mt-0.5">
                        {m.is_configured ? `已配置密钥：${m.api_key}` : '尚未填写 API Key，填好后即可在画布自由切换调用'}
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-[#525252] dark:text-[#A1A1AA] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={d.enabled}
                        onChange={(e) => setModelDrafts((prev) => ({ ...prev, [m.id]: { ...d, enabled: e.target.checked } }))}
                        className="accent-[#217EE8]"
                      />
                      在画布中启用
                    </label>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A1A1AA]">接口协议</label>
                      <select
                        value={d.provider_type}
                        onChange={(e) => setModelDrafts((prev) => ({ ...prev, [m.id]: { ...d, provider_type: e.target.value as ModelProviderType } }))}
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                      >
                        <option value="openai_chat_image">OpenAI 兼容 Chat 生图（适配 Nano Banana 等中转站）</option>
                        <option value="openai_images">OpenAI 兼容 Images 接口（GPT-Image / Seedream / FLUX）</option>
                        <option value="gemini_native">Gemini 原生 generateContent 协议</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A1A1AA]">上游模型名 (model_name)</label>
                      <input
                        type="text"
                        value={d.model_name}
                        onChange={(e) => setModelDrafts((prev) => ({ ...prev, [m.id]: { ...d, model_name: e.target.value } }))}
                        placeholder="如 gemini-2.5-flash-image-preview / gpt-image-1"
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A1A1AA]">API Base URL</label>
                      <input
                        type="text"
                        value={d.base_url}
                        onChange={(e) => setModelDrafts((prev) => ({ ...prev, [m.id]: { ...d, base_url: e.target.value } }))}
                        placeholder="如 https://api.example.com/v1"
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-[#71717A] dark:text-[#A1A1AA]">API Key</label>
                      <input
                        type="password"
                        value={d.api_key}
                        onChange={(e) => setModelDrafts((prev) => ({ ...prev, [m.id]: { ...d, api_key: e.target.value } }))}
                        placeholder="粘贴 API Key（留空保持不变）"
                        className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => handleTestModel(m.id)}
                      disabled={testingModelId === m.id}
                      className="px-3.5 py-1.5 rounded-full text-xs font-medium hairline bg-white dark:bg-[#222226] hover:bg-[#F6F6F7] dark:hover:bg-[#2A2A30] text-[#141414] dark:text-[#F4F4F5] flex items-center gap-1.5"
                    >
                      <LinkSimple size={13} /> {testingModelId === m.id ? '检测中...' : '测试连通'}
                    </button>
                    <button onClick={() => handleSaveModel(m.id)} className="btn-cobalt px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5">
                      <Check size={13} weight="bold" /> 保存模型
                    </button>
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {/* TAB 2: RunningHub & 4-Scenario Router */}
        {tab === 'runninghub' && (
          <div className="space-y-6">
            <section className="bg-white dark:bg-[#1A1A1E] rounded-2xl shadow-card p-6 space-y-5 hairline">
              <div>
                <h3 className="text-[15px] font-medium text-[#141414] dark:text-[#F4F4F5]">RunningHub ComfyUI 账号</h3>
                <p className="text-xs text-[#8A8A8E] mt-0.5">用于承接需要锁白模结构、ControlNet、挂品牌 LoRA 与自动抠图的专业工作流。</p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#525252] dark:text-[#A1A1AA]">RunningHub 官方站点</label>
                  <select
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                  >
                    <option value="https://www.runninghub.cn">国内站 · https://www.runninghub.cn</option>
                    <option value="https://www.runninghub.ai">国际站 · https://www.runninghub.ai</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-[#525252] dark:text-[#A1A1AA]">API Key</label>
                    <span className="text-[11px] text-[#A1A1AA]">{settings.api_key ? `已保存：${settings.api_key}` : '尚未配置'}</span>
                  </div>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="粘贴 RunningHub API Key（留空保持不变）"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2.5">
                <button onClick={handleTestRh} disabled={testingRh} className="px-4 py-2 rounded-full text-xs font-medium hairline bg-white dark:bg-[#222226] hover:bg-[#F6F6F7] dark:hover:bg-[#2A2A30] text-[#141414] dark:text-[#F4F4F5] flex items-center gap-1.5">
                  <LinkSimple size={14} /> {testingRh ? '检测中...' : '测试连通性'}
                </button>
                <button onClick={handleSaveGlobal} className="btn-cobalt px-5 py-2 rounded-full text-xs font-medium flex items-center gap-1.5">
                  <Check size={14} weight="bold" /> 保存配置
                </button>
              </div>
            </section>

            <div className="space-y-4">
              <h3 className="text-[15px] font-medium text-[#141414] dark:text-[#F4F4F5]">四大业务场景引擎路由</h3>
              {templates.map((tpl) => {
                const b = bindings[tpl.id] || { mode: tpl.execution_mode, id: tpl.runninghub_id || '', fields: {} };
                return (
                  <section key={tpl.id} className="bg-white dark:bg-[#1A1A1E] rounded-2xl shadow-card hairline p-5 space-y-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-[#F6F6F7] dark:bg-[#242428] text-[#141414] dark:text-[#F4F4F5] flex items-center justify-center">
                          {tplIcons[tpl.id]}
                        </div>
                        <div>
                          <div className="text-sm font-medium text-[#141414] dark:text-[#F4F4F5]">
                            {tpl.name} <span className="text-xs font-mono font-normal text-[#A1A1AA]">({tpl.id})</span>
                          </div>
                          <div className="text-xs text-[#8A8A8E]">{tpl.description}</div>
                        </div>
                      </div>
                      <span className={`text-[11px] font-medium px-2.5 py-1 rounded-full ${tpl.is_bound && tpl.execution_mode !== 'mock' ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA]' : 'bg-[#F6F6F7] dark:bg-[#242428] text-[#71717A] dark:text-[#A1A1AA]'}`}>
                        {tpl.execution_mode === 'model_api' ? '商业模型直调' : tpl.is_bound && tpl.execution_mode !== 'mock' ? 'RunningHub' : '演示模式'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <select
                        value={b.mode}
                        onChange={(e) => setBindings((prev) => ({ ...prev, [tpl.id]: { ...b, mode: e.target.value as ExecutionMode } }))}
                        className="px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                      >
                        <option value="mock">本机演示 (Mock)</option>
                        <option value="runninghub_workflow">RunningHub 自有工作流 (workflowId)</option>
                        <option value="runninghub_webapp">RunningHub AI 应用 (webappId)</option>
                        <option value="model_api">商业 / 开源模型 API 直调</option>
                      </select>

                      {b.mode === 'model_api' ? (
                        <select
                          value={b.id}
                          onChange={(e) => setBindings((prev) => ({ ...prev, [tpl.id]: { ...b, id: e.target.value } }))}
                          className="px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                        >
                          <option value="">选择要路由的商业模型...</option>
                          {models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name} ({m.model_name})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={b.id}
                          onChange={(e) => setBindings((prev) => ({ ...prev, [tpl.id]: { ...b, id: e.target.value } }))}
                          placeholder="填写 Workflow ID 或 WebApp ID"
                          className="px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                        />
                      )}
                    </div>

                    {b.mode !== 'model_api' && b.mode !== 'mock' && (
                      <div className="bg-[#FAFAFB] dark:bg-[#141416] rounded-xl p-3 space-y-2">
                        <div className="grid grid-cols-[170px_1fr_1fr] gap-2 text-[11px] font-medium text-[#8A8A8E] px-1">
                          <span>前端字段</span>
                          <span>节点编号 (nodeId)</span>
                          <span>参数名 (fieldName)</span>
                        </div>
                        {tpl.ui_schema.fields.map((f) => {
                          const m = b.fields[f.key] || { nodeId: '', fieldName: '' };
                          return (
                            <div key={f.key} className="grid grid-cols-[170px_1fr_1fr] gap-2 items-center">
                              <div className="text-xs text-[#525252] dark:text-[#A1A1AA] bg-white dark:bg-[#1E1E22] px-2.5 py-1.5 rounded-lg hairline truncate" title={f.key}>
                                {f.label}
                              </div>
                              <input
                                type="text"
                                value={m.nodeId}
                                onChange={(e) =>
                                  setBindings((prev) => ({
                                    ...prev,
                                    [tpl.id]: { ...b, fields: { ...b.fields, [f.key]: { ...m, nodeId: e.target.value } } },
                                  }))
                                }
                                placeholder="如 12"
                                className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#1E1E22] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                              />
                              <input
                                type="text"
                                value={m.fieldName}
                                onChange={(e) =>
                                  setBindings((prev) => ({
                                    ...prev,
                                    [tpl.id]: { ...b, fields: { ...b.fields, [f.key]: { ...m, fieldName: e.target.value } } },
                                  }))
                                }
                                placeholder="如 image / text"
                                className="px-2.5 py-1.5 text-xs rounded-lg bg-white dark:bg-[#1E1E22] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                              />
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button onClick={() => handleSaveBinding(tpl.id)} className="btn-cobalt px-4 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5">
                        <Check size={13} weight="bold" /> 保存路由
                      </button>
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
