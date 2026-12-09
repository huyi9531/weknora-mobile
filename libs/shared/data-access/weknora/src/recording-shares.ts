import { getBaseUrl } from './config';
import { request } from './http';
import type { WkDataResponse, WkListResponse, WkRecordingShare } from './types';

/** The only lifetimes the server accepts. 7 is the default when omitted. */
export type RecordingShareTTL = 1 | 3 | 7;

export interface CreateRecordingShareInput {
  recordingId: string;
  title: string;
  /** Rendered on the device by renderRecordingShareText, so the server never
   *  needs a copy of the recording (drafts are deleted after 24 hours). */
  markdown: string;
  ttlDays?: RecordingShareTTL;
}

/**
 * Creates (or returns) the live public link for a recording. The endpoint is
 * idempotent per recording: tapping share twice hands back the same URL instead
 * of minting a second capability.
 */
export async function createRecordingShare(input: CreateRecordingShareInput): Promise<WkRecordingShare> {
  const response = await request<WkDataResponse<WkRecordingShare>>('/recording-shares', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      recording_id: input.recordingId,
      title: input.title,
      markdown: input.markdown,
      ...(input.ttlDays ? { ttl_days: input.ttlDays } : {}),
    }),
  });

  return response.data;
}

/** Returns the live link for a recording, or null when there is none. */
export async function getRecordingShare(recordingId: string): Promise<WkRecordingShare | null> {
  const query = new URLSearchParams({ recording_id: recordingId });
  const response = await request<WkListResponse<WkRecordingShare>>(`/recording-shares?${query.toString()}`);
  const shares = response.data ?? [];

  return shares[0] ?? null;
}

export async function revokeRecordingShare(id: string): Promise<void> {
  await request(`/recording-shares/${id}`, { method: 'DELETE' });
}

/**
 * Share links live at the origin root (`/share/<token>`), not under the API's
 * mount prefix: whoever receives the link sees this URL, and the prefix names
 * the upstream project. `path` from the API already starts with `/share/`.
 */
function shareOrigin(): string {
  const base = getBaseUrl();

  try {
    return new URL(base).origin;
  } catch {
    return base.replace(/\/+$/, '');
  }
}

/** Full human-facing URL, built from the origin the app talks to. */
export function recordingShareUrl(share: Pick<WkRecordingShare, 'path'>): string {
  return `${shareOrigin()}${share.path}`;
}

/** Full Markdown URL — what an external agent should fetch. */
export function recordingShareMarkdownUrl(share: Pick<WkRecordingShare, 'markdown_path'>): string {
  return `${shareOrigin()}${share.markdown_path}`;
}
