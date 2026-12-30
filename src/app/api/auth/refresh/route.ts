import { ApiError, Errors } from '@/server/http/errors';
import { assertCsrf } from '@/server/auth/csrf';
import { REFRESH_COOKIE, readCookie } from '@/server/auth/cookies';
import { authResponse, clearedFailureResponse } from '@/server/auth/respond';
import { refresh } from '@/server/auth/service';
import { withRoute } from '@/server/http/handler';

/**
 * POST /api/auth/refresh
 *
 * 双令牌方案的关键接口：用长期 refresh 换一枚新的短期 access，
 * 同时**轮换** refresh —— 旧的立即作废，新的随响应下发。
 *
 * 为什么必须 POST + CSRF 校验：这是一个「改变服务端状态」的写操作（吊销旧令牌、签发新令牌），
 * 如果允许 GET，攻击者只要在页面里放个 img 标签就能触发轮换，把用户的令牌换掉（会话固定）。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = withRoute('/api/auth/refresh', async (request) => {
  assertCsrf(request);

  const token = readCookie(request.headers.get('cookie'), REFRESH_COOKIE);
  if (!token) {
    return clearedFailureResponse(Errors.unauthorized('没有可用的刷新令牌，请重新登录'));
  }

  try {
    const result = await refresh({ token, request });
    return authResponse(result);
  } catch (error) {
    // 失败时一并清 Cookie：过期、复用、账号停用都不该让浏览器继续带着无效令牌
    if (error instanceof ApiError) return clearedFailureResponse(error);
    throw error;
  }
});