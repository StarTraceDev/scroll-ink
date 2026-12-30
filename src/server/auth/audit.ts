import type { Prisma } from '@prisma/client';
import { createLogger } from '@/lib/logger';
import { prisma } from '@/lib/prisma';
import { sha256Hex } from './tokens';

/**
 * 认证审计日志。
 *
 * 落 audit_logs 表（docs/09 §7）。审计的用途是事后追查「谁在什么时候做了什么」，
 * 因此两类信息必须有：事件（action）+ 主体（userId / ipHash）。
 *
 * 脱敏规则（硬性）：
 * - 不记明文密码、令牌原文、完整 Cookie、邮箱明文；
 * - IP 一律存 sha256 摘要，能比对同一来源但无法还原出地址；
 * - payload 走 sanitizeAuditPayload：键名命中敏感词的直接替换成 [redacted]，
 *   字符串超长截断，防止有人把整个请求体塞进来。
 *
 * 写失败只打 warn、不抛错：审计是旁路，不能因为日志表写不进去就让登录失败。
 */

const log = createLogger({ route: 'auth/audit' });

/** 事件名。长度受 audit_logs.action VarChar(40) 约束，改名时注意 */
export const AUDIT_ACTIONS = {
  loginSuccess: 'auth.login.success',
  loginFailure: 'auth.login.failure',
  loginBlocked: 'auth.login.blocked',
  logout: 'auth.logout',
  refreshSuccess: 'auth.refresh.success',
  /** 令牌复用：这条最要紧，意味着可能有令牌被窃取 */
  refreshReuse: 'auth.refresh.reuse',
  tokenRevoked: 'auth.token.revoke',
} as const;

/**
 * 内容侧审计事件（文章、分类、标签）。
 *
 * 状态流转统一记成 `post.status`，把 from / to 放进 payload：
 * 枚举值稳定（便于统计与筛选），同时保留「从什么状态到什么状态」的事实，
 * 比给每条边各起一个事件名更容易维护。
 */
export const CONTENT_AUDIT_ACTIONS = {
  postCreate: 'post.create',
  postUpdate: 'post.update',
  postStatus: 'post.status',
  postDelete: 'post.delete',
  revisionRestore: 'post.revision.restore',
  categoryCreate: 'category.create',
  categoryUpdate: 'category.update',
  categoryDelete: 'category.delete',
  tagCreate: 'tag.create',
  tagUpdate: 'tag.update',
  tagDelete: 'tag.delete',
  /** 媒体：上传（含去重命中时也记一条，便于统计「谁在传什么」的规模）与删除 */
  mediaUpload: 'media.upload',
  mediaDelete: 'media.delete',
} as const;

export type AuditAction =
  | (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS]
  | (typeof CONTENT_AUDIT_ACTIONS)[keyof typeof CONTENT_AUDIT_ACTIONS];

/** 键名命中即脱敏。宁可多盖一点，也不要有敏感值漏进日志表 */
const SENSITIVE_KEY_PATTERN = /pass|pwd|token|secret|auth|cookie|csrf|credential|email|mail|ip/i;

const MAX_STRING_LENGTH = 200;
const MAX_PAYLOAD_DEPTH = 2;

/** 递归脱敏。对象只保留两层，超出直接标记，避免 payload 无限膨胀 */
export function sanitizeAuditPayload(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > MAX_STRING_LENGTH ? `${value.slice(0, MAX_STRING_LENGTH)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= MAX_PAYLOAD_DEPTH) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 10).map((item) => sanitizeAuditPayload(item, depth + 1));
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = '[redacted]';
        continue;
      }
      result[key] = sanitizeAuditPayload(item, depth + 1);
    }
    return result;
  }
  return String(value).slice(0, MAX_STRING_LENGTH);
}

export type AuditEntry = {
  action: AuditAction;
  /** 操作主体。登录失败时账号可能不存在，所以可为空 */
  userId?: string | null;
  /** 被操作对象：登录失败里放账号摘要，令牌事件里放 familyId */
  targetId?: string | null;
  payload?: Record<string, unknown>;
  /** 原始 IP，写入前转摘要；传 null 表示拿不到 */
  ip?: string | null;
};

/** 写一条审计。永不抛出 */
export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    const payload = entry.payload
      ? (sanitizeAuditPayload(entry.payload) as Prisma.InputJsonValue)
      : undefined;

    await prisma.auditLog.create({
      data: {
        action: entry.action,
        userId: entry.userId ?? null,
        targetId: entry.targetId ?? null,
        payload,
        ipHash: entry.ip ? await sha256Hex(entry.ip) : null,
      },
    });
  } catch (error) {
    log.warn('写审计日志失败', {
      action: entry.action,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 取客户端 IP：优先取代理头，取第一个值（x-forwarded-for 是逗号分隔链路） */
export function clientIpFrom(request: Request): string | null {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return request.headers.get('x-real-ip')?.trim() || null;
}

/** 截断 User-Agent，refresh_tokens.user_agent 是 VarChar(255) */
export function truncatedUserAgent(request: Request): string | null {
  const ua = request.headers.get('user-agent');
  if (!ua) return null;
  return ua.length > 255 ? ua.slice(0, 255) : ua;
}