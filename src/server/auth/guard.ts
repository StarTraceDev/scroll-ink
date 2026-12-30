/**
 * 路由守卫的判定逻辑（纯函数）。
 *
 * 单独抽出来的原因：middleware 里混着跳转、Cookie、matcher 规则，很难测。
 * 把「给定路径 + 是否登录 → 该放行还是跳到哪」提炼成纯函数后，
 * 放行与拦截两种分支都能用单测直接覆盖，middleware 只是它的壳。
 *
 * 注意：这里的「是否登录」只代表 access token 验签通过。
 * 页面级跳转用它足够；真正的数据访问权限仍由服务端 requireSession 判定。
 */

/** 需要登录才能访问的页面前缀 */
export const PROTECTED_PREFIXES = ['/admin'] as const;

/** 需要登录才能访问的接口前缀 */
export const PROTECTED_API_PREFIXES = ['/api/admin'] as const;

/** 登录页路径：已登录用户访问它应被送回后台 */
export const LOGIN_PATH = '/login';

/** 登录成功后的默认落地页 */
export const ADMIN_HOME = '/admin';

export type RouteDecision =
  | { action: 'allow' }
  | { action: 'redirect'; location: string }
  /** 接口不重定向，直接给 401 让前端处理 */
  | { action: 'unauthorized' };

function matchesPrefix(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** 是否受保护页面 */
export function isProtectedPath(pathname: string): boolean {
  return matchesPrefix(pathname, PROTECTED_PREFIXES);
}

/** 是否受保护接口 */
export function isProtectedApiPath(pathname: string): boolean {
  return matchesPrefix(pathname, PROTECTED_API_PREFIXES);
}

/** 是否登录页 */
export function isLoginPath(pathname: string): boolean {
  return pathname === LOGIN_PATH || pathname.startsWith(`${LOGIN_PATH}/`);
}

/**
 * 清洗回跳地址，防开放重定向。
 *
 * 只接受站内绝对路径：必须以单个 `/` 开头，且不能是 `//evil.com` 或 `/\evil.com`
 * （浏览器会把它们当成协议相对地址跳到外站）。任何可疑值一律回落到后台首页。
 */
export function sanitizeNextPath(next: string | null | undefined): string {
  if (!next) return ADMIN_HOME;
  if (!next.startsWith('/')) return ADMIN_HOME;
  if (next.startsWith('//') || next.startsWith('/\\')) return ADMIN_HOME;
  // 回跳本身指向登录页会造成循环
  if (isLoginPath(next.split('?')[0] ?? '')) return ADMIN_HOME;
  return next;
}

/** 构造登录页地址，带上回跳地址 */
export function buildLoginRedirect(pathname: string, search = ''): string {
  const target = `${pathname}${search}`;
  return `${LOGIN_PATH}?next=${encodeURIComponent(target)}`;
}

/**
 * 核心判定。
 * 顺序说明：先判受保护接口（未登录给 401 而不是 302，前端 fetch 才看得懂），
 * 再判受保护页面（未登录 302 到登录页），最后处理「已登录却去登录页」的反向跳转。
 */
export function decideRouteAccess(input: {
  pathname: string;
  search?: string;
  authenticated: boolean;
}): RouteDecision {
  const { pathname, search = '', authenticated } = input;

  if (!authenticated) {
    if (isProtectedApiPath(pathname)) return { action: 'unauthorized' };
    if (isProtectedPath(pathname)) return { action: 'redirect', location: buildLoginRedirect(pathname, search) };
    return { action: 'allow' };
  }

  if (isLoginPath(pathname)) {
    // 已登录还去登录页：送回后台，避免「登录成功后又看到登录表单」的怪异体验
    return { action: 'redirect', location: ADMIN_HOME };
  }

  return { action: 'allow' };
}