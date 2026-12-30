import type { UserRole } from '@prisma/client';
import { assertCsrf } from '@/server/auth/csrf';
import { requireSession, type Session } from '@/server/auth/session';

/**
 * 后台写接口的统一入口校验：先登录（可限定角色）、再 CSRF。
 *
 * 顺序有意为之：未登录应当拿到 401（前端据此跳登录页），
 * 而不是被 CSRF 拦住给 403 —— 后者会让「本来就没登录」这件事变得难以定位。
 *
 * roles 用于收窄权限（如分类的增删改只给 admin）：author 能写文章，
 * 但改分类会影响全站导航结构，属于站点级配置。
 *
 * 只给 POST / PUT / PATCH / DELETE 用；GET 不需要 CSRF（幂等且不改状态）。
 */
export async function guardWrite(request: Request, roles?: UserRole[]): Promise<Session> {
  const session = await requireSession(roles);
  assertCsrf(request);
  return session;
}