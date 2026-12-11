export type ExecutionMode = 'mock' | 'runninghub_workflow' | 'runninghub_webapp' | 'model_api';

export type ModelProviderType = 'openai_images' | 'openai_chat_image' | 'gemini_native';

export interface ModelEndpoint {
  id: string;
  name: string;
  provider_type: ModelProviderType;
  base_url: string;
  api_key: string;
  model_name: string;
  supports_reference_image: boolean;
  enabled: boolean;
  is_configured?: boolean;
}

export interface HealthInfo {
  mode: 'mock' | 'live';
  version: string;
}

export interface SettingsInfo {
  base_url: string;
  mock_mode: boolean;
  api_key: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  cover_asset_id: string | null;
  cover_url: string | null;
  image_count: number;
  created_at: string;
  updated_at: string;
}

export interface UiField {
  key: string;
  label: string;
  type: 'image' | 'mask' | 'select' | 'slider' | 'number' | 'textarea' | 'text';
  required?: boolean;
  options?: string[];
  option_labels?: Record<string, string>;
  min?: number;
  max?: number;
  step?: number;
  default?: any;
  visible_if?: Record<string, any>;
  required_if?: Record<string, any>;
}

export interface NodeFieldMapping {
  nodeId: string;
  fieldName: string;
}

export interface Template {
  id: string;
  name: string;
  category: 'spatial' | 'graphic' | 'refine';
  description: string;
  execution_mode: ExecutionMode;
  runninghub_id: string | null;
  is_bound: boolean;
  field_mappings: Record<string, NodeFieldMapping>;
  ui_schema: { fields: UiField[] };
}

export interface Asset {
  id: string;
  project_id: string;
  kind: 'upload' | 'mask' | 'output';
  url: string;
  width: number;
  height: number;
  mime_type: string;
  is_adopted: boolean;
  parent_asset_id: string | null;
  source_task_id: string | null;
  created_at: string;
}

export interface Task {
  id: string;
  client_request_id: string;
  project_id: string;
  template_id: string;
  source_node_id: string | null;
  parent_asset_id: string | null;
  inputs: Record<string, any>;
  effective_inputs: Record<string, any>;
  execution_mode: ExecutionMode;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  progress: number;
  remote_task_id: string | null;
  error_message: string | null;
  cost_info: Record<string, any>;
  output_asset_ids: string[];
  output_assets: Asset[];
  created_at: string;
  updated_at: string;
}

export interface CanvasNode {
  id: string;
  asset_id: string;
  url: string;
  title: string;
  kind: 'upload' | 'output' | 'mask';
  x: number;
  y: number;
  width: number;
  height: number;
  template_id?: string | null;
  task_id?: string | null;
  parent_asset_id?: string | null;
  prompt?: string;
}

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasData {
  project_id: string;
  revision: number;
  viewport: CanvasViewport;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface CanvasPlaceholder {
  id: string;
  task_id: string;
  source_node_id: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  aspect_label: string;
  progress: number;
  template_name: string;
  index: number;
}
