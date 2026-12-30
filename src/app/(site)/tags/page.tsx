import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/site/EmptyState';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { listTags } from '@/server/services/taxonomy.service';

/**
 * 标签总览页（`/tags`）。
 *
 * 标签是「长尾流量的入口」（docs/07 §5），需要一个可被索引的总览页把它们串起来；
 * 同时它也是详情页标签链接的兜底落点。
 *
 * 只展示有已发布文章的标签：空标签点进去只有一个空列表，对读者没有价值。
 */
export const revalidate = 300;

export const metadata: Metadata = {
  title: '全部标签',
  description: `${siteConfig.name}的全部文章标签，按文章数量排序。`,
  alternates: { canonical: absoluteUrl('/tags') },
};

export default async function TagsPage() {
  const tags = await listTags('public');
  const visible = tags.filter((tag) => tag.postCount > 0);

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">TAGS</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">全部标签</h1>
        <p className="mt-2 text-meta text-ink-muted">共 {visible.length} 个标签</p>
      </header>

      {visible.length === 0 ? (
        <EmptyState
          title="还没有标签"
          description="文章发布时可以添加标签，现在还没有可浏览的标签。"
          action={{ href: '/posts', label: '浏览全部文章' }}
        />
      ) : (
        <ul className="mt-8 flex flex-wrap gap-3">
          {visible.map((tag) => (
            <li key={tag.id}>
              <Link
                href={`/tags/${encodeURIComponent(tag.slug)}`}
                className="motion-fast inline-flex min-h-11 items-center gap-2 rounded-full border border-hairline px-4 text-meta text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>#{tag.name}</span>
                <span className="text-ink-faint">{tag.postCount}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}