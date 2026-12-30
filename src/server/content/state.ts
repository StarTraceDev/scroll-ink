/**
 * 文章状态机（docs/06 §1.3）。
 *
 * 为什么把「能不能流转」抽成纯函数：
 * - 状态机是业务规则里最容易被误改的一段，独立成表后单测可以把 4×4 共 16 条边全部跑一遍；
 * - service 层只负责「校验 + 事务 + 审计」，不再用 if/else 堆流转规则。
 *
 * 合法流转：
 *   草稿 draft     → 已发布 published / 定时 scheduled
 *   定时 scheduled → 已发布 published / 退回草稿 draft
 *   已发布 published → 退回草稿 draft（下架）/ 归档 archived
 *   归档 archived  → 退回草稿 draft（恢复编辑）
 *
 * 刻意不开放的边：
 * - draft → archived：没发布过的东西谈不上归档，先发布再归档语义更清楚；
 * - published → scheduled：已发布的文章改回定时会造成「已对外可见又消失」，用下架代替；
 * - archived → published：归档是终态之一，恢复必须先回草稿、再走一次发布（留出复核动作）。
 */

import type { PostStatus } from '@prisma/client';
import { Errors } from '@/server/http/errors';

/** 状态流转表：key 是当前状态，value 是允许到达的状态 */
export const POST_TRANSITIONS: Record<PostStatus, readonly PostStatus[]> = {
  draft: ['published', 'scheduled'],
  scheduled: ['published', 'draft'],
  published: ['draft', 'archived'],
  archived: ['draft'],
};

/** 状态的中文名，用于错误文案与后台展示 */
export const POST_STATUS_LABEL: Record<PostStatus, string> = {
  draft: '草稿',
  scheduled: '定时发布',
  published: '已发布',
  archived: '已归档',
};

/** 是否存在合法流转路径 */
export function canTransition(from: PostStatus, to: PostStatus): boolean {
  if (from === to) return false;
  return POST_TRANSITIONS[from].includes(to);
}

/**
 * 断言流转合法。非法时抛 INVALID_TRANSITION（409），
 * details 里带上 from / to，前端据此可以给出「先发布再归档」这类具体提示。
 */
export function assertTransition(from: PostStatus, to: PostStatus): void {
  if (canTransition(from, to)) return;
  throw Errors.invalidTransition(
    `不能从「${POST_STATUS_LABEL[from]}」变更为「${POST_STATUS_LABEL[to]}」`,
    { from, to, allowed: [...POST_TRANSITIONS[from]] },
  );
}

/**
 * 计算流转后的时间字段。
 *
 * 规则集中在这里的原因：publishedAt 的写法直接影响前台可见性（见 visibility.ts），
 * 分散到各个 route 里写，早晚会出现「下架了但 publishedAt 还在，重新发布后排序错乱」。
 */
export function resolveStatusTimes(input: {
  from: PostStatus;
  to: PostStatus;
  currentPublishedAt: Date | null;
  requestedPublishedAt?: Date | null;
  now?: Date;
}): { publishedAt: Date | null } {
  const now = input.now ?? new Date();

  if (input.to === 'published') {
    // 首次发布记录当前时间；定时发布到点转正式发布时保留原定的发布时间（排序更符合预期）
    return { publishedAt: input.currentPublishedAt ?? input.requestedPublishedAt ?? now };
  }

  if (input.to === 'scheduled') {
    return { publishedAt: input.requestedPublishedAt ?? null };
  }

  // 退回草稿 / 归档：清空发布时间，重新发布时会写入新的时间
  return { publishedAt: null };
}