import type { z } from 'zod';
import { Errors } from './errors';

/**
 * Zod 校验封装。
 *
 * 目标：把「校验失败」这件事统一成 VALIDATION_ERROR + 字段级 details，
 * 让所有接口的失败响应长得一样，前端只需写一套提示逻辑。
 *
 * 约定：外部输入（请求体、查询串、路由参数）必须先过这里，
 * 不允许在 route 里直接 schema.parse（那样会抛 ZodError，被当成 500）。
 */

/** 单个字段的校验问题，details 里放这个数组 */
export type ValidationIssue = {
  path: string;
  message: string;
};

/** 把 ZodError 压平成「字段 → 提示」，便于前端定位到具体输入框 */
export function formatIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.join('.') || '(root)',
    message: issue.message,
  }));
}

/** 校验任意值；失败抛 ApiError(VALIDATION_ERROR)，成功返回带类型的值 */
export function parseWith<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw Errors.validation(formatIssues(result.error));
  }
  return result.data;
}

/**
 * 读取并校验 JSON 请求体。
 * 解析失败按 BAD_REQUEST 处理，与「字段不合法」区分开：
 * 前者是请求体本身坏了，后者是格式对但内容不合规。
 */
export async function parseJsonBody<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw Errors.badRequest('请求体必须是合法 JSON');
  }
  return parseWith(schema, raw);
}

/**
 * 校验查询串。
 * 查询串的值一律是字符串，数字/布尔的转换交给 schema 的 coerce，避免各处手写 Number()。
 */
export function parseSearchParams<T extends z.ZodTypeAny>(
  input: URLSearchParams | URL | string,
  schema: T,
): z.infer<T> {
  const params =
    input instanceof URLSearchParams
      ? input
      : input instanceof URL
        ? input.searchParams
        : new URL(input, 'http://localhost').searchParams;

  const raw: Record<string, string> = {};
  params.forEach((value, key) => {
    raw[key] = value;
  });
  return parseWith(schema, raw);
}
