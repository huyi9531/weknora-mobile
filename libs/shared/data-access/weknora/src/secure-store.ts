import * as SecureStore from 'expo-secure-store';

const ACCESS_TOKEN_KEY = 'weknora.access_token';
const REFRESH_TOKEN_KEY = 'weknora.refresh_token';

let accessToken: string | null = null;
let refreshToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  return refreshToken;
}

export async function hydrateTokens(): Promise<void> {
  const [access, refresh] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
  ]);

  accessToken = access;
  refreshToken = refresh;
}

/**
 * Persist refresh before access: a refresh token is single-use and the server
 * revokes the old one, so the pair must be replaced together. Access is
 * deleted first so an interrupted write cannot leave a new access token
 * paired with an already-revoked refresh token.
 */
export async function saveTokens(access: string, refresh: string): Promise<void> {
  await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
  await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refresh);
  await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, access);

  accessToken = access;
  refreshToken = refresh;
}

export async function clearTokens(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  await Promise.all([SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY), SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY)]);
}
