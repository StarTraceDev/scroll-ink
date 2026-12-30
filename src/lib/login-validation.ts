/**
 * 登录表单的客户端校验。
 *
 * 为什么单独成文件：这是纯函数，能直接被单测覆盖（含失败路径），
 * 不必为了测一个「邮箱格式错」而挂载整个 React 组件。
 *
 * 与后端校验的分工：客户端校验只为「少一次无效请求 + 即时反馈」，
 * 后端 zod schema 才是唯一可信的校验（客户端可被绕过）。
 * 两边的规则保持字面一致，避免出现「前端放行、后端 422」的错位体验。
 */

export type LoginFormValues = {
  email: string;
  password: string;
};

export type LoginFormErrors = {
  email?: string;
  password?: string;
};

/** 与 route.ts 的 zod schema 保持一致的上限 */
export const EMAIL_MAX_LENGTH = 120;
export const PASSWORD_MAX_LENGTH = 200;

/**
 * 邮箱格式判定。
 * 刻意用宽松规则（有 @、两侧非空、有域名点）：真正的有效性只能靠发信验证，
 * 前端写一套复杂正则只会把合法地址拦在门外（RFC 5322 允许的写法远超一般人想象）。
 */
export function isLikelyEmail(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > EMAIL_MAX_LENGTH) return false;
  const at = trimmed.indexOf('@');
  if (at <= 0 || at !== trimmed.lastIndexOf('@')) return false;
  const domain = trimmed.slice(at + 1);
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}

/**
 * 校验整个表单，返回字段级错误。无错误时返回空对象。
 * 顺序固定 email → password，便于「第一个错误字段自动聚焦」的实现保持一致。
 */
export function validateLoginForm(values: LoginFormValues): LoginFormErrors {
  const errors: LoginFormErrors = {};

  if (values.email.trim().length === 0) {
    errors.email = '请输入邮箱';
  } else if (!isLikelyEmail(values.email)) {
    errors.email = '邮箱格式不正确';
  }

  if (values.password.length === 0) {
    errors.password = '请输入密码';
  } else if (values.password.length > PASSWORD_MAX_LENGTH) {
    errors.password = '密码过长';
  }

  return errors;
}

/** 是否无错误。用于提交前短路 */
export function isValidLoginForm(values: LoginFormValues): boolean {
  return Object.keys(validateLoginForm(values)).length === 0;
}