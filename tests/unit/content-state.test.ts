import type { PostStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/server/http/errors';
import {
  assertTransition,
  canTransition,
  POST_STATUS_LABEL,
  POST_TRANSITIONS,
  resolveStatusTimes,
} from '@/server/content/state';

const ALL_STATUSES: PostStatus[] = ['draft', 'scheduled', 'published', 'archived'];

/** 期望的流转矩阵：true 表示允许。与 docs/06 §1.3 的状态机逐条对齐 */
const EXPECTED: Record<PostStatus, Record<PostStatus, boolean>> = {
  draft: { draft: false, scheduled: true, published: true, archived: false },
  scheduled: { draft: true, scheduled: false, published: true, archived: false },
  published: { draft: true, scheduled: false, published: false, archived: true },
  archived: { draft: true, scheduled: false, published: false, archived: false },
};

describe('状态机 canTransition（4×4 全量边界）', () => {
  for (const from of ALL_STATUSES) {
    for (const to of ALL_STATUSES) {
      it(`${from} → ${to} 应为 ${EXPECTED[from][to]}`, () => {
        expect(canTransition(from, to)).toBe(EXPECTED[from][to]);
      });
    }
  }

  it('流转表中不存在指向自己的边', () => {
    for (const status of ALL_STATUSES) {
      expect(POST_TRANSITIONS[status]).not.toContain(status);
    }
  });
});

describe('非法流转报错', () => {
  it('draft 不能直接归档', () => {
    expect(() => canTransition('draft', 'archived')).not.toThrow();
    expect(canTransition('draft', 'archived')).toBe(false);
  });

  it('archived 不能直接回到已发布，必须先回草稿', () => {
    expect(canTransition('archived', 'published')).toBe(false);
    expect(canTransition('archived', 'draft')).toBe(true);
  });

  it('published 不能改回定时发布', () => {
    expect(canTransition('published', 'scheduled')).toBe(false);
  });
});

describe('非法流转抛错', () => {
  it('抛 INVALID_TRANSITION，带 from / to / allowed', () => {
    try {
      assertTransition('draft', 'archived');
      throw new Error('应该报错');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      const apiError = error as ApiError;
      expect(apiError.code).toBe('INVALID_TRANSITION');
      expect(apiError.status).toBe(409);
      expect(apiError.details).toMatchObject({ from: 'draft', to: 'archived' });
    }
  });

  it('合法流转不抛错', () => {
    expect(() => assertTransition('draft', 'published')).not.toThrow();
  });
});
describe('状态中文名', () => {
  it('四个状态都有中文标签', () => {
    expect(POST_STATUS_LABEL.draft).toBe('草稿');
    expect(POST_STATUS_LABEL.scheduled).toBe('定时发布');
    expect(POST_STATUS_LABEL.published).toBe('已发布');
    expect(POST_STATUS_LABEL.archived).toBe('已归档');
  });
});

describe('resolveStatusTimes：发布时间计算', () => {
  const now = new Date('2026-12-30T00:00:00.000Z');
  const future = new Date('2026-12-31T00:00:00.000Z');

  it('首次发布写入当前时间', () => {
    const result = resolveStatusTimes({
      from: 'draft',
      to: 'published',
      currentPublishedAt: null,
      now,
    });
    expect(result.publishedAt?.toISOString()).toBe(now.toISOString());
  });

  it('定时转正式发布时保留原定时间（排序更符合预期）', () => {
    const result = resolveStatusTimes({
      from: 'scheduled',
      to: 'published',
      currentPublishedAt: future,
      now,
    });
    expect(result.publishedAt?.toISOString()).toBe(future.toISOString());
  });

  it('设置定时发布使用请求里的时间', () => {
    const result = resolveStatusTimes({
      from: 'draft',
      to: 'scheduled',
      currentPublishedAt: null,
      requestedPublishedAt: future,
      now,
    });
    expect(result.publishedAt?.toISOString()).toBe(future.toISOString());
  });

  it('下架（回到草稿）清空发布时间', () => {
    const result = resolveStatusTimes({
      from: 'published',
      to: 'draft',
      currentPublishedAt: future,
      now,
    });
    expect(result.publishedAt).toBeNull();
  });

  it('归档同样清空发布时间', () => {
    const result = resolveStatusTimes({
      from: 'published',
      to: 'archived',
      currentPublishedAt: future,
      now,
    });
    expect(result.publishedAt).toBeNull();
  });
});