import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/site/EmptyState';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { listCategories } from '@/server/services/taxonomy.service';

/**
 * 分类总览页（`/categories`）。
 *
 * 存在的理由：文章页的分类标签需要落点，导航也需要一个「按分类浏览」的入口；
 * 只有详情页没有总览时，用户点进一个空分类就再也回不到其他分类。
 *
 * 计数口径来自 `listCategories('public')`：只统计已发布文章，与分类详情页一致。
 */
export const revalidate = 300;

export const metadata: Metadata = {
  title: '全部分类',
  description: `${siteConfig.name}的文章分类总览，按文章数量排序。`,
  alternates: { canonical: absoluteUrl('/categories') },
};

export default async function CategoriesPage() {
  const categories = await listCategories('public');
  const visible = categories.filter((category) => category.postCount > 0);

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">CATEGORIES</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">全部分类</h1>
        <p className="mt-2 text-meta text-ink-muted">共 {visible.length} 个分类</p>
      </header>

      {visible.length === 0 ? (
        <EmptyState
          title="还没有分类"
          description="文章发布时会自动归入分类，现在还没有可浏览的分类。"
          action={{ href: '/posts', label: '浏览全部文章' }}
        />
      ) : (
        <ul className="mt-4 divide-y divide-hairline">
          {visible.map((category) => (
            <li key={category.id} className="py-5">
              <article className="flex flex-wrap items-baseline justify-between gap-3">
                <h2 className="font-serif text-h3 text-ink-strong">
                  <Link
                    href={`/categories/${encodeURIComponent(category.slug)}`}
                    className="motion-fast rounded-sm hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {category.name}
                  </Link>
                </h2>
                <p className="text-meta text-ink-muted">{category.postCount} 篇</p>
                {category.description ? (
                  <p className="w-full text-body text-ink-muted">{category.description}</p>
                ) : null}
              </article>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}