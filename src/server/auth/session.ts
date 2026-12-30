import { cookies } from 'next/headers';
import type { UserRole } from '@prisma/client';
import { Errors } from '@/server/http/errors';
import { ACCESS_COOKIE, readCookie } from './cookies';
import { isAccessTokenRevoked } from './revocation';
import { verifyAccessToken } from './tokens';

/**
 * 会话读取。
 *
 * 三层职责分清：
 * - getSessionFromCookieHeader：纯函数，只依赖传进来的 Cookie 头，便于单测与 Route Handler 复用；
 * - getSession：从 next/headers 取 Cookie，给 Server Component / Server Action 用；
 * - requireSession：断言已登录（可限定角色），不满足直接抛 ApiError。
 *
 * 验签通过后还要查一次吊销表（Redis）：无状态 JWT 本身无法表达「已登出」，
 * 靠 jti 吊销表补上这个语义。Redis 未配置时该检查自动跳过（降级为「登出后 access 仍在
 * 剩余有效期内可用」），这一点在 docs 模块说明里如实记录。
 *
 * 权限判定一律在服务端做：前端隐藏入口只是体验优化，不是安全边界。
 */

export type Session = {
  userId: string;
  role: UserRole;
  /** 令牌过期时间（秒级时间戳），前端可据此提前静默刷新 */
  expiresAt: number;
};

/** Access Token 原文 → 会话。同时校验签名与吊销状态 */
async function sessionFromToken(token: string): Promise<Session | null> {
  const payload = await verifyAccessToken(token);
  if (!payload) return null;

  // 登出后令牌进入吊销表，剩余有效期内不再放行
  if (await isAccessTokenRevoked(payload.jti)) return null;

  return { userId: payload.sub, role: payload.role, expiresAt: payload.exp };
}

/** 从 Cookie 头解析会话。令牌缺失或验签失败一律返回 null */
export async function getSessionFromCookieHeader(
  cookieHeader: string | null,
): Promise<Session | null> {
  const token = readCookie(cookieHeader, ACCESS_COOKIE);
  if (!token) return null;
  return sessionFromToken(token);
}

/** 从当前请求上下文读取会话（Server Component / Route Handler 可用） */
export async function getSession(): Promise<Session | null> {
  const store = await cookies();
  const token = store.get(ACCESS_COOKIE)?.value;
  if (!token) return null;
  return sessionFromToken(token);
}

/**
 * 断言已登录。传 roles 时同时断言角色，不满足抛 403。
 * 注意：access token 只有 15 分钟，过期后这里会判未登录 —— 页面由中间件跳登录，
 * 接口由前端先调 /api/auth/refresh 再重试，这是双令牌方案的既定行为。
 */
export async function requireSession(roles?: UserRole[]): Promise<Session> {
  const session = await getSession();
  if (!session) throw Errors.unauthorized();
  if (roles && roles.length > 0 && !roles.includes(session.role)) {
    throw Errors.forbidden('当前角色无权访问');
  }
  return session;
}