import type { Asset, CanvasData, ExecutionMode, HealthInfo, ModelEndpoint, ModelProviderType, NodeFieldMapping, Project, SettingsInfo, Task, Template } from './types';

const API_BASE = '/api/v1';

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const isForm = options.body instanceof FormData;
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: isForm ? options.headers : { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let payload: any = null;
  try {
    payload = await res.json();
  } catch {
    throw new Error(`服务响应异常（HTTP ${res.status}）`);
  }
  if (!res.ok || !payload?.ok) {
    const err: any = new Error(payload?.error?.message || `请求失败（HTTP ${res.status}）`);
    err.code = payload?.error?.code || `HTTP_${res.status}`;
    err.status = res.status;
    throw err;
  }
  return payload.data as T;
}

export const api = {
  health: () => request<HealthInfo>('/health'),
  getSettings: () => request<SettingsInfo>('/settings'),
  updateSettings: (data: Partial<{ api_key: string; base_url: string; mock_mode: boolean }>) =>
    request<SettingsInfo>('/settings', { method: 'PUT', body: JSON.stringify(data) }),
  testRunningHub: () => request<{ connected: boolean; account: Record<string, any> }>('/settings/test-runninghub', { method: 'POST' }),

  listProjects: () => request<Project[]>('/projects'),
  createProject: (name: string, description = '') =>
    request<Project>('/projects', { method: 'POST', body: JSON.stringify({ name, description }) }),
  updateProject: (projectId: string, data: Partial<{ name: string; description: string; cover_asset_id: string | null }>) =>
    request<Project>(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteProject: (projectId: string) =>
    request<{ id: string }>(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' }),

  listTemplates: () => request<Template[]>('/templates'),
  bindTemplate: (templateId: string, binding: { execution_mode: ExecutionMode; runninghub_id: string | null; field_mappings: Record<string, NodeFieldMapping> }) =>
    request<Template>(`/templates/${encodeURIComponent(templateId)}/binding`, { method: 'PUT', body: JSON.stringify(binding) }),

  listModels: () => request<ModelEndpoint[]>('/models'),
  saveModel: (
    modelId: string,
    payload: {
      name: string;
      provider_type: ModelProviderType;
      base_url: string;
      api_key?: string;
      model_name: string;
      supports_reference_image: boolean;
      enabled: boolean;
    }
  ) => request<ModelEndpoint>(`/models/${encodeURIComponent(modelId)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteModel: (modelId: string) => request<{ id: string }>(`/models/${encodeURIComponent(modelId)}`, { method: 'DELETE' }),
  testModel: (modelId: string) => request<{ connected: boolean; detail?: any }>(`/models/${encodeURIComponent(modelId)}/test`, { method: 'POST' }),

  uploadAsset: (file: File, projectId: string, kind: 'upload' | 'mask' = 'upload', parentAssetId?: string | null) => {
    const form = new FormData();
    form.append('file', file);
    form.append('project_id', projectId);
    form.append('kind', kind);
    if (parentAssetId) form.append('parent_asset_id', parentAssetId);
    return request<Asset>('/assets/upload', { method: 'POST', body: form });
  },
  listAssets: (projectId: string) => request<Asset[]>(`/projects/${encodeURIComponent(projectId)}/assets`),
  updateAsset: (assetId: string, is_adopted: boolean) =>
    request<Asset>(`/assets/${encodeURIComponent(assetId)}`, { method: 'PATCH', body: JSON.stringify({ is_adopted }) }),

  createTask: (payload: {
    client_request_id: string;
    project_id: string;
    template_id: string;
    model_id?: string | null;
    source_node_id?: string | null;
    parent_asset_id?: string | null;
    inputs: Record<string, any>;
  }) => request<Task>('/tasks', { method: 'POST', body: JSON.stringify(payload) }),
  getTask: (taskId: string) => request<Task>(`/tasks/${encodeURIComponent(taskId)}`),
  listProjectTasks: (projectId: string) => request<Task[]>(`/projects/${encodeURIComponent(projectId)}/tasks`),

  getCanvas: (projectId: string) => request<CanvasData>(`/projects/${encodeURIComponent(projectId)}/canvas`),
  saveCanvas: (projectId: string, payload: { expected_revision: number; viewport: any; nodes: any[]; edges: any[] }) =>
    request<CanvasData>(`/projects/${encodeURIComponent(projectId)}/canvas`, { method: 'PUT', body: JSON.stringify(payload) }),
};

export function generateRequestId(): string {
  if (window.crypto?.randomUUID) return `req_${window.crypto.randomUUID()}`;
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function computeNodeDisplaySize(naturalW: number, naturalH: number, maxSide = 360) {
  const w = naturalW || 1024;
  const h = naturalH || 768;
  const ratio = w / h;
  if (ratio >= 1) {
    return { width: maxSide, height: Math.max(140, Math.round(maxSide / ratio)) };
  }
  return { width: Math.max(160, Math.round(maxSide * ratio)), height: maxSide };
}
