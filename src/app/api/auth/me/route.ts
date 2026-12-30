import { prisma } from '@/lib/prisma';
import { Errors } from '@/server/http/errors';
import { getSessionFromCookieHeader } from '@/server/auth/session';
import { withRoute } from '@/server/http/handler';
import { successPayload, toResponse } from '@/server/http/response';

/**
 * GET /api/auth/me
 *
 * 当前会话的身份信息。用途：登录页跳转前的探测、后台顶部用户信息展示。
 * 这里除了验签还会查库确认用户仍在 —— 令牌有效但账号被删/停用时不应继续放行。
 *
 * 注意：不做任何缓存（统一响应封装已带 Cache-Control: no-store），
 * 否则 CDN 或浏览器可能把 A 用户的资料返回给 B 用户。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = withRoute('/api/auth/me', async (request) => {
  const session = await getSessionFromCookieHeader(request.headers.get('cookie'));
  if (!session) throw Errors.unauthorized();

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, displayName: true, role: true, avatarUrl: true, isActive: true },
  });

  if (!user || !user.isActive) throw Errors.unauthorized();

  return toResponse(
    successPayload({
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        avatarUrl: user.avatarUrl,
      },
      expiresAt: session.expiresAt,
    }),
  );
});