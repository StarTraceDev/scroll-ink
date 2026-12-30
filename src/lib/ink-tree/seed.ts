/**
 * 形态种子（docs/12 §6.3）。
 *
 * 这里的两条硬约束决定了"刷新形态不变"能不能成立：
 * 1. **不用 Math.random()**：生成器里任何一处 Math.random 都会让服务端 SVG 与客户端 WebGL 长出两棵树；
 * 2. **不用 Date.now()**：否则同一篇文章一天一个样，设计阶段无法冻结一版好看的形态。
 *
 * `?seed=12345` 可以把某一版形态钉死，方便评审与回归。
 */

/** 32-bit 确定性 PRNG：同一 seed 恒定序列，且不依赖宿主 Math.random 实现差异 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SeedSource {
  id: string | number;
  updatedAt: string | Date;
}

/**
 * 由文章集合派生 seed（FNV-1a）。
 *
 * 选择"id + updatedAt"而不是"id + title"：改标题不该换树，但正文一改（updatedAt 变）
 * 树微调一下反而有种"这棵树跟着站点一起长"的意味，成本为零。
 */
export function hashPosts(posts: SeedSource[]): number {
  let h = 2166136261 >>> 0;
  for (const post of posts) {
    const updatedAt = post.updatedAt instanceof Date ? post.updatedAt.toISOString() : post.updatedAt;
    const s = `${post.id}:${updatedAt}`;
    for (let i = 0; i < s.length; i += 1) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
  }
  return h >>> 0;
}

/** 空站点（0 篇文章）也要有一棵固定的树，不能落到 0 这个退化种子 */
export const FALLBACK_SEED = 0x5c9011;

/**
 * 解析 ?seed= 覆盖值。
 * 非法值（负数、小数、超过 2^32、非数字）一律回落默认 seed —— 这类 URL 多半是手改的，
 * 没必要给访问者一个错误页。
 */
export function resolveSeed(raw: string | null | undefined, fallback: number): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!/^\d{1,10}$/.test(trimmed)) return fallback;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) return fallback;
  return value >>> 0;
}
