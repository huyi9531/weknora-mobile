import { request } from './http';
import type { WkDataResponse, WkListResponse, WkSession } from './types';

export interface SessionPage {
  items: Array<WkSession>;
  total: number;
  page: number;
  pageSize: number;
}

export async function listSessions(page = 1, pageSize = 20, keyword = ''): Promise<SessionPage> {
  const search = keyword.trim() ? `&keyword=${encodeURIComponent(keyword.trim())}` : '';
  const response = await request<WkListResponse<WkSession>>(`/sessions?page=${page}&page_size=${pageSize}${search}`);

  return {
    items: response.data ?? [],
    total: response.total ?? response.data?.length ?? 0,
    page: response.page ?? page,
    pageSize: response.page_size ?? pageSize,
  };
}

export async function createSession(title = ''): Promise<WkSession> {
  const response = await request<WkDataResponse<WkSession>>('/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(title ? { title } : {}),
  });

  return response.data;
}

export async function getSession(id: string): Promise<WkSession> {
  const response = await request<WkDataResponse<WkSession>>(`/sessions/${id}`);

  return response.data;
}

export async function renameSession(id: string, title: string): Promise<void> {
  await request(`/sessions/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

export async function deleteSession(id: string): Promise<void> {
  await request(`/sessions/${id}`, { method: 'DELETE' });
}

export async function pinSession(id: string): Promise<void> {
  await request(`/sessions/${id}/pin`, { method: 'POST' });
}

export async function unpinSession(id: string): Promise<void> {
  await request(`/sessions/${id}/pin`, { method: 'DELETE' });
}

export async function stopSession(sessionId: string, messageId: string): Promise<void> {
  await request(`/sessions/${sessionId}/stop`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message_id: messageId }),
  });
}
