import { encode } from 'base64-arraybuffer';
import { isAuthFailure } from './auth-policy';
import { getBaseUrl } from './config';
import { clearTokens, getAccessToken, getRefreshToken, saveTokens } from './secure-store';
import { clearAuthSession } from './state';
import type { WkRefreshResponse } from './types';

export class WkApiError extends Error {
  public readonly status: number;
  public readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'WkApiError';
    this.status = status;
    this.details = details;
  }
}

export interface WkRequestOptions {
  auth?: boolean;
  retry?: boolean;
  timeoutMs?: number;
}

export const apiErrorMessage = (body: unknown, fallback: string): string => {
  if (!body || typeof body !== 'object') {
    return fallback;
  }

  const record = body as Record<string, unknown>;
  const error = record.error;

  if (typeof error === 'string') {
    return error;
  }

  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string') {
    return (error as { message: string }).message;
  }

  if (typeof record.message === 'string') {
    return record.message;
  }

  return fallback;
};

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal ?? undefined;
  let timedOut = false;

  const abortFromOutside = (): void => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', abortFromOutside, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (timedOut) {
      throw new WkApiError(408, '请求超时，请检查网络后重试');
    }

    throw error;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromOutside);
  }
}

export async function rawRequest<T>(
  path: string,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<T> {
  const response = await fetchWithTimeout(`${getBaseUrl()}/api/v1${path}`, init, timeoutMs);

  if (!response.ok) {
    const body = await readBody(response);
    throw new WkApiError(response.status, apiErrorMessage(body, response.statusText || 'Request failed'), body);
  }

  return (await readBody(response)) as T;
}

let refreshPromise: Promise<void> | null = null;

export function refreshAccessToken(): Promise<void> {
  refreshPromise ??= (async () => {
    const refreshToken = getRefreshToken();

    if (!refreshToken) {
      throw new WkApiError(401, 'No refresh token available');
    }

    const response = await rawRequest<WkRefreshResponse>('/auth/refresh', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });

    if (!response.access_token || !response.refresh_token) {
      throw new WkApiError(401, 'Refresh response did not contain a token pair');
    }

    // Refresh first, access second: the old refresh token is revoked by the server.
    await saveTokens(response.access_token, response.refresh_token);
  })()
    .catch(async (error: unknown) => {
      if (isAuthFailure(error)) {
        await clearTokens();
        clearAuthSession();
      }

      throw error;
    })
    .finally(() => {
      refreshPromise = null;
    });

  return refreshPromise;
}

export async function request<T>(path: string, init: RequestInit = {}, options: WkRequestOptions = {}): Promise<T> {
  const { auth = true, retry = true, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const headers = new Headers(init.headers);

  if (auth) {
    const token = getAccessToken();

    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const response = await fetchWithTimeout(`${getBaseUrl()}/api/v1${path}`, { ...init, headers }, timeoutMs);

  if (response.status === 401 && auth && retry) {
    await refreshAccessToken();

    return request<T>(path, init, { ...options, retry: false });
  }

  if (!response.ok) {
    const body = await readBody(response);
    throw new WkApiError(response.status, apiErrorMessage(body, response.statusText || 'Request failed'), body);
  }

  return (await readBody(response)) as T;
}

export interface WkBinaryResponse {
  contentType: string;
  base64: string;
}

export async function requestBase64(
  path: string,
  init: RequestInit = {},
  options: WkRequestOptions = {},
): Promise<WkBinaryResponse> {
  const { auth = true, retry = true, timeoutMs = 30_000 } = options;
  const headers = new Headers(init.headers);

  if (auth) {
    const token = getAccessToken();

    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const response = await fetchWithTimeout(`${getBaseUrl()}/api/v1${path}`, { ...init, headers }, timeoutMs);

  if (response.status === 401 && auth && retry) {
    await refreshAccessToken();

    return requestBase64(path, init, { ...options, retry: false });
  }

  if (!response.ok) {
    const body = await readBody(response);
    throw new WkApiError(response.status, apiErrorMessage(body, response.statusText || 'Request failed'), body);
  }

  const buffer = await response.arrayBuffer();

  return {
    contentType: response.headers.get('content-type') || 'application/octet-stream',
    base64: encode(buffer),
  };
}
