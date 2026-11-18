import { appStorageService } from '@open-webui-react-native/shared/data-access/storage';

export const DEFAULT_BASE_URL = process.env.EXPO_PUBLIC_WEKNORA_API_URL?.trim() || 'http://localhost:8080';

export function normalizeBaseUrl(input: string): string {
  let value = (input ?? '').trim();

  if (!value) {
    return '';
  }

  if (!/^https?:\/\//i.test(value)) {
    value = `http://${value}`;
  }

  return value.replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
}

export function getBaseUrl(): string {
  return normalizeBaseUrl(appStorageService.weknoraApiUrl.get() || DEFAULT_BASE_URL);
}

export function setBaseUrl(url: string): void {
  appStorageService.weknoraApiUrl.set(normalizeBaseUrl(url));
}
