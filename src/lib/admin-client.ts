'use client';

/**
 * 后台客户端请求封装。
 *
 * 三件事集中在这里，避免每个组件各写一遍：
 * 1. 自动带 `X-CSRF-Token`：CSRF 是双提交 Cookie，token 在非 HttpOnly 的 `csrf` Cookie 里，
 *    客户端必须把它抄到请求头，服务端才认；
 * 2. 统一解包 `{ ok, data }` 与 `{ ok:false, error }`，组件只关心「成功拿数据 / 失败的 code 与文案」；
 * 3. 401 统一交给调用方处理（这里不自动跳转：编辑器里有未保存内容时直接跳走会丢数据）。
 */

export type ApiFailure = {
  ok: false;
  status: number;
  code: string;
  message: string;
  details?: unknown;
};

export type ApiSuccess<T> = {
  ok: true;
  status: number;
  data: T;
  meta?: { page: number; pageSize: number; total: number; totalPages: number };
};

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

/** 从 document.cookie 读一个值（仅用于非 HttpOnly 的 csrf） */
export function readCookieValue(name: string): string {
  const prefix = `${name}=`;
  for (const part of document.cookie.split(';')) {
    const item = part.trim();
    if (item.startsWith(prefix)) return decodeURIComponent(item.slice(prefix.length));
  }
  return '';
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  // 读操作也带上无害，服务端只对非幂等方法校验
  const csrf = readCookieValue('csrf');
  if (csrf) headers.set('X-CSRF-Token', csrf);

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, code: 'NETWORK_ERROR', message: '网络异常，请检查连接后重试' };
  }

  const payload: unknown = await response.json().catch(() => null);

  if (response.ok && payload && typeof payload === 'object' && 'data' in payload) {
    const body = payload as { data: T; meta?: ApiSuccess<T>['meta'] };
    return { ok: true, status: response.status, data: body.data, meta: body.meta };
  }

  const error = extractError(payload);
  return {
    ok: false,
    status: response.status,
    code: error.code,
    message: error.message,
    details: error.details,
  };
}

function extractError(payload: unknown): { code: string; message: string; details?: unknown } {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const error = (payload as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error;
    if (error) {
      return {
        code: typeof error.code === 'string' ? error.code : 'INTERNAL_ERROR',
        message: typeof error.message === 'string' ? error.message : '操作失败',
        details: error.details,
      };
    }
  }
  return { code: 'INTERNAL_ERROR', message: '操作失败，请稍后重试' };
}

/** 把 details 里 zod 风格的字段错误摊平成 { 字段名: 文案 } */
export function readFieldErrors(details: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!Array.isArray(details)) return result;
  for (const item of details) {
    if (item && typeof item === 'object') {
      const issue = item as { path?: unknown; message?: unknown };
      const key = typeof issue.path === 'string' ? issue.path : null;
      const message = typeof issue.message === 'string' ? issue.message : null;
      if (key && message && !result[key]) result[key] = message;
    }
  }
  return result;
}