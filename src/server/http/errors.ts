/**
 * 统一错误类型与错误码。
 *
 * 错误码对照 docs/05-API接口设计.md 第 1 节的表：前端按 code 分支处理，
 * 不解析 message（message 是给人看的，可能随文案调整而变）。
 * 500 类错误对外只给通用文案，真实原因只进日志，避免把堆栈或 SQL 泄露给调用方。
 */

export const ERROR_CODES = [
  'BAD_REQUEST',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'VALIDATION_ERROR',
  'RATE_LIMITED',
  'TOKEN_REUSED',
  'ACCOUNT_DISABLED',
  'INVALID_TRANSITION',
  'UNSUPPORTED_MEDIA_TYPE',
  'PAYLOAD_TOO_LARGE',
  'IMAGE_TOO_LARGE',
  'STORAGE_FAILED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** 错误码 → HTTP 状态码。这是唯一的映射来源，不要在别处硬编码数字 */
export const ERROR_STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION_ERROR: 422,
  RATE_LIMITED: 429,
  // 令牌复用是「会话已被判定不安全」，对外仍是 401：前端只需清cookie跳登录
  TOKEN_REUSED: 401,
  ACCOUNT_DISABLED: 403,
  // 状态机非法流转：请求本身合法，只是「当前状态不允许这么做」，按冲突处理
  INVALID_TRANSITION: 409,
  // 415：文件内容不是允许的图片类型（魔数判定，不看扩展名）
  UNSUPPORTED_MEDIA_TYPE: 415,
  // 413：请求体或文件超出体积上限
  PAYLOAD_TOO_LARGE: 413,
  // 422：格式合法但尺寸过大（像素超限），属于「参数不可接受」而非「格式不对」
  IMAGE_TOO_LARGE: 422,
  // 500：磁盘/对象存储写入失败，属于服务端问题，不把路径泄露给前端
  STORAGE_FAILED: 500,
  INTERNAL_ERROR: 500,
};

/** 默认文案：调用方不传 message 时使用，保持对外口径统一 */
export const ERROR_DEFAULT_MESSAGE: Record<ErrorCode, string> = {
  BAD_REQUEST: '请求格式错误',
  UNAUTHORIZED: '请先登录',
  FORBIDDEN: '无权操作',
  NOT_FOUND: '资源不存在',
  CONFLICT: '数据冲突',
  VALIDATION_ERROR: '参数校验失败',
  RATE_LIMITED: '操作过于频繁',
  TOKEN_REUSED: '登录状态异常，请重新登录',
  ACCOUNT_DISABLED: '账号已停用',
  INVALID_TRANSITION: '当前状态不允许该操作',
  UNSUPPORTED_MEDIA_TYPE: '不支持的文件类型',
  PAYLOAD_TOO_LARGE: '文件过大',
  IMAGE_TOO_LARGE: '图片尺寸超出限制',
  STORAGE_FAILED: '文件保存失败，请稍后重试',
  INTERNAL_ERROR: '服务器开小差了',
};

export type ApiErrorOptions = {
  /** 面向用户的文案，不传则用错误码默认文案 */
  message?: string;
  /** 附加信息（如字段级校验结果）；不要放堆栈、SQL、敏感数据 */
  details?: unknown;
};

/**
 * 业务错误。凡是「预期内」的失败都用它抛出，
 * 由统一错误处理转成响应体；非预期异常也归到 INTERNAL_ERROR。
 */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, options: ApiErrorOptions = {}) {
    super(options.message ?? ERROR_DEFAULT_MESSAGE[code]);
    this.name = 'ApiError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.details = options.details;
  }
}

/** 常用错误的构造快捷方式，避免各处手写 code 与文案 */
export const Errors = {
  badRequest: (message?: string, details?: unknown) =>
    new ApiError('BAD_REQUEST', { message, details }),
  unauthorized: (message?: string) => new ApiError('UNAUTHORIZED', { message }),
  forbidden: (message?: string) => new ApiError('FORBIDDEN', { message }),
  notFound: (what = '资源') => new ApiError('NOT_FOUND', { message: `${what}不存在` }),
  conflict: (message?: string, details?: unknown) => new ApiError('CONFLICT', { message, details }),
  validation: (details: unknown, message?: string) =>
    new ApiError('VALIDATION_ERROR', { message, details }),
  rateLimited: (message?: string, details?: unknown) =>
    new ApiError('RATE_LIMITED', { message, details }),
  tokenReused: (message?: string) => new ApiError('TOKEN_REUSED', { message }),
  accountDisabled: (message?: string) => new ApiError('ACCOUNT_DISABLED', { message }),
  invalidTransition: (message?: string, details?: unknown) =>
    new ApiError('INVALID_TRANSITION', { message, details }),
  unsupportedMedia: (message?: string, details?: unknown) =>
    new ApiError('UNSUPPORTED_MEDIA_TYPE', { message, details }),
  payloadTooLarge: (message?: string, details?: unknown) =>
    new ApiError('PAYLOAD_TOO_LARGE', { message, details }),
  imageTooLarge: (message?: string, details?: unknown) =>
    new ApiError('IMAGE_TOO_LARGE', { message, details }),
  storageFailed: (message?: string) => new ApiError('STORAGE_FAILED', { message }),
  internal: (message?: string) => new ApiError('INTERNAL_ERROR', { message }),
};

/**
 * 把任意抛出物归一化为 ApiError。
 * 未知异常不保留原始 message —— 它可能含表名、连接串或路径。
 */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return Errors.internal();
}

/**
 * HTTP 状态码反查错误码。
 * 用途：框架层或第三方库直接抛出带状态码的错误时，仍能给出稳定的 code。
 */
export function codeFromStatus(status: number): ErrorCode {
  const matched = ERROR_CODES.find((code) => ERROR_STATUS[code] === status);
  if (matched) return matched;
  if (status === 405 || status === 406) return 'BAD_REQUEST';
  return status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST';
}
