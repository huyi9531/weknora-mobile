import { observable } from '@legendapp/state';
import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';
import { parseAuthSession, type WkAuthSession } from './auth-session';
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

export const getCachedAuthSession = (): WkAuthSession | null =>
  parseAuthSession(appStorageService.weknoraAuthSession.get());

export function setAuthSession(payload: WkAuthSession): void {
  weknoraAuth$.set({
    isAuthenticated: true,
    isHydrated: true,
    user: payload.user,
    tenant: payload.tenant,
    memberships: payload.memberships ?? [],
  });

  appStorageService.weknoraAuthSession.set(JSON.stringify(payload));
}

export function clearAuthSession(): void {
  weknoraAuth$.set({
    isAuthenticated: false,
    isHydrated: true,
    user: null,
    tenant: null,
    memberships: [],
  });

  appStorageService.weknoraAuthSession.remove();
}
