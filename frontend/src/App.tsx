import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Check } from '@phosphor-icons/react';
import type {
  Asset,
  CanvasEdge,
  CanvasNode,
  CanvasPlaceholder,
  CanvasViewport,
  HealthInfo,
  ModelEndpoint,
  Project,
  SettingsInfo,
  Task,
  Template,
} from './types';
import { api, computeNodeDisplaySize, generateRequestId } from './api';
import { useTheme } from './theme';
import { TopNav, type UserRole } from './components/TopNav';
import { PresetTemplatesView } from './components/PresetTemplatesView';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { SettingsView } from './components/SettingsView';
import { CompareModal } from './components/CompareModal';
import { MaskEditorModal } from './components/MaskEditorModal';
import { FeedbackModal, TemplateRequestModal } from './components/UserModals';
import { isFieldRequired, isFieldVisible } from './components/DynamicFields';

const FALLBACK_MODELS: ModelEndpoint[] = [
  { id: 'nano_banana', name: 'Nano Banana', provider_type: 'openai_chat_image', base_url: 'https://api.example.com/v1', api_key: '', model_name: 'gemini-2.5-flash-image-preview', supports_reference_image: true, enabled: true, is_configured: false },
  { id: 'seedream', name: 'Seedream 3.0', provider_type: 'openai_images', base_url: 'https://ark.cn-beijing.volces.com/api/v3', api_key: '', model_name: 'doubao-seedream-3-0-t2i', supports_reference_image: true, enabled: true, is_configured: false },
  { id: 'gpt_image', name: 'GPT-Image', provider_type: 'openai_images', base_url: 'https://api.openai.com/v1', api_key: '', model_name: 'gpt-image-1', supports_reference_image: true, enabled: true, is_configured: false },
  { id: 'flux_pro', name: 'FLUX Pro', provider_type: 'openai_images', base_url: 'https://api.example.com/v1', api_key: '', model_name: 'flux-pro-1.1', supports_reference_image: false, enabled: true, is_configured: false },
];

function getDefaultInputs(tpl?: Template) {
  const vals: Record<string, any> = {};
  for (const f of tpl?.ui_schema?.fields || []) {
    if (f.default !== undefined) vals[f.key] = f.default;
    else if (f.type === 'image' || f.type === 'mask') vals[f.key] = null;
    else vals[f.key] = '';
  }
  return vals;
}

function parseAspectSize(
  aspectRatio: string | undefined,
  anchorNode: CanvasNode | null,
  baseAsset: Asset | null
): { width: number; height: number; label: string } {
  if (aspectRatio && /^\d+:\d+$/.test(aspectRatio.trim())) {
    const [rw, rh] = aspectRatio.trim().split(':').map(Number);
    if (rw > 0 && rh > 0) {
      const sz = computeNodeDisplaySize(rw * 100, rh * 100, 340);
      return { ...sz, label: aspectRatio.trim() };
    }
  }
  if (baseAsset && baseAsset.width > 0 && baseAsset.height > 0) {
    const sz = computeNodeDisplaySize(baseAsset.width, baseAsset.height, 340);
    return { ...sz, label: `${baseAsset.width}×${baseAsset.height}` };
  }
  if (anchorNode && anchorNode.width > 0 && anchorNode.height > 0) {
    const sz = computeNodeDisplaySize(anchorNode.width, anchorNode.height, 340);
    return { ...sz, label: '同原图比例' };
  }
  return { width: 340, height: 220, label: '16:10' };
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  pad = 16
) {
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

function computeCanvasOutputSlots(
  count: number,
  slotWidth: number,
  slotHeight: number,
  anchorNode: CanvasNode | null,
  existingNodes: CanvasNode[],
  existingPlaceholders: CanvasPlaceholder[]
): Array<{ x: number; y: number; width: number; height: number }> {
  const GAP_X = 44;
  const GAP_Y = 28;
  const obstacles = [
    ...existingNodes.map((n) => ({ x: n.x, y: n.y, width: n.width, height: n.height })),
    ...existingPlaceholders.map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height })),
  ];

  let baseX: number;
  let baseY: number;

  if (anchorNode) {
    // Strictly to the RIGHT of the anchor node, top-aligned (Screenshot 2 layout!)
    baseX = Math.round(anchorNode.x + anchorNode.width + GAP_X);
    baseY = Math.round(anchorNode.y);
  } else if (obstacles.length > 0) {
    // Place cleanly to the right of the rightmost item on canvas
    const rightmost = obstacles.reduce((best, cur) => (cur.x + cur.width > best.x + best.width ? cur : best), obstacles[0]);
    baseX = Math.round(rightmost.x + rightmost.width + GAP_X);
    baseY = Math.round(rightmost.y);
  } else {
    baseX = 140;
    baseY = 120;
  }

  // Ensure the vertical stack of `count` slots NEVER overlaps any existing node or placeholder
  const totalStackH = count * slotHeight + Math.max(0, count - 1) * GAP_Y;
  for (let guard = 0; guard < 30; guard++) {
    const stackRect = { x: baseX, y: baseY, width: slotWidth, height: totalStackH };
    const hit = obstacles.find((ob) => rectsOverlap(stackRect, ob, 14));
    if (!hit) break;
    baseY = Math.round(hit.y + hit.height + GAP_Y);
  }

  return Array.from({ length: count }).map((_, idx) => ({
    x: baseX,
    y: Math.round(baseY + idx * (slotHeight + GAP_Y)),
    width: slotWidth,
    height: slotHeight,
  }));
}

