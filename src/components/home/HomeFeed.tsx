import Link from 'next/link';
import { EmptyState } from '@/components/site/EmptyState';
import { PostListItem } from '@/components/site/PostListItem';
import { siteConfig } from '@/config/site.config';
import { publicPostListQuerySchema } from '@/server/content/schemas';
import { listPublicPosts } from '@/server/services/post.service';
import { listCategories, listTags } from '@/server/services/taxonomy.service';

/**
 * 首页画面之后接的站点内容：最新文章 + 分类/标签入口。
 *
 * 为什么首页必须接这一段：一棵随滚动生长的树很好看，但它是一张「死画布」——
 * 没有文字、没有链接，访客看完只能后退。内容接在画面语义结束之后（滚动到树长满），
 * 既保留沉浸感，又让首页成为真正的入口：能看到最近写了什么，也能按分类标签往下翻。
 *
 * 取数与 /posts、/categories、/tags 走同一批服务函数，规则（只出已发布、计数口径）
 * 天然一致，不会出现「首页有、列表页没有」的幽灵文章。
 */
const LATEST_LIMIT = 5;
const CATEGORY_LIMIT = 6;
const TAG_LIMIT = 10;

export async function HomeFeed() {
  const [latest, categories, tags] = await Promise.all([
    listPublicPosts(publicPostListQuerySchema.parse({ pageSize: LATEST_LIMIT })),
    listCategories('public'),
    listTags('public'),
  ]);

  const visibleCategories = categories.filter((item) => item.postCount > 0).slice(0, CATEGORY_LIMIT);
  const visibleTags = tags.filter((item) => item.postCount > 0).slice(0, TAG_LIMIT);

  return (
    <>
      <section aria-labelledby="home-latest" className="border-t border-hairline bg-canvas">
        <div className="mx-auto w-full max-w-wide px-[var(--gutter)] py-16">
          <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
            <div>
              <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">LATEST</p>
              <h2 id="home-latest" className="mt-3 font-serif text-h1 text-ink-strong">
                最新文章
              </h2>
              <p className="mt-2 text-meta text-ink-muted">
                {siteConfig.name}共收录 {latest.meta.total} 篇公开文章，按发布时间倒序。
              </p>
            </div>
            <Link
              href="/posts"
              className="motion-fast inline-flex min-h-11 items-center rounded-pill border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              全部文章 →
            </Link>
          </header>

          {latest.items.length === 0 ? (
            <EmptyState
              title="还没有发布的文章"
              description="第一篇文章发布后，这里会自动出现最近的内容。"
              action={{ href: '/archives', label: '看看归档' }}
            />
          ) : (
            <ul className="divide-y divide-hairline">
              {latest.items.map((post) => (
                <PostListItem key={post.id} post={post} />
              ))}
            </ul>
          )}
        </div>
      </section>

      <section aria-labelledby="home-browse" className="border-t border-hairline bg-canvas">
        <div className="mx-auto grid w-full max-w-wide gap-10 px-[var(--gutter)] py-16 lg:grid-cols-2">
          <div>
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="home-browse" className="font-serif text-h3 text-ink-strong">
                按分类阅读
              </h2>
              <Link
                href="/categories"
                className="motion-fast min-h-11 text-meta text-ink-muted hover:text-accent"
              >
                全部分类 →
              </Link>
            </div>

            {visibleCategories.length === 0 ? (
              <p className="mt-4 text-body text-ink-muted">分类会在文章发布后自动出现。</p>
            ) : (
              <ul className="mt-4 flex flex-wrap gap-2">
                {visibleCategories.map((category) => (
                  <li key={category.id}>
                    <Link
                      href={`/categories/${encodeURIComponent(category.slug)}`}
                      className="motion-fast inline-flex min-h-11 items-center gap-2 rounded-pill border border-hairline px-4 text-meta text-ink hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      {category.name}
                      <span className="text-caption text-ink-faint">{category.postCount}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-serif text-h3 text-ink-strong">按标签找</h2>
              <Link
                href="/tags"
                className="motion-fast min-h-11 text-meta text-ink-muted hover:text-accent"
              >
                全部标签 →
              </Link>
            </div>

            {visibleTags.length === 0 ? (
              <p className="mt-4 text-body text-ink-muted">标签会在文章发布后自动出现。</p>
            ) : (
              <ul className="mt-4 flex flex-wrap gap-2">
                {visibleTags.map((tag) => (
                  <li key={tag.id}>
                    <Link
                      href={`/tags/${encodeURIComponent(tag.slug)}`}
                      className="motion-fast inline-flex min-h-11 items-center rounded-pill px-3 text-meta text-ink-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      #{tag.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
