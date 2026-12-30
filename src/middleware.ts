import { NextResponse, type NextRequest } from 'next/server';
import { ACCESS_COOKIE, readCookie } from '@/server/auth/cookies';
import { decideRouteAccess } from '@/server/auth/guard';
import { verifyAccessToken } from '@/server/auth/tokens';

/**
 * 路由守卫。
 *
 * 职责边界（重要）：
 * - 这里只做「页面级跳转」与「接口级 401」的粗粒度判断，依据是 access token 能否验签；
 * - 真正的权限判定（角色、资源归属）在服务端各页面/接口用 requireSession 完成。
 *   中间件跑在 Edge 运行时，连不上数据库，也不该在这里做查库校验。
 *
 * 为什么在这里验签而不是只判断 Cookie 是否存在：
 * Cookie 可能是过期的或被伪造的，只判存在会让用户进入后台后再被各处 401 打回来，
 * 体验极差。验签是纯计算（jose + Web Crypto），Edge 上开销可忽略。
 *
 * 已知取舍：access token 过期（15 分钟）后，用户点击后台链接会先被送到登录页。
 * 页面内的静默刷新（前端定时调 /api/auth/refresh）能覆盖大部分情况；
 * 若要彻底消除这次跳转，需要在中间件里调用刷新接口 —— 那会让每个请求都多一次内部网络往返，
 * 不值得。当前方案如实记录在此。
 *
 * 关于「登出立即生效」：吊销表存在 Redis（键 auth:revoked:jti:*），Edge 运行时读不到，
 * 所以中间件这一层只验签、不查吊销，属于粗筛。真正的即时性由服务端承担：
 * 后台布局 (admin)/layout.tsx 与每个后台接口都会经 session.ts 查吊销表，
 * 已登出的 access 令牌在那里被判定为无效并跳转登录页。
 * 若要把判定前移到中间件，只能让它跑 Node 运行时（每请求多一次 Redis 往返），
 * 对个人博客属于过度设计，故不做。
 */
export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = readCookie(request.headers.get('cookie'), ACCESS_COOKIE);
  const payload = token ? await verifyAccessToken(token) : null;

  const decision = decideRouteAccess({
    pathname,
    search,
    authenticated: payload !== null,
  });

  if (decision.action === 'redirect') {
    const url = request.nextUrl.clone();
    const [targetPath, targetQuery] = decision.location.split('?');
    url.pathname = targetPath ?? '/';
    url.search = targetQuery ? `?${targetQuery}` : '';
    return NextResponse.redirect(url);
  }

  if (decision.action === 'unauthorized') {
    // 接口不重定向：fetch 跟随 302 会拿到登录页 HTML，前端更难处理
    return new NextResponse(
      JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: '请先登录' } }),
      {
        status: 401,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  return NextResponse.next();
}

/**
 * 只对需要守卫的路径生效。
 * 不写成 match-all 再内部判断：全站每个静态资源请求都过一遍中间件是纯粹的浪费。
 */
export const config = {
  matcher: ['/admin/:path*', '/login', '/api/admin/:path*'],
};