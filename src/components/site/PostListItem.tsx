import Link from 'next/link';
import { cx } from '@/lib/utils';

/**
 * 文章摘要卡片（列表 / 分类 / 标签 / 归档共用）。
 *
 * 为什么抽出来：这四处列表的每一项结构完全一致（日期、分类、阅读时长、标题、摘要、标签），
 * 各写一遍的后果是某天改了日期格式只改三家。
 *
 * 可访问性：
 * - 每一项是一个 `<article>`，标题是 `<h2>`（页面 h1 是列表标题），层级不跳级；
 * - 标题链接是唯一的跳转入口，不把整块做成链接（避免与标签链接嵌套）；
 * - 日期用 `<time dateTime>` 给机器可读值，`aria-hidden` 的间隔符不念出来。
 */

export type PostListItemData = {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  publishedAt: Date | null;
  readingTime: number;
  category: { name: string; slug: string } | null;
  tags: { name: string; slug: string }[];
};

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  timeZone: 'Asia/Shanghai',
});

export function PostListItem({ post, className }: { post: PostListItemData; className?: string }) {
  return (
    <li className={cx('py-8', className)}>
      <article>
        <div className="flex flex-wrap items-center gap-3 text-meta text-ink-muted">
          {post.publishedAt ? (
            <time dateTime={post.publishedAt.toISOString()}>
              {DATE_FORMATTER.format(post.publishedAt)}
            </time>
          ) : null}
          {post.category ? (
            <Link
              href={`/categories/${encodeURIComponent(post.category.slug)}`}
              className="rounded-sm hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {post.category.name}
            </Link>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>约 {post.readingTime} 分钟</span>
        </div>

        <h2 className="mt-3 font-serif text-h2 text-ink-strong">
          <Link
            href={`/posts/${encodeURIComponent(post.slug)}`}
            className="motion-fast rounded-sm hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {post.title}
          </Link>
        </h2>

        {post.summary ? <p className="mt-2 text-body text-ink-muted">{post.summary}</p> : null}

        {post.tags.length > 0 ? (
          <ul className="mt-4 flex flex-wrap gap-2 text-caption text-ink-faint">
            {post.tags.map((tag) => (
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
  );
}