import { registrationErrorMessage, registrationPasswordHint, validateRegistration } from './registration';

const apiError = (status: number, message: string): { status: number; message: string } => ({ status, message });

const base = {
  username: 'new-user',
  email: 'new@example.com',
  password: 'goodpass1',
  confirmPassword: 'goodpass1',
};

describe('validateRegistration', () => {
  it('accepts a valid simple-policy registration', () => {
    expect(validateRegistration(base, false)).toBeNull();
  });

  it('accepts a valid complex-policy registration', () => {
    expect(validateRegistration({ ...base, password: 'GoodPass1!', confirmPassword: 'GoodPass1!' }, true)).toBeNull();
  });

  it('rejects usernames outside 2–50 characters', () => {
    expect(validateRegistration({ ...base, username: 'a' }, false)).toBe('用户名需为 2–50 个字符');
    expect(validateRegistration({ ...base, username: 'a'.repeat(51) }, false)).toBe('用户名需为 2–50 个字符');
  });

  it('rejects an invalid email', () => {
    expect(validateRegistration({ ...base, email: 'not-an-email' }, false)).toBe('请输入有效的邮箱');
  });

  it('rejects passwords shorter than 8 or longer than 32 characters', () => {
    expect(validateRegistration({ ...base, password: 'a1', confirmPassword: 'a1' }, false)).toBe('密码至少 8 位');
    expect(
      validateRegistration({ ...base, password: `a1${'x'.repeat(31)}`, confirmPassword: `a1${'x'.repeat(31)}` }, false),
    ).toBe('密码最多 32 位');
  });

  it('requires both a letter and a digit when complex policy is off', () => {
    expect(validateRegistration({ ...base, password: '12345678', confirmPassword: '12345678' }, false)).toBe(
      '密码需包含字母',
    );
    expect(validateRegistration({ ...base, password: 'abcdefgh', confirmPassword: 'abcdefgh' }, false)).toBe(
      '密码需包含数字',
    );
  });

  it('requires upper, lower, digit and special characters when complex policy is on', () => {
    expect(validateRegistration({ ...base, password: 'goodpass1', confirmPassword: 'goodpass1' }, true)).toBe(
      registrationPasswordHint(true),
    );
    expect(validateRegistration({ ...base, password: 'Goodpass1', confirmPassword: 'Goodpass1' }, true)).toBe(
      registrationPasswordHint(true),
    );
  });

  it('rejects a confirmation mismatch', () => {
    expect(validateRegistration({ ...base, confirmPassword: 'otherpass1' }, false)).toBe('两次输入的密码不一致');
  });
});

describe('registrationErrorMessage', () => {
  it('maps a disabled-registration response', () => {
    expect(registrationErrorMessage(apiError(403, 'Public registration is disabled'))).toBe('当前服务未开放自助注册');
  });

  it('maps duplicate email and username responses', () => {
    expect(registrationErrorMessage(apiError(400, 'user with this email already exists'))).toBe('该邮箱已注册');
    expect(registrationErrorMessage(apiError(400, 'user with this username already exists'))).toBe('该用户名已被使用');
  });

  it('maps password-policy responses to the policy hint', () => {
    expect(registrationErrorMessage(apiError(400, 'invalid password policy'))).toBe(registrationPasswordHint(false));
  });

  it('maps server and network failures', () => {
    expect(registrationErrorMessage(apiError(500, 'boom'))).toBe('服务暂时不可用，请稍后重试');
    expect(registrationErrorMessage(new Error('Network request failed'))).toBe('网络连接失败，请稍后重试');
  });

  it('falls back to the backend message', () => {
    expect(registrationErrorMessage(apiError(400, 'email is invalid'))).toBe('email is invalid');
  });
});
