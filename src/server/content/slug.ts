/**
 * 文章 slug 生成与唯一化（docs/06 §1.2）。
 *
 * 设计取舍：
 * - 不做中文转拼音。拼音库（pinyin / pinyin-pro）会带来几百 KB 依赖与多音字错误，
 *   而现代浏览器与搜索引擎都能正确处理 UTF-8 路径段，所以中文标题直接保留中文，
 *   slug 变成 `/posts/未名集的第一篇文章`，可读且稳定。
 * - 纯符号标题（如「！！！」）清洗后为空，此时退化成 `post-<base36 时间戳>`：
 *   既保证非空，也保证不是一串看不懂的随机字符。
 * - 与路由冲突的词（admin、api、login 等）会被加 `-post` 后缀，避免
 *   `/posts/admin` 与后台路由语义打架。
 *
 * 唯一性检查通过依赖注入（SlugExistenceCheck）传入，service 层用 Prisma 事务实现，
 * 单测里用内存集合实现 —— 生成规则可以脱离数据库被完整覆盖。
 */

import { Errors } from '@/server/http/errors';

/** 与站内固定路由冲突的保留字，命中后不会被当作文章 slug 直接使用 */
export const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'login',
  'logout',
  'rss',
  'atom',
  'sitemap',
  'robots',
  'search',
  'archives',
  'categories',
  'tags',
  'posts',
  'about',
  '_next',
]);

/** posts.slug 是 VarChar(80)，自动生成时留出后缀空间取 60 */
export const SLUG_MAX_LENGTH = 80;
const GENERATED_MAX_LENGTH = 60;

/** 合法 slug：中文 / 小写字母 / 数字，词之间用单个短横线连接 */
const SLUG_PATTERN = /^[\p{Script=Han}a-z0-9]+(?:-[\p{Script=Han}a-z0-9]+)*$/u;

/**
 * 标题 → slug。清洗后可能返回空字符串，交给 ensureUniqueSlug 兜底。
 * NFKC 归一化：全角英数与花体字符先折成半角，否则「ＡＢＣ」会被整段清掉。
 */
export function slugify(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{Script=Han}a-z0-9-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, GENERATED_MAX_LENGTH)
    .replace(/-+$/g, '');
}

/** 手工指定 slug 的格式校验（不含唯一性） */
export function isValidSlug(slug: string): boolean {
  if (slug.length === 0 || slug.length > SLUG_MAX_LENGTH) return false;
  if (!SLUG_PATTERN.test(slug)) return false;
  return !RESERVED_SLUGS.has(slug);
}

/** 清洗后为空的兜底 slug：可读前缀 + base36 时间戳，保证非空且不重复 */
export function fallbackSlug(now: number = Date.now()): string {
  return `post-${now.toString(36)}`;
}

/** 查询某个 slug 是否已被占用（excludeId 用于更新时排除自己） */
export type SlugExistenceCheck = (slug: string, excludeId?: string) => Promise<boolean>;

/**
 * 生成唯一 slug：重复时依次尝试 `-2`、`-3`……
 *
 * 为什么从 2 开始：第一篇用干净 slug，第 2 篇才是「重复的第二个」，
 * 这样 `a`、`a-2`、`a-3` 的编号与人的直觉一致（不会出现 `a-1`）。
 */
export async function ensureUniqueSlug(
  raw: string,
  exists: SlugExistenceCheck,
  excludeId?: string,
): Promise<string> {
  const generated = slugify(raw) || fallbackSlug();
  const rooted = RESERVED_SLUGS.has(generated) ? `${generated}-post` : generated;

  let candidate = rooted.slice(0, GENERATED_MAX_LENGTH).replace(/-+$/g, '');
  let suffix = 1;

  while (await exists(candidate, excludeId)) {
    suffix += 1;
    const tail = `-${suffix}`;
    candidate = `${rooted.slice(0, GENERATED_MAX_LENGTH - tail.length).replace(/-+$/g, '')}${tail}`;
  }

  return candidate;
}

/**
 * 手工指定 slug 的断言：格式不合法报 422，重复报 409。
 *
 * 这里刻意不自动加后缀：用户明确写了 slug 就是为了要这个名字，
 * 悄悄改成 `xxx-2` 会让外链和预期对不上，不如直接告诉他被占用了。
 */
export async function assertSlugAvailable(
  slug: string,
  exists: SlugExistenceCheck,
  excludeId?: string,
): Promise<string> {
  if (!isValidSlug(slug)) {
    throw Errors.validation([
      {
        path: 'slug',
        message: 'slug 只能包含中文、小写字母、数字与单个短横线，且不能与站内路由冲突',
      },
    ]);
  }
  if (await exists(slug, excludeId)) {
    throw Errors.conflict('该 slug 已被占用');
  }
  return slug;
}

/**
 * 还原路由段里的中文 slug。
 *
 * Next 的 App Router 在不同渲染路径上传入的 params 有时是解码后的值、有时保留百分号编码
 * （Route Handler 与 RSC 页面的取值方式不一致）。encodeURIComponent / decodeURIComponent
 * 对已是明文的字符串是幂等的，所以这里统一过一遍，避免「接口能打开、页面 404」这类诡异差异。
 */
export function decodeRouteSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    // 非法编码（含孤立 % 等）时原样返回，交给后续查库判定 404
    return raw;
  }
}
