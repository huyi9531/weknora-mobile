export interface RegistrationInput {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SPECIAL_CHARACTER_PATTERN = /[!@#$%^&*()_+\-=[\]{}|;:,.<>?]/;

export const registrationPasswordHint = (complexPasswordEnabled: boolean): string =>
  complexPasswordEnabled
    ? '密码需为 8–32 位，并包含大小写字母、数字和特殊字符'
    : '密码需为 8–32 位，并同时包含字母和数字';

export function validateRegistration(input: RegistrationInput, complexPasswordEnabled: boolean): string | null {
  const username = input.username.trim();
  const usernameLength = Array.from(username).length;

  if (usernameLength < 2 || usernameLength > 50) {
    return '用户名需为 2–50 个字符';
  }

  if (!EMAIL_PATTERN.test(input.email.trim())) {
    return '请输入有效的邮箱';
  }

  const passwordLength = Array.from(input.password).length;

  if (passwordLength < 8) {
    return '密码至少 8 位';
  }

  if (passwordLength > 32) {
    return '密码最多 32 位';
  }

  if (complexPasswordEnabled) {
    const hasUpper = /[A-Z]/.test(input.password);
    const hasLower = /[a-z]/.test(input.password);
    const hasDigit = /\d/.test(input.password);

    if (!hasUpper || !hasLower || !hasDigit || !SPECIAL_CHARACTER_PATTERN.test(input.password)) {
      return registrationPasswordHint(true);
    }
  } else {
    if (!/[A-Za-z]/.test(input.password)) {
      return '密码需包含字母';
    }

    if (!/\d/.test(input.password)) {
      return '密码需包含数字';
    }
  }

  if (input.password !== input.confirmPassword) {
    return '两次输入的密码不一致';
  }

  return null;
}

const apiError = (error: unknown): { status: number; message: string } | null => {
  if (typeof error !== 'object' || error === null) {
    return null;
  }

  const { status, message } = error as { status?: unknown; message?: unknown };

  return typeof status === 'number' && typeof message === 'string' ? { status, message } : null;
};

export function registrationErrorMessage(error: unknown): string {
  const api = apiError(error);

  if (api) {
    if (api.status === 403) {
      return '当前服务未开放自助注册';
    }

    if (api.status === 429) {
      return '尝试次数过多，请稍后再试';
    }

    if (api.status >= 500) {
      return '服务暂时不可用，请稍后重试';
    }

    const message = api.message.toLowerCase();

    if (message.includes('email') && (message.includes('exist') || message.includes('registered'))) {
      return '该邮箱已注册';
    }

    if (message.includes('username') && (message.includes('exist') || message.includes('registered'))) {
      return '该用户名已被使用';
    }

    if (message.includes('password')) {
      return registrationPasswordHint(false);
    }

    return api.message || '注册失败，请稍后重试';
  }

  if (error instanceof Error && /network request failed|failed to fetch|network error/i.test(error.message)) {
    return '网络连接失败，请稍后重试';
  }

  return error instanceof Error && error.message ? error.message : '注册失败，请稍后重试';
}
