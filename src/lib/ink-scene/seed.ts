/**
 * 形态种子。
 *
 * 两条硬约束决定"刷新形态不变"能不能成立：
 * 1. **不用 Math.random()**：生成器里任何一处 Math.random 都会让每次刷新长出不同的树；
 * 2. **不用 Date.now()**：否则设计评审无法冻结一版好看的形态。
 *
 * `?seed=12345`（或直接传参）可以把某一版形态钉死，方便评审与回归。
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

/** 由文章集合派生 seed（FNV-1a）；改标题不换树，正文一改树微调 */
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

/** 首页默认形态种子：写死一版评审通过的形态，保证每次打开都是同一棵树 */
export const HOME_SEED = 0x5c9011;

/** 兼容旧名（空站点退化种子） */
export const FALLBACK_SEED = HOME_SEED;

/** 解析 ?seed= 覆盖值；非法值（负数、小数、超过 2^32、非数字）一律回落默认 seed */
export function resolveSeed(raw: string | null | undefined, fallback: number): number {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!/^\d{1,10}$/.test(trimmed)) return fallback;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) return fallback;
  return value >>> 0;
}
