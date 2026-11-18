import { request } from './http';
import type { WkListResponse, WkSearchResult } from './types';

export async function hybridSearch(knowledgeBaseId: string, queryText: string): Promise<Array<WkSearchResult>> {
  const response = await request<WkListResponse<WkSearchResult>>(`/knowledge-bases/${knowledgeBaseId}/hybrid-search`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ query_text: queryText }),
  });

  return response.data ?? [];
}
