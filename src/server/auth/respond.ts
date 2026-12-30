import { serverEnv } from '@/lib/env';
import { failurePayload, successPayload, toResponse } from '@/server/http/response';
import {
  appendAuthCookies,
  buildAuthCookies,
  buildClearCookies,
  isSecureContext,
} from './cookies';
import type { AuthResult, PublicUser } from './service';
import { ACCESS_TTL_SECONDS, REFRESH_TTL_SECONDS } from './tokens';

/**
 * 认证接口的响应组装。
 *
 * 集中在一处的理由：三枚 Cookie 的属性、有效期、是否 Secure 必须完全一致，
 * 如果四个 route 各写一遍，早晚会出现「login 用 Lax、refresh 用 None」这类不一致。
 *
 * 原则：只要响应里涉及到「会话不可用」，就顺手清 Cookie。
 * 否则浏览器会保留过期/被吊销的 Cookie，用户每次刷新都先失败一次再跳登录页。
 */

/** 前端可见的会话信息（不含任何令牌原文：令牌只走 HttpOnly Cookie） */
export type AuthResponseBody = {
  user: PublicUser;
  expiresIn: number;
  refreshExpiresIn: number;
};

function currentSecureFlag(): boolean {
  return isSecureContext(serverEnv().NODE_ENV);
}

/** 认证成功：下发三枚 Cookie */
export function authResponse(result: AuthResult, status = 200): Response {
  const cookies = buildAuthCookies({
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    csrfToken: result.csrfToken,
    accessMaxAge: ACCESS_TTL_SECONDS,
    refreshMaxAge: REFRESH_TTL_SECONDS,
    secure: currentSecureFlag(),
  });

  const body: AuthResponseBody = {
    user: result.user,
    expiresIn: result.expiresIn,
    refreshExpiresIn: result.refreshExpiresIn,
  };

  return toResponse(successPayload(body, { status }), (headers) =>
    appendAuthCookies(headers, cookies),
  );
}

/** 登出成功：清空 Cookie */
export function clearedAuthResponse(): Response {
  const cookies = buildClearCookies(currentSecureFlag());
  return toResponse(successPayload({ loggedOut: true }), (headers) =>
    appendAuthCookies(headers, cookies),
  );
}

/**
 * 认证失败且需要清 Cookie（refresh 失败、令牌复用、登出异常）。
 * status 与 error.code 由传入的 ApiError 决定，与其他接口保持同一套响应体。
 */
export function clearedFailureResponse(error: unknown): Response {
  const payload = failurePayload(error);
  const cookies = buildClearCookies(currentSecureFlag());
  return toResponse(payload, (headers) => appendAuthCookies(headers, cookies));
}