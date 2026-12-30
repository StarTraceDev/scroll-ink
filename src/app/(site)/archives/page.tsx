import type { Metadata } from 'next';
import Link from 'next/link';
import { EmptyState } from '@/components/site/EmptyState';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';
import { archiveMonthAnchor, archiveYearAnchor, getDayOfMonth } from '@/server/content/archive';
import { listArchivePosts } from '@/server/services/archive.service';

/**
 * 归档页（`/archives`，docs/07 §1.1）。
 *
 * 结构：顶部是年份跳转（锚点），正文按「年 → 月」两级列出全部已发布文章，
 * 每个月标题右侧显示该月篇数。归集口径（站点时区 Asia/Shanghai）与详情页日期格式化一致，
 * 具体实现与边界见 `server/content/archive.ts`。
 *
 * 为什么不做 `?year=2026&month=12` 这类独立路径：docs/07 §1.1 明确要求归档不拆路径，
 * 拆了就是一组内容高度重复的页面，把权重稀释掉。
 *
 * 缓存：ISR 300s。归档只在发文时变化，不需要每次请求都查库。
 */
export const revalidate = 300;

export const metadata: Metadata = {
  title: '归档',
  description: `${siteConfig.name}的全部已发布文章，按年月归档。`,
  alternates: { canonical: absoluteUrl('/archives') },
};

const MONTH_LABEL = [
  '一月',
  '二月',
  '三月',
  '四月',
  '五月',
  '六月',
  '七月',
  '八月',
  '九月',
  '十月',
  '十一月',
  '十二月',
];

export default async function ArchivesPage() {
  const { years, total } = await listArchivePosts();

  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">ARCHIVES</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">归档</h1>
        <p className="mt-2 text-meta text-ink-muted">
          共 {total} 篇 · {years.length} 个年份
        </p>
      </header>

      {total === 0 ? (
        <EmptyState
          title="还没有可以归档的文章"
          description="文章发布之后会自动出现在这里，按年月归好。"
          action={{ href: '/posts', label: '浏览全部文章' }}
        />
      ) : (
        <>
          {/* 年份跳转：长归档页直接滚到底很累，先给一个目录 */}
          <nav aria-label="年份跳转" className="mt-6 flex flex-wrap gap-2">
            {years.map((group) => (
              <a
                key={group.year}
                href={`#${archiveYearAnchor(group.year)}`}
                className="motion-fast inline-flex min-h-11 items-center gap-2 rounded-full border border-hairline px-4 text-meta text-ink-muted hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>{group.year} 年</span>
                <span className="text-ink-faint">{group.count}</span>
              </a>
            ))}
          </nav>

          <div className="mt-10 space-y-12">
            {years.map((group) => (
              <section
                key={group.year}
                id={archiveYearAnchor(group.year)}
                aria-labelledby={`${archiveYearAnchor(group.year)}-heading`}
                className="scroll-mt-24"
              >
                <div className="flex items-baseline justify-between gap-3 border-b border-hairline pb-2">
                  <h2
                    id={`${archiveYearAnchor(group.year)}-heading`}
                    className="font-serif text-h2 text-ink-strong"
                  >
                    {group.year} 年
                  </h2>
                  <p className="text-meta text-ink-muted">{group.count} 篇</p>
                </div>

                <div className="mt-6 space-y-8">
                  {group.months.map((month) => (
                    <section
                      key={month.month}
                      id={archiveMonthAnchor(group.year, month.month)}
                      aria-labelledby={`${archiveMonthAnchor(group.year, month.month)}-heading`}
                      className="scroll-mt-24"
                    >
                      <h3
                        id={`${archiveMonthAnchor(group.year, month.month)}-heading`}
                        className="flex items-baseline gap-2 text-meta text-ink-muted"
                      >
                        <span className="font-mono tracking-[0.12em] text-ink-faint">{month.label}</span>
                        <span>{MONTH_LABEL[month.month - 1] ?? `${month.month} 月`}</span>
                        <span className="text-ink-faint">· {month.count} 篇</span>
                      </h3>

                      <ul className="mt-3 divide-y divide-hairline/70">
                        {month.posts.map((post) => (
                          <li key={post.id} className="py-3">
                            <div className="flex flex-wrap items-baseline gap-3">
                              <time
                                dateTime={post.publishedAt.toISOString()}
                                className="font-mono text-caption text-ink-faint"
                              >
                                {month.label}-{getDayOfMonth(post.publishedAt)}
                              </time>
                              <Link
                                href={`/posts/${encodeURIComponent(post.slug)}`}
                                className="motion-fast rounded-sm text-body text-ink hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                              >
                                {post.title}
                              </Link>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
    </section>
  );
}