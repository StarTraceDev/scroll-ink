import { describe, expect, it } from 'vitest';
import { buildAdminPostWhere, buildPublicPostWhere, isPubliclyVisible } from '@/server/content/visibility';

/**
 * 可见性判定测试。
 *
 * 这层是「草稿不进前台」的唯一防线，所以每条分支都要有用例：
 * 状态不对、发布时间没到、已软删除，三者任一成立都必须不可见。
 */
const NOW = new Date('2026-12-30T00:00:00.000Z');
const PAST = new Date('2026-12-01T00:00:00.000Z');
const FUTURE = new Date('2027-01-01T00:00:00.000Z');

describe('isPubliclyVisible', () => {
  const base = { status: 'published' as const, publishedAt: PAST, deletedAt: null };

  it('已发布且发布时间已到 → 可见', () => {
    expect(isPubliclyVisible(base, NOW)).toBe(true);
  });

  it('草稿 → 不可见', () => {
    expect(isPubliclyVisible({ ...base, status: 'draft' }, NOW)).toBe(false);
  });

  it('归档 → 不可见', () => {
    expect(isPubliclyVisible({ ...base, status: 'archived' }, NOW)).toBe(false);
  });

  it('定时未到点 → 不可见', () => {
    expect(isPubliclyVisible({ ...base, status: 'scheduled', publishedAt: FUTURE }, NOW)).toBe(false);
  });

  it('已发布但发布时间在未来（脏数据） → 不可见', () => {
    expect(isPubliclyVisible({ ...base, publishedAt: FUTURE }, NOW)).toBe(false);
  });

  it('已软删除 → 即使状态是已发布也不可见', () => {
    expect(isPubliclyVisible({ ...base, deletedAt: NOW }, NOW)).toBe(false);
  });

  it('没有发布时间 → 不可见', () => {
    expect(isPubliclyVisible({ ...base, publishedAt: null }, NOW)).toBe(false);
  });
});

describe('buildPublicPostWhere', () => {
  it('基础条件包含未删除 / 已发布 / 已到发布时间', () => {
    const where = buildPublicPostWhere({ now: NOW });
    expect(where.deletedAt).toBeNull();
    expect(where.status).toBe('published');
    expect(where.publishedAt).toEqual({ not: null, lte: NOW });
  });

  it('分类筛选走关联查询，且排除已软删除的分类', () => {
    const where = buildPublicPostWhere({ categorySlug: 'tech', now: NOW });
    expect(where.category).toEqual({ is: { slug: 'tech', deletedAt: null } });
  });

  it('标签筛选走多对多关联', () => {
    const where = buildPublicPostWhere({ tagSlug: 'nextjs', now: NOW });
    expect(where.tags).toEqual({ some: { tag: { slug: 'nextjs', deletedAt: null } } });
  });

  it('关键词在标题 / 摘要 / 正文三处匹配', () => {
    const where = buildPublicPostWhere({ q: '水墨', now: NOW });
    const and = where.AND as { OR: Record<string, unknown>[] }[];
    expect(and[0]?.OR).toHaveLength(3);
  });

  it('不传任何筛选时只有可见性条件', () => {
    const where = buildPublicPostWhere({ now: NOW });
    expect(Object.keys(where).sort()).toEqual(['deletedAt', 'publishedAt', 'status']);
  });
});

describe('buildAdminPostWhere', () => {
  it('默认排除软删除，但不限制状态', () => {
    const where = buildAdminPostWhere();
    expect(where.deletedAt).toBeNull();
    expect(where.status).toBeUndefined();
  });

  it('status=all 表示不过滤状态', () => {
    expect(buildAdminPostWhere({ status: 'all' }).status).toBeUndefined();
  });

  it('指定状态时按状态过滤', () => {
    expect(buildAdminPostWhere({ status: 'draft' }).status).toBe('draft');
  });

  it('author 角色带 authorId 限制（只能看自己的）', () => {
    expect(buildAdminPostWhere({ authorId: 'user-1' }).authorId).toBe('user-1');
  });

  it('admin 传 null 时不加作者条件', () => {
    expect(buildAdminPostWhere({ authorId: null }).authorId).toBeUndefined();
  });

  it('includeDeleted 为 true 时不加 deletedAt 条件（回收站视图）', () => {
    expect(buildAdminPostWhere({ includeDeleted: true }).deletedAt).toBeUndefined();
  });
});