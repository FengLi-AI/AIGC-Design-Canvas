import React, { useState } from 'react';
import {
  SidebarSimple,
  ImageSquare,
  SplitHorizontal,
  ArrowUpRight,
  Cpu,
  X,
} from '@phosphor-icons/react';
import type { Asset, CanvasEdge, CanvasNode, CanvasPlaceholder, CanvasViewport, ModelEndpoint, Task, Template } from '../types';
import { InfiniteCanvas } from './InfiniteCanvas';
import { DynamicSidebarFields } from './DynamicFields';

interface Props {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  placeholders: CanvasPlaceholder[];
  viewport: CanvasViewport;
  revision: number;
  saveStatus: 'saved' | 'saving' | 'conflict';
  assets: Asset[];
  tasks: Task[];
  templates: Template[];
  models: ModelEndpoint[];
  selectedTemplateId: string;
  selectedModelId: string | null;
  selectedNodeIds: string[];
  values: Record<string, any>;
  submitting: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSelectTemplate: (id: string) => void;
  onSelectModel: (id: string | null) => void;
  onChangeValue: (key: string, val: any) => void;
  onSelectNodes: (ids: string[]) => void;
  onChangeViewport: (vp: CanvasViewport, commit?: boolean) => void;
  onUpdateNodes: (nodes: CanvasNode[], commit?: boolean) => void;
  onDeleteNodes: (ids: string[]) => void;
  onDropFiles: (files: File[], worldX: number, worldY: number) => void;
  onUploadFormFile: (file: File, targetKey: string) => Promise<void>;
  onUploadClick: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onTidyUp: () => void;
  onCompareAsset: (asset: Asset) => void;
  onInpaintAsset: (asset: Asset) => void;
  onBranchNode: (node: CanvasNode) => void;
  onToggleAdopt: (asset: Asset) => void;
  onSendAssetToCanvas: (asset: Asset) => void;
  onSubmitTask: () => void;
}

