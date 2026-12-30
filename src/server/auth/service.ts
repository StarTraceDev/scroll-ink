import type { UserRole } from '@prisma/client';
import { createLogger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { Errors } from '@/server/http/errors';
import { AUDIT_ACTIONS, clientIpFrom, truncatedUserAgent, writeAudit } from './audit';
import { verifyPassword } from './password';
import {
  checkLoginAllowed,
  clearAccountFailures,
  defaultStore,
  recordLoginFailure,
  type LimitVerdict,
} from './rate-limit';
import {
  createSession,
  deleteFamily,
  revokeByToken,
  revokeFamily,
  rotateSession,
  type SessionContext,
} from './refresh-store';
import { revokeAccessToken } from './revocation';
import {
  ACCESS_TTL_SECONDS,
  generateRandomToken,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
} from './tokens';

/**
 * 认证业务编排：登录、刷新、登出。
 *
 * route.ts 只负责「解析请求 + 写响应」，所有判定都在这里，好处是同一套规则
 * 能被集成测试直接调用，不必起 HTTP 服务，也不会出现「接口绕过了某条校验」。
 */

const log = createLogger({ route: 'auth/service' });

/**
 * 账号不存在时用来「陪跑」的 argon2id 哈希。
 *
 * 目的：让「账号不存在」与「密码错误」耗时相近。如果账号不存在就直接返回，
 * 攻击者用响应时间差就能枚举哪些邮箱注册过 —— 这是最常见的用户枚举手法。
 * 这串哈希对应一个随机密码，永远不会被匹配成功。
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$AeGxyKVfYJqnidgtTl+kgg$BYjwygydwWJd6cX4D8cCYlTLmc2vo4Z/Euqza9mNers';

/** 对外返回的用户信息。绝不包含 passwordHash / totpSecret */
export type PublicUser = {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  avatarUrl: string | null;
};

/** 一次成功认证产出的令牌集合 */
export type AuthResult = {
  accessToken: string;
  refreshToken: string;
  csrfToken: string;
  user: PublicUser;
  /** Access Token 剩余有效秒数，前端可据此做静默刷新 */
  expiresIn: number;
  /** Refresh Token 剩余有效秒数 */
  refreshExpiresIn: number;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** 统一口径的登录失败文案。不带任何「账号是否存在 / 是否被停用」的暗示 */
export function invalidCredentialsError() {
  return Errors.unauthorized('邮箱或密码错误');
}

/** 限流错误。details 里给出剩余等待秒数，前端可直接倒计时 */
export function rateLimitedError(verdict: Extract<LimitVerdict, { blocked: true }>) {
  const minutes = Math.max(1, Math.ceil(verdict.retryAfterSeconds / 60));
  return Errors.rateLimited(`尝试次数过多，请 ${minutes} 分钟后再试`, {
    retryAfterSeconds: verdict.retryAfterSeconds,
    limitScope: verdict.scope,
    maxAttempts: verdict.max,
  });
}

function toPublicUser(user: {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  avatarUrl: string | null;
}): PublicUser {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    avatarUrl: user.avatarUrl,
  };
}

/** 认证成功后统一签发三件套 */
async function issueTokens(
  user: { id: string; role: UserRole },
  context: SessionContext,
  publicUser: PublicUser,
): Promise<AuthResult> {
  const session = await createSession(user.id, context);
  const accessToken = await signAccessToken({ userId: user.id, role: user.role });

  return {
    accessToken,
    refreshToken: session.token,
    // CSRF 令牌与 refresh 同寿命：它在 access 过期后仍要能用于刷新
    csrfToken: generateRandomToken(24),
    user: publicUser,
    expiresIn: ACCESS_TTL_SECONDS,
    refreshExpiresIn: Math.floor((session.expiresAt.getTime() - Date.now()) / 1000),
  };
}

/**
 * 登录。
 *
 * 顺序是刻意安排的：
 * 1. 先查限流（锁定时连哈希都不算，省 CPU 也防拖垮）；
 * 2. 再查账号，不存在时用假哈希陪跑，保证耗时一致；
 * 3. 密码错误才计数，密码正确但账号停用单独处理（本人已通过密码验证，告知停用不算泄露）。
 */
export async function login(
  input: { email: string; password: string; request: Request },
  store = defaultStore(),
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const ip = clientIpFrom(input.request);
  const userAgent = truncatedUserAgent(input.request);
  const accountHash = await sha256Hex(email);
  const ipHash = await sha256Hex(ip ?? 'unknown');
  const identities = { accountHash, ipHash };

  const precheck = await checkLoginAllowed(identities, store);
  if (precheck.blocked) {
    await writeAudit({
      action: AUDIT_ACTIONS.loginBlocked,
      targetId: accountHash,
      payload: { limitScope: precheck.scope, retryAfterSeconds: precheck.retryAfterSeconds },
      ip,
    });
    throw rateLimitedError(precheck);
  }

  const user = await prisma.user.findUnique({ where: { email } });

  if (!user) {
    // 陪跑：确保「账号不存在」也付出一次 argon2 的时间
    await verifyPassword(DUMMY_PASSWORD_HASH, input.password);
    const verdict = await recordLoginFailure(identities, store);
    await writeAudit({
      action: AUDIT_ACTIONS.loginFailure,
      targetId: accountHash,
      payload: { reason: 'unknown_account', locked: verdict.blocked },
      ip,
    });
    throw verdict.blocked ? rateLimitedError(verdict) : invalidCredentialsError();
  }

  const passwordOk = await verifyPassword(user.passwordHash, input.password);

  if (!passwordOk) {
    const verdict = await recordLoginFailure(identities, store);
    await writeAudit({
      action: AUDIT_ACTIONS.loginFailure,
      userId: user.id,
      targetId: accountHash,
      payload: { reason: 'bad_password', locked: verdict.blocked },
      ip,
    });
    throw verdict.blocked ? rateLimitedError(verdict) : invalidCredentialsError();
  }

  if (!user.isActive) {
    // 密码已经对了，此时告知「账号已停用」不会帮助枚举；但仍计一次失败，避免被反复试探
    await recordLoginFailure(identities, store);
    await writeAudit({
      action: AUDIT_ACTIONS.loginFailure,
      userId: user.id,
      targetId: accountHash,
      payload: { reason: 'disabled' },
      ip,
    });
    throw Errors.accountDisabled('账号已停用，请联系管理员');
  }

  await clearAccountFailures(accountHash, store);
  await prisma.user.update({ data: { lastLoginAt: new Date() }, where: { id: user.id } });

  const result = await issueTokens(
    { id: user.id, role: user.role },
    { userAgent, ipHash },
    toPublicUser(user),
  );

  await writeAudit({
    action: AUDIT_ACTIONS.loginSuccess,
    userId: user.id,
    payload: { role: user.role },
    ip,
  });
  log.info('登录成功', { userId: user.id, role: user.role });

  return result;
}

/**
 * 刷新令牌。
 *
 * 复用检测（reused）走单独分支：不仅返回 401，还要写一条高危审计，
 * 因为它的含义是「这枚令牌出现了两次」，通常意味着会话被复制。
 */
export async function refresh(
  input: { token: string; request: Request },
): Promise<AuthResult> {
  const ip = clientIpFrom(input.request);
  const userAgent = truncatedUserAgent(input.request);
  const ipHash = await sha256Hex(ip ?? 'unknown');

  const outcome = await rotateSession(input.token, { userAgent, ipHash });

  if (outcome.status === 'reused') {
    await writeAudit({
      action: AUDIT_ACTIONS.refreshReuse,
      userId: outcome.userId,
      targetId: outcome.familyId,
      payload: { note: '旧 refresh 令牌被再次使用，已吊销整个家族' },
      ip,
    });
    throw Errors.tokenReused();
  }

  if (outcome.status === 'invalid') {
    throw Errors.unauthorized('登录状态已失效，请重新登录');
  }

  if (outcome.status === 'expired') {
    throw Errors.unauthorized('登录已过期，请重新登录');
  }

  if (outcome.status === 'disabled') {
    throw Errors.accountDisabled('账号已停用，请联系管理员');
  }

  const user = await prisma.user.findUnique({
    where: { id: outcome.userId },
    select: { id: true, email: true, displayName: true, role: true, avatarUrl: true },
  });

  // 令牌有效但用户被删除：属于异常状态，撤销家族并当作未登录
  if (!user) {
    await revokeFamily(outcome.familyId);
    throw Errors.unauthorized('登录状态已失效，请重新登录');
  }

  await writeAudit({
    action: AUDIT_ACTIONS.refreshSuccess,
    userId: outcome.userId,
    targetId: outcome.familyId,
    ip,
  });

  const accessToken = await signAccessToken({ userId: user.id, role: user.role });
  // Access 的剩余时长固定为 15 分钟；outcome.expiresAt 是 refresh 的过期时间，不能混用
  const expiresIn = ACCESS_TTL_SECONDS;

  return {
    accessToken,
    refreshToken: outcome.token,
    csrfToken: generateRandomToken(24),
    user: toPublicUser(user),
    expiresIn,
    refreshExpiresIn: Math.floor((outcome.expiresAt.getTime() - Date.now()) / 1000),
  };
}

/**
 * 登出。
 *
 * 只处理当前这条 refresh 所在家族（即本设备会话），不动其他设备 ——
 * 「全部登出」是另一个明确动作，混在一起会让用户失去对其他设备的控制。
 * 令牌缺失也返回成功：登出应当幂等，不该因为 Cookie 已经没了就报错。
 *
 * 家族记录用删除而不是标记吊销：标记吊销会让「用户登出后又拿着旧 Cookie 试一次」
 * 被判成令牌复用，产生假的高危审计。删掉后同一枚令牌再出现就是 invalid（普通未登录）。
 */
export async function logout(input: {
  token?: string;
  accessToken?: string;
  request: Request;
}): Promise<void> {
  const ip = clientIpFrom(input.request);

  // 先把当前这枚 access 令牌写入吊销表：refresh 一删就失效，但 JWT 是无状态的，
  // 不吊销的话它在剩余有效期内仍能通过验签，等于「登出了还能进后台」。
  if (input.accessToken) {
    const accessPayload = await verifyAccessToken(input.accessToken);
    if (accessPayload?.jti) {
      const remaining = accessPayload.exp - Math.floor(Date.now() / 1000);
      await revokeAccessToken(accessPayload.jti, remaining);
    }
  }

  if (!input.token) {
    await writeAudit({ action: AUDIT_ACTIONS.logout, payload: { note: '无 refresh Cookie' }, ip });
    return;
  }

  const familyId = await revokeByToken(input.token);
  if (familyId) {
    await deleteFamily(familyId);
    await writeAudit({
      action: AUDIT_ACTIONS.logout,
      targetId: familyId,
      payload: { revokedFamily: true },
      ip,
    });
  } else {
    await writeAudit({ action: AUDIT_ACTIONS.logout, payload: { note: '令牌不存在' }, ip });
  }
}