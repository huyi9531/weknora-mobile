/* eslint-disable @typescript-eslint/naming-convention -- wire payloads use WeKnora's snake_case keys */
export type WkRole = 'user' | 'assistant' | 'system';

export interface WkUser {
  id: string;
  email: string;
  username?: string;
  avatar?: string;
  is_system_admin?: boolean;
}

export interface WkTenant {
  id: number;
  name: string;
  description?: string;
}

export interface WkMembership {
  tenant_id: number;
  tenant_name: string;
  role: string;
}

export interface WkSession {
  id: string;
  title: string;
  description?: string;
  tenant_id?: number;
  user_id?: string;
  is_pinned?: boolean;
  last_request_state?: {
    agent_enabled?: boolean;
    agent_id?: string;
    web_search_enabled?: boolean;
  };
  created_at: string;
  updated_at: string;
}

export interface WkAsrConfig {
  enabled: boolean;
  model_id: string;
  language?: string;
}

export interface WkKnowledgeBase {
  id: string;
  name: string;
  description?: string;
  type?: string;
  embedding_model_id?: string;
  asr_config?: WkAsrConfig;
  knowledge_count?: number;
  chunk_count?: number;
  is_processing?: boolean;
  creator_name?: string;
  is_pinned?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface WkKnowledgeDocument {
  id: string;
  knowledge_base_id: string;
  title: string;
  description?: string;
  type?: string;
  source?: string;
  file_name?: string;
  file_type?: string;
  file_size?: number;
  parse_status: string;
  error_message?: string;
  created_at?: string;
  updated_at?: string;
}

export interface WkModel {
  id: string;
  name: string;
  type: string;
  source?: string;
  /** Platform-wide model; tenant users can use it but cannot edit it. */
  is_builtin?: boolean;
  /** Workspace or deployment default for its type. */
  is_default?: boolean;
  /** Purposes this model is the default for (model types or "Utility"). */
  default_for?: Array<string>;
}

export interface WkSearchResult {
  id: string;
  knowledge_id?: string;
  knowledge_title?: string;
  content?: string;
  score?: number;
  chunk_index?: number;
  match_type?: number;
}

export interface WkCollaborationProgress {
  phase?: string;
  tool_name?: string;
  tool_call_id?: string;
  iteration?: number;
  updated_at?: string;
}

export interface WkCollaborationTask {
  id: string;
  name: string;
  display_name?: string;
  status: string;
  progress?: WkCollaborationProgress;
  latest_message?: string;
  run_id?: string;
  session_id?: string;
}

export interface WkReference {
  id: string;
  chunk_ids?: Array<string>;
  knowledge_id?: string;
  knowledge_base_id?: string;
  knowledge_title?: string;
  knowledge_filename?: string;
  content?: string;
  score?: number;
  chunk_index?: number;
  start_at?: number;
  end_at?: number;
  chunk_type?: string;
  match_type?: string;
  image_info?: unknown;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface WkMessage {
  id: string;
  session_id: string;
  request_id?: string;
  content: string;
  role: WkRole;
  knowledge_references?: Array<WkReference>;
  is_completed?: boolean;
  agent_steps?: Array<Record<string, unknown>>;
  created_at: string;
  updated_at?: string;
  deleted_at?: string | null;
}

export interface WkAgentConfig {
  agent_mode?: string;
  model_id?: string;
  rerank_model_id?: string;
  kb_selection_mode?: string;
  knowledge_bases?: Array<string>;
  web_search_enabled?: boolean;
  [key: string]: unknown;
}

export interface WkAgent {
  id: string;
  name: string;
  description?: string;
  is_builtin?: boolean;
  config: WkAgentConfig;
  created_at?: string;
  updated_at?: string;
}

export interface WkAuthConfig {
  success: boolean;
  registration_mode: string;
  complex_password_enabled: boolean;
}

export interface WkRegisterResponse {
  success: boolean;
  message?: string;
  user: WkUser;
}

export interface WkLoginResponse {
  success: boolean;
  message?: string;
  user: WkUser;
  active_tenant: WkTenant;
  memberships: Array<WkMembership>;
  token: string;
  refresh_token: string;
}

export interface WkRefreshResponse {
  success: boolean;
  access_token: string;
  refresh_token: string;
}

export interface WkMeResponse {
  user: WkUser;
  tenant: WkTenant;
  memberships: Array<WkMembership>;
  [key: string]: unknown;
}

export interface WkListResponse<T> {
  success: boolean;
  data: Array<T>;
  total?: number;
  page?: number;
  page_size?: number;
  next_cursor?: string | null;
}

export interface WkDataResponse<T> {
  success: boolean;
  data: T;
}

export interface WkStreamEvent {
  id?: string;
  response_type: string;
  content?: string;
  done?: boolean;
  session_id?: string;
  message_id?: string;
  assistant_message_id?: string;
  knowledge_references?: Array<WkReference>;
  data?: Record<string, unknown> & {
    event_id?: string;
    replace?: boolean;
    truncated?: boolean;
    final_content?: string;
    error?: string;
    assistant_message_id?: string;
    user_message_id?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export type WkRecordingStatus = 'transcribing' | 'summarizing' | 'ready' | 'archived' | 'failed';

export interface WkRecordingSummaryPoint {
  text: string;
  start_ms?: number;
  end_ms?: number;
  evidence?: string;
}

export interface WkRecordingSummaryTodo {
  task: string;
  owner?: string;
  due?: string;
  start_ms?: number;
  evidence?: string;
}

export interface WkRecordingSummary {
  title: string;
  tldr: string;
  key_points: Array<WkRecordingSummaryPoint>;
  decisions?: Array<WkRecordingSummaryPoint>;
  todos?: Array<WkRecordingSummaryTodo>;
  risks?: Array<WkRecordingSummaryPoint>;
  open_questions?: Array<string>;
  generated_at?: string;
  model?: string;
}

export interface WkRecordingTranscriptSegment {
  start_ms: number;
  end_ms: number;
  text: string;
}

export interface WkRecordingTranscript {
  text: string;
  provider?: string;
  segments: Array<WkRecordingTranscriptSegment>;
}

export interface WkRecordingExport {
  id: string;
  recording_id: string;
  knowledge_base_id: string;
  knowledge_id: string;
  audio_knowledge_id?: string;
  created_at: string;
  updated_at: string;
}

export interface WkRecording {
  id: string;
  title: string;
  status: WkRecordingStatus;
  source: string;
  device_id?: string;
  duration_seconds: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  transcript?: WkRecordingTranscript;
  summary?: WkRecordingSummary;
  exports: Array<WkRecordingExport>;
  error?: {
    stage?: string;
    code: string;
    message?: string;
  };
  created_at: string;
  updated_at: string;
}

// A public, read-only snapshot of one recording. `path` is relative to the API
// base (nginx strips the /weknora prefix before the request reaches the
// backend), so the app builds the full URL with `recordingShareUrl`.
export interface WkRecordingShare {
  id: string;
  path: string;
  markdown_path: string;
  recording_id: string;
  title: string;
  expires_at: string;
  access_count: number;
  last_accessed_at?: string;
  created_at: string;
}
