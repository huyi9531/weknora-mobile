import { setBaseUrl } from './config';
import { rawRequest, request } from './http';
import { clearTokens, hydrateTokens, getAccessToken, getRefreshToken, saveTokens } from './secure-store';
import { clearAuthSession, setAuthSession, weknoraAuth$ } from './state';
import type { WkLoginResponse, WkMeResponse } from './types';

const HYDRATE_TIMEOUT_MS = 6_000;

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('请求超时')), timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

export interface LoginInput {
  baseUrl: string;
  email: string;
  password: string;
}

export async function login({ baseUrl, email, password }: LoginInput): Promise<WkLoginResponse> {
  setBaseUrl(baseUrl);

  const response = await rawRequest<WkLoginResponse>('/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  if (!response?.success || !response.token || !response.refresh_token) {
    throw new Error(response?.message || '登录失败：服务端没有返回 token');
  }

  await saveTokens(response.token, response.refresh_token);
  setAuthSession({
    user: response.user,
    tenant: response.active_tenant,
    memberships: response.memberships ?? [],
  });

  return response;
}

export async function hydrateAuth(): Promise<void> {
  try {
    await hydrateTokens();

    if (!getAccessToken() && !getRefreshToken()) {
      weknoraAuth$.isHydrated.set(true);

      return;
    }

    // If only the refresh token survived a partial write, `request` will
    // refresh through its 401 path. The race keeps a stale LAN server from
    // leaving the app on the splash screen forever.
    const response = await withTimeout(
      request<{ data: WkMeResponse }>('/auth/me', {}, { timeoutMs: HYDRATE_TIMEOUT_MS }),
      HYDRATE_TIMEOUT_MS,
    );
    const data = response?.data;

    if (!data?.user || !data.tenant) {
      throw new Error('当前用户信息不完整');
    }

    setAuthSession({
      user: data.user,
      tenant: data.tenant,
      memberships: data.memberships ?? [],
    });
  } catch {
    await clearTokens();
    clearAuthSession();
  } finally {
    weknoraAuth$.isHydrated.set(true);
  }
}

export async function logout(): Promise<void> {
  try {
    await request('/auth/logout', { method: 'POST' });
  } catch {
    // The local session is cleared even when the server call fails.
  }

  await clearTokens();
  clearAuthSession();
}
