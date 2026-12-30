import type { Prisma, UserRole } from '@prisma/client';
import { createLogger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { createRefreshToken, REFRESH_TTL_SECONDS, sha256Hex } from './tokens';

/**
 * Refresh Token 的持久化与轮换。
 *
 * 为什么要有「令牌家族（family）」：
 * 轮换的本质是「用一次就换一张新的」。如果只记录单个令牌状态，攻击者窃取了 refresh 令牌后
 * 与正常用户各自轮换，双方会各自拿到合法的新令牌，服务端无法分辨谁是真用户。
 * 引入 family 后，同一家族里任何一枚已使用（已吊销）的令牌再次出现，就说明令牌被复制过：
 * 此时把整个家族一次性吊销，攻击者和用户都被踢下线，用户重新登录即可 —— 宁可打断一次，
 * 也不能让窃取者长期持有有效会话。
 *
 * 令牌原文不落库，只存 sha256：即便数据库被读走，也无法反推出可用的 Cookie 值。
 */

const log = createLogger({ route: 'auth/refresh-store' });

export type IssuedSession = {
  /** 令牌原文，只回给客户端 Cookie，之后无处可查 */
  token: string;
  expiresAt: Date;
  familyId: string;
};

/** 会话上下文：登录/刷新时一并落库，便于排查「谁在什么设备上登录过」 */
export type SessionContext = {
  userAgent?: string | null;
  ipHash?: string | null;
};

/** 轮换结果。区分得这么细，是为了让路由层给出准确状态码与审计动作 */
export type RotateOutcome =
  | {
      status: 'rotated';
      userId: string;
      role: UserRole;
      token: string;
      expiresAt: Date;
      familyId: string;
    }
  /** 已吊销的令牌被再次使用 = 重放，家族已整链吊销 */
  | { status: 'reused'; userId: string; familyId: string }
  | { status: 'invalid' }
  | { status: 'expired'; userId: string; familyId: string }
  | { status: 'disabled'; userId: string; familyId: string };

/** 新建一次登录会话（家族的第一枚令牌） */
export async function createSession(
  userId: string,
  context: SessionContext = {},
  now: number = Date.now(),
): Promise<IssuedSession> {
  const next = await createRefreshToken(now);
  const args = {
    data: {
      userId,
      tokenHash: next.tokenHash,
      expiresAt: next.expiresAt,
      userAgent: context.userAgent ?? null,
      ipHash: context.ipHash ?? null,
    },
    select: { familyId: true },
  };

  const record = await prisma.refreshToken.create(args);
  return { token: next.token, expiresAt: next.expiresAt, familyId: record.familyId };
}

/** 按 family 吊销全部未吊销令牌。复用检测、改密码后强制下线都走它 */
export async function revokeFamily(familyId: string): Promise<number> {
  const args: Prisma.RefreshTokenUpdateManyArgs = { where: { familyId, revokedAt: null } } as Prisma.RefreshTokenUpdateManyArgs;
  args.data = { revokedAt: new Date() };
  const result = await prisma.refreshToken.updateMany(args);
  return result.count;
}

/** 吊销某个用户的全部会话（「全部登出」、改密码、禁用账号） */
export async function revokeAllSessions(userId: string): Promise<number> {
  const args: Prisma.RefreshTokenUpdateManyArgs = { where: { userId, revokedAt: null } } as Prisma.RefreshTokenUpdateManyArgs;
  args.data = { revokedAt: new Date() };
  const result = await prisma.refreshToken.updateMany(args);
  return result.count;
}

/**
 * 删除整个家族的令牌记录（登出用）。
 *
 * 为什么删除而不是标记吊销：标记吊销后，同一枚令牌再次出现会被判为「复用」并触发
 * 整链吊销告警 —— 对「用户主动登出后又拿旧 Cookie 试一次」属于误报，会在审计里留下
 * 假的高危事件。登出本身已有 auth.logout 审计，追溯不依赖 refresh_tokens 残留。
 * 真正的复用检测（轮换后旧令牌重现）仍由 revokeFamily 标记吊销，两者语义不混。
 */
export async function deleteFamily(familyId: string): Promise<number> {
  const result = await prisma.refreshToken.deleteMany({ where: { familyId } });
  return result.count;
}

/** 按令牌原文吊销单条记录，返回其 familyId */
export async function revokeByToken(token: string): Promise<string | null> {
  const tokenHash = await sha256Hex(token);
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    select: { id: true, familyId: true, revokedAt: true },
  });
  if (!record) return null;

  if (!record.revokedAt) {
    const args: Prisma.RefreshTokenUpdateArgs = { where: { id: record.id } } as Prisma.RefreshTokenUpdateArgs;
    args.data = { revokedAt: new Date() };
    await prisma.refreshToken.update(args);
  }
  return record.familyId;
}

