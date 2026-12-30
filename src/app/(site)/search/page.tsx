import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/site/EmptyState';
import { Pagination } from '@/components/site/Pagination';
import { SearchForm } from '@/components/content/SearchForm';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { buildPagedPath } from '@/lib/url';
import { firstParam, type RawSearchParams } from '@/server/content/list-query';
import {
  escapeHtml,
  markKeyword,
  normalizeSearchKeyword,
  SEARCH_KEYWORD_MAX_LENGTH,
} from '@/server/content/search-keyword';
import { searchPosts } from '@/server/services/search.service';

/**
 * 搜索结果页（`/search?q=`，docs/07 §4.4）。
 *
 * 渲染策略：`force-dynamic`，不做缓存（docs/08 §5.4）。
 * 原因很直接：搜索结果与 q 严格绑定，一旦被 ISR 缓存，A 的查询结果会被返回给 B，
 * 这不是性能问题而是安全与体验问题。搜索量小，实时查询没有压力。
 *
 * SEO：整页 `noindex`（docs/07 §1.1 明确要求），并屏蔽 `follow` 之外的抓取入口 ——
 * 搜索结果页是典型的「重复内容 + 无限 URL」来源。
 *
 * 防御：空关键词、超长关键词、特殊字符（`%`、`_`、引号、括号）都在
 * `normalizeSearchKeyword` / `search.service` 里处理完，页面不承担校验职责。
 */

type PageProps = {
  searchParams: Promise<RawSearchParams>;
};

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 10;

export const metadata: Metadata = {
  title: '搜索',
  description: `在${siteConfig.name}内搜索文章标题、摘要与正文。`,
  robots: { index: false, follow: true },
  alternates: { canonical: absoluteUrl('/search') },
};

export default async function SearchPage({ searchParams }: PageProps) {
  const raw = await searchParams;
  const rawKeyword = firstParam(raw.q) ?? '';
  const { keyword, truncated } = normalizeSearchKeyword(rawKeyword);

  // 页码同样走容错解析：?page=abc 不该让搜索页 500
  const pageParam = Number.parseInt(firstParam(raw.page) ?? '1', 10);
  const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;

  const result = keyword ? await searchPosts(keyword, { page, pageSize: PAGE_SIZE }) : null;
  const items = result?.items ?? [];
  const meta = result?.meta ?? null;

  const hrefFor = (target: number) => buildPagedPath('/search', target, { q: keyword });

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">SEARCH</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">搜索</h1>
        <div className="mt-6">
          <SearchForm defaultValue={keyword} autoFocus={!keyword} />
        </div>
        {truncated ? (
          <p role="status" className="mt-3 text-meta text-ink-muted">
            关键词超过 {SEARCH_KEYWORD_MAX_LENGTH} 个字符，已按前 {SEARCH_KEYWORD_MAX_LENGTH} 个字符搜索。
          </p>
        ) : null}
      </header>

      {!keyword ? (
        <EmptyState
          title="输入关键词开始搜索"
          description="支持搜索标题、摘要与正文。中文按字面匹配，英文不区分大小写。"
          action={{ href: '/posts', label: '先看看全部文章' }}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={`没有找到与「${keyword}」相关的文章`}
          description="换个更短的词试试，或者只保留其中最关键的一个词。"
          action={{ href: '/archives', label: '按时间浏览归档' }}
        />
      ) : (
        <>
          <p className="mt-6 text-meta text-ink-muted" role="status">
            找到 {meta?.total ?? 0} 篇与「{keyword}」相关的文章
            {meta && meta.totalPages > 1
              ? ` · 第 ${Math.max(meta.page, 1)} / ${meta.totalPages} 页`
              : ''}
          </p>

          <ul className="mt-2 divide-y divide-hairline">
            {items.map((item) => (
              <li key={item.id} className="py-7">
                <article>
                  <div className="flex flex-wrap items-center gap-3 text-meta text-ink-muted">
                    {item.publishedAt ? (
                      <time dateTime={item.publishedAt.toISOString()}>
                        {new Intl.DateTimeFormat('zh-CN', {
                          year: 'numeric',
                          month: 'long',
                          day: 'numeric',
                          timeZone: 'Asia/Shanghai',
                        }).format(item.publishedAt)}
                      </time>
                    ) : null}
                    {item.category ? (
                      <Link
                        href={`/categories/${encodeURIComponent(item.category.slug)}`}
                        className="hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      >
                        {item.category.name}
                      </Link>
                    ) : null}
                    <span aria-hidden="true">·</span>
                    <span>约 {item.readingTime} 分钟</span>
                  </div>

                  <h2 className="mt-2 font-serif text-h2 text-ink-strong">
                    <Link
                      href={`/posts/${encodeURIComponent(item.slug)}`}
                      className="motion-fast rounded-sm hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      // 标题里的关键词同样高亮：先转义再包 mark，不会引入注入
                      dangerouslySetInnerHTML={{ __html: markKeyword(escapeHtml(item.title), keyword) }}
                    />
                  </h2>

                  {item.excerpt ? (
                    <p
                      className="search-excerpt mt-2 text-body text-ink-muted"
                      dangerouslySetInnerHTML={{ __html: item.excerpt }}
                    />
                  ) : null}

                  {item.tags.length > 0 ? (
                    <ul className="mt-3 flex flex-wrap gap-2 text-caption text-ink-faint">
                      {item.tags.map((tag) => (
                        <li key={tag.slug}>
                          <Link
                            href={`/tags/${encodeURIComponent(tag.slug)}`}
                            className="rounded-sm px-1 py-0.5 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          >
                            #{tag.name}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </article>
              </li>
            ))}
          </ul>

          <Pagination
            page={meta?.page ?? 1}
            totalPages={meta?.totalPages ?? 0}
            hrefFor={hrefFor}
            ariaLabel="搜索结果分页"
            className="mt-12"
          />
        </>
      )}
    </section>
  );
}