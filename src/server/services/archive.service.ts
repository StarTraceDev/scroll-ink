/**
 * 归档页数据服务（docs/07 §1.1 `/archives`）。
 *
 * 只做一件事：把「全部已发布文章」按站点时区的年月归集后返回。
 * 归集逻辑在 `server/content/archive.ts` 里（纯函数、可单测），这里只负责取数与边界。
 *
 * 为什么一次性取全量而不是按月分页查：
 * 个人博客的已发布文章是百级量级，一次 `findMany` 只取 id/title/slug/publishedAt
 * 四个字段，数据量在几十 KB，比「先查月份列表、再按月 N 次查询」的往返更划算。
 * 真到万级再改成按月聚合 SQL（下面留了 `countByMonth` 的位置）。
 */

import { prisma } from '@/lib/prisma';
import {
  ARCHIVE_TIME_ZONE,
  groupPostsByYearMonth,
  type ArchivePostItem,
  type ArchiveYearGroup,
} from '@/server/content/archive';
import { publicPostWhere } from '@/server/content/visibility';

/** 单次归集的上限：足够覆盖个人博客全部历史，同时避免异常数据把页面拖死 */
export const ARCHIVE_POST_LIMIT = 5000;

export type ArchiveData = {
  years: ArchiveYearGroup<ArchivePostItem>[];
  /** 全部已发布文章数（用于页面标题与空状态判断） */
  total: number;
  timeZone: string;
};

/**
 * 取归档数据。
 *
 * 排序由 `groupPostsByYearMonth` 内部统一处理，这里仍显式 `orderBy` 一次：
 * 让数据库把排序做完，JS 侧的排序就只是「兜底」，大数据量时更稳。
 */
export async function listArchivePosts(): Promise<ArchiveData> {
  const rows = await prisma.post.findMany({
    where: publicPostWhere(),
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    take: ARCHIVE_POST_LIMIT,
    select: { id: true, title: true, slug: true, publishedAt: true },
  });

  const items: ArchivePostItem[] = rows.flatMap((row) =>
    row.publishedAt ? [{ id: row.id, title: row.title, slug: row.slug, publishedAt: row.publishedAt }] : [],
  );

  return {
    years: groupPostsByYearMonth(items, ARCHIVE_TIME_ZONE),
    total: items.length,
    timeZone: ARCHIVE_TIME_ZONE,
  };
}