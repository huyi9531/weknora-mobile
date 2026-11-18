import { request } from './http';
import type { WkKnowledgeBase, WkListResponse } from './types';

export async function listKnowledgeBases(): Promise<Array<WkKnowledgeBase>> {
  const response = await request<WkListResponse<WkKnowledgeBase>>('/knowledge-bases');

  return response.data ?? [];
}

export async function getKnowledgeBase(id: string): Promise<WkKnowledgeBase> {
  const response = await request<{ data: WkKnowledgeBase }>(`/knowledge-bases/${id}`);

  return response.data;
}

export async function createKnowledgeBase(input: {
  name: string;
  description?: string;
  embeddingModelId: string;
}): Promise<WkKnowledgeBase> {
  const response = await request<{ data: WkKnowledgeBase }>('/knowledge-bases', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      description: input.description ?? '',
      embedding_model_id: input.embeddingModelId,
    }),
  });

  return response.data;
}

export async function deleteKnowledgeBase(id: string): Promise<void> {
  await request(`/knowledge-bases/${id}`, { method: 'DELETE' });
}

export async function updateKnowledgeBase(
  id: string,
  input: { name: string; description?: string },
): Promise<WkKnowledgeBase> {
  const response = await request<{ data: WkKnowledgeBase }>(`/knowledge-bases/${id}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: input.name,
      description: input.description ?? '',
    }),
  });

  return response.data;
}

export async function toggleKnowledgeBasePin(id: string): Promise<WkKnowledgeBase> {
  const response = await request<{ data: WkKnowledgeBase }>(`/knowledge-bases/${id}/pin`, {
    method: 'PUT',
  });

  return response.data;
}
