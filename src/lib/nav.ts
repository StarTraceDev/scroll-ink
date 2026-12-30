/**
 * 导航项的当前页判定。
 *
 * 为什么单独抽出来：
 * - 页头、移动菜单、页脚三处都要判断高亮，写在组件里会各写一遍且容易不一致；
 * - 纯函数可以直接单测，覆盖「/posts 与 /posts-archive 不能互相命中」这类边界。
 */

/** 规范化路径：去掉结尾多余的斜杠，空值视为根路径 */
function normalize(pathname: string): string {
  if (!pathname) return '/';
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '' ? '/' : trimmed;
}

/**
 * 判断某个导航项是否为当前页。
 *
 * 规则：
 * - 根路径 '/' 只在完全相同时命中（否则它会匹配所有页面）；
 * - 其余路径要求「相等」或「以 href/ 开头」，因此 /posts 命中 /posts/hello，
 *   但不会命中 /posts-archive。
 */
export function isActivePath(pathname: string, href: string): boolean {
  const current = normalize(pathname);
  const target = normalize(href);

  if (target === '/') return current === '/';
  return current === target || current.startsWith(`${target}/`);
}