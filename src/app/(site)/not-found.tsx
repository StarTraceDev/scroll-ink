import Link from 'next/link';
import { siteConfig } from '@/config/site.config';

/**
 * 前台 404 页（(site) 路由组内）。
 *
 * 为什么在组内再放一个：根 `app/not-found.tsx` 不继承前台外壳，自带 `min-h-dvh` 的
 * `<main>`，用在 (site) 里会和布局的 `<main>` 嵌套出两个主区域，语义与排版都错。
 * 这个版本复用前台页头页脚，只替换内容区；`notFound()` 会优先匹配最近的边界，
 * 因此文章不存在、草稿被访问、分类或标签不存在，落到的都是这一页，
 * 而不会露出错误堆栈。
 */
export default function SiteNotFound() {
  return (
    <section className="mx-auto flex w-full max-w-content flex-col justify-center py-24">
      <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">404 · NOT FOUND</p>
      <h1 className="mt-4 font-serif text-h1 text-ink-strong">这一页还没有写</h1>
      <p className="mt-4 max-w-prose text-body text-ink-muted">
        链接可能已经失效，或者这篇文章还没有发布。可以直接翻文章列表，也可以用搜索找找别的关键字。
      </p>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          href="/posts"
          className="motion-fast inline-flex min-h-11 items-center rounded-full border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          浏览全部文章
        </Link>
        <Link
          href="/search"
          className="motion-fast inline-flex min-h-11 items-center rounded-full border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          搜索文章
        </Link>
        <Link
          href="/"
          className="motion-fast inline-flex min-h-11 items-center rounded-full px-5 text-meta text-ink-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          回到{siteConfig.name}首页
        </Link>
      </div>
    </section>
  );
}