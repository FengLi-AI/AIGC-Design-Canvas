import React, { useRef, useState } from 'react';
import {
  MagnifyingGlass,
  CaretLeft,
  CaretRight,
  Plus,
  ArrowUp,
  Cpu,
  SplitHorizontal,
  ArrowUpRight,
  Star,
  DownloadSimple,
  X,
  Heart,
  Play,
  Layout,
  TextT,
  Shapes,
  ShoppingBag,
  Cube,
  Sparkle,
  Crop,
  CirclesThreePlus,
  Storefront,
  Palette,
  Compass,
  SquaresFour,
} from '@phosphor-icons/react';
import { SIDEBAR_NAV_GROUPS, TEMPLATE_CATALOG, type CatalogTemplateItem } from '../data/templateCatalog';
import { DynamicInlinePills, DynamicSidebarFields, isFieldVisible } from './DynamicFields';
import type { Asset, ModelEndpoint, Task, Template } from '../types';

interface Props {
  templates: Template[];
  models: ModelEndpoint[];
  selectedTemplateId: string;
  selectedModelId: string | null;
  onSelectTemplate: (id: string) => void;
  onSelectModel: (id: string | null) => void;
  values: Record<string, any>;
  onChangeValue: (key: string, val: any) => void;
  assets: Asset[];
  tasks: Task[];
  submitting: boolean;
  onUploadFile: (file: File, targetKey: string) => Promise<void>;
  onOpenMaskEditor: (baseAsset: Asset) => void;
  onSubmitTask: () => Promise<void>;
  onCompareAsset: (asset: Asset) => void;
  onSendAssetToCanvas: (asset: Asset) => void;
  onToggleAdopt: (asset: Asset) => void;
  onOpenTemplateRequest: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}

function renderNavIcon(name: string) {
  const props = { size: 15, weight: 'regular' as const };
  switch (name) {
    case 'layout': return <Layout {...props} />;
    case 'text': return <TextT {...props} />;
    case 'shapes': return <Shapes {...props} />;
    case 'bag': return <ShoppingBag {...props} />;
    case 'cube': return <Cube {...props} />;
    case 'sparkle': return <Sparkle {...props} />;
    case 'crop': return <Crop {...props} />;
    case 'structure': return <CirclesThreePlus {...props} />;
    case 'store': return <Storefront {...props} />;
    case 'cpu': return <Cpu {...props} />;
    case 'palette': return <Palette {...props} />;
    case 'compass': return <Compass {...props} />;
    default: return <SquaresFour {...props} />;
  }
}

function sortLiveFirst(list: CatalogTemplateItem[]): CatalogTemplateItem[] {
  return [...list].sort((a, b) => {
    const aLive = a.backendTemplateId ? 1 : 0;
    const bLive = b.backendTemplateId ? 1 : 0;
    if (aLive !== bLive) return bLive - aLive;
    return b.usageCount - a.usageCount;
  });
}

