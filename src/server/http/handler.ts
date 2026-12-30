import { createLogger } from '@/lib/logger';
import { toApiError } from './errors';
import { failurePayload, toResponse } from './response';

/**
 * 路由包装器：统一注入请求标识、统一兜底错误、统一记录耗时。
 *
 * 为什么需要它：route.ts 里如果每个接口自己写 try/catch，
 * 早晚会出现「某个接口把堆栈直接返回给前端」的事故。
 * 把兜底集中到一处后，route 只关心「取参 → 调 service → 返回数据」。
 *
 * 返回值用标准 Response 而非 NextResponse：Next 15 的 Route Handler 直接接受 Response，
 * 少一层框架依赖，也让这层逻辑能被单测直接调用。
 */

export type RouteContext = { requestId: string };

/**
 * 动态路由的额外上下文：Next 15 传入的是 { params: Promise<{ id: string }> }。
 * 用泛型透传，避免为每个动态路由另写一套包装。
 */
export type RouteHandler<TExtra = Record<string, never>> = (
  request: Request,
  context: RouteContext & TExtra,
) => Promise<Response>;

/** 请求标识的请求头名称，与网关/代理的约定保持一致 */
const REQUEST_ID_HEADER = 'x-request-id';

/** 生成请求标识：优先复用上游传入，便于串联同一次调用的多条日志 */
function resolveRequestId(request: Request): string {
  const incoming = request.headers.get(REQUEST_ID_HEADER)?.trim();
  return incoming && incoming.length > 0 ? incoming : crypto.randomUUID();
}

export function withRoute<TExtra = Record<string, never>>(
  route: string,
  handler: RouteHandler<TExtra>,
): (request: Request, extra?: TExtra) => Promise<Response> {
  return async (request: Request, extra?: TExtra): Promise<Response> => {
    const requestId = resolveRequestId(request);
    const log = createLogger({ requestId, route });
    const startedAt = Date.now();

    try {
      // extra 在非动态路由下是 undefined，Object.assign 不会把它当成错误
      const context = Object.assign({ requestId }, extra as object | undefined) as RouteContext & TExtra;
      const response = await handler(request, context);
      response.headers.set(REQUEST_ID_HEADER, requestId);
      log.info('请求完成', {
        method: request.method,
        status: response.status,
        durationMs: Date.now() - startedAt,
      });
      return response;
    } catch (error) {
      const apiError = toApiError(error);
      const payload = failurePayload(apiError);
      payload.headers[REQUEST_ID_HEADER] = requestId;

      const summary = {
        method: request.method,
        status: apiError.status,
        code: apiError.code,
        durationMs: Date.now() - startedAt,
      };
      if (apiError.status >= 500) {
        // 5xx 才记录原始异常信息，且只进日志不进响应体
        log.error(apiError.message, {
          ...summary,
          error: error instanceof Error ? error.message : String(error),
        });
      } else {
        log.warn(apiError.message, summary);
      }
      return toResponse(payload);
    }
  };
}
