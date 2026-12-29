import Link from 'next/link';
import { siteConfig } from '@/config/site.config';

/**
 * 404 页面。
 *
 * 放在 app 根而非 (site) 组内：任何未命中的路由都会落到这里，
 * 包括后台路径，所以它不能依赖前台布局里的页头结构。
 */
export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-content flex-col justify-center px-6">
      <p className="font-mono text-caption tracking-[0.22em] text-ink-muted">404 · NOT FOUND</p>
      <h1 className="mt-4 font-serif text-h1">这一页还没有写</h1>
      <p className="mt-3 text-body text-ink-muted">
        链接可能已经失效，或者内容还没开始创作。可以回到首页，从目录重新找起。
      </p>
      <div className="mt-8">
        <Link
          href="/"
          className="inline-flex min-h-11 items-center rounded-full border border-hairline px-5 text-sm text-ink transition-colors hover:border-accent hover:text-accent"
        >
          回到 {siteConfig.name} 首页
        </Link>
      </div>
    </main>
  );
}
