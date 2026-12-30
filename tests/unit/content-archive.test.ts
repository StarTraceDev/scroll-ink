import { describe, expect, it } from 'vitest';
import {
  archiveMonthAnchor,
  archiveYearAnchor,
  getDayOfMonth,
  getYearMonth,
  groupPostsByYearMonth,
  type ArchivePostItem,
} from '@/server/content/archive';

/**
 * 归档归集测试。
 *
 * 重点不是「能分组」，而是三处最容易出错的地方：
 * 1. 时区：UTC 的年末时刻在东八区属于次年，分错年份在页面上只表现为「文章不见」；
 * 2. 排序：年份倒序、月份倒序、月内按发布时间倒序；
 * 3. 脏数据：没有发布时间或非法日期的条目不能进入归档，也不能让整个页崩掉。
 */
function post(id: string, title: string, iso: string): ArchivePostItem {
  return { id, title, slug: id, publishedAt: new Date(iso) };
}

describe('getYearMonth', () => {
  it('按站点时区取年月，而不是服务器本地时区', () => {
    // UTC 2026-12-31 16:30 = 东八区 2027-01-01 00:30
    expect(getYearMonth(new Date('2026-12-31T16:30:00Z'))).toEqual({ year: 2027, month: 1 });
    // UTC 2026-12-31 15:30 = 东八区 2026-12-31 23:30，仍然是 2026 年 12 月
    expect(getYearMonth(new Date('2026-12-31T15:30:00Z'))).toEqual({ year: 2026, month: 12 });
  });

  it('可显式指定时区', () => {
    const at = new Date('2026-06-01T00:30:00Z');
    expect(getYearMonth(at, 'UTC')).toEqual({ year: 2026, month: 6 });
    expect(getYearMonth(at, 'America/New_York')).toEqual({ year: 2026, month: 5 });
  });
});

describe('groupPostsByYearMonth', () => {
  it('按年倒序、月倒序、月内按发布时间倒序归集', () => {
    const groups = groupPostsByYearMonth([
      post('a', '三月旧文', '2026-03-10T02:00:00Z'),
      post('b', '三月新文', '2026-03-20T02:00:00Z'),
      post('c', '去年十二月', '2025-12-05T02:00:00Z'),
      post('d', '跨年文', '2026-12-31T16:30:00Z'),
    ]);

    expect(groups.map((group) => group.year)).toEqual([2027, 2026, 2025]);
    expect(groups.map((group) => group.count)).toEqual([1, 2, 1]);

    const year2026 = groups.find((group) => group.year === 2026);
    expect(year2026?.months.map((month) => month.month)).toEqual([3]);
    expect(year2026?.months[0]?.posts.map((item) => item.id)).toEqual(['b', 'a']);
  });

  it('同一年内多个月份按月倒序，月份标签补零', () => {
    const groups = groupPostsByYearMonth([
      post('jan', '一月', '2026-01-08T02:00:00Z'),
      post('nov', '十一月', '2026-11-08T02:00:00Z'),
      post('nov2', '十一月第二篇', '2026-11-20T02:00:00Z'),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.count).toBe(3);
    expect(groups[0]?.months.map((month) => [month.month, month.label, month.count])).toEqual([
      [11, '11', 2],
      [1, '01', 1],
    ]);
  });

  it('输入顺序不影响结果', () => {
    const items = [
      post('x', 'x', '2026-05-01T02:00:00Z'),
      post('y', 'y', '2026-04-01T02:00:00Z'),
    ];
    const forward = groupPostsByYearMonth(items);
    const reversed = groupPostsByYearMonth([...items].reverse());
    expect(forward).toEqual(reversed);
  });

  it('空列表返回空数组', () => {
    expect(groupPostsByYearMonth([])).toEqual([]);
  });

  it('跳过非法日期的条目，不让整页崩掉', () => {
    const groups = groupPostsByYearMonth([
      post('ok', '正常', '2026-02-01T02:00:00Z'),
      { id: 'bad', title: '坏日期', slug: 'bad', publishedAt: new Date('not-a-date') },
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]?.months[0]?.posts.map((item) => item.id)).toEqual(['ok']);
  });
});

describe('归档锚点', () => {
  it('年份与月份锚点格式固定且月份补零', () => {
    expect(archiveYearAnchor(2026)).toBe('year-2026');
    expect(archiveMonthAnchor(2026, 3)).toBe('month-2026-03');
    expect(archiveMonthAnchor(2026, 12)).toBe('month-2026-12');
  });

  it('年锚点与月锚点不会相互冲突', () => {
    expect(archiveYearAnchor(2026)).not.toBe(archiveMonthAnchor(2026, 1));
  });
});

describe('getDayOfMonth', () => {
  it('按站点时区取两位日，跨时区不串日', () => {
    expect(getDayOfMonth(new Date('2026-12-05T02:00:00Z'))).toBe('05');
    // UTC 还是 12-31，东八区已经是 1 月 1 日
    expect(getDayOfMonth(new Date('2026-12-31T16:30:00Z'))).toBe('01');
  });
});