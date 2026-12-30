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

/**
 * 把偏好折算成「当前是否深色」。
 * 三态里的 system 需要外部传入系统偏好，这样这个函数在 Node 环境也可直接测。
 */
export function resolveIsDark(pref: ThemePref, prefersDark: boolean): boolean {
  if (pref === 'system') return prefersDark;
  return pref === 'dark';
}

/**
 * 计算圆形揭露的半径：圆心到视口四个角的最远距离。
 *
 * 为什么要算而不是写死 150vmax：写死会在小视口「空转」（圆早就盖满还在放大），
 * 在大视口又可能盖不满右下角。按最远角算，任何点击位置都能恰好覆盖整屏，
 * 480ms 的时长也才落在「扩散感刚好」的区间里。
 */
export function computeRevealRadius(
  x: number,
  y: number,
  width: number,
  height: number,
): number {
  const dx = Math.max(x, width - x);
  const dy = Math.max(y, height - y);
  return Math.ceil(Math.hypot(dx, dy));
}

/** 当前是否声明了减少动效（无 window 时按「减少」处理，宁可不做动画） */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return true;
  return window.matchMedia(REDUCE_MOTION_QUERY).matches;
}

/** 浏览器是否支持 View Transitions API（Chrome 111+ / Safari 18+；Firefox 暂不支持） */
export function supportsViewTransition(): boolean {
  if (typeof document === 'undefined') return false;
  return typeof document.startViewTransition === 'function';
}

/**
 * 把主题写到 <html> 上。
 * 只改 class 与 color-scheme：所有颜色都来自 CSS 变量，改 class 即可整站换肤，
 * 避免逐个组件写 dark: 变体。
 */
export function applyTheme(pref: ThemePref): boolean {
  if (typeof document === 'undefined') return false;
  const prefersDark = window.matchMedia(DARK_MEDIA_QUERY).matches;
  const isDark = resolveIsDark(pref, prefersDark);
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.style.colorScheme = isDark ? 'dark' : 'light';
  return isDark;
}

/**
 * 生成首屏防闪烁脚本。必须以同步内联脚本形式注入 <head>，赶在首次绘制前执行。
 *
 * 两个细节不能省：
 * 1. 非法存储值（被篡改、旧版本遗留）必须回退成 system，否则会和组件的 readThemePref
 *    判定不一致，出现「首屏亮色、水合后变暗色」的跳变；
 * 2. 同时设置 color-scheme，让滚动条、表单控件、原生 UI 一开始就是对的。
 */
export function buildThemeScript(): string {
  return `(function(){try{
var p=localStorage.getItem('${THEME_STORAGE_KEY}');
if(p!=='light'&&p!=='dark')p='system';
var d=p==='dark'||(p==='system'&&matchMedia('${DARK_MEDIA_QUERY}').matches);
var r=document.documentElement;
r.classList.toggle('dark',d);
r.style.colorScheme=d?'dark':'light';
}catch(e){}})();`;
}
