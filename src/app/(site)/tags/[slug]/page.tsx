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
import { getPublicTagBySlug } from '@/server/services/taxonomy.service';

/**
 * 标签页（`/tags/[slug]`）。
 *
 * 与分类页结构一致，差别只有计数口径：标签的关联走 `post_tags` 中间表，
 * 「标签下的文章数」只统计已发布文章（`getPublicTagBySlug` 内的 PUBLIC_LINK_WHERE），
 * 否则页面上会出现「显示 10 篇、实际列得出 6 篇」的错位。
 *
 * 标签不存在时 404；标签存在但没有已发布文章时给空状态 —— 这两种情况用户看到的东西必须不同。
 */

type PageProps = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<RawSearchParams>;
};

export const revalidate = 300;

async function loadTag(rawSlug: string, searchParams: Promise<RawSearchParams>) {
  const slug = decodeRouteSegment(rawSlug);
  const tag = await getPublicTagBySlug(slug);
  if (!tag) return null;

  const query = parsePublicListQuery(await searchParams, { tagSlug: slug, categorySlug: undefined });
  const { items, meta } = await listPublicPosts(query);
  return { tag, items, meta };
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const tag = await getPublicTagBySlug(decodeRouteSegment(slug));
  if (!tag) return { title: '标签不存在', robots: { index: false, follow: false } };

  const canonical = absoluteUrl(`/tags/${encodeURIComponent(tag.slug)}`);
  return {
    title: `标签：${tag.name}`,
    description: `${siteConfig.name}中带有「${tag.name}」标签的全部文章，共 ${tag.postCount} 篇。`,
    alternates: { canonical },
    openGraph: { title: `标签：${tag.name}`, url: canonical, type: 'website' },
  };
}

export default async function TagPage({ params, searchParams }: PageProps) {
  const { slug } = await params;
  const data = await loadTag(slug, searchParams);
  if (!data) notFound();

  const { tag, items, meta } = data;
  const hrefFor = (page: number) => buildPagedPath(`/tags/${encodeURIComponent(tag.slug)}`, page);

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">TAG</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">#{tag.name}</h1>
        <p className="mt-2 text-meta text-ink-muted">
          共 {tag.postCount} 篇 · 第 {Math.max(meta.page, 1)} / {Math.max(meta.totalPages, 1)} 页
        </p>
      </header>

      {items.length === 0 ? (
        <EmptyState
          title="这个标签下还没有文章"
          description={`「${tag.name}」暂时没有已发布的文章。`}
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