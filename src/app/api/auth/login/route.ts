import { z } from 'zod';
import { assertSameOrigin } from '@/server/auth/csrf';
import { authResponse } from '@/server/auth/respond';
import { login } from '@/server/auth/service';
import { ApiError } from '@/server/http/errors';
import { withRoute } from '@/server/http/handler';
import { failurePayload, toResponse } from '@/server/http/response';
import { parseJsonBody } from '@/server/http/validation';

/**
 * POST /api/auth/login
 *
 * 只做三件事：校验 Origin、校验请求体、交给 service 处理。
 * 所有业务规则（限流、哈希、令牌签发、审计）都在 server/auth/service.ts ——
 * 这样集成测试可以直接调 service，不必绕过 HTTP 层去验证规则。
 *
 * CSRF 说明：登录接口不要求双提交 token（此时用户还没有 csrf Cookie），
 * 但必须校验 Origin，否则存在「登录 CSRF」——攻击者把你登进他的账号，之后你写的内容都落在他名下。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const bodySchema = z.object({
  email: z.string().trim().min(1, '请输入邮箱').max(120).email('邮箱格式不正确'),
  password: z.string().min(1, '请输入密码').max(200, '密码过长'),
});

export const POST = withRoute('/api/auth/login', async (request) => {
  assertSameOrigin(request);

  const body = await parseJsonBody(request, bodySchema);

  try {
    const result = await login({ email: body.email, password: body.password, request });
    return authResponse(result);
  } catch (error) {
    // 429 需要带 Retry-After：docs/05 §1 要求前端据此显示「N 秒/分钟后重试」，
    // 只在响应体里给 details 不够，代理层与前端库会优先看这个标准头。
    if (error instanceof ApiError && error.code === 'RATE_LIMITED') {
      const details = error.details as { retryAfterSeconds?: number } | undefined;
      const retryAfter = details?.retryAfterSeconds;
      return toResponse(failurePayload(error), (headers) => {
        if (retryAfter && retryAfter > 0) headers.set('Retry-After', String(retryAfter));
      });
    }
    throw error;
  }
});