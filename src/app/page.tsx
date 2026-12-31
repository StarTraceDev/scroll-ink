import { HomeFeed } from '@/components/home/HomeFeed';
import InkHero from '@/components/home/InkHero';
import { SiteShell } from '@/components/site/SiteShell';
import { HOME_SEED } from '@/lib/ink-scene/seed';

/**
 * 首页：满屏水墨舞台 + 画面结束后的站点内容。
 *
 * 早先这里刻意不套站点外壳，首页因此只有一棵树：没有导航、没有文字、没有入口，
 * 访客看完整幅画也进不了后台、读不到文章。现在改为「外壳 + 通栏 + 悬浮页头」：
 * - 页头浮在画布上（canvas 是 pointer-events:none，不会吃掉点击），滚到哪都在；
 * - 画面仍然占满首屏，滚动 0%→100% 由 ScrollTrigger 驱动，语义未变；
 * - 树长满之后接最新文章与分类/标签入口，页脚由外壳统一提供。
 *
 * 为什么不在 (site) 路由组里：那一组的 main 带版心宽度与页边距，
 * 会把需要通栏的舞台裁窄。这里用 SiteShell 的 bleed 变体拿到同一套页头页脚。
 */
export const revalidate = 60;

export default function HomePage() {
  return (
    <SiteShell overlayHeader bleedMain>
      {/* 一张宣纸：本作用域锁定亮色纸面，不跟随站点深色主题反相 */}
      <div className="ink-home">
        <InkHero seed={HOME_SEED} />
      </div>
      <HomeFeed />
    </SiteShell>
  );
}