export const CanvasWorkspace: React.FC<Props> = ({
  nodes,
  edges,
  placeholders,
  viewport,
  revision,
  saveStatus,
  assets,
  tasks,
  templates,
  models,
  selectedTemplateId,
  selectedModelId,
  selectedNodeIds,
  values,
  submitting,
  canUndo,
  canRedo,
  onSelectTemplate,
  onSelectModel,
  onChangeValue,
  onSelectNodes,
  onChangeViewport,
  onUpdateNodes,
  onDeleteNodes,
  onDropFiles,
  onUploadFormFile,
  onUploadClick,
  onUndo,
  onRedo,
  onTidyUp,
  onCompareAsset,
  onInpaintAsset,
  onBranchNode,
  onToggleAdopt,
  onSendAssetToCanvas,
  onSubmitTask,
}) => {
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<'nodes' | 'assets' | 'history'>('nodes');

  const singleSelected = selectedNodeIds.length === 1 ? nodes.find((n) => n.id === selectedNodeIds[0]) || null : null;
  const activeTpl = templates.find((t) => t.id === selectedTemplateId) || templates[0];
  const fields = activeTpl?.ui_schema?.fields || [];

  const activeTasks = tasks.filter((t) => t.status === 'queued' || t.status === 'running');
  const recentOutputs = assets.filter((a) => a.kind === 'output').slice(0, 6);

  const focusNode = (node: CanvasNode) => {
    onSelectNodes([node.id]);
    onChangeViewport(
      {
        x: Math.round(320 - node.x * viewport.zoom),
        y: Math.round(180 - node.y * viewport.zoom),
        zoom: viewport.zoom,
      },
      true
    );
  };

  return (
    <div className="flex-1 min-h-0 flex bg-white dark:bg-[#121214] overflow-hidden relative transition-colors">
      {/* 1. LEFT COLLAPSIBLE PANEL (Symmetric 248px) */}
      {leftOpen && (
        <aside className="w-[248px] flex-shrink-0 h-full bg-white dark:bg-[#161618] hairline-r flex flex-col z-20 transition-colors">
          <div className="h-[46px] px-3.5 hairline-b flex items-center justify-between flex-shrink-0">
            <span className="text-xs font-semibold text-[#141414] dark:text-[#F4F4F5]">画布层级与资产</span>
            <button
              onClick={() => setLeftOpen(false)}
              title="收起左侧栏"
              className="w-6 h-6 rounded-md hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] text-[#71717A] dark:text-[#A1A1AA] flex items-center justify-center"
            >
              <SidebarSimple size={15} />
            </button>
          </div>

          {/* 3-Tab Switcher */}
          <div className="px-3 pt-2.5 pb-2">
            <div className="grid grid-cols-3 gap-0.5 bg-[#F4F4F5] dark:bg-[#222226] p-0.5 rounded-lg text-[11px]">
              {(
                [
                  ['nodes', '图层节点'],
                  ['assets', '资产库'],
                  ['history', '历史'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setLeftTab(k)}
                  className={`py-1 rounded-md font-medium transition ${
                    leftTab === k
                      ? 'bg-white dark:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] shadow-2xs'
                      : 'text-[#71717A] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1.5">
            {leftTab === 'nodes' && (
              nodes.length === 0 ? (
                <div className="pt-8 text-center text-[11.5px] text-[#A1A1AA] dark:text-[#71717A]">画布暂无节点</div>
              ) : (
                nodes.map((node, i) => {
                  const sel = selectedNodeIds.includes(node.id);
                  return (
                    <button
                      key={node.id}
                      onClick={() => focusNode(node)}
                      className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center gap-2.5 transition ${
                        sel
                          ? 'bg-[#EFF6FF] dark:bg-[#217EE8]/18 text-[#175ED9] dark:text-[#60A5FA]'
                          : 'hover:bg-[#F6F6F7] dark:hover:bg-[#222226] text-[#141414] dark:text-[#F4F4F5]'
                      }`}
                    >
                      <img src={node.url} alt="" className="w-7 h-7 rounded-md object-cover bg-[#F4F4F5] dark:bg-[#27272A] flex-shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium truncate">
                          {String(i + 1).padStart(2, '0')} · {node.title}
                        </div>
                        <div className="text-[10px] text-[#8A8A8E] dark:text-[#71717A]">{node.kind === 'upload' ? '原图输入' : '生成节点'}</div>
                      </div>
                    </button>
                  );
                })
              )
            )}

            {leftTab === 'assets' && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                {assets.filter((a) => a.kind !== 'mask').map((a) => (
                  <div
                    key={a.id}
                    onClick={() => onSendAssetToCanvas(a)}
                    title="点击添加到画布"
                    className="group relative aspect-square rounded-lg overflow-hidden bg-[#F4F4F5] dark:bg-[#222226] cursor-pointer hairline"
                  >
                    <img src={a.url} alt="" className="w-full h-full object-cover group-hover:scale-105 transition" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition flex items-center justify-center">
                      <ArrowUpRight size={16} className="text-white opacity-0 group-hover:opacity-100 transition" />
                    </div>
                  </div>
                ))}
              </div>
            )}

            {leftTab === 'history' && (
              tasks.length === 0 ? (
                <div className="pt-8 text-center text-[11.5px] text-[#A1A1AA] dark:text-[#71717A]">暂无生成历史</div>
              ) : (
                tasks.map((t) => {
                  const tpl = templates.find((x) => x.id === t.template_id);
                  return (
                    <div key={t.id} className="p-2.5 rounded-xl bg-[#F8F8FA] dark:bg-[#1E1E22] space-y-1">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="font-medium text-[#141414] dark:text-[#F4F4F5]">{tpl?.name || t.template_id}</span>
                        <span className={t.status === 'succeeded' ? 'text-[#217EE8]' : 'text-[#8A8A8E]'}>
                          {t.status === 'succeeded' ? '完成' : t.status === 'failed' ? '失败' : `${t.progress}%`}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] line-clamp-2">{t.inputs?.prompt || '默认参数生成'}</div>
                    </div>
                  );
                })
              )
            )}
          </div>

          {/* Bottom Live Mini-map 导航雷达 */}
          <div className="p-3 hairline-t flex-shrink-0">
            <div className="text-[11px] font-medium text-[#8A8A8E] dark:text-[#71717A] mb-2">导航雷达 (Mini-map)</div>
            <MiniMap nodes={nodes} placeholders={placeholders} selectedNodeIds={selectedNodeIds} onFocusNode={focusNode} />
          </div>
        </aside>
      )}

      {/* 2. CENTER INFINITE CANVAS STAGE */}
      <div className="flex-1 min-w-0 h-full relative flex">
        {!leftOpen && (
          <button
            onClick={() => setLeftOpen(true)}
            title="展开图层与导航雷达"
            className="absolute top-4 left-4 z-20 w-8 h-8 rounded-full bg-white dark:bg-[#1C1C20] shadow-pill text-[#525252] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white flex items-center justify-center"
          >
            <SidebarSimple size={16} />
          </button>
        )}
        {!rightOpen && (
          <button
            onClick={() => setRightOpen(true)}
            title="展开属性与生成控制"
            className="absolute top-4 right-4 z-20 px-3 py-1.5 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] text-xs font-medium shadow-float flex items-center gap-1.5"
          >
            <SidebarSimple size={14} /> 属性与生成
          </button>
        )}

        <InfiniteCanvas
          nodes={nodes}
          edges={edges}
          placeholders={placeholders}
          viewport={viewport}
          revision={revision}
          saveStatus={saveStatus}
          assets={assets}
          activeTasks={activeTasks}
          selectedNodeIds={selectedNodeIds}
          canUndo={canUndo}
          canRedo={canRedo}
          onSelectNodes={onSelectNodes}
          onChangeViewport={onChangeViewport}
          onUpdateNodes={onUpdateNodes}
          onDeleteNodes={onDeleteNodes}
          onDropFiles={onDropFiles}
          onUploadClick={onUploadClick}
          onUndo={onUndo}
          onRedo={onRedo}
          onTidyUp={onTidyUp}
          onCompareNode={(node) => {
            const a = assets.find((x) => x.id === node.asset_id);
            if (a) onCompareAsset(a);
          }}
          onInpaintNode={(node) => {
            const a = assets.find((x) => x.id === node.asset_id);
            if (a) {
              setRightOpen(true);
              onInpaintAsset(a);
            }
          }}
          onBranchNode={(node) => {
            setRightOpen(true);
            onBranchNode(node);
          }}
          onToggleAdoptNode={(node) => {
            const a = assets.find((x) => x.id === node.asset_id);
            if (a) onToggleAdopt(a);
          }}
        />
      </div>

      {/* 3. RIGHT COLLAPSIBLE INSPECTOR PANEL (Symmetric 248px) */}
      {rightOpen && (
        <aside className="w-[248px] flex-shrink-0 h-full bg-white dark:bg-[#161618] hairline-l flex flex-col z-20 transition-colors">
          <div className="h-[46px] px-3.5 hairline-b flex items-center justify-between flex-shrink-0">
            <span className="text-xs font-semibold text-[#141414] dark:text-[#F4F4F5]">生成与属性控制</span>
            <button
              onClick={() => setRightOpen(false)}
              title="收起右侧栏"
              className="w-6 h-6 rounded-md hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] text-[#71717A] dark:text-[#A1A1AA] flex items-center justify-center"
            >
              <SidebarSimple size={15} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
            {/* Selected Node Context */}
            {singleSelected && (
              <div className="p-2 rounded-xl bg-[#F6F6F7] dark:bg-[#222226] flex items-center gap-2">
                <img src={singleSelected.url} alt="" className="w-9 h-9 rounded-lg object-cover bg-white dark:bg-[#161618] flex-shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[#141414] dark:text-[#F4F4F5] truncate">{singleSelected.title}</div>
                  <div className="text-[10px] text-[#217EE8]">当前选中节点</div>
                </div>
                <button onClick={() => onSelectNodes([])} className="text-[#8A8A8E] hover:text-[#141414] dark:hover:text-white">
                  <X size={12} />
                </button>
              </div>
            )}

            {/* Scenario / Mode */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#525252] dark:text-[#A1A1AA]">生成方式</label>
              <select
                value={selectedTemplateId}
                onChange={(e) => onSelectTemplate(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
              >
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>

            {/* Model Router Selector */}
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#525252] dark:text-[#A1A1AA] flex items-center gap-1">
                <Cpu size={13} /> 模型引擎
              </label>
              <select
                value={selectedModelId || ''}
                onChange={(e) => onSelectModel(e.target.value || null)}
                className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
              >
                <option value="">按场景自动路由（推荐）</option>
                {models.filter((m) => m.enabled).map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </select>
            </div>

            {/* Dynamic Schema-Driven Controls */}
            <DynamicSidebarFields
              fields={fields}
              values={values}
              assets={assets}
              onChangeValue={onChangeValue}
              onUploadFile={onUploadFormFile}
              onOpenMaskEditor={onInpaintAsset}
            />

            {/* Primary Action Button */}
            <button
              onClick={onSubmitTask}
              disabled={submitting}
              className="w-full py-2.5 rounded-full bg-[#141414] hover:bg-[#27272A] dark:bg-[#F4F4F5] dark:hover:bg-white text-white dark:text-[#141414] text-xs font-medium transition disabled:opacity-40"
            >
              {submitting ? '正在提交...' : '生成至画布'}
            </button>

            {/* Bottom History Variants Strip */}
            {recentOutputs.length > 0 && (
              <div className="pt-3 hairline-t space-y-2">
                <div className="text-[11px] font-medium text-[#8A8A8E] dark:text-[#71717A]">近期生成变体</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {recentOutputs.map((a) => (
                    <div
                      key={a.id}
                      onClick={() => onCompareAsset(a)}
                      className="group relative aspect-square rounded-lg overflow-hidden bg-[#F4F4F5] dark:bg-[#222226] cursor-pointer hairline"
                    >
                      <img src={a.url} alt="" className="w-full h-full object-cover group-hover:scale-105 transition" />
                      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition flex items-center justify-center">
                        <SplitHorizontal size={14} className="text-white opacity-0 group-hover:opacity-100" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
};

const MiniMap: React.FC<{
  nodes: CanvasNode[];
  placeholders: CanvasPlaceholder[];
  selectedNodeIds: string[];
  onFocusNode: (node: CanvasNode) => void;
}> = ({ nodes, placeholders, selectedNodeIds, onFocusNode }) => {
  const allBoxes = [
    ...nodes.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })),
    ...placeholders.map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height })),
  ];
  if (allBoxes.length === 0) {
    return (
      <div className="h-24 rounded-xl bg-[#F8F8FA] dark:bg-[#1E1E22] hairline flex items-center justify-center text-[10.5px] text-[#A1A1AA] dark:text-[#71717A]">
        <ImageSquare size={14} className="mr-1" /> 暂无节点
      </div>
    );
  }
  const minX = Math.min(...allBoxes.map((n) => n.x)) - 80;
  const minY = Math.min(...allBoxes.map((n) => n.y)) - 80;
  const maxX = Math.max(...allBoxes.map((n) => n.x + n.width)) + 80;
  const maxY = Math.max(...allBoxes.map((n) => n.y + n.height)) + 80;
  const spanX = Math.max(400, maxX - minX);
  const spanY = Math.max(300, maxY - minY);

  return (
    <div className="relative h-24 rounded-xl bg-[#F8F8FA] dark:bg-[#1E1E22] hairline overflow-hidden">
      {nodes.map((n) => {
        const left = ((n.x - minX) / spanX) * 100;
        const top = ((n.y - minY) / spanY) * 100;
        const width = Math.max(7, (n.width / spanX) * 100);
        const height = Math.max(10, (n.height / spanY) * 100);
        const sel = selectedNodeIds.includes(n.id);
        return (
          <button
            key={n.id}
            onClick={() => onFocusNode(n)}
            title={n.title}
            style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
            className={`absolute rounded-[2px] transition ${
              sel ? 'bg-[#217EE8] ring-1 ring-[#217EE8]/40' : 'bg-[#D4D4D8] dark:bg-[#52525B] hover:bg-[#71717A]'
            }`}
          />
        );
      })}
      {placeholders.map((p) => {
        const left = ((p.x - minX) / spanX) * 100;
        const top = ((p.y - minY) / spanY) * 100;
        const width = Math.max(7, (p.width / spanX) * 100);
        const height = Math.max(10, (p.height / spanY) * 100);
        return (
          <div
            key={p.id}
            style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
            className="absolute rounded-[2px] border border-dashed border-[#71717A] bg-[#A1A1AA]/20 animate-pulse"
          />
        );
      })}
    </div>
  );
};
