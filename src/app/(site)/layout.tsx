import type { ReactNode } from 'react';
import { SiteShell } from '@/components/site/SiteShell';

/**
 * 前台外壳布局：页头 + 主内容 + 页脚。
 *
 * 为什么用 (site) 这样的路由组：后台 (admin) 需要完全不同的外壳，
 * 分组后两组各持布局、互不继承，URL 上也不会出现 /site 前缀。
 *
 * 外壳本体（跳到正文 / 页头 / 页脚 / 版心）已抽到 SiteShell：
 * 首页需要同一套外壳的「通栏 + 悬浮页头」变体，而它不能放进本组 ——
 * 本组 main 带版心宽度与页边距，会把全屏画布的通栏裁掉。
 */
export default function SiteLayout({ children }: { children: ReactNode }) {
  return <SiteShell>{children}</SiteShell>;
}