import type { WkMembership, WkTenant, WkUser } from './types';

export interface WkAuthSession {
  user: WkUser;
  tenant: WkTenant;
  memberships: Array<WkMembership>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

const isUser = (value: unknown): value is WkUser =>
  isRecord(value) && typeof value.id === 'string' && typeof value.email === 'string';

const isTenant = (value: unknown): value is WkTenant =>
  isRecord(value) && typeof value.id === 'number' && Number.isFinite(value.id) && typeof value.name === 'string';

const isMembership = (value: unknown): value is WkMembership =>
  isRecord(value) &&
  typeof value.tenant_id === 'number' &&
  typeof value.tenant_name === 'string' &&
  typeof value.role === 'string';

/**
 * Restores the last confirmed login so a cold start does not depend on the
 * network. Tokens still decide access; this snapshot only keeps the user
 * experience alive while `/auth/me` is being validated in the background.
 */
export function parseAuthSession(raw: string | null | undefined): WkAuthSession | null {
  if (!raw) {
    return null;
  }

  try {
    const value: unknown = JSON.parse(raw);

    if (!isRecord(value) || !isUser(value.user) || !isTenant(value.tenant)) {
      return null;
    }

    const memberships = Array.isArray(value.memberships) ? value.memberships.filter(isMembership) : [];

    return {
      user: value.user,
      tenant: value.tenant,
      memberships,
    };
  } catch {
    return null;
  }
}
