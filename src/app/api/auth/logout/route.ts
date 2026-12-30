import { assertCsrf } from '@/server/auth/csrf';
import { ACCESS_COOKIE, REFRESH_COOKIE, readCookie } from '@/server/auth/cookies';
import { clearedAuthResponse } from '@/server/auth/respond';
import { logout } from '@/server/auth/service';
import { withRoute } from '@/server/http/handler';

/**
 * POST /api/auth/logout
 *
 * 登出 = 吊销当前 access 令牌（按 jti）+ 删除 refresh 家族 + 清空三枚 Cookie。
 *
 * 三点设计取舍：
 * 1. 必须 POST 且校验 CSRF：GET 形式可被跨站 img 打中，造成「被登出」骚扰；
 * 2. access 也要吊销：刷新令牌删掉只解决了「续期」，无状态 JWT 在剩余 15 分钟内仍可用，
 *    不吊销等于登出无效；
 * 3. 幂等：没有 Cookie 也返回成功。登出是用户的退出意图，不该因为令牌已经没了而报错。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const POST = withRoute('/api/auth/logout', async (request) => {
  assertCsrf(request);

  const cookieHeader = request.headers.get('cookie');
  const refreshToken = readCookie(cookieHeader, REFRESH_COOKIE);
  const accessToken = readCookie(cookieHeader, ACCESS_COOKIE);

  await logout({ token: refreshToken, accessToken, request });

  return clearedAuthResponse();
});