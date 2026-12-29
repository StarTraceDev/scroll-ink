/**
 * 主题（亮/暗/跟随系统）的常量与纯函数。
 *
 * 为什么要独立成文件：主题在三个地方被用到 —— 首屏防闪烁内联脚本、切换组件、CSS 变量，
 * 三者必须共用同一套键名与语义，否则会出现「脚本读 A 键、组件写 B 键」的隐性 bug。
 */

export type ThemePref = 'light' | 'dark' | 'system';

/** localStorage 键名。改名等于丢弃所有老用户的选择，谨慎变更 */
export const THEME_STORAGE_KEY = 'scroll-ink-theme';

/** 系统深色偏好媒体查询。与 CSS 中的 @media (prefers-color-scheme: dark) 保持一致 */
export const DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

/** 减少动效媒体查询。用于跳过主题切换动画与生长动效 */
export const REDUCE_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** 校验任意字符串是否是合法的主题偏好（localStorage 可能被篡改） */
export function isThemePref(value: unknown): value is ThemePref {
  return value === 'light' || value === 'dark' || value === 'system';
}

/** 安全读取本地偏好；非法值回退为跟随系统 */
export function readThemePref(): ThemePref {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePref(raw) ? raw : 'system';
  } catch {
    // 隐私模式或禁用存储时 localStorage 会抛异常，此时按跟随系统处理
    return 'system';
  }
}

/** 把偏好折算成「当前是否深色」 */
export function resolveIsDark(pref: ThemePref, prefersDark: boolean): boolean {
  if (pref === 'system') return prefersDark;
  return pref === 'dark';
}

/**
 * 把主题写到 <html> 上。
 * 只改 class 与 color-scheme：所有颜色都来自 CSS 变量，改 class 即可整站换肤，
 * 避免逐个组件写 dark: 变体。
 */
export function applyTheme(pref: ThemePref): void {
  if (typeof document === 'undefined') return;
  const prefersDark = window.matchMedia(DARK_MEDIA_QUERY).matches;
  const isDark = resolveIsDark(pref, prefersDark);
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';
}

/** 生成首屏防闪烁脚本。必须以同步内联脚本形式注入 <head>，赶在首次绘制前执行 */
export function buildThemeScript(): string {
  return `(function(){try{
var p=localStorage.getItem('${THEME_STORAGE_KEY}')||'system';
var d=p==='dark'||(p==='system'&&matchMedia('${DARK_MEDIA_QUERY}').matches);
var r=document.documentElement;
r.classList.toggle('dark',d);
r.style.colorScheme=d?'dark':'light';
}catch(e){}})();`;
}
