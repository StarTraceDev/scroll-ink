import Link from 'next/link';
import { InkSeal } from '@/components/home/InkSeal';
import InkTree from '@/components/home/InkTree';
import { PostListItem } from '@/components/site/PostListItem';
import { siteConfig } from '@/config/site.config';
import { FALLBACK_SEED, hashPosts } from '@/lib/ink-tree/seed';
import { listPostSeedSources, listPublicPosts } from '@/server/services/post.service';

/**
 * 首页。
 *
 * 这一版把「树的生长」从动画改成交互：页面打开时只有一截落笔的主干，
 * 之后往哪儿长完全由用户划动指针决定。所以服务端不再预生成整棵树的几何数据，
 * 只算一个种子交给客户端——种子只决定主干朝向与分叉的随机序列，
 * 具体形态是即时交互的产物。
 *
 * `revalidate = 60`：种子随文章更新，但不必每次访问都打库。
 * 页面刻意不读 searchParams，读了就变成动态渲染，ISR 会失效。
 */
export const revalidate = 60;

export default async function HomePage() {
  const [seedSources, latest] = await Promise.all([
    listPostSeedSources(60),
    listPublicPosts({ page: 1, pageSize: 6, sort: '-publishedAt' }),
  ]);

  const seed = seedSources.length > 0 ? hashPosts(seedSources) : FALLBACK_SEED;

  return (
    <div className="flex flex-col">
      <section className="ink-hero">
        <InkTree seed={seed} originRatio={0.62} />

        <div className="ink-hero__inner">
          <div className="ink-hero__copy flex max-w-[32rem] flex-col gap-5">
            <p className="flex items-center gap-3 font-mono text-caption tracking-[0.22em] text-ink-faint">
              <span aria-hidden="true" className="inline-block h-px w-8 bg-hairline-strong" />
              {siteConfig.nameEn} · 其一
            </p>

            <h1 className="font-serif text-display text-ink-strong">
              这支笔，
              <br />
              得你来划才动
            </h1>

            <p className="max-w-[25rem] text-lead text-ink-muted">
              {siteConfig.description}
              右边这棵树不会自己长完。指针移到哪里，最近的枝头就往哪里伸，
              停手笔就停在半空。所以同一篇文章的树，每个人长出来的都不一样。
            </p>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
              <Link
                href="/posts"
                className="link-underline font-serif text-h4 text-ink-strong hover:text-accent"
              >
                读文章
              </Link>
              <Link
                href="/about"
                className="link-underline text-meta text-ink-muted hover:text-accent"
              >
                这棵树怎么长出来的
              </Link>
              <span className="text-caption text-ink-faint">共 {latest.meta.total} 篇</span>
            </div>
          </div>

          <div className="ink-hero__foot">
            <p className="text-caption text-ink-faint">白纸焦墨，墨色随主题转成夜纸淡墨。</p>
            <InkSeal />
          </div>
        </div>
      </section>

      <section aria-labelledby="latest-title" className="flex flex-col gap-2 py-[var(--section-gap)]">
        <div className="flex items-baseline justify-between gap-4 border-b border-hairline pb-3">
          <h2 id="latest-title" className="font-serif text-h2 text-ink-strong">
            最新
          </h2>
          <Link href="/posts" className="link-underline text-meta text-ink-muted hover:text-accent">
            全部文章
          </Link>
        </div>

        {latest.items.length > 0 ? (
          <ul className="divide-y divide-hairline">
            {latest.items.map((post) => (
              <PostListItem key={post.id} post={post} />
            ))}
          </ul>
        ) : (
          <p className="py-10 text-body text-ink-muted">
            还没有已发布的文章。第一篇文章发布后，这棵树的初始形态会跟着变一次。
          </p>
        )}
      </section>
    </div>
  );
}