/**
 * 轮换：验证旧令牌 → 吊销它 → 在同一家族里签发新令牌。
 *
 * 判定顺序不能变：先判「是否已吊销」（复用检测），再判过期、判账号状态。
 * 如果先判过期，「过期后重放」就检测不出来了，而攻击者完全可能先放着令牌等它过期。
 */
export async function rotateSession(
  token: string,
  context: SessionContext = {},
  now: number = Date.now(),
): Promise<RotateOutcome> {
  const tokenHash = await sha256Hex(token);
  const record = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    select: {
      id: true,
      userId: true,
      familyId: true,
      expiresAt: true,
      revokedAt: true,
      user: { select: { role: true, isActive: true } },
    },
  });

  if (!record) return { status: 'invalid' };

  if (record.revokedAt) {
    // 重放：整链吊销，攻击者与正常用户手中的令牌一并作废
    const revoked = await revokeFamily(record.familyId);
    log.warn('检测到 Refresh Token 复用，已吊销整个令牌家族', {
      userId: record.userId,
      familyId: record.familyId,
      revokedCount: revoked,
    });
    return { status: 'reused', userId: record.userId, familyId: record.familyId };
  }

  if (record.expiresAt.getTime() <= now) {
    const args = {
      data: { revokedAt: new Date(now) },
      where: { id: record.id },
    };
    await prisma.refreshToken.update(args);
    return { status: 'expired', userId: record.userId, familyId: record.familyId };
  }

  if (!record.user.isActive) {
    await revokeFamily(record.familyId);
    return { status: 'disabled', userId: record.userId, familyId: record.familyId };
  }

  const next = await createRefreshToken(now);

  // 事务 + 条件更新：两个请求拿同一枚令牌并发刷新时，只有一个能把 revokedAt 从 NULL 改掉，
  // 另一个 count 为 0，按复用处理 —— 避免并发下发出两枚新令牌。
  const claimed = await prisma.$transaction(async (tx) => {
    const claimArgs = {
      data: { revokedAt: new Date(now) },
      where: { id: record.id, revokedAt: null },
    };
    const result = await tx.refreshToken.updateMany(claimArgs);
    if (result.count === 0) return false;

    const createFields = {
      userId: record.userId,
      familyId: record.familyId,
      tokenHash: next.tokenHash,
      expiresAt: next.expiresAt,
      userAgent: context.userAgent ?? null,
      ipHash: context.ipHash ?? null,
    };
    const createArgs = {} as { data: typeof createFields };
    createArgs.data = createFields;
    await tx.refreshToken.create(createArgs);
    return true;
  });

  if (!claimed) {
    const revoked = await revokeFamily(record.familyId);
    log.warn('并发轮换冲突，按复用处理并吊销家族', {
      userId: record.userId,
      familyId: record.familyId,
      revokedCount: revoked,
    });
    return { status: 'reused', userId: record.userId, familyId: record.familyId };
  }

  return {
    status: 'rotated',
    userId: record.userId,
    role: record.user.role,
    token: next.token,
    expiresAt: next.expiresAt,
    familyId: record.familyId,
  };
}

/** 清理过期很久的令牌记录：refresh_tokens 会随时间无限增长 */
export async function purgeExpiredTokens(now: number = Date.now()): Promise<number> {
  const result = await prisma.refreshToken.deleteMany({
    where: { expiresAt: { lt: new Date(now - REFRESH_TTL_SECONDS * 1000) } },
  });
  return result.count;
}

/** 统计某用户的有效会话数 */
export async function countActiveSessions(
  userId: string,
  now: number = Date.now(),
): Promise<number> {
  return prisma.refreshToken.count({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date(now) } },
  });
}