export const PresetTemplatesView: React.FC<Props> = ({
  templates,
  models,
  selectedTemplateId,
  selectedModelId,
  onSelectTemplate,
  onSelectModel,
  values,
  onChangeValue,
  assets,
  tasks,
  submitting,
  onUploadFile,
  onOpenMaskEditor,
  onSubmitTask,
  onCompareAsset,
  onSendAssetToCanvas,
  onToggleAdopt,
  onOpenTemplateRequest,
  onToast,
}) => {
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [activeNavKey, setActiveNavKey] = useState<string>('all');
  const [filterTab, setFilterTab] = useState<'all' | 'popular' | 'recommended' | 'favorites'>('all');
  const [search, setSearch] = useState('');
  const [favorites, setFavorites] = useState<string[]>(['white_model_render', 'concept_generate', 'graphic_asset_icon']);
  const [openPop, setOpenPop] = useState<'model' | null>(null);

  const composerFileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const activeCatalog = TEMPLATE_CATALOG.find((c) => c.backendTemplateId === selectedTemplateId) || TEMPLATE_CATALOG[0];
  const activeBackendTpl = templates.find((t) => t.id === selectedTemplateId) || templates[0];
  const fields = activeBackendTpl?.ui_schema?.fields || [];
  const visibleImageFields = fields.filter((f) => f.type === 'image' && isFieldVisible(f, values));
  const promptField = fields.find((f) => (f.type === 'textarea' || f.type === 'text') && isFieldVisible(f, values));

  const selectedModel = selectedModelId ? models.find((m) => m.id === selectedModelId) : null;

  const toggleFav = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFavorites((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSelectCatalogItem = (item: CatalogTemplateItem) => {
    if (!item.backendTemplateId) {
      onToast(`「${item.name}」待接通，可在右上角「模板申请记录」提交需求`);
      return;
    }
    onSelectTemplate(item.backendTemplateId);
  };

  const handleGenerate = async () => {
    setDrawerExpanded(true);
    await onSubmitTask();
  };

  const filteredCatalog = sortLiveFirst(
    TEMPLATE_CATALOG.filter((item) => {
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = `${item.name} ${item.description} ${item.tags.join(' ')} ${item.subCategory}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filterTab === 'popular' && !item.popular) return false;
      if (filterTab === 'recommended' && !item.recommended) return false;
      if (filterTab === 'favorites' && !favorites.includes(item.id)) return false;

      if (activeNavKey.startsWith('dir:')) {
        const [, dir, sub] = activeNavKey.split(':');
        if (item.direction !== dir || item.subCategory !== sub) return false;
      } else if (activeNavKey.startsWith('theme:')) {
        const [, theme] = activeNavKey.split(':');
        if (item.theme !== theme) return false;
      }
      return true;
    })
  );

  // Within each section, live/connected templates ALWAYS come strictly first
  const graphicItems = sortLiveFirst(filteredCatalog.filter((x) => x.direction === 'graphic'));
  const spatialItems = sortLiveFirst(filteredCatalog.filter((x) => x.direction === 'spatial'));

  return (
    <div className="flex-1 min-h-0 flex bg-white dark:bg-[#121214] overflow-hidden relative transition-colors">

      {/* 1. LEFT CATEGORY SIDEBAR */}
      <aside
        className={`flex-shrink-0 h-full bg-white dark:bg-[#161618] hairline-r overflow-y-auto transition-[width,background-color] duration-200 ${
          drawerExpanded ? 'w-[184px]' : 'w-[220px]'
        }`}
      >
        <div className="p-3 space-y-4">
          <button
            onClick={() => setActiveNavKey('all')}
            className={`w-full text-left px-2.5 py-2 rounded-xl text-xs font-medium flex items-center justify-between gap-2 transition ${
              activeNavKey === 'all'
                ? 'bg-[#F4F4F5] dark:bg-[#242428] text-[#141414] dark:text-[#F4F4F5]'
                : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F8F8FA] dark:hover:bg-[#1E1E22]'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <SquaresFour size={15} className="flex-shrink-0" />
              <span className="truncate">全部创作模板</span>
            </span>
            <span className="text-[10.5px] font-mono text-[#A1A1AA] dark:text-[#71717A]">{TEMPLATE_CATALOG.length}</span>
          </button>

          {SIDEBAR_NAV_GROUPS.map((group) => (
            <div key={group.title} className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium text-[#8A8A8E] dark:text-[#71717A] flex items-center justify-between">
                <span>{group.title}</span>
                {!drawerExpanded && <span className="text-[10px] text-[#B4B4BC] dark:text-[#52525B]">{group.sub}</span>}
              </div>
              <div className="space-y-0.5">
                {group.items.map((nav) => {
                  const active = activeNavKey === nav.key;
                  return (
                    <button
                      key={nav.key}
                      onClick={() => setActiveNavKey(active ? 'all' : nav.key)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-xl text-[12.5px] transition flex items-center gap-2 ${
                        active
                          ? 'bg-[#F4F4F5] dark:bg-[#242428] text-[#141414] dark:text-[#F4F4F5] font-medium'
                          : 'text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F8F8FA] dark:hover:bg-[#1E1E22] hover:text-[#141414] dark:hover:text-white'
                      }`}
                    >
                      <span className={active ? 'text-[#141414] dark:text-white' : 'text-[#8A8A8E] dark:text-[#71717A]'}>
                        {renderNavIcon(nav.icon)}
                      </span>
                      <span className="truncate">{nav.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="pt-2 hairline-t">
            <button
              onClick={onOpenTemplateRequest}
              className="w-full py-2 rounded-xl bg-[#F6F6F7] dark:bg-[#222226] hover:bg-[#EFEFF2] dark:hover:bg-[#2A2A30] text-[11.5px] font-medium text-[#525252] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white transition"
            >
              + 申请新增模板
            </button>
          </div>
        </div>
      </aside>

      {/* 2. CENTER TEMPLATE PLAZA */}
      <section
        className={`h-full overflow-y-auto bg-[#FAFAFB] dark:bg-[#121214] transition-[width,background-color] duration-200 ${
          drawerExpanded ? 'w-[232px] flex-shrink-0 px-3 py-3.5' : 'flex-1 min-w-0 px-6 py-5'
        }`}
      >
        {drawerExpanded ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-[#141414] dark:text-[#F4F4F5]">创作模板 ({filteredCatalog.length})</span>
              <button
                onClick={() => setDrawerExpanded(false)}
                className="text-[11px] text-[#71717A] hover:text-[#141414] dark:hover:text-white"
              >
                展开广场
              </button>
            </div>
            <div className="space-y-2.5">
              {filteredCatalog.map((item) => {
                const isLive = !!item.backendTemplateId;
                const isActive = item.backendTemplateId === selectedTemplateId;
                return (
                  <div
                    key={item.id}
                    onClick={() => handleSelectCatalogItem(item)}
                    className={`rounded-xl bg-white dark:bg-[#1A1A1E] p-2 transition cursor-pointer ${
                      isActive ? 'ring-[1.5px] ring-[#141414] dark:ring-[#F4F4F5] shadow-card' : 'hairline hover:shadow-card'
                    } ${!isLive ? 'opacity-80' : ''}`}
                  >
                    <div className="relative aspect-[16/10] rounded-lg overflow-hidden bg-[#F4F4F5] dark:bg-[#222226]">
                      <img src={item.coverUrl} alt={item.name} loading="lazy" className="w-full h-full object-cover" />
                      <div className="absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-black/55 to-transparent pointer-events-none" />
                      <div className="absolute bottom-1.5 right-2 flex items-center gap-1 text-white/95 text-[10.5px] font-medium tabular-nums drop-shadow-sm">
                        <Play size={10} weight="regular" />
                        <span>{item.usageCount}</span>
                      </div>
                    </div>
                    <div className="pt-1.5 px-0.5 flex items-center justify-between gap-1.5">
                      <span className="text-[11.5px] font-medium text-[#141414] dark:text-[#F4F4F5] truncate">{item.name}</span>
                      {!isLive && <span className="text-[10px] text-[#A1A1AA] dark:text-[#71717A] flex-shrink-0">待接通</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="max-w-[1200px] mx-auto space-y-6 pb-10">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ['all', '全部'],
                    ['popular', '热门'],
                    ['recommended', '推荐'],
                    ['favorites', '我的收藏'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setFilterTab(k)}
                    className={`px-3.5 py-1 rounded-full text-xs font-medium transition ${
                      filterTab === k
                        ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414]'
                        : 'bg-white dark:bg-[#1A1A1E] text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#242428] hairline'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative w-64">
                <MagnifyingGlass size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#A1A1AA]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索展陈模板、风格、物料..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-full bg-white dark:bg-[#1A1A1E] text-[#141414] dark:text-[#F4F4F5] placeholder:text-[#A1A1AA] dark:placeholder:text-[#71717A] hairline focus:outline-none focus:border-[#141414] dark:focus:border-[#71717A]"
                />
              </div>
            </div>

            {filteredCatalog.length === 0 ? (
              <div className="py-20 text-center text-xs text-[#8A8A8E]">没有匹配的模板</div>
            ) : (
              <>
                {spatialItems.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between">
                      <div className="text-[13px] font-semibold text-[#141414] dark:text-[#F4F4F5]">空间方向</div>
                      <span className="text-[11px] text-[#A1A1AA] dark:text-[#71717A] font-mono">{spatialItems.length}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                      {spatialItems.map((item) => (
                        <TemplateCard
                          key={item.id}
                          item={item}
                          active={item.backendTemplateId === selectedTemplateId}
                          favorited={favorites.includes(item.id)}
                          onToggleFav={(e) => toggleFav(item.id, e)}
                          onClick={() => handleSelectCatalogItem(item)}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {graphicItems.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex items-baseline justify-between">
                      <div className="text-[13px] font-semibold text-[#141414] dark:text-[#F4F4F5]">平面方向</div>
                      <span className="text-[11px] text-[#A1A1AA] dark:text-[#71717A] font-mono">{graphicItems.length}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                      {graphicItems.map((item) => (
                        <TemplateCard
                          key={item.id}
                          item={item}
                          active={item.backendTemplateId === selectedTemplateId}
                          favorited={favorites.includes(item.id)}
                          onToggleFav={(e) => toggleFav(item.id, e)}
                          onClick={() => handleSelectCatalogItem(item)}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* 3. VERTICAL DRAWER HANDLE */}
      <div className="relative w-px bg-black/[0.07] dark:bg-white/[0.08] flex-shrink-0 z-20 flex items-center justify-center">
        <button
          onClick={() => setDrawerExpanded((v) => !v)}
          title={drawerExpanded ? '收起生成流' : '向左展开生成记录与工作台'}
          className="absolute w-5 h-12 rounded-full bg-white dark:bg-[#1C1C20] shadow-pill hover:bg-[#F6F6F7] dark:hover:bg-[#27272A] text-[#525252] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white flex items-center justify-center transition"
        >
          {drawerExpanded ? <CaretRight size={12} weight="bold" /> : <CaretLeft size={12} weight="bold" />}
        </button>
      </div>

      {/* 4. RIGHT QUICK GEN / EXPANDED FEED */}
      <aside
        className={`h-full bg-white dark:bg-[#161618] flex flex-col min-w-0 transition-[width,background-color] duration-200 ${
          drawerExpanded ? 'flex-1' : 'w-[256px] flex-shrink-0'
        }`}
      >
        {!drawerExpanded ? (
          <div className="flex flex-col h-full">
            <div className="h-[44px] px-4 hairline-b flex items-center justify-between flex-shrink-0">
              <span className="text-xs font-semibold text-[#141414] dark:text-[#F4F4F5]">模板快捷生成</span>
              <button
                onClick={() => setDrawerExpanded(true)}
                className="text-[11px] text-[#71717A] dark:text-[#A1A1AA] hover:text-[#141414] dark:hover:text-white flex items-center gap-0.5 transition"
              >
                <CaretLeft size={11} /> 记录 ({tasks.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              <div className="space-y-2">
                <div className="text-xs font-medium text-[#141414] dark:text-[#F4F4F5] truncate">{activeCatalog.name}</div>
                <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-[#F4F4F5] dark:bg-[#222226] hairline">
                  <img src={activeCatalog.coverUrl} alt={activeCatalog.name} className="w-full h-full object-cover" />
                  <div className="absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-black/55 to-transparent pointer-events-none" />
                  <div className="absolute bottom-1.5 right-2.5 flex items-center gap-1 text-white/95 text-[11px] font-medium tabular-nums">
                    <Play size={11} weight="regular" />
                    <span>{activeCatalog.usageCount}</span>
                  </div>
                </div>
              </div>

              <DynamicSidebarFields
                fields={fields}
                values={values}
                assets={assets}
                onChangeValue={onChangeValue}
                onUploadFile={onUploadFile}
                onOpenMaskEditor={onOpenMaskEditor}
              />
            </div>

            <div className="p-3.5 hairline-t bg-white dark:bg-[#161618]">
              <button
                onClick={handleGenerate}
                disabled={submitting}
                className="w-full py-2 rounded-xl bg-[#141414] hover:bg-[#27272A] dark:bg-[#F4F4F5] dark:hover:bg-white text-white dark:text-[#141414] text-xs font-medium transition disabled:opacity-45"
              >
                {submitting ? '正在提交...' : '一键生成'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col h-full bg-white dark:bg-[#161618]">
            <div className="h-[46px] px-6 hairline-b flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[14px] font-semibold text-[#141414] dark:text-[#F4F4F5]">今天</h2>
                <span className="text-xs text-[#8A8A8E] dark:text-[#71717A]">· {activeCatalog.name}</span>
              </div>
              <button
                onClick={() => setDrawerExpanded(false)}
                className="px-3 py-1 rounded-full hairline text-xs text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F6F6F7] dark:hover:bg-[#222226] transition"
              >
                收起抽屉
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-7">
              {tasks.length === 0 ? (
                <div className="pt-20 text-center space-y-1.5">
                  <div className="text-sm font-medium text-[#141414] dark:text-[#F4F4F5]">开始你的第一次生成</div>
                  <p className="text-xs text-[#8A8A8E] dark:text-[#71717A]">在下方上传参考图或输入描述，回车即可查看实时进度与成图</p>
                </div>
              ) : (
                tasks.map((task) => {
                  const tInfo = templates.find((x) => x.id === task.template_id);
                  const isRunning = task.status === 'queued' || task.status === 'running';
                  const batchCount = Number(task.inputs?.batch_size || 1);
                  return (
                    <div key={task.id} className="space-y-3 max-w-[860px]">
                      <div className="flex items-baseline justify-between gap-4 flex-wrap">
                        <p className="text-[13px] text-[#141414] dark:text-[#F4F4F5] leading-relaxed flex-1 min-w-[220px]">
                          {task.inputs?.prompt || `使用「${tInfo?.name || task.template_id}」生成`}
                        </p>
                        <div className="text-[11px] text-[#8A8A8E] dark:text-[#71717A] flex items-center gap-2 flex-shrink-0">
                          <span>{tInfo?.name}</span>
                          <span>|</span>
                          <span>{task.execution_mode === 'mock' ? '演示 Mock' : task.execution_mode}</span>
                          {task.inputs?.aspect_ratio && (
                            <>
                              <span>|</span>
                              <span>{task.inputs.aspect_ratio}</span>
                            </>
                          )}
                        </div>
                      </div>

                      {isRunning && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            {Array.from({ length: Math.min(4, Math.max(1, batchCount)) }).map((_, idx) => (
                              <div
                                key={idx}
                                className="canvas-placeholder-card relative aspect-[16/10] rounded-xl overflow-hidden bg-white dark:bg-[#1B1B1F] hairline flex flex-col items-center justify-center gap-1"
                              >
                                <span className="gradient-text-mono text-[13px] font-medium tracking-[0.05em]">
                                  正在生成
                                </span>
                                <span className="text-[10.5px] font-mono text-[#A1A1AA] dark:text-[#71717A]">
                                  {task.progress || 15}%
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-[#71717A]">
                            <span className="px-2 py-0.5 rounded bg-[#F4F4F5] dark:bg-[#222226] text-[#525252] dark:text-[#A1A1AA] text-[11px]">
                              生成队列
                            </span>
                            <span>{task.status === 'queued' ? '正在排队...' : '成功进入生成阶段'}</span>
                          </div>
                        </div>
                      )}

                      {task.status === 'failed' && (
                        <div className="px-3.5 py-2 rounded-xl bg-red-50 dark:bg-red-500/10 text-xs text-red-600 dark:text-red-400">
                          {task.error_message || '生成失败'}
                        </div>
                      )}

                      {task.status === 'succeeded' && task.output_assets?.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                          {task.output_assets.map((asset) => (
                            <div
                              key={asset.id}
                              className={`group relative aspect-[4/3] rounded-xl overflow-hidden bg-[#F4F4F5] dark:bg-[#222226] shadow-card ${
                                asset.is_adopted ? 'ring-[1.5px] ring-[#217EE8]' : ''
                              }`}
                            >
                              <img
                                src={asset.url}
                                alt=""
                                onClick={() => onCompareAsset(asset)}
                                className="w-full h-full object-cover cursor-pointer group-hover:scale-[1.02] transition duration-300"
                              />
                              <div className="absolute inset-x-2 bottom-2 flex items-center justify-center gap-1 p-1 rounded-full bg-white/95 dark:bg-[#1C1C20]/95 backdrop-blur-md shadow-float opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition">
                                <button
                                  onClick={() => onCompareAsset(asset)}
                                  title="原图对比"
                                  className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A30] text-[#141414] dark:text-[#F4F4F5] flex items-center justify-center"
                                >
                                  <SplitHorizontal size={14} />
                                </button>
                                <button
                                  onClick={() => onSendAssetToCanvas(asset)}
                                  title="送进画布"
                                  className="w-7 h-7 rounded-full hover:bg-[#EFF6FF] dark:hover:bg-[#217EE8]/20 text-[#175ED9] dark:text-[#60A5FA] flex items-center justify-center"
                                >
                                  <ArrowUpRight size={14} />
                                </button>
                                <button
                                  onClick={() => onToggleAdopt(asset)}
                                  title="标记采用"
                                  className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A30] text-[#141414] dark:text-[#F4F4F5] flex items-center justify-center"
                                >
                                  <Star size={14} weight={asset.is_adopted ? 'fill' : 'regular'} className={asset.is_adopted ? 'text-[#217EE8]' : ''} />
                                </button>
                                <a
                                  href={asset.url}
                                  download={`${asset.id}.png`}
                                  title="下载"
                                  className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#2A2A30] text-[#141414] dark:text-[#F4F4F5] flex items-center justify-center"
                                >
                                  <DownloadSimple size={14} />
                                </a>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Bottom Horizontal Composer */}
            <div className="px-6 pb-5 pt-2 bg-white dark:bg-[#161618] flex-shrink-0">
              <div className="max-w-[860px] rounded-[20px] bg-[#F6F6F7] dark:bg-[#1E1E22] focus-within:bg-white dark:focus-within:bg-[#1A1A1E] focus-within:shadow-float hairline transition-all p-3.5 space-y-2.5 relative">
                <div className="flex items-start gap-3">
                  {visibleImageFields.length > 0 && (
                    <div className="flex items-center gap-2 flex-shrink-0">
                      {visibleImageFields.map((imgField, idx) => {
                        const a = values[imgField.key] ? assets.find((x) => x.id === values[imgField.key]) : null;
                        return (
                          <div key={imgField.key} className="relative group">
                            <input
                              ref={(el) => { composerFileRefs.current[imgField.key] = el; }}
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) onUploadFile(f, imgField.key);
                                e.target.value = '';
                              }}
                            />
                            <button
                              onClick={() => composerFileRefs.current[imgField.key]?.click()}
                              title={`上传${imgField.label}`}
                              className={`w-12 h-14 rounded-xl bg-white dark:bg-[#242428] shadow-card hover:shadow-card-hover flex flex-col items-center justify-center gap-0.5 transition overflow-hidden ${
                                idx === 0 ? '-rotate-2 hover:rotate-0' : 'rotate-2 hover:rotate-0'
                              }`}
                            >
                              {a ? (
                                <img src={a.url} alt={imgField.label} className="w-full h-full object-cover" />
                              ) : (
                                <>
                                  <Plus size={14} className="text-[#71717A]" />
                                  <span className="text-[9.5px] text-[#8A8A8E] px-0.5 truncate max-w-full">
                                    {imgField.label.slice(0, 3)}
                                  </span>
                                </>
                              )}
                            </button>
                            {a && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onChangeValue(imgField.key, null);
                                  if (imgField.key === 'base_image_asset_id') onChangeValue('mask_image_asset_id', null);
                                }}
                                title="移除"
                                className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] flex items-center justify-center opacity-0 group-hover:opacity-100 transition"
                              >
                                <X size={9} weight="bold" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <textarea
                      rows={2}
                      value={values[promptField?.key || 'prompt'] || ''}
                      onChange={(e) => onChangeValue(promptField?.key || 'prompt', e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          onSubmitTask();
                        }
                      }}
                      placeholder={
                        promptField
                          ? `输入${promptField.label}，回车立即生成...`
                          : '无需输入文字，直接点击右侧发送开始高清精修...'
                      }
                      className="w-full resize-none bg-transparent text-[13.5px] text-[#141414] dark:text-[#F4F4F5] placeholder:text-[#A1A1AA] dark:placeholder:text-[#71717A] focus:outline-none leading-relaxed"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap relative">
                    <span className="px-2.5 py-1 rounded-full bg-[#EFF6FF] dark:bg-[#217EE8]/18 text-[#175ED9] dark:text-[#60A5FA] text-[11.5px] font-medium">
                      {activeCatalog.name}
                    </span>

                    <div className="relative">
                      <button
                        onClick={() => setOpenPop(openPop === 'model' ? null : 'model')}
                        className="px-2.5 py-1 rounded-full bg-white dark:bg-[#242428] hairline text-[11.5px] text-[#525252] dark:text-[#D4D4D8] hover:text-[#141414] dark:hover:text-white flex items-center gap-1"
                      >
                        <Cpu size={13} />
                        {selectedModel ? selectedModel.name : '自动路由'}
                      </button>
                      {openPop === 'model' && (
                        <div className="absolute bottom-full left-0 mb-2 min-w-[140px] bg-white dark:bg-[#1C1C20] rounded-xl shadow-float p-1 z-40 flex flex-col">
                          <button onClick={() => { onSelectModel(null); setOpenPop(null); }} className="pop-item">按场景自动路由</button>
                          {models.filter((m) => m.enabled).map((m) => (
                            <button key={m.id} onClick={() => { onSelectModel(m.id); setOpenPop(null); }} className="pop-item">
                              {m.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <DynamicInlinePills
                      fields={fields}
                      values={values}
                      assets={assets}
                      onChangeValue={onChangeValue}
                      onOpenMaskEditor={onOpenMaskEditor}
                      onToast={onToast}
                    />
                  </div>

                  <button
                    onClick={onSubmitTask}
                    disabled={submitting}
                    title="发送生成（Enter）"
                    className="w-8 h-8 rounded-full bg-[#141414] hover:bg-[#27272A] dark:bg-[#F4F4F5] dark:hover:bg-white text-white dark:text-[#141414] flex items-center justify-center disabled:opacity-40 transition"
                  >
                    {submitting ? (
                      <span className="w-3.5 h-3.5 rounded-full border-2 border-white/30 dark:border-black/25 border-t-white dark:border-t-black animate-spin" />
                    ) : (
                      <ArrowUp size={15} weight="bold" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
};

const TemplateCard: React.FC<{
  item: CatalogTemplateItem;
  active: boolean;
  favorited: boolean;
  onToggleFav: (e: React.MouseEvent) => void;
  onClick: () => void;
}> = ({ item, active, favorited, onToggleFav, onClick }) => {
  const isLive = !!item.backendTemplateId;
  return (
    <div
      onClick={onClick}
      className={`group rounded-2xl bg-white dark:bg-[#1A1A1E] p-2.5 transition-all duration-200 cursor-pointer flex flex-col ${
        active
          ? 'ring-[1.5px] ring-[#141414] dark:ring-[#F4F4F5] shadow-card-hover'
          : 'hairline shadow-card hover:shadow-card-hover'
      }`}
    >
      <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-[#F4F4F5] dark:bg-[#222226]">
        <img
          src={item.coverUrl}
          alt={item.name}
          loading="lazy"
          className={`w-full h-full object-cover group-hover:scale-[1.03] transition duration-300 ${!isLive ? 'opacity-95' : ''}`}
        />

        {/* Bottom-right Usage Count Badge (Matching Screenshot 3: clean outline play triangle + tabular number!) */}
        <div className="absolute inset-x-0 bottom-0 h-11 bg-gradient-to-t from-black/55 via-black/15 to-transparent pointer-events-none" />
        <div className="absolute bottom-2 right-2.5 flex items-center gap-1 text-white text-[11.5px] font-medium tabular-nums drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] pointer-events-none">
          <Play size={11} weight="regular" />
          <span>{item.usageCount}</span>
        </div>

        <button
          onClick={onToggleFav}
          title={favorited ? '取消收藏' : '收藏模板'}
          className={`absolute top-2 right-2 w-6 h-6 rounded-full bg-white/90 dark:bg-[#161618]/85 shadow-xs flex items-center justify-center transition ${
            favorited ? 'text-[#217EE8] opacity-100' : 'text-[#8A8A8E] opacity-0 group-hover:opacity-100 hover:text-[#141414] dark:hover:text-white'
          }`}
        >
          <Heart size={12} weight={favorited ? 'fill' : 'regular'} />
        </button>
      </div>

      <div className="pt-2.5 px-0.5 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[12.5px] font-semibold text-[#141414] dark:text-[#F4F4F5] truncate">{item.name}</div>
          {!isLive && <span className="text-[10.5px] text-[#A1A1AA] dark:text-[#71717A] flex-shrink-0">待接通</span>}
        </div>
        <div className="flex flex-wrap gap-1 mt-1.5">
          {item.tags.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="px-1.5 py-0.5 rounded bg-[#F4F4F5] dark:bg-[#242428] text-[10px] text-[#71717A] dark:text-[#A1A1AA]"
            >
              {tag}
            </span>
          ))}
        </div>
        <p className="text-[11px] text-[#8A8A8E] dark:text-[#71717A] leading-relaxed mt-1.5 line-clamp-2 flex-1">
          {item.description}
        </p>

        <button
          className={`mt-2.5 w-full py-1.5 rounded-xl text-[11.5px] font-medium transition ${
            !isLive
              ? 'bg-[#F6F6F7] dark:bg-[#222226] text-[#A1A1AA] dark:text-[#71717A]'
              : active
              ? 'bg-[#141414] text-white dark:bg-[#F4F4F5] dark:text-[#141414]'
              : 'bg-white dark:bg-[#1A1A1E] hairline text-[#141414] dark:text-[#F4F4F5] hover:bg-[#F6F6F7] dark:hover:bg-[#242428]'
          }`}
        >
          {isLive ? '使用此模板' : '待接通'}
        </button>
      </div>
    </div>
  );
};
