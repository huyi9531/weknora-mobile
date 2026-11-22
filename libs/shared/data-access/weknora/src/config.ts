// The backend is part of the product and is never chosen by the user. During
// local development an explicit env override is still honoured, but release
// builds always talk to the built-in Guohe server.
const BUILT_IN_BASE_URL = 'https://mh.sgszai.com/weknora';

function normalizeBaseUrl(input: string): string {
  const value = input.trim();

  if (!value) {
    return BUILT_IN_BASE_URL;
  }

  return value.replace(/\/+$/, '').replace(/\/api\/v1$/i, '');
}

const devBaseUrl = process.env.NODE_ENV !== 'production' ? process.env.EXPO_PUBLIC_WEKNORA_API_URL : undefined;

export const DEFAULT_BASE_URL = normalizeBaseUrl(devBaseUrl || BUILT_IN_BASE_URL);

export function getBaseUrl(): string {
  return DEFAULT_BASE_URL;
}
