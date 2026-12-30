import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { EmptyState } from '@/components/site/EmptyState';
import { Pagination } from '@/components/site/Pagination';
import { PostListItem } from '@/components/site/PostListItem';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { buildPagedPath } from '@/lib/url';
import { parsePublicListQuery, type RawSearchParams } from '@/server/content/list-query';
import type { PublicPostListQuery } from '@/server/content/schemas';
import { listPublicPosts } from '@/server/services/post.service';

/**
 * 文章列表页（`/posts`）。
 *
 * 渲染策略：SSR + 60s 缓存（`revalidate`）。列表页内容变化频率低，
 * 用 ISR 而不是 force-dynamic，翻页与筛选都通过 query 参数走服务端查询，客户端不拉数据。
 *
 * 加载态为什么用页面内 `<Suspense>` 而不是路由级 `loading.tsx`：
 * `loading.tsx` 属于**分段级**边界，`/posts/loading.tsx` 会连同 `/posts/[slug]` 一起包住，
 * 结果是详情页 `notFound()` 再也拿不回 404 状态码（先流出 200 外壳，404 只能在流里渲染）。
 * 实测：有 `/posts/loading.tsx` 时草稿 slug 返回 200+404 界面，移除后返回 404。
 * 因此骨架放在列表数据这一层：页面壳立刻出，列表与分页在 Suspense 里流式补齐，
 * 详情页的 404 语义不受影响。
 *
 * 非法查询参数（`page=abc`、`pageSize=9999`、`sort=xxx`）不会 500，
 * 而是静默回落到默认值：这类 URL 多半来自外部抓取或用户手改，
 * 回 422 只会让访问者看到错误页，对内容站点没有任何好处。
 *
 * 分页第 2 页以后标 `noindex`：它们与第 1 页内容高度重复，
 * 让搜索引擎只收规范地址（docs/07 §6 第 8 条）。
 */

type PageProps = {
  searchParams: Promise<RawSearchParams>;
};

export const revalidate = 60;

/** 解析查询参数：非法值回落到默认，绝不抛错（规则见 server/content/list-query.ts） */
async function resolveQuery(searchParams: PageProps['searchParams']) {
  return parsePublicListQuery(await searchParams);
}

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const query = await resolveQuery(searchParams);
  const scope = query.tagSlug ? `标签 ${query.tagSlug}` : query.categorySlug ? `分类 ${query.categorySlug}` : '';
  const pageSuffix = query.page > 1 ? `（第 ${query.page} 页）` : '';
  const title = `${scope ? `${scope} · ` : ''}全部文章${pageSuffix}`;
  const canonical = buildPagedPath('/posts', query.page, {
    category: query.categorySlug,
    tag: query.tagSlug,
  });

  return {
    title,
    description: `${siteConfig.name}的全部文章${scope ? `，${scope}` : ''}，按发布时间倒序排列。`,
    alternates: { canonical: absoluteUrl(canonical) },
    // 第 2 页以后不索引，避免重复内容稀释权重
    robots: query.page > 1 ? { index: false, follow: true } : { index: true, follow: true },
  };
}

export default async function PostsPage({ searchParams }: PageProps) {
  const query = await resolveQuery(searchParams);

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <Suspense fallback={<ListSkeleton />}>
        <PostList query={query} />
      </Suspense>
    </section>
  );
}

/** 列表骨架：保留版式尺寸，数据回来时页面不跳（docs/08 §5.5） */
function ListSkeleton() {
  return (
    <div className="animate-pulse" aria-busy="true">
      <span className="sr-only">正在加载文章列表</span>
      <div className="border-b border-hairline pb-6">
        <div className="h-3 w-20 rounded bg-sunken" />
        <div className="mt-4 h-8 w-56 rounded bg-sunken" />
        <div className="mt-3 h-4 w-56 rounded bg-sunken" />
      </div>
      <ul className="mt-4 divide-y divide-hairline">
        {Array.from({ length: 4 }).map((_, index) => (
          <li key={index} className="py-8">
            <div className="h-3 w-32 rounded bg-sunken" />
            <div className="mt-4 h-6 w-2/3 rounded bg-sunken" />
            <div className="mt-3 space-y-2">
              <div className="h-4 w-full rounded bg-sunken" />
              <div className="h-4 w-5/6 rounded bg-sunken" />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 数据层：拿到列表后渲染标题区、列表与分页 */
async function PostList({ query }: { query: PublicPostListQuery }) {
  const { items, meta } = await listPublicPosts(query);

  const heading = query.tagSlug
    ? `标签：${query.tagSlug}`
    : query.categorySlug
      ? `分类：${query.categorySlug}`
      : '全部文章';

  // 空状态要区分「一篇文章都没有」与「页码超出范围」：后者给回第一页的入口才有意义
  const outOfRange = meta.total > 0 && items.length === 0;

  const hrefFor = (page: number) =>
    buildPagedPath('/posts', page, {
      category: query.categorySlug,
      tag: query.tagSlug,
      q: query.q,
    });

  return (
    <>
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">ARTICLES</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">{heading}</h1>
        <p className="mt-2 text-meta text-ink-muted">
          共 {meta.total} 篇 · 第 {Math.max(meta.page, 1)} / {Math.max(meta.totalPages, 1)} 页
        </p>
      </header>

      {items.length === 0 ? (
        outOfRange ? (
          <EmptyState
            title="这一页没有文章"
            description={`当前只有 ${meta.totalPages} 页内容，你访问的第 ${meta.page} 页已经超出范围。`}
            action={{ href: '/posts', label: '回到第一页' }}
          />
        ) : (
          <EmptyState
            title="这里还没有文章"
            description="内容正在整理中。可以先回到首页看看，或者用搜索找找旧文。"
            action={{ href: '/', label: `回到${siteConfig.name}首页` }}
          >
            <p className="mt-4 text-meta text-ink-muted">
              也可以
              <Link
                href="/search"
                className="mx-1 text-accent underline underline-offset-4 hover:text-accent-hover"
              >
                直接搜索
              </Link>
              关键字。
            </p>
          </EmptyState>
        )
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
    </>
  );
}