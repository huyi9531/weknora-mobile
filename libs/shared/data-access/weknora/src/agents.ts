import { request } from './http';
import type { WkAgent, WkDataResponse, WkListResponse } from './types';

export async function listAgents(): Promise<Array<WkAgent>> {
  const response = await request<WkListResponse<WkAgent>>('/agents');

  return response.data ?? [];
}

export async function getAgent(id: string): Promise<WkAgent> {
  const response = await request<WkDataResponse<WkAgent>>(`/agents/${id}`);

  return response.data;
}
