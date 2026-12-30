import type { Metadata } from 'next';
import Link from 'next/link';
import { DeletePostButton } from '@/components/admin/DeletePostButton';
import { POST_STATUS_LABEL } from '@/server/content/state';
import { adminPostListQuerySchema } from '@/server/content/schemas';
import { requireSession } from '@/server/auth/session';
import { listAdminPosts } from '@/server/services/post.service';
import { cx } from '@/lib/utils';

/**
 * 后台文章列表。
 *
 * 服务端渲染 + GET 表单筛选，不写客户端状态：
 * 筛选条件进 URL（可收藏、可分享、返回键行为正确），刷新后条件不丢。
 * 危险操作（删除）放在客户端组件里，因为需要二次确认与请求后的局部刷新。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '文章管理',
  robots: { index: false, follow: false },
};

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已发布' },
  { value: 'scheduled', label: '定时发布' },
  { value: 'archived', label: '已归档' },
];

const STATUS_BADGE: Record<string, string> = {
  draft: 'border-hairline text-ink-muted',
  published: 'border-success/50 text-success',
  scheduled: 'border-accent/50 text-accent',
  archived: 'border-hairline-strong text-ink-faint',
};

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 把筛选条件拼回 URL，分页时只改 page */
function buildHref(params: { page?: number; status?: string; q?: string }): string {
  const search = new URLSearchParams();
  if (params.status) search.set('status', params.status);
  if (params.q) search.set('q', params.q);
  if (params.page && params.page > 1) search.set('page', String(params.page));
  const query = search.toString();
  return query ? `/admin/posts?${query}` : '/admin/posts';
}

export default async function AdminPostListPage({ searchParams }: PageProps) {
  const session = await requireSession();
  const raw = await searchParams;

  // 查询参数非法时回落到默认值，而不是把 422 甩给用户（列表页没必要这么严格）
  const parsed = adminPostListQuerySchema.safeParse({
    page: raw.page ?? undefined,
    pageSize: raw.pageSize ?? undefined,
    status: raw.status || undefined,
    q: raw.q || undefined,
  });
  const query = parsed.success
    ? parsed.data
    : adminPostListQuerySchema.parse({});

  const { items, meta } = await listAdminPosts(query, session);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-title font-semibold text-ink-strong">文章</h1>
          <p className="text-meta text-ink-muted">
            共 {meta.total} 篇
            {query.status && query.status !== 'all'
              ? `（当前筛选：${POST_STATUS_LABEL[query.status]}）`
              : ''}
          </p>
        </div>
        <Link
          href="/admin/posts/new"
          className="motion-fast inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-meta font-medium text-accent-fg hover:bg-accent-hover"
        >
          写新文章
        </Link>
      </div>

      {/* 筛选：纯 GET 表单，无需 JS */}
      <form action="/admin/posts" method="get" className="flex flex-wrap items-end gap-3 rounded-lg border border-hairline bg-raised p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="status" className="text-[0.75rem] text-ink-muted">
            状态
          </label>
          <select
            id="status"
            name="status"
            defaultValue={query.status ?? ''}
            className="motion-fast h-10 rounded-md border border-hairline-strong bg-sunken px-3 text-meta text-ink"
          >
            {STATUS_FILTERS.map((filter) => (
              <option key={filter.value} value={filter.value}>
                {filter.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label htmlFor="q" className="text-[0.75rem] text-ink-muted">
            关键词
          </label>
          <input
            id="q"
            name="q"
            defaultValue={query.q ?? ''}
            maxLength={100}
            placeholder="标题关键词"
            className="motion-fast h-10 rounded-md border border-hairline-strong bg-sunken px-3 text-meta text-ink placeholder:text-ink-faint"
          />
        </div>
        <button
          type="submit"
          className="motion-fast h-10 rounded-md border border-hairline-strong px-4 text-meta text-ink hover:bg-sunken/70"
        >
          筛选
        </button>
        <Link
          href="/admin/posts"
          className="motion-fast h-10 rounded-md px-3 text-meta leading-10 text-ink-muted hover:text-accent"
        >
          重置
        </Link>
      </form>

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-hairline px-4 py-10 text-center text-meta text-ink-muted">
          还没有文章。点右上角「写新文章」开始。
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((post) => (
            <li key={post.id} className="rounded-lg border border-hairline bg-raised p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cx(
                        'rounded-full border px-2 py-0.5 text-[0.7rem]',
                        STATUS_BADGE[post.status] ?? 'border-hairline text-ink-muted',
                      )}
                    >
                      {POST_STATUS_LABEL[post.status]}
                    </span>
                    {post.isPinned ? (
                      <span className="rounded-full border border-accent/40 px-2 py-0.5 text-[0.7rem] text-accent">置顶</span>
                    ) : null}
                    <h2 className="truncate text-body font-medium text-ink-strong">{post.title}</h2>
                  </div>
                  <p className="mt-1 truncate font-mono text-[0.75rem] text-ink-faint">/posts/{post.slug}</p>
                  <p className="mt-1 text-[0.75rem] text-ink-muted">
                    {post.author.displayName} · 更新于 {DATE_FORMATTER.format(post.updatedAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    href={`/admin/posts/${post.id}`}
                    className="motion-fast inline-flex min-h-10 items-center rounded-md border border-hairline-strong px-3 text-meta text-ink hover:bg-sunken/70"
                  >
                    编辑
                  </Link>
                  {post.status === 'published' ? (
                    <a
                      href={`/posts/${encodeURIComponent(post.slug)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="motion-fast inline-flex min-h-10 items-center rounded-md px-3 text-meta text-ink-muted hover:text-accent"
                    >
                      查看
                    </a>
                  ) : null}
                  <DeletePostButton postId={post.id} title={post.title} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {meta.totalPages > 1 ? (
        <nav aria-label="分页" className="flex items-center justify-between gap-3 text-meta">
          <span className="text-ink-muted">
            第 {meta.page} / {meta.totalPages} 页
          </span>
          <div className="flex gap-2">
            {meta.page > 1 ? (
              <Link
                href={buildHref({ page: meta.page - 1, status: query.status, q: query.q })}
                className="motion-fast rounded-md border border-hairline-strong px-3 py-2 text-ink hover:bg-sunken/70"
              >
                上一页
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={buildHref({ page: meta.page + 1, status: query.status, q: query.q })}
                className="motion-fast rounded-md border border-hairline-strong px-3 py-2 text-ink hover:bg-sunken/70"
              >
                下一页
              </Link>
            ) : null}
          </div>
        </nav>
      ) : null}
    </div>
  );
}