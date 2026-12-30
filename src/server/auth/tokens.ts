import { SignJWT, jwtVerify } from 'jose';
import { serverEnv } from '@/lib/env';

/**
 * 令牌签发与验证。
 *
 * 两种令牌刻意分开设计：
 * - Access Token 是 JWT（HS256，15 分钟），服务端无需查库即可验签，中间件在 Edge 运行时也能跑；
 * - Refresh Token 是 32 字节随机串（7 天），只在数据库里存 sha256，泄露数据库也无法直接使用。
 *
 * 为什么全程只用 Web Crypto（crypto.subtle / getRandomValues）而不引 node:crypto：
 * middleware 跑在 Edge 运行时，一旦 import node:crypto 就会构建失败。统一用 Web Crypto
 * 后，同一套令牌逻辑能在 Node 路由、Edge 中间件、vitest 三处复用。
 */

/** Access Token 有效期：15 分钟（docs/05 §2.2） */
export const ACCESS_TTL_SECONDS = 15 * 60;

/** Refresh Token 有效期：7 天滑动（docs/05 §2.2） */
export const REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

/** 令牌里携带的声明。role 参与 RBAC 判定，故放进 JWT 避免每次查库 */
export type AccessPayload = {
  sub: string;
  role: 'admin' | 'author';
  iat: number;
  exp: number;
  /** 令牌唯一标识。登出时把它写入吊销表，未到期的令牌可被即时作废 */
  jti: string;
};

/** 签名密钥。懒加载：只在真正签发/验证时读取，避免模块导入阶段触发环境校验 */
function accessSecret(): Uint8Array {
  return new TextEncoder().encode(serverEnv().JWT_ACCESS_SECRET);
}

/**
 * 签发 Access Token。
 * `issuedAt` 可注入，便于单测构造「已过期」的令牌而不必真的等待 15 分钟。
 */
export async function signAccessToken(
  input: { userId: string; role: 'admin' | 'author' },
  options: { issuedAt?: number; ttlSeconds?: number } = {},
): Promise<string> {
  const issuedAt = options.issuedAt ?? Math.floor(Date.now() / 1000);
  const ttl = options.ttlSeconds ?? ACCESS_TTL_SECONDS;

  return new SignJWT({ role: input.role })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(input.userId)
    .setJti(crypto.randomUUID())
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ttl)
    .sign(accessSecret());
}

/**
 * 验证 Access Token。
 * 失败（过期、签名不符、结构损坏）统一返回 null，由调用方决定跳登录还是返回 401 ——
 * 验证层不抛业务错误，保持纯函数特性，方便在 middleware 与 RSC 两处复用。
 */
export async function verifyAccessToken(token: string): Promise<AccessPayload | null> {
  try {
    const { payload } = await jwtVerify(token, accessSecret(), { algorithms: ['HS256'] });
    const subject = payload.sub;
    const role = payload['role'];
    if (typeof subject !== 'string' || (role !== 'admin' && role !== 'author')) return null;
    return {
      sub: subject,
      jti: typeof payload.jti === 'string' ? payload.jti : '',
      role,
      iat: payload.iat ?? 0,
      exp: payload.exp ?? 0,
    };
  } catch {
    return null;
  }
}

/** 计算 sha256 十六进制摘要，用于令牌落库与 IP/邮箱脱敏 */
export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** base64url 编码（JWT 与随机令牌都用它，避免 + / = 在 Cookie 与 URL 里需要转义） */
function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 生成随机令牌原文：32 字节 ≈ 256 bit 熵，暴力枚举不可行 */
export function generateRandomToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/** 生成一枚 Refresh Token 及其落库信息。原文只回给客户端，库里只存 sha256 */
export async function createRefreshToken(now: number = Date.now()): Promise<{
  token: string;
  tokenHash: string;
  expiresAt: Date;
}> {
  const token = generateRandomToken();
  return {
    token,
    tokenHash: await sha256Hex(token),
    expiresAt: new Date(now + REFRESH_TTL_SECONDS * 1000),
  };
}