interface PendingTaskMeta {
  sourceNodeId: string | null;
  templateId: string;
  fromCanvas: boolean;
  slots: Array<{ x: number; y: number; width: number; height: number }>;
}

export default function App() {
  const { preference: themePreference, setPreference: setThemePreference, resolved: resolvedTheme } = useTheme();

  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [view, setView] = useState<'templates' | 'canvas' | 'settings'>('templates');
  const [settingsTab, setSettingsTab] = useState<'models' | 'runninghub'>('models');
  const [userRole, setUserRole] = useState<UserRole>('admin');

  const [health, setHealth] = useState<HealthInfo>({ mode: 'mock', version: '1.0.0' });
  const [settings, setSettings] = useState<SettingsInfo>({ base_url: 'https://www.runninghub.cn', mock_mode: true, api_key: '' });
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [models, setModels] = useState<ModelEndpoint[]>(FALLBACK_MODELS);
  const [modelsBackendReady, setModelsBackendReady] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState('white_model_render');
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [formValuesMap, setFormValuesMap] = useState<Record<string, Record<string, any>>>({});

  const [assets, setAssets] = useState<Asset[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<CanvasEdge[]>([]);
  const [canvasPlaceholders, setCanvasPlaceholders] = useState<CanvasPlaceholder[]>([]);
  const [viewport, setViewport] = useState<CanvasViewport>({ x: 100, y: 100, zoom: 0.85 });
  const [revision, setRevision] = useState(0);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'conflict'>('saved');
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);

  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  const [compareAsset, setCompareAsset] = useState<Asset | null>(null);
  const [maskTargetAsset, setMaskTargetAsset] = useState<Asset | null>(null);
  const [newProjectModal, setNewProjectModal] = useState(false);
  const [templateRequestModal, setTemplateRequestModal] = useState(false);
  const [feedbackModal, setFeedbackModal] = useState(false);
  const [newProjName, setNewProjName] = useState('');
  const [newProjDesc, setNewProjDesc] = useState('');
  const [toasts, setToasts] = useState<{ id: number; msg: string; type: 'success' | 'error' }[]>([]);

  const canvasUploadRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const placeholdersRef = useRef(canvasPlaceholders);
  placeholdersRef.current = canvasPlaceholders;
  const vpRef = useRef(viewport);
  vpRef.current = viewport;
  const projIdRef = useRef(currentProjectId);
  projIdRef.current = currentProjectId;
  const pendingBranchMapRef = useRef<Map<string, PendingTaskMeta>>(new Map());

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, msg, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
  }, []);

  const pushHistory = useCallback((nextNodes: CanvasNode[], nextEdges: CanvasEdge[]) => {
    const snap = JSON.stringify({ nodes: nextNodes, edges: nextEdges });
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIndex + 1);
      if (sliced[sliced.length - 1] === snap) return prev;
      const updated = [...sliced, snap].slice(-40);
      setHistoryIndex(updated.length - 1);
      return updated;
    });
  }, [historyIndex]);

  const scheduleSave = useCallback(
    (nextNodes: CanvasNode[], nextEdges: CanvasEdge[], nextVp: CanvasViewport, immediate = false) => {
      const pid = projIdRef.current;
      if (!pid) return;
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      const run = async () => {
        if (!projIdRef.current || projIdRef.current !== pid) return;
        if (revisionRef.current > 0 && nextNodes.length === 0) return;
        setSaveStatus('saving');
        try {
          const saved = await api.saveCanvas(pid, {
            expected_revision: revisionRef.current,
            viewport: nextVp,
            nodes: nextNodes,
            edges: nextEdges,
          });
          setRevision(saved.revision);
          setSaveStatus('saved');
        } catch (err: any) {
          if (err.code === 'CANVAS_REVISION_CONFLICT') {
            const latest = await api.getCanvas(pid);
            setRevision(latest.revision);
            setNodes(latest.nodes || []);
            setEdges(latest.edges || []);
            setSaveStatus('saved');
          } else if (err.code !== 'EMPTY_CANVAS_OVERWRITE') {
            setSaveStatus('saved');
          }
        }
      };
      if (immediate) run();
      else saveTimerRef.current = window.setTimeout(run, 480);
    },
    []
  );

  const loadProject = useCallback(async (projectId: string, tplList: Template[]) => {
    setCurrentProjectId(projectId);
    projIdRef.current = projectId;
    localStorage.setItem('adc_current_project_id', projectId);
    const [assetList, taskList, canvasData] = await Promise.all([
      api.listAssets(projectId),
      api.listProjectTasks(projectId),
      api.getCanvas(projectId),
    ]);
    setAssets(assetList);
    setTasks(taskList);
    setCanvasPlaceholders([]);
    const assetMap = new Map(assetList.map((a) => [a.id, a]));
    const normalizedNodes: CanvasNode[] = (canvasData.nodes || []).map((n: any) => {
      const a = assetMap.get(n.asset_id);
      const fallback = computeNodeDisplaySize(a?.width || 1024, a?.height || 768, 320);
      return { ...n, width: n.width || fallback.width, height: n.height || fallback.height };
    });
    setNodes(normalizedNodes);
    nodesRef.current = normalizedNodes;
    setEdges(canvasData.edges || []);
    edgesRef.current = canvasData.edges || [];
    const vp = canvasData.viewport?.zoom ? canvasData.viewport : { x: 100, y: 100, zoom: 0.85 };
    setViewport(vp);
    vpRef.current = vp;
    setRevision(canvasData.revision || 0);
    revisionRef.current = canvasData.revision || 0;
    setSelectedNodeIds([]);
    setHistory([JSON.stringify({ nodes: normalizedNodes, edges: canvasData.edges || [] })]);
    setHistoryIndex(0);

    const defaults: Record<string, Record<string, any>> = {};
    for (const t of tplList) defaults[t.id] = getDefaultInputs(t);
    setFormValuesMap(defaults);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [h, s, tpls, projs] = await Promise.all([
          api.health(),
          api.getSettings(),
          api.listTemplates(),
          api.listProjects(),
        ]);
        setHealth(h);
        setSettings(s);
        setTemplates(tpls);
        try {
          const mList = await api.listModels();
          setModels(mList);
          setModelsBackendReady(true);
        } catch {
          setModels(FALLBACK_MODELS);
          setModelsBackendReady(false);
        }
        let list = projs;
        if (list.length === 0) {
          const first = await api.createProject('2026 品牌展陈主视觉', '默认示例项目');
          list = [first];
        }
        setProjects(list);
        const savedId = localStorage.getItem('adc_current_project_id');
        const active = list.find((p) => p.id === savedId) || list[0];
        await loadProject(active.id, tpls);
        setBooting(false);
      } catch (err: any) {
        setBootError(err.message || '请确认已启动本地后端服务');
        setBooting(false);
      }
    })();
  }, [loadProject]);

  // Background task polling + live placeholder progress & in-place replacement
  const activeTasks = tasks.filter((t) => t.status === 'queued' || t.status === 'running');
  useEffect(() => {
    if (activeTasks.length === 0) return;
    const timer = window.setInterval(async () => {
      let anyDone = false;
      const updates: Task[] = [];
      for (const t of activeTasks) {
        try {
          const u = await api.getTask(t.id);
          updates.push(u);

          if (u.status === 'queued' || u.status === 'running') {
            setCanvasPlaceholders((prev) =>
              prev.map((ph) => (ph.task_id === u.id ? { ...ph, progress: u.progress || ph.progress } : ph))
            );
          } else if (u.status === 'succeeded') {
            anyDone = true;
            const meta = pendingBranchMapRef.current.get(u.id);
            pendingBranchMapRef.current.delete(u.id);
            setCanvasPlaceholders((prev) => prev.filter((ph) => ph.task_id !== u.id));

            if (meta?.fromCanvas && u.output_assets.length > 0) {
              const srcNode = meta.sourceNodeId
                ? nodesRef.current.find((n) => n.id === meta.sourceNodeId) || null
                : null;
              const tpl = templates.find((x) => x.id === u.template_id);
              const edgeLabel =
                u.template_id === 'white_model_render'
                  ? '白模转图'
                  : u.template_id === 'image_refine_inpaint'
                  ? '局部微调'
                  : '关联参考';

              // Use the exact pre-computed right-side placeholder slots!
              const fallbackSlots =
                meta.slots.length >= u.output_assets.length
                  ? meta.slots
                  : computeCanvasOutputSlots(
                      u.output_assets.length,
                      340,
                      220,
                      srcNode,
                      nodesRef.current,
                      placeholdersRef.current.filter((p) => p.task_id !== u.id)
                    );

              const addedNodes: CanvasNode[] = [];
              const addedEdges: CanvasEdge[] = [];
              let runningY = fallbackSlots[0]?.y ?? (srcNode ? srcNode.y : 120);

              u.output_assets.forEach((asset, idx) => {
                const nodeId = `node_${asset.id}`;
                if (nodesRef.current.some((n) => n.id === nodeId)) return;
                const slot = fallbackSlots[idx];
                const sz = computeNodeDisplaySize(asset.width, asset.height, 340);
                const xPos = slot ? slot.x : fallbackSlots[0].x;
                const yPos = idx === 0 && slot ? slot.y : Math.round(runningY);
                runningY = yPos + sz.height + 28;

                addedNodes.push({
                  id: nodeId,
                  asset_id: asset.id,
                  url: asset.url,
                  title: tpl ? tpl.name : '生成方案',
                  kind: asset.kind,
                  template_id: u.template_id,
                  task_id: u.id,
                  parent_asset_id: asset.parent_asset_id || u.parent_asset_id || null,
                  prompt: u.inputs?.prompt || '',
                  x: xPos,
                  y: yPos,
                  width: sz.width,
                  height: sz.height,
                });
                if (srcNode) {
                  addedEdges.push({
                    id: `edge_${srcNode.id}_${nodeId}`,
                    source: srcNode.id,
                    target: nodeId,
                    label: edgeLabel,
                  });
                }
              });

              if (addedNodes.length > 0) {
                const nextN = [...nodesRef.current, ...addedNodes];
                const nextE = [...edgesRef.current, ...addedEdges];
                setNodes(nextN);
                setEdges(nextE);
                setSelectedNodeIds([addedNodes[0].id]);
                pushHistory(nextN, nextE);
                scheduleSave(nextN, nextE, vpRef.current, true);
              }
            } else {
              showToast(`生成完成（${u.output_assets.length} 张），已保存到本地项目`);
            }
          } else if (u.status === 'failed') {
            anyDone = true;
            pendingBranchMapRef.current.delete(u.id);
            setCanvasPlaceholders((prev) => prev.filter((ph) => ph.task_id !== u.id));
            showToast(u.error_message || '生成任务失败', 'error');
          }
        } catch {
          // ignore transient poll error
        }
      }
      if (updates.length > 0) {
        setTasks((prev) => prev.map((x) => updates.find((u) => u.id === x.id) || x));
      }
      if (anyDone && projIdRef.current) {
        const [aList, pList] = await Promise.all([api.listAssets(projIdRef.current), api.listProjects()]);
        setAssets(aList);
        setProjects(pList);
      }
    }, 650);
    return () => window.clearInterval(timer);
  }, [activeTasks.length, templates, pushHistory, scheduleSave, showToast]);

  // Sync selected canvas node into Inspector base_image_asset_id
  const singleSelectedNode = selectedNodeIds.length === 1 ? nodes.find((n) => n.id === selectedNodeIds[0]) || null : null;
  useEffect(() => {
    if (!singleSelectedNode || view !== 'canvas') return;
    setFormValuesMap((prev) => {
      const cur = prev[selectedTemplateId] || {};
      const tpl = templates.find((t) => t.id === selectedTemplateId);
      if (!tpl) return prev;
      if (!tpl.ui_schema.fields.some((f) => f.key === 'base_image_asset_id')) return prev;
      if (cur.base_image_asset_id === singleSelectedNode.asset_id) return prev;
      return {
        ...prev,
        [selectedTemplateId]: { ...cur, base_image_asset_id: singleSelectedNode.asset_id, mask_image_asset_id: null },
      };
    });
  }, [singleSelectedNode?.id, selectedTemplateId, templates, view]);

  const currentValues = formValuesMap[selectedTemplateId] || getDefaultInputs(templates.find((t) => t.id === selectedTemplateId));

  const handleChangeFormValue = (key: string, val: any) => {
    setFormValuesMap((prev) => ({
      ...prev,
      [selectedTemplateId]: {
        ...(prev[selectedTemplateId] || getDefaultInputs(templates.find((t) => t.id === selectedTemplateId))),
        [key]: val,
      },
    }));
  };

  const handleUploadFilesToCanvas = useCallback(
    async (files: File[], worldX: number, worldY: number) => {
      const pid = projIdRef.current;
      if (!pid || files.length === 0) return;
      const added: CanvasNode[] = [];
      let offsetX = 0;
      for (const file of files) {
        try {
          const uploaded = await api.uploadAsset(file, pid, 'upload');
          setAssets((prev) => [uploaded, ...prev]);
          const sz = computeNodeDisplaySize(uploaded.width, uploaded.height, 340);
          added.push({
            id: `node_${uploaded.id}`,
            asset_id: uploaded.id,
            url: uploaded.url,
            title: file.name.replace(/\.[^.]+$/, '') || '本地图片',
            kind: 'upload',
            parent_asset_id: null,
            x: Math.round(worldX + offsetX),
            y: Math.round(worldY),
            width: sz.width,
            height: sz.height,
          });
          offsetX += sz.width + 32;
        } catch (err: any) {
          showToast(err.message || '上传失败', 'error');
        }
      }
      if (added.length > 0) {
        const nextN = [...nodesRef.current, ...added];
        setNodes(nextN);
        setSelectedNodeIds([added[0].id]);
        pushHistory(nextN, edgesRef.current);
        scheduleSave(nextN, edgesRef.current, vpRef.current, true);
        showToast(`已拖入 ${added.length} 张图片到画布`);
      }
    },
    [pushHistory, scheduleSave, showToast]
  );

  const handleUploadFormAsset = async (file: File, targetKey: string) => {
    if (!currentProjectId) return;
    try {
      const uploaded = await api.uploadAsset(file, currentProjectId, 'upload');
      setAssets((prev) => [uploaded, ...prev]);
      handleChangeFormValue(targetKey, uploaded.id);
      if (targetKey === 'base_image_asset_id') handleChangeFormValue('mask_image_asset_id', null);
      showToast('图片已上传并保存到本地项目');
    } catch (err: any) {
      showToast(err.message || '上传失败', 'error');
    }
  };

  const handleSubmitTask = async (fromCanvas = false) => {
    if (!currentProjectId || submitting) return;
    const tpl = templates.find((t) => t.id === selectedTemplateId);
    if (!tpl) return;
    const vals = currentValues;
    for (const f of tpl.ui_schema.fields) {
      if (!isFieldVisible(f, vals)) continue;
      if (isFieldRequired(f, vals) && (vals[f.key] === null || vals[f.key] === undefined || String(vals[f.key]).trim() === '')) {
        showToast(`请先提供「${f.label}」`, 'error');
        return;
      }
    }
    setSubmitting(true);
    try {
      const cleanInputs: Record<string, any> = {};
      for (const f of tpl.ui_schema.fields) {
        if (!isFieldVisible(f, vals)) continue;
        const v = vals[f.key];
        if (v !== null && v !== undefined && v !== '') cleanInputs[f.key] = v;
      }

      // Anchor node for right-side canvas placement: ALWAYS honor the selected node on canvas first!
      const anchorNode: CanvasNode | null = fromCanvas
        ? singleSelectedNode ||
          (cleanInputs.base_image_asset_id
            ? nodesRef.current.find((n) => n.asset_id === cleanInputs.base_image_asset_id) || null
            : null) ||
          (cleanInputs.style_image_asset_id
            ? nodesRef.current.find((n) => n.asset_id === cleanInputs.style_image_asset_id) || null
            : null)
        : null;

      const sourceNodeId = anchorNode ? anchorNode.id : null;
      const batchCount = Math.max(1, Math.min(4, Number(cleanInputs.batch_size || 1)));
      const baseAsset = cleanInputs.base_image_asset_id
        ? assets.find((a) => a.id === cleanInputs.base_image_asset_id) || null
        : null;

      let computedSlots: Array<{ x: number; y: number; width: number; height: number }> = [];
      let aspectLabel = '16:10';
      if (fromCanvas) {
        const sizeSpec = parseAspectSize(cleanInputs.aspect_ratio, anchorNode, baseAsset);
        aspectLabel = sizeSpec.label;
        computedSlots = computeCanvasOutputSlots(
          batchCount,
          sizeSpec.width,
          sizeSpec.height,
          anchorNode,
          nodesRef.current,
          placeholdersRef.current
        );
      }

      const payload: any = {
        client_request_id: generateRequestId(),
        project_id: currentProjectId,
        template_id: tpl.id,
        source_node_id: sourceNodeId,
        parent_asset_id: cleanInputs.base_image_asset_id || cleanInputs.style_image_asset_id || anchorNode?.asset_id || null,
        inputs: cleanInputs,
      };
      if (selectedModelId && modelsBackendReady) payload.model_id = selectedModelId;

      const task = await api.createTask(payload);
      pendingBranchMapRef.current.set(task.id, {
        sourceNodeId,
        templateId: tpl.id,
        fromCanvas,
        slots: computedSlots,
      });

      if (fromCanvas && computedSlots.length > 0) {
        const newPhs: CanvasPlaceholder[] = computedSlots.map((slot, idx) => ({
          id: `ph_${task.id}_${idx}`,
          task_id: task.id,
          source_node_id: sourceNodeId,
          x: slot.x,
          y: slot.y,
          width: slot.width,
          height: slot.height,
          aspect_label: aspectLabel,
          progress: Math.max(8, task.progress || 8),
          template_name: tpl.name,
          index: idx,
        }));
        setCanvasPlaceholders((prev) => [...prev, ...newPhs]);
      } else {
        showToast('已提交生成任务');
      }

      setTasks((prev) => [task, ...prev.filter((t) => t.id !== task.id)]);
    } catch (err: any) {
      showToast(err.message || '提交生成失败', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAdopt = async (asset: Asset) => {
    try {
      const updated = await api.updateAsset(asset.id, !asset.is_adopted);
      setAssets((prev) => prev.map((a) => (a.id === asset.id ? updated : a)));
      if (compareAsset?.id === asset.id) setCompareAsset(updated);
      showToast(updated.is_adopted ? '已标记为「采用方案」' : '已取消采用标记');
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  const handleDeleteNodes = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      const remaining = nodesRef.current.filter((n) => !ids.includes(n.id));
      if (remaining.length === 0 && revisionRef.current > 0) {
        showToast('画布至少保留 1 张图（防止误清空覆盖）', 'error');
        return;
      }
      const nextEdges = edgesRef.current.filter((e) => !ids.includes(e.source) && !ids.includes(e.target));
      setNodes(remaining);
      setEdges(nextEdges);
      setSelectedNodeIds([]);
      pushHistory(remaining, nextEdges);
      scheduleSave(remaining, nextEdges, vpRef.current, true);
    },
    [pushHistory, scheduleSave, showToast]
  );

  const handleUndo = useCallback(() => {
    if (historyIndex <= 0) return;
    const nextIdx = historyIndex - 1;
    const snap = JSON.parse(history[nextIdx]);
    setHistoryIndex(nextIdx);
    setNodes(snap.nodes);
    setEdges(snap.edges);
    scheduleSave(snap.nodes, snap.edges, vpRef.current, true);
  }, [history, historyIndex, scheduleSave]);

  const handleRedo = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    const snap = JSON.parse(history[nextIdx]);
    setHistoryIndex(nextIdx);
    setNodes(snap.nodes);
    setEdges(snap.edges);
    scheduleSave(snap.nodes, snap.edges, vpRef.current, true);
  }, [history, historyIndex, scheduleSave]);

  const handleTidyUp = () => {
    if (nodes.length === 0) return;
    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(nodes.length))));
    const next = nodes.map((n, i) => ({
      ...n,
      x: 100 + (i % cols) * 380,
      y: 100 + Math.floor(i / cols) * 320,
    }));
    setNodes(next);
    pushHistory(next, edges);
    scheduleSave(next, edges, viewport, true);
    showToast('已按网格整理画布');
  };

  const handleSendAssetToCanvas = (asset: Asset) => {
    const existing = nodes.find((n) => n.asset_id === asset.id);
    if (existing) {
      setSelectedNodeIds([existing.id]);
      setView('canvas');
      return;
    }
    const sz = computeNodeDisplaySize(asset.width, asset.height, 340);
    const parentNode = asset.parent_asset_id ? nodes.find((n) => n.asset_id === asset.parent_asset_id) || null : null;
    const [slot] = computeCanvasOutputSlots(1, sz.width, sz.height, parentNode, nodes, canvasPlaceholders);
    const nodeId = `node_${asset.id}`;
    const newNode: CanvasNode = {
      id: nodeId,
      asset_id: asset.id,
      url: asset.url,
      title: asset.kind === 'upload' ? '项目原图' : '生成方案',
      kind: asset.kind,
      parent_asset_id: asset.parent_asset_id,
      x: slot.x,
      y: slot.y,
      width: sz.width,
      height: sz.height,
    };
    const nextN = [...nodes, newNode];
    const nextE = [...edges];
    if (parentNode) {
      nextE.push({ id: `edge_${parentNode.id}_${nodeId}`, source: parentNode.id, target: nodeId, label: '关联参考' });
    }
    setNodes(nextN);
    setEdges(nextE);
    setSelectedNodeIds([nodeId]);
    setView('canvas');
    pushHistory(nextN, nextE);
    scheduleSave(nextN, nextE, viewport, true);
    showToast('已送入画布');
  };

  const handleCreateProject = async () => {
    if (!newProjName.trim()) {
      showToast('请输入项目名称', 'error');
      return;
    }
    try {
      const created = await api.createProject(newProjName.trim(), newProjDesc.trim());
      const list = await api.listProjects();
      setProjects(list);
      setNewProjectModal(false);
      setNewProjName('');
      setNewProjDesc('');
      await loadProject(created.id, templates);
      showToast(`已创建并切换至项目「${created.name}」`);
    } catch (err: any) {
      showToast(err.message, 'error');
    }
  };

  if (booting) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center gap-3 bg-white dark:bg-[#121214] text-[#8A8A8E] text-sm">
        <span className="w-5 h-5 rounded-full border-2 border-black/10 dark:border-white/15 border-t-[#141414] dark:border-t-white animate-spin" />
        正在加载 AIGC 内部生产平台...
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-white dark:bg-[#121214] p-6">
        <div className="bg-white dark:bg-[#1C1C20] rounded-2xl shadow-float p-8 max-w-md text-center space-y-3">
          <h3 className="text-base font-semibold text-[#141414] dark:text-[#F4F4F5]">未能连接本地服务</h3>
          <p className="text-xs text-[#71717A] dark:text-[#A1A1AA]">{bootError}</p>
          <button
            onClick={() => window.location.reload()}
            className="px-5 py-2 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] text-xs font-medium"
          >
            重新连接
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-white dark:bg-[#121214] overflow-hidden transition-colors">
      <TopNav
        activeView={view}
        onChangeView={setView}
        projects={projects}
        currentProjectId={currentProjectId}
        onSelectProject={(pid) => loadProject(pid, templates)}
        onNewProject={() => setNewProjectModal(true)}
        models={models}
        selectedModelId={selectedModelId}
        onSelectModel={setSelectedModelId}
        isLiveMode={health.mode === 'live'}
        userRole={userRole}
        onSwitchRole={(r) => {
          setUserRole(r);
          showToast(`已切换演示角色：${r === 'member' ? '普通同事' : r === 'director' ? '设计总监' : '系统管理员'}`);
        }}
        themePreference={themePreference}
        resolvedTheme={resolvedTheme}
        onChangeTheme={(pref) => {
          setThemePreference(pref);
          const labels: Record<string, string> = {
            light: '浅色主题',
            dark: '深色主题',
            system: '跟随系统主题',
            sun: '日出日落自动主题',
          };
          showToast(`已切换：${labels[pref]}`);
        }}
        onOpenSettingsTab={(tab) => {
          setSettingsTab(tab);
          setView('settings');
        }}
        onOpenTemplateRequest={() => setTemplateRequestModal(true)}
        onOpenFeedback={() => setFeedbackModal(true)}
      />

      <input
        ref={canvasUploadRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) {
            handleUploadFilesToCanvas(files, (120 - viewport.x) / viewport.zoom, (120 - viewport.y) / viewport.zoom);
          }
          e.target.value = '';
        }}
      />

      {view === 'templates' && (
        <PresetTemplatesView
          templates={templates}
          models={models}
          selectedTemplateId={selectedTemplateId}
          selectedModelId={selectedModelId}
          onSelectTemplate={setSelectedTemplateId}
          onSelectModel={setSelectedModelId}
          values={currentValues}
          onChangeValue={handleChangeFormValue}
          assets={assets}
          tasks={tasks}
          submitting={submitting}
          onUploadFile={handleUploadFormAsset}
          onOpenMaskEditor={(a) => setMaskTargetAsset(a)}
          onSubmitTask={() => handleSubmitTask(false)}
          onCompareAsset={(a) => setCompareAsset(a)}
          onSendAssetToCanvas={handleSendAssetToCanvas}
          onToggleAdopt={handleToggleAdopt}
          onOpenTemplateRequest={() => setTemplateRequestModal(true)}
          onToast={showToast}
        />
      )}

      {view === 'canvas' && (
        <CanvasWorkspace
          nodes={nodes}
          edges={edges}
          placeholders={canvasPlaceholders}
          viewport={viewport}
          revision={revision}
          saveStatus={saveStatus}
          assets={assets}
          tasks={tasks}
          templates={templates}
          models={models}
          selectedTemplateId={selectedTemplateId}
          selectedModelId={selectedModelId}
          selectedNodeIds={selectedNodeIds}
          values={currentValues}
          submitting={submitting}
          canUndo={historyIndex > 0}
          canRedo={historyIndex < history.length - 1}
          onSelectTemplate={setSelectedTemplateId}
          onSelectModel={setSelectedModelId}
          onChangeValue={handleChangeFormValue}
          onSelectNodes={setSelectedNodeIds}
          onChangeViewport={(vp, commit) => {
            setViewport(vp);
            if (commit) scheduleSave(nodesRef.current, edgesRef.current, vp, false);
          }}
          onUpdateNodes={(nextN, commit) => {
            setNodes(nextN);
            if (commit) {
              pushHistory(nextN, edgesRef.current);
              scheduleSave(nextN, edgesRef.current, vpRef.current, false);
            }
          }}
          onDeleteNodes={handleDeleteNodes}
          onDropFiles={handleUploadFilesToCanvas}
          onUploadFormFile={handleUploadFormAsset}
          onUploadClick={() => canvasUploadRef.current?.click()}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onTidyUp={handleTidyUp}
          onCompareAsset={(a) => setCompareAsset(a)}
          onInpaintAsset={(a) => {
            setSelectedTemplateId('image_refine_inpaint');
            setFormValuesMap((prev) => ({
              ...prev,
              image_refine_inpaint: {
                ...(prev.image_refine_inpaint || {}),
                base_image_asset_id: a.id,
                mode: 'inpaint',
              },
            }));
            setMaskTargetAsset(a);
          }}
          onBranchNode={(node) => {
            setSelectedNodeIds([node.id]);
            if (selectedTemplateId === 'concept_generate' || selectedTemplateId === 'graphic_asset_icon') {
              setSelectedTemplateId('image_refine_inpaint');
            }
            showToast('已引用到右侧属性控制栏，修改提示词后点击「生成至画布」即可在右侧拉出分支');
          }}
          onToggleAdopt={handleToggleAdopt}
          onSendAssetToCanvas={handleSendAssetToCanvas}
          onSubmitTask={() => handleSubmitTask(true)}
        />
      )}

      {view === 'settings' && (
        <SettingsView
          key={settingsTab}
          initialTab={settingsTab}
          settings={settings}
          templates={templates}
          models={models}
          modelsBackendReady={modelsBackendReady}
          onSettingsUpdated={async (s) => {
            setSettings(s);
            setHealth(await api.health());
          }}
          onTemplateUpdated={(t) => setTemplates((prev) => prev.map((x) => (x.id === t.id ? t : x)))}
          onModelsUpdated={setModels}
          onToast={showToast}
        />
      )}

      {/* Modals */}
      <AnimatePresence>
        {compareAsset && (
          <CompareModal
            asset={compareAsset}
            parentAsset={compareAsset.parent_asset_id ? assets.find((a) => a.id === compareAsset.parent_asset_id) : null}
            task={compareAsset.source_task_id ? tasks.find((t) => t.id === compareAsset.source_task_id) : null}
            template={
              compareAsset.source_task_id
                ? templates.find((tpl) => tpl.id === tasks.find((t) => t.id === compareAsset.source_task_id)?.template_id)
                : null
            }
            onToggleAdopt={handleToggleAdopt}
            onClose={() => setCompareAsset(null)}
          />
        )}

        {maskTargetAsset && currentProjectId && (
          <MaskEditorModal
            baseAsset={maskTargetAsset}
            projectId={currentProjectId}
            onSaved={(maskAsset) => {
              setAssets((prev) => [maskAsset, ...prev]);
              setFormValuesMap((prev) => ({
                ...prev,
                image_refine_inpaint: {
                  ...(prev.image_refine_inpaint || {}),
                  base_image_asset_id: maskTargetAsset.id,
                  mode: 'inpaint',
                  mask_image_asset_id: maskAsset.id,
                },
              }));
            }}
            onClose={() => setMaskTargetAsset(null)}
            onToast={showToast}
          />
        )}

        {templateRequestModal && (
          <TemplateRequestModal onClose={() => setTemplateRequestModal(false)} onToast={showToast} />
        )}

        {feedbackModal && (
          <FeedbackModal onClose={() => setFeedbackModal(false)} onToast={showToast} />
        )}

        {newProjectModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={(e) => { if (e.target === e.currentTarget) setNewProjectModal(false); }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 dark:bg-black/55 backdrop-blur-[4px] p-6"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.97, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97, y: 8 }}
              className="w-[420px] max-w-[92vw] bg-white dark:bg-[#1C1C20] rounded-2xl shadow-modal overflow-hidden"
            >
              <div className="px-5 py-4 hairline-b flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-[#141414] dark:text-[#F4F4F5]">新建项目</h3>
                <button
                  onClick={() => setNewProjectModal(false)}
                  className="w-7 h-7 rounded-full hover:bg-[#F4F4F5] dark:hover:bg-[#27272A] flex items-center justify-center text-[#71717A]"
                >
                  <X size={15} weight="bold" />
                </button>
              </div>
              <div className="p-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#525252] dark:text-[#A1A1AA]">项目名称</label>
                  <input
                    autoFocus
                    type="text"
                    value={newProjName}
                    onChange={(e) => setNewProjName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleCreateProject(); }}
                    placeholder="如：2026 秋季商场美陈方案"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#525252] dark:text-[#A1A1AA]">备注（可选）</label>
                  <textarea
                    rows={2}
                    value={newProjDesc}
                    onChange={(e) => setNewProjDesc(e.target.value)}
                    placeholder="记录尺寸要求或视觉方向..."
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-[#F6F6F7] dark:bg-[#222226] focus:bg-white dark:focus:bg-[#161618] text-[#141414] dark:text-[#F4F4F5] hairline focus:outline-none focus:border-[#217EE8] resize-none"
                  />
                </div>
              </div>
              <div className="px-5 py-3.5 hairline-t flex justify-end gap-2">
                <button
                  onClick={() => setNewProjectModal(false)}
                  className="px-4 py-1.5 rounded-full text-xs text-[#525252] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#27272A]"
                >
                  取消
                </button>
                <button
                  onClick={handleCreateProject}
                  className="px-4 py-1.5 rounded-full bg-[#141414] dark:bg-[#F4F4F5] text-white dark:text-[#141414] text-xs font-medium flex items-center gap-1 hover:opacity-90"
                >
                  <Check size={13} weight="bold" /> 创建
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Toasts */}
      <div className="fixed top-16 inset-x-0 flex flex-col items-center gap-2 pointer-events-none z-50">
        <AnimatePresence>
          {toasts.map((t) => (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: -8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.96 }}
              className={`px-4 py-2 rounded-full bg-white dark:bg-[#1E1E22] shadow-float text-xs font-medium ${
                t.type === 'error' ? 'text-red-600 dark:text-red-400' : 'text-[#141414] dark:text-[#F4F4F5]'
              }`}
            >
              {t.msg}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </div>
  );
}
