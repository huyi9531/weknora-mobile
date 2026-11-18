import { File } from 'expo-file-system';
import { request, requestBase64 } from './http';
import type { WkDataResponse, WkKnowledgeDocument, WkListResponse, WkModel } from './types';

export async function listModels(type?: string): Promise<Array<WkModel>> {
  const query = type ? `?type=${encodeURIComponent(type)}` : '';
  const response = await request<WkListResponse<WkModel>>(`/models${query}`);
  const models = response.data ?? [];

  // The server accepts `type` but returns the full workspace list; keep the
  // client filter so a chat model can never be selected as an embedding model.
  return type ? models.filter((model) => model.type === type) : models;
}

export async function listDocuments(
  knowledgeBaseId: string,
  page = 1,
  pageSize = 50,
): Promise<{ items: Array<WkKnowledgeDocument>; total: number }> {
  const response = await request<WkListResponse<WkKnowledgeDocument>>(
    `/knowledge-bases/${knowledgeBaseId}/knowledge?page=${page}&page_size=${pageSize}`,
  );

  return { items: response.data ?? [], total: response.total ?? 0 };
}

export async function uploadDocumentFile(
  knowledgeBaseId: string,
  asset: { uri: string; name: string; mimeType?: string | null },
): Promise<WkKnowledgeDocument> {
  const form = new FormData();
  // Expo's fetch FormData supports Blob/File; the RN {uri,name,type} object is
  // rejected with "Unsupported FormDataPart implementation".
  form.append('file', new File(asset.uri), asset.name);
  form.append('fileName', asset.name);

  const response = await request<WkDataResponse<WkKnowledgeDocument>>(
    `/knowledge-bases/${knowledgeBaseId}/knowledge/file`,
    { method: 'POST', body: form },
  );

  return response.data;
}

export async function createManualDocument(
  knowledgeBaseId: string,
  title: string,
  content: string,
): Promise<WkKnowledgeDocument> {
  const response = await request<WkDataResponse<WkKnowledgeDocument>>(
    `/knowledge-bases/${knowledgeBaseId}/knowledge/manual`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, content, status: 'publish' }),
    },
  );

  return response.data;
}

export async function createUrlDocument(
  knowledgeBaseId: string,
  url: string,
  title?: string,
): Promise<WkKnowledgeDocument> {
  const response = await request<WkDataResponse<WkKnowledgeDocument>>(
    `/knowledge-bases/${knowledgeBaseId}/knowledge/url`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url, title: title ?? '' }),
    },
  );

  return response.data;
}

export async function deleteDocument(id: string): Promise<void> {
  await request(`/knowledge/${id}`, { method: 'DELETE' });
}

export async function reparseDocument(id: string): Promise<void> {
  await request(`/knowledge/${id}/reparse`, { method: 'POST' });
}

export async function cancelDocumentParse(id: string): Promise<void> {
  await request(`/knowledge/${id}/cancel-parse`, { method: 'POST' });
}

export async function previewDocument(id: string): Promise<{ contentType: string; base64: string }> {
  return requestBase64(`/knowledge/${id}/preview`);
}
