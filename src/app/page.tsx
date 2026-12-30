import InkHero from '@/components/home/InkHero';
import { HOME_SEED } from '@/lib/ink-scene/seed';

/**
 * 首页：全屏沉浸式水墨树。
 *
 * 刻意不套 (site) 那层带导航与页脚的外壳 —— 画面里不留按钮、标题、弹窗，
 * 只有一张宣纸和一棵随滚动生长的树。站内其他页面的导航保持原样。
 */
export default function HomePage() {
  return (
    <main className="ink-home">
      <InkHero seed={HOME_SEED} />
    </main>
  );
}
