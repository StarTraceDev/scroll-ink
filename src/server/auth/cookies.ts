/**
 * Cookie 名称与序列化。
 *
 * 三枚 Cookie 的属性都不同，逐条说明理由（对应 docs/05 §2.2 与 docs/09 §3）：
 *
 * | Cookie | Path | SameSite | HttpOnly | 理由 |
 * |---|---|---|---|---|
 * | at（Access） | / | Lax | 是 | 全站服务端渲染都要读；Lax 足以挡住跨站 POST，同时不影响站外跳转进来的 GET |
 * | rt（Refresh） | /api/auth | Strict | 是 | 只有刷新/登出两个接口需要它，收窄 Path 后普通请求根本不带它，降低泄露面；Strict 让跨站请求完全不带此 Cookie |
 * | csrf | / | Lax | 否 | 必须能被前端 JS 读取，才能放进 X-CSRF-Token 头做双提交 |
 *
 * HttpOnly 是硬要求：at/rt 一旦能被 JS 读到，XSS 就等于直接拿走会话。
 */

export const ACCESS_COOKIE = 'at';
export const REFRESH_COOKIE = 'rt';
export const CSRF_COOKIE = 'csrf';

/** 刷新令牌接口的路径前缀，也是 rt 的生效范围 */
export const AUTH_PATH = '/api/auth';

type SameSite = 'Lax' | 'Strict';

type CookieSpec = {
  name: string;
  value: string;
  maxAge: number;
  path: string;
  sameSite: SameSite;
  httpOnly: boolean;
  /** Secure 必须按环境决定：本地 http 下强制 Secure 会导致 Cookie 根本不被保存 */
  secure: boolean;
};

/** 序列化单个 Cookie。手写而不引 cookie 库：属性就这几个，加依赖不值 */
function serialize(spec: CookieSpec): string {
  const parts = [
    `${spec.name}=${spec.value}`,
    `Path=${spec.path}`,
    `Max-Age=${spec.maxAge}`,
    `SameSite=${spec.sameSite}`,
  ];
  if (spec.httpOnly) parts.push('HttpOnly');
  if (spec.secure) parts.push('Secure');
  return parts.join('; ');
}

/** 生产环境才加 Secure；开发环境走 http://localhost 时加了会导致 Cookie 丢失 */
export function isSecureContext(env: string): boolean {
  return env === 'production';
}

export type AuthCookieBundle = {
  /** Access Token 的 Set-Cookie 值 */
  access: string;
  /** Refresh Token 的 Set-Cookie 值 */
  refresh: string;
  /** CSRF Token 的 Set-Cookie 值（非 HttpOnly） */
  csrf: string;
};

/**
 * 构造登录/刷新成功时下发的三枚 Cookie。
 * csrf 与 access 同期失效不合适，所以 csrf 用 refresh 的时长：
 * 它在 15 分钟后仍然有效，正好配合 refresh 轮换继续用。
 */
export function buildAuthCookies(input: {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  accessMaxAge: number;
  refreshMaxAge: number;
  secure: boolean;
}): AuthCookieBundle {
  return {
    access: serialize({
      name: ACCESS_COOKIE,
      value: input.accessToken,
      maxAge: input.accessMaxAge,
      path: '/',
      sameSite: 'Lax',
      httpOnly: true,
      secure: input.secure,
    }),
    refresh: serialize({
      name: REFRESH_COOKIE,
      value: input.refreshToken,
      maxAge: input.refreshMaxAge,
      path: AUTH_PATH,
      sameSite: 'Strict',
      httpOnly: true,
      secure: input.secure,
    }),
    csrf: serialize({
      name: CSRF_COOKIE,
      value: input.csrfToken,
      maxAge: input.refreshMaxAge,
      path: '/',
      sameSite: 'Lax',
      httpOnly: false,
      secure: input.secure,
    }),
  };
}

/** 清除三枚 Cookie（登出、令牌复用检测触发时使用） */
export function buildClearCookies(secure: boolean): AuthCookieBundle {
  return buildAuthCookies({
    accessToken: '',
    refreshToken: '',
    csrfToken: '',
    accessMaxAge: 0,
    refreshMaxAge: 0,
    secure,
  });
}

/** 把多枚 Set-Cookie 追加到响应头。Headers.append 会保留多条同名字段 */
export function appendAuthCookies(headers: Headers, cookies: AuthCookieBundle): Headers {
  headers.append('Set-Cookie', cookies.access);
  headers.append('Set-Cookie', cookies.refresh);
  headers.append('Set-Cookie', cookies.csrf);
  return headers;
}

/**
 * 从 Cookie 请求头里读取指定名称的值。
 * 不走 next/headers 的 cookies()：Route Handler 拿到的是标准 Request，
 * 直接解析请求头既能保持纯函数（便于集成测试），也不受调用上下文限制。
 */
export function readCookie(cookieHeader: string | null, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return undefined;
}