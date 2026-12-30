/**
 * 分页参数与元信息（docs/05 §1.4）。
 *
 * 两条硬约束：
 * - `pageSize` 必须有上限。不加限制的话 `pageSize=100000` 就是一个现成的拖库手法；
 * - `page` 也要有上限。深翻页 offset 越大越慢，博客场景翻到 1000 页之外没有意义，
 *   直接在校验层拒绝，比在数据库里跑一条 LIMIT 50000 的查询划算。
 */

import { z } from 'zod';
import type { PaginationMeta } from '@/server/http/response';

export const PAGE_SIZE_DEFAULT = 10;
/** 公开列表（前台）每页上限 */
export const PAGE_SIZE_PUBLIC_MAX = 50;
/** 后台列表每页上限 */
export const PAGE_SIZE_ADMIN_MAX = 100;
/** 页码上限：超出直接 422，避免深翻页拖垮数据库 */
export const PAGE_MAX = 1000;

const integerMessage = (field: string, min: number, max?: number) =>
  max === undefined
    ? `${field} 必须是大于等于 ${min} 的整数`
    : `${field} 必须是 ${min} 到 ${max} 之间的整数`;

/**
 * 生成分页字段的 schema。上限由调用方决定（公开 50 / 后台 100），
 * 这样「同一套分页逻辑、两档额度」不需要写两遍。
 */
export function paginationSchema(maxPageSize: number) {
  return z.object({
    page: z.coerce
      .number()
      .int(integerMessage('page', 1, PAGE_MAX))
      .min(1, integerMessage('page', 1, PAGE_MAX))
      .max(PAGE_MAX, integerMessage('page', 1, PAGE_MAX))
      .default(1),
    pageSize: z.coerce
      .number()
      .int(integerMessage('pageSize', 1, maxPageSize))
      .min(1, integerMessage('pageSize', 1, maxPageSize))
      .max(maxPageSize, integerMessage('pageSize', 1, maxPageSize))
      .default(PAGE_SIZE_DEFAULT),
  });
}

export type PaginationInput = { page: number; pageSize: number };

/** 构造响应里的 meta。总数 0 时 totalPages 记 0，前端不必特判空列表 */
export function buildPaginationMeta(input: PaginationInput, total: number): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / input.pageSize);
  return { page: input.page, pageSize: input.pageSize, total, totalPages };
}

/** 分页参数 → Prisma 的 skip / take */
export function toPrismaPagination(input: PaginationInput): { skip: number; take: number } {
  return { skip: (input.page - 1) * input.pageSize, take: input.pageSize };
}