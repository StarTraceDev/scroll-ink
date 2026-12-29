/**
 * 通用工具函数。保持小而稳定，不放业务逻辑。
 */

/** 拼接 className，过滤掉 false / undefined / 空串 */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/** 数值裁剪到 [min, max] */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * 生成带缓存的绝对 URL。
 * 为什么不用相对路径：canonical、OG 图、RSS 必须是绝对地址，否则分享与抓取会失效。
 */
export function absoluteUrl(
  path: string,
  base = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return new URL(normalized, base).toString();
}
