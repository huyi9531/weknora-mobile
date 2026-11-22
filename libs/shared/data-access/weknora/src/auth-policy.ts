/**
 * Only an explicit authentication rejection means the stored tokens are dead.
 * Timeouts and network/server failures must not erase a valid login: the app
 * would otherwise ask for credentials every time it starts without a stable
 * connection.
 */
export function isAuthFailure(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) {
    return false;
  }

  const status = (error as { status?: unknown }).status;

  return status === 401 || status === 403;
}
