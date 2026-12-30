import type { ApiError, ErrorCode } from './errors';
import { toApiError } from './errors';

/**
 * 统一响应体封装。
 *
 * 结构对照 docs/05-API接口设计.md：
 * - 成功：{ ok: true, data, meta? }
 * - 失败：{ ok: false, error: { code, message, details? } }
 *
 * 为什么把「构造数据」与「转 Response」分开：构造是纯函数，单测可以直接断言对象，
 * 不需要起 HTTP 服务，也不会把测试绑死在 Next 的运行时类型上。
 */

/** 列表接口的分页元信息，单条资源不返回 meta */
export type PaginationMeta = {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type SuccessBody<T> = {
  ok: true;
  data: T;
  meta?: PaginationMeta;
};

export type FailureBody = {
  ok: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
};

export type ApiPayload = {
  status: number;
  body: SuccessBody<unknown> | FailureBody;
  headers: Record<string, string>;
};

/** 默认响应头：接口一律不缓存，避免浏览器与 CDN 缓存到旧数据 */
const BASE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

/**
 * 构造成功响应。
 * 列表接口传 meta，单条资源不传；默认 200，创建类接口可传 201。
 */
export function successPayload<T>(
  data: T,
  options: { status?: number; meta?: PaginationMeta; headers?: Record<string, string> } = {},
): ApiPayload {
  const body: SuccessBody<T> = options.meta
    ? { ok: true, data, meta: options.meta }
    : { ok: true, data };
  return {
    status: options.status ?? 200,
    body,
    headers: { ...BASE_HEADERS, ...options.headers },
  };
}

/**
 * 构造失败响应。
 * 接受 ApiError 或任意抛出物：后者统一按 INTERNAL_ERROR 处理，不泄露原始信息。
 */
export function failurePayload(error: unknown): ApiPayload {
  const apiError: ApiError = toApiError(error);
  const body: FailureBody = {
    ok: false,
    error: {
      code: apiError.code,
      message: apiError.message,
      ...(apiError.details === undefined ? {} : { details: apiError.details }),
    },
  };
  return { status: apiError.status, body, headers: { ...BASE_HEADERS } };
}

/** JSON.stringify 不支持 BigInt（viewCount 等字段是 BigInt），统一转字符串 */
function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

/**
 * 把载荷转成标准 Response，供 Route Handler 返回。
 * `decorate` 用于追加响应头：认证接口要写多枚 Set-Cookie，Headers.append 是唯一能
 * 保留多条同名字段的方式，而 payload.headers 是普通对象做不到这点。
 */
export function toResponse(payload: ApiPayload, decorate?: (headers: Headers) => void): Response {
  const headers = new Headers(payload.headers);
  decorate?.(headers);
  return new Response(JSON.stringify(payload.body, bigintReplacer), {
    status: payload.status,
    headers,
  });
}
