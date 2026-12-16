import { File, UploadType, type UploadResult } from 'expo-file-system';
import { getBaseUrl } from './config';
import { apiErrorMessage, refreshAccessToken, request, WkApiError } from './http';
import { getAccessToken } from './secure-store';
import type { WkDataResponse, WkListResponse, WkRecording, WkRecordingExport, WkRecordingSummary } from './types';

const UPLOAD_TIMEOUT_MS = 30 * 60 * 1000;

const mimeTypeForName = (name: string): string => {
  switch (/\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase()) {
    case 'ogg':
      return 'audio/ogg';
    case 'm4a':
      return 'audio/mp4';
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'flac':
      return 'audio/flac';
    case 'aac':
      return 'audio/aac';
    default:
      return 'application/octet-stream';
  }
};

const logSync = (event: string, fields: Record<string, unknown>): void => {
  try {
    console.log(`[GuoheSync] ${event} ${JSON.stringify(fields)}`);
  } catch {
    console.log(`[GuoheSync] ${event}`);
  }
};

const parseBody = (raw: string): unknown => {
  if (!raw) {
    return null;
  }

  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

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
  const parameters: Record<string, string> = {
    id: input.id,
    title: input.title,
    duration_seconds: String(input.durationSeconds),
    source: input.source ?? 'card',
  };

  if (input.deviceId) {
    parameters.device_id = input.deviceId;
  }

  if (input.cardSn) {
    parameters.card_sn = input.cardSn;
  }

  // Stream the file straight from disk with the native multipart upload. The
  // old FormData path read the whole file into JS memory (twice) before the
  // request even started, which blew the JS heap on multi-hour recordings.
  const uploadOnce = async (token: string | null): Promise<UploadResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

    try {
      return await new File(asset.uri).upload(`${getBaseUrl()}/api/v1/recordings`, {
        httpMethod: 'POST',
        uploadType: UploadType.MULTIPART,
        fieldName: 'audio',
        mimeType: asset.mimeType ?? mimeTypeForName(asset.name),
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        parameters,
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        logSync('upload_timeout', { id: input.id, timeoutMs: UPLOAD_TIMEOUT_MS });

        throw new WkApiError(408, '请求超时，请检查网络后重试');
      }

      logSync('upload_http_error', {
        id: input.id,
        message: error instanceof Error ? error.message : String(error),
      });

      throw error;
    } finally {
      clearTimeout(timer);
    }
  };

  let result = await uploadOnce(getAccessToken());

  if (result.status === 401) {
    logSync('upload_401_refresh', { id: input.id });
    await refreshAccessToken();
    result = await uploadOnce(getAccessToken());
  }

  const body = parseBody(result.body);

  if (result.status < 200 || result.status >= 300) {
    const message = apiErrorMessage(body, `Request failed (${result.status})`);

    logSync('upload_http_failed', {
      id: input.id,
      status: result.status,
      durationSeconds: input.durationSeconds,
      message,
    });

    throw new WkApiError(result.status, message, body);
  }

  const data = (body as WkDataResponse<WkRecording> | null)?.data;

  if (!data) {
    logSync('upload_bad_response', { id: input.id, status: result.status, bodyLength: result.body.length });

    throw new WkApiError(result.status, '录音上传响应异常', body);
  }

  return data;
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
