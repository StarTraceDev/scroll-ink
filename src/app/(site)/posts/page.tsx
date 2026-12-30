import type { Metadata } from 'next';
import Link from 'next/link';
import { publicPostListQuerySchema } from '@/server/content/schemas';
import { listPublicPosts } from '@/server/services/post.service';

/**
 * 文章列表页（服务端渲染）。
 *
 * 校验复用接口层的同一套 schema：URL 上的 page / pageSize / category / tag 都按
 * 接口规则处理，非法值回落到默认查询，不把 422 直接甩给读者（页面场景下静默降级更合适）。
 */

export const metadata: Metadata = {
  title: '文章', description: '全部已发布文章' };

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'Asia/Shanghai',
});

/** searchParams 的值可能是数组（?tag=a&tag=b），只取第一个 */
function first(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

export default async function PostListPage({ searchParams }: PageProps) {
  const raw = await searchParams;
  const candidates = {
    page: first(raw.page),
    pageSize: first(raw.pageSize),
    categorySlug: first(raw.category),
    tagSlug: first(raw.tag),
    q: first(raw.q),
    sort: '-publishedAt',
  };

  const parsed = publicPostListQuerySchema.safeParse(
    Object.fromEntries(Object.entries(candidates).filter(([, value]) => value !== undefined)),
  );
  const query = parsed.success ? parsed.data : publicPostListQuerySchema.parse({});

  const { items, meta } = await listPublicPosts(query);

  return (
    <section className="mx-auto w-full max-w-content px-6 py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">ARTICLES</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">
          {query.tagSlug ? `标签：${query.tagSlug}` : query.categorySlug ? `分类：${query.categorySlug}` : '全部文章'}
        </h1>
        <p className="mt-2 text-meta text-ink-muted">
          共 {meta.total} 篇 · 第 {meta.page} / {Math.max(meta.totalPages, 1)} 页
        </p>
      </header>

      {items.length === 0 ? (
        <p className="mt-16 text-body text-ink-muted">这里还没有文章。</p>
      ) : (
        <ul className="mt-10 divide-y divide-hairline">
          {items.map((post) => (
            <li key={post.id} className="py-8">
              <article>
                <div className="flex flex-wrap items-center gap-3 text-meta text-ink-muted">
                  {post.publishedAt ? (
                    <time dateTime={post.publishedAt.toISOString()}>
                      {DATE_FORMATTER.format(post.publishedAt)}
                    </time>
                  ) : null}
                  {post.category ? <span>{post.category.name}</span> : null}
                  <span aria-hidden="true">·</span>
                  <span>约 {post.readingTime} 分钟</span>
                </div>
                <h2 className="mt-3 font-serif text-h2 text-ink-strong">
                  <Link href={`/posts/${encodeURIComponent(post.slug)}`} className="hover:text-accent">
                    {post.title}
                  </Link>
                </h2>
                {post.summary ? <p className="mt-2 text-body text-ink-muted">{post.summary}</p> : null}
                {post.tags.length > 0 ? (
                  <ul className="mt-4 flex flex-wrap gap-2 text-caption text-ink-faint">
                    {post.tags.map((tag) => (
                      <li key={tag.slug}>#{tag.name}</li>
                    ))}
                  </ul>
                ) : null}
              </article>
            </li>
          ))}
        </ul>
      )}

      {meta.totalPages > 1 ? (
        <nav className="mt-12 flex items-center justify-between text-meta" aria-label="分页">
          {meta.page > 1 ? (
            <Link
              href={{ pathname: '/posts', query: { ...query, page: meta.page - 1 } }}
              className="text-ink-muted hover:text-accent"
            >
              ← 上一页
            </Link>
          ) : (
            <span />
          )}
          {meta.page < meta.totalPages ? (
            <Link
              href={{ pathname: '/posts', query: { ...query, page: meta.page + 1 } }}
              className="text-ink-muted hover:text-accent"
            >
              下一页 →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </section>
  );
}