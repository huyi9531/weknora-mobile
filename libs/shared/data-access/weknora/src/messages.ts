import { request } from './http';
import type { WkListResponse, WkMessage } from './types';

export async function loadMessages(sessionId: string, limit = 50, beforeTime?: string): Promise<Array<WkMessage>> {
  const before = beforeTime ? `&before_time=${encodeURIComponent(beforeTime)}` : '';
  const response = await request<WkListResponse<WkMessage>>(`/messages/${sessionId}/load?limit=${limit}${before}`);

  return response.data ?? [];
}

export async function deleteMessage(sessionId: string, messageId: string): Promise<void> {
  await request(`/messages/${sessionId}/${messageId}`, { method: 'DELETE' });
}
