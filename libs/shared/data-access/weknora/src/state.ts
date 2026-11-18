import { observable } from '@legendapp/state';
import type { WkMembership, WkTenant, WkUser } from './types';

export interface WkAuthState {
  isAuthenticated: boolean;
  isHydrated: boolean;
  user: WkUser | null;
  tenant: WkTenant | null;
  memberships: Array<WkMembership>;
}

export const weknoraAuth$ = observable<WkAuthState>({
  isAuthenticated: false,
  isHydrated: false,
  user: null,
  tenant: null,
  memberships: [],
});

export function setAuthSession(payload: { user: WkUser; tenant: WkTenant; memberships: Array<WkMembership> }): void {
  weknoraAuth$.set({
    isAuthenticated: true,
    isHydrated: true,
    user: payload.user,
    tenant: payload.tenant,
    memberships: payload.memberships ?? [],
  });
}

export function clearAuthSession(): void {
  weknoraAuth$.set({
    isAuthenticated: false,
    isHydrated: true,
    user: null,
    tenant: null,
    memberships: [],
  });
}
