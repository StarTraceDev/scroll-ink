import { publicEnv } from '@/lib/env';
import { Errors } from '@/server/http/errors';
import { CSRF_COOKIE, readCookie } from './cookies';

/**
 * CSRF 防护：双提交 Cookie + Origin 二次校验。
 *
 * 为什么选双提交而不是「SameSite 单独兜底」：
 * - SameSite=Lax 在旧浏览器（< Chrome 80 / Safari 12）上不生效，且站内 XSS 与 307 跳转
 *   存在绕过 Lax 的历史漏洞；双提交不需要服务端存状态，成本几乎为零。
 * - 为什么不用同步器模式（服务端存 csrf → session）：本项目会话本身已无状态（JWT），
 *   再引入一份服务端状态既增加 Redis 依赖，也让登出清理更复杂，收益不抵成本。
 *
 * Origin 校验是第三层：即便 Cookie 被浏览器带上，跨站请求的 Origin 头也骗不过同源比对。
 */

/** 判定结果。用枚举而不是布尔值，失败时能给出可区分的原因写进日志 */
export type CsrfResult = 'ok' | 'skipped' | 'missing' | 'mismatch' | 'cross-origin';

export type CsrfInput = {
  method: string;
  /** Cookie 里的 csrf 值 */
  cookieToken?: string;
  /** 请求头 X-CSRF-Token */
  headerToken?: string | null;
  /** 请求的 Origin（浏览器跨站/站内提交时都会有） */
  origin?: string | null;
  /** 本站源，形如 https://example.com，不带结尾斜杠 */
  appOrigin: string;
};

/** 把 URL 归一到「协议 + 主机 + 端口」，避免尾斜杠、路径差异造成误判 */
function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

/**
 * 纯判定函数（便于单测，不碰 Request）。
 *
 * 顺序刻意如此：先看是否需要校验，再比 Cookie 与 Header，最后看 Origin。
 * 这样跨站请求即使两个 token 都缺失，也会被判成 cross-origin，日志里更好定位。
 */
export function evaluateCsrf(input: CsrfInput): CsrfResult {
  const method = input.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return 'skipped';

  // Origin 存在就一定是浏览器发起的跨域/同域提交，先比它
  if (input.origin) {
    const requestOrigin = normalizeOrigin(input.origin);
    const appOrigin = normalizeOrigin(input.appOrigin);
    if (!requestOrigin || !appOrigin || requestOrigin !== appOrigin) return 'cross-origin';
  }

  if (!input.cookieToken || !input.headerToken) return 'missing';
  if (input.cookieToken !== input.headerToken) return 'mismatch';
  return 'ok';
}

/** 从 Request 提取参数并校验，不通过直接抛 403 */
export function assertCsrf(request: Request): void {
  const cookieHeader = request.headers.get('cookie');
  const result = evaluateCsrf({
    method: request.method,
    cookieToken: readCookie(cookieHeader, CSRF_COOKIE),
    headerToken: request.headers.get('x-csrf-token'),
    origin: request.headers.get('origin'),
    appOrigin: publicEnv().NEXT_PUBLIC_SITE_URL,
  });

  if (result === 'ok' || result === 'skipped') return;

  // 对外只给通用 403，具体原因留给日志（避免告诉攻击者「你缺了哪个头」）
  throw Errors.forbidden(result === 'cross-origin' ? '请求来源不合法' : 'CSRF 校验失败');
}

/**
 * 只校验 Origin、不要求双提交 token 的场景（登录接口）。
 *
 * 登录前用户手里还没有 csrf Cookie，无法做双提交；但「登录 CSRF」（攻击者把你的账号
 * 登成他的）依然要靠 Origin 拦住，所以这里保留同源比对。
 */
export function assertSameOrigin(request: Request): void {
  const origin = request.headers.get('origin');
  if (!origin) return;
  const requestOrigin = normalizeOrigin(origin);
  const appOrigin = normalizeOrigin(publicEnv().NEXT_PUBLIC_SITE_URL);
  if (!requestOrigin || !appOrigin || requestOrigin !== appOrigin) {
    throw Errors.forbidden('请求来源不合法');
  }
}