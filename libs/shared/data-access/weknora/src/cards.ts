import { request } from './http';
import type { WkDataResponse, WkListResponse } from './types';

/**
 * Card ownership lives on the server: one card belongs to exactly one account,
 * follows that account across devices, and is released only by its owner. The
 * phone keeps a local copy so the card still works offline.
 */
export type WkCardState = 'mine' | 'other' | 'unbound';

export interface WkCardBinding {
  sn: string;
  mac: string;
  device_name: string;
  bound_at: string;
}

/** Reports whether a card is ours, someone else's, or still unclaimed. */
export async function lookupCard(mac: string): Promise<WkCardState> {
  const query = new URLSearchParams({ mac });
  const response = await request<WkDataResponse<{ state: WkCardState }>>(`/cards/lookup?${query.toString()}`);

  return response.data?.state ?? 'unbound';
}

/** Idempotent for the owner; a card owned by another account fails with 409. */
export async function bindCard(input: { sn?: string | null; mac: string; name?: string }): Promise<WkCardBinding> {
  const response = await request<WkDataResponse<WkCardBinding>>('/cards/bind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sn: input.sn ?? '', mac: input.mac, name: input.name ?? '' }),
  });

  return response.data;
}

/** Only the owner may unbind. Either identifier is enough (SN preferred). */
export async function unbindCard(input: { sn?: string | null; mac?: string | null }): Promise<void> {
  const query = new URLSearchParams();

  if (input.sn) {
    query.set('sn', input.sn);
  }

  if (input.mac) {
    query.set('mac', input.mac);
  }

  await request(`/cards/bind?${query.toString()}`, { method: 'DELETE' });
}

/** Used after sign-in on a new phone to rediscover the account's cards. */
export async function listMyCards(): Promise<Array<WkCardBinding>> {
  const response = await request<WkListResponse<WkCardBinding>>('/cards');

  return response.data ?? [];
}
