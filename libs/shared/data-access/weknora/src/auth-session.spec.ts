import { parseAuthSession } from './auth-session';

const validSession = {
  user: { id: 'user-1', email: 'demo@guohe.local', username: 'demo' },
  tenant: { id: 1, name: '果核演示空间' },
  memberships: [{ tenant_id: 1, tenant_name: '果核演示空间', role: 'owner' }],
};

describe('parseAuthSession', () => {
  it('restores a complete cached session', () => {
    expect(parseAuthSession(JSON.stringify(validSession))).toEqual(validSession);
  });

  it('returns null for malformed JSON and missing fields', () => {
    expect(parseAuthSession('{')).toBeNull();
    expect(parseAuthSession(undefined)).toBeNull();
    expect(parseAuthSession(JSON.stringify({ user: { id: 'user-1' } }))).toBeNull();
    expect(parseAuthSession(JSON.stringify({ ...validSession, tenant: { id: '1', name: 'x' } }))).toBeNull();
  });
});
