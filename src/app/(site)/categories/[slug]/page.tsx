import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { EmptyState } from '@/components/site/EmptyState';
import { Pagination } from '@/components/site/Pagination';
import { PostListItem } from '@/components/site/PostListItem';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { buildPagedPath } from '@/lib/url';
import { parsePublicListQuery, type RawSearchParams } from '@/server/content/list-query';
import { decodeRouteSegment } from '@/server/content/slug';
import { listPublicPosts } from '@/server/services/post.service';
import { getPublicCategoryBySlug } from '@/server/services/taxonomy.service';

/**
 * 分类页（`/categories/[slug]`）。
 *
 * 404 判定：分类不存在或被软删除时 `getPublicCategoryBySlug` 返回 null → `notFound()`。
 * 这里刻意不查「分类下有几篇文章」来决定是否 404 ——
 * 空分类是合法状态（内容还在写），应该显示空状态而不是 404；
 * 404 只表示「这个分类本身不存在」，与文章数量无关。
 *
 * 路径即约束：分类 slug 只从路径取，`?category=` 被忽略（见 `parsePublicListQuery` 的 overrides），
 * 否则 URL 里的分类与页面标题会打架。
 *
 * 缓存：ISR 300s（docs/08 §5.4），分类页内容变化不频繁。
 */

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
};

export const revalidate = 300;

/** 分类页统一取数：分类本体 + 该分类下的文章 */
async function loadCategory(rawSlug: string, searchParams: Promise<RawSearchParams>) {
  const slug = decodeRouteSegment(rawSlug);
  const category = await getPublicCategoryBySlug(slug);
  if (!category) return null;

  const query = parsePublicListQuery(await searchParams, { categorySlug: slug, tagSlug: undefined });
  const { items, meta } = await listPublicPosts(query);
  return { category, query, items, meta };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const category = await getPublicCategoryBySlug(decodeRouteSegment(slug));
  if (!category) return { title: '分类不存在', robots: { index: false, follow: false } };

  const canonical = absoluteUrl(`/categories/${encodeURIComponent(category.slug)}`);
  return {
    title: `分类：${category.name}`,
    description:
      category.description ?? `${siteConfig.name}中「${category.name}」分类下的全部文章，共 ${category.postCount} 篇。`,
    alternates: { canonical },
    openGraph: { title: `分类：${category.name}`, url: canonical, type: 'website' },
  };
}

export default async function CategoryPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const data = await loadCategory(slug, searchParams);
  if (!data) notFound();

  const { category, items, meta } = data;
  const hrefFor = (page: number) => buildPagedPath(`/categories/${encodeURIComponent(category.slug)}`, page);

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">CATEGORY</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">{category.name}</h1>
        {category.description ? (
          <p className="mt-3 text-body text-ink-muted">{category.description}</p>
        ) : null}
        <p className="mt-2 text-meta text-ink-muted">
          共 {category.postCount} 篇 · 第 {Math.max(meta.page, 1)} / {Math.max(meta.totalPages, 1)} 页
        </p>
      </header>

      {items.length === 0 ? (
        <EmptyState
          title="这个分类下还没有文章"
          description={`「${category.name}」暂时是空的，内容还在整理。`}
          action={{ href: '/posts', label: '看看全部文章' }}
        />
      ) : (
        <>
          <ul className="mt-4 divide-y divide-hairline">
            {items.map((post) => (
              <PostListItem key={post.id} post={post} />
            ))}
          </ul>
          <Pagination page={meta.page} totalPages={meta.totalPages} hrefFor={hrefFor} className="mt-12" />
        </>
      )}
    </section>
  );
}