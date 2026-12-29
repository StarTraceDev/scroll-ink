import { buildThemeScript } from '@/lib/theme';

/**
 * 首屏主题脚本。
 *
 * 为什么必须内联且同步：Next 会在 hydration 后才跑客户端组件，
 * 若等到那时再切深色，浏览器已经画了一帧白底，用户会看到「白闪」。
 * 这段脚本放在 <head> 里同步执行，赶在首次绘制之前改好 <html> 的 class。
 *
 * 注意：必须保留 suppressHydrationWarning（见根布局），
 * 因为服务端输出的 class 与脚本改过的 class 不一致是预期行为。
 */
export function ThemeScript() {
  return <script dangerouslySetInnerHTML={{ __html: buildThemeScript() }} />;
}
