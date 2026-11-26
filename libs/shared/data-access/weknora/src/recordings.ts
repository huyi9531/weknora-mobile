import { File } from 'expo-file-system';
import { request } from './http';
import type { WkDataResponse, WkListResponse, WkRecording, WkRecordingExport, WkRecordingSummary } from './types';

const UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;

export interface RecordingUploadAsset {
  uri: string;
  name: string;
  mimeType?: string | null;
}

export interface CreateRecordingInput {
  id: string;
  title: string;
  durationSeconds: number;
  source?: 'card' | 'upload';
  deviceId?: string;
  /** Card serial; the server rejects card audio that is not from an owned card. */
  cardSn?: string;
}

export async function createRecording(asset: RecordingUploadAsset, input: CreateRecordingInput): Promise<WkRecording> {
  const form = new FormData();
  // Expo fetch requires a File/Blob part; RN's {uri,name,type} object is
  // rejected with "Unsupported FormDataPart implementation".
  form.append('audio', new File(asset.uri), asset.name);
  form.append('id', input.id);
  form.append('title', input.title);
  form.append('duration_seconds', String(input.durationSeconds));
  form.append('source', input.source ?? 'card');

  if (input.deviceId) {
    form.append('device_id', input.deviceId);
  }

  if (input.cardSn) {
    form.append('card_sn', input.cardSn);
  }
  const response = await request<WkDataResponse<WkRecording>>(
    '/recordings',
    {
      method: 'POST',
      body: form,
    },
    { timeoutMs: UPLOAD_TIMEOUT_MS },
  );

  return response.data;
}

export async function listRecordings(
  cursor?: string,
  limit = 20,
): Promise<{ items: Array<WkRecording>; nextCursor: string | null }> {
  const query = new URLSearchParams({ limit: String(limit) });

  if (cursor) {
    query.set('cursor', cursor);
  }
  const response = await request<WkListResponse<WkRecording>>(`/recordings?${query.toString()}`);

  return { items: response.data ?? [], nextCursor: response.next_cursor ?? null };
}

export async function getRecording(id: string): Promise<WkRecording> {
  const response = await request<WkDataResponse<WkRecording>>(`/recordings/${id}`);

  return response.data;
}

export async function patchRecording(
  id: string,
  input: { title?: string; summary?: WkRecordingSummary },
): Promise<WkRecording> {
  const response = await request<WkDataResponse<WkRecording>>(`/recordings/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });

  return response.data;
}

export async function retryRecording(id: string, stage: 'transcribe' | 'summarize'): Promise<void> {
  await request(`/recordings/${id}/retry`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ stage }),
  });
}

export async function saveRecordingToKb(
  id: string,
  input: {
    knowledgeBaseId: string;
    includeTranscript?: boolean;
    includeAudio?: boolean;
  },
): Promise<WkRecordingExport> {
  const response = await request<WkDataResponse<WkRecordingExport>>(`/recordings/${id}/save`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      knowledge_base_id: input.knowledgeBaseId,
      include_transcript: input.includeTranscript ?? true,
      include_audio: input.includeAudio ?? false,
    }),
  });

  return response.data;
}

export async function deleteRecording(id: string): Promise<void> {
  await request(`/recordings/${id}`, { method: 'DELETE' });
}
