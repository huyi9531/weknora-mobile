import { isAuthFailure } from './auth-policy';

describe('isAuthFailure', () => {
  it('treats 401 and 403 as session failures', () => {
    expect(isAuthFailure({ status: 401 })).toBe(true);
    expect(isAuthFailure({ status: 403 })).toBe(true);
  });

  it('keeps the local session on network, timeout, and server errors', () => {
    expect(isAuthFailure({ status: 408 })).toBe(false);
    expect(isAuthFailure({ status: 500 })).toBe(false);
    expect(isAuthFailure(new TypeError('Network request failed'))).toBe(false);
    expect(isAuthFailure(null)).toBe(false);
  });
});
