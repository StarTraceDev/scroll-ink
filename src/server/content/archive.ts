/**
 * 归档页的年月归集（docs/07 §1.1 `/archives`）。
 *
 * 为什么归集逻辑单独抽成纯函数：
 * - 「按年月分组」的边界最容易被时区坑到：库里 `published_at` 是 timestamptz，
 *   UTC 的 12-31 23:30 在东八区已经是次年 1 月 1 日，直接取 UTC 年/月会把文章
 *   归到错误年份，而这类错误在页面上只表现为「某篇文章不见了」，极难排查；
 * - 纯函数可以脱离数据库直接被单测覆盖，包括跨年、跨月、空列表这几种边界。
 *
 * 归属规则：一律按站点时区（默认 Asia/Shanghai）的年月归集，不按服务器本地时区。
 */

/** 归档条目所需的最小字段：列表页只需要标题与链接 */
export type ArchivePostItem = {
  id: string;
  title: string;
  slug: string;
  publishedAt: Date;
};

export type ArchiveMonthGroup<T extends ArchivePostItem> = {
  /** 1~12 */
  month: number;
  /** 用于展示的两位月份，如 "03" */
  label: string;
  /** 该月篇数（= posts.length，独立列出便于直接渲染） */
  count: number;
  posts: T[];
};

export type ArchiveYearGroup<T extends ArchivePostItem> = {
  year: number;
  /** 该年总篇数 */
  count: number;
  months: ArchiveMonthGroup<T>[];
};

/** 站点时区：与页面上的日期格式化保持同一口径，避免「列表显示 1 月、归档在 12 月」 */
export const ARCHIVE_TIME_ZONE = 'Asia/Shanghai';

/**
 * 取某个时刻在指定时区下的年与月。
 * 用 Intl 而不是 `getFullYear()`：后者取的是运行环境本地时区，在容器里通常是 UTC。
 */
export function getYearMonth(
  date: Date,
  timeZone: string = ARCHIVE_TIME_ZONE,
): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);

  const year = Number(parts.find((part) => part.type === 'year')?.value ?? 0);
  const month = Number(parts.find((part) => part.type === 'month')?.value ?? 0);
  return { year, month };
}

/**
 * 把文章按「年 → 月」两级归集。
 *
 * 输入不要求已排序：函数内部按发布时间倒序排，年月也按倒序输出（最新在前），
 * 这样调用方不需要记住「必须先 orderBy」这种隐含约定。
 * 没有发布时间的条目会被跳过 —— 归档页只展示已发布内容，宁缺勿错。
 */
export function groupPostsByYearMonth<T extends ArchivePostItem>(
  posts: T[],
  timeZone: string = ARCHIVE_TIME_ZONE,
): ArchiveYearGroup<T>[] {
  const sorted = [...posts]
    .filter((post) => post.publishedAt instanceof Date && !Number.isNaN(post.publishedAt.getTime()))
    .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());

  const yearMap = new Map<number, Map<number, T[]>>();

  for (const post of sorted) {
    const { year, month } = getYearMonth(post.publishedAt, timeZone);
    if (year <= 0 || month <= 0) continue;

    const months = yearMap.get(year) ?? new Map<number, T[]>();
    const bucket = months.get(month) ?? [];
    bucket.push(post);
    months.set(month, bucket);
    yearMap.set(year, months);
  }

  return Array.from(yearMap.entries())
    .sort(([a], [b]) => b - a)
    .map(([year, months]) => {
      const monthGroups = Array.from(months.entries())
        .sort(([a], [b]) => b - a)
        .map(([month, items]) => ({
          month,
          label: String(month).padStart(2, '0'),
          count: items.length,
          posts: items,
        }));

      return {
        year,
        count: monthGroups.reduce((sum, group) => sum + group.count, 0),
        months: monthGroups,
      };
    });
}

/** 归档锚点 id：年用 `year-2026`，月用 `month-2026-12`，年份与月份组合不会冲突 */
export function archiveYearAnchor(year: number): string {
  return `year-${year}`;
}

export function archiveMonthAnchor(year: number, month: number): string {
  return `month-${year}-${String(month).padStart(2, '0')}`;
}

/**
 * 取某个时刻在站点时区下的「日」，两位补零。
 *
 * 归档列表里只显示 `12-30` 这样的月日，不显示年份与月份中文 —— 年份与月份已在分组标题上，
 * 再重复一次只会让每一行都变长。同样用 Intl 取时区日期，不能直接 `getDate()`。
 */
export function getDayOfMonth(date: Date, timeZone: string = ARCHIVE_TIME_ZONE): string {
  const day = new Intl.DateTimeFormat('en-US', { timeZone, day: '2-digit' }).format(date);
  return day.padStart(2, '0');
}