import type { Metadata } from 'next';
import Link from 'next/link';
import { DeleteDrawingButton } from '@/components/admin/DeleteDrawingButton';
import { requireSession } from '@/server/auth/session';
import { adminDrawingListQuerySchema } from '@/server/drawing/schemas';
import { listAdminDrawings } from '@/server/services/drawing.service';
import { cx } from '@/lib/utils';

/**
 * 后台绘图列表。
 *
 * 服务端渲染 + GET 筛选（条件进 URL，可收藏、返回键行为正确），
 * 删除这种危险操作交给客户端组件处理（需要二次确认与刷新）。
 *
 * 缩略图直接用 `<img src={thumbnailPath}>`：它指向 public 下的静态 PNG，
 * 后台已经是登录态，不需要再走「发布校验」那条前台链路。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '绘图管理',
  robots: { index: false, follow: false },
};

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const STATUS_FILTERS = [
  { value: '', label: '全部' },
  { value: 'draft', label: '草稿' },
  { value: 'published', label: '已发布' },
];

const STATUS_BADGE: Record<string, string> = {
  draft: 'border-hairline text-ink-muted',
  published: 'border-success/50 text-success',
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

function buildHref(params: { status?: string; q?: string }): string {
  const search = new URLSearchParams();
  if (params.status) search.set('status', params.status);
  if (params.q) search.set('q', params.q);
  const query = search.toString();
  return query ? `/admin/drawings?${query}` : '/admin/drawings';
}

export default async function AdminDrawingListPage({ searchParams }: PageProps) {
  const session = await requireSession();
  const raw = await searchParams;

  // 非法参数静默回落：列表页把 422 甩给用户没有任何好处
  const parsed = adminDrawingListQuerySchema.safeParse({
    status: raw.status || undefined,
    q: raw.q || undefined,
  });
  const query = parsed.success ? parsed.data : adminDrawingListQuerySchema.parse({});

  const items = await listAdminDrawings(query, session);

  return (
    <div className="py-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-6">
        <div>
          <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">DRAWINGS</p>
          <h1 className="mt-2 font-serif text-h2 text-ink-strong">绘图管理</h1>
          <p className="mt-2 text-meta text-ink-muted">
            共 {items.length} 张 · 只有「已发布」的绘图会出现在博客前台
          </p>
        </div>
        <Link
          href="/admin/drawings/new"
          className="motion-fast inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-meta text-accent-fg hover:opacity-90"
        >
          新建绘图
        </Link>
      </header>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <nav aria-label="按状态筛选" className="flex flex-wrap gap-2">
          {STATUS_FILTERS.map((filter) => {
            const active = (raw.status ?? '') === filter.value;
            return (
              <Link
                key={filter.value || 'all'}
                href={buildHref({ status: filter.value, q: query.q })}
                className={cx(
                  'motion-fast inline-flex min-h-9 items-center rounded-full border px-3 text-meta',
                  active ? 'border-accent text-accent' : 'border-hairline text-ink-muted hover:border-accent',
                )}
              >
                {filter.label}
              </Link>
            );
          })}
        </nav>

        <form action="/admin/drawings" method="get" className="ml-auto flex items-center gap-2">
          {query.status !== 'all' ? <input type="hidden" name="status" value={query.status} /> : null}
          <input
            type="search"
            name="q"
            defaultValue={query.q ?? ''}
            placeholder="搜索标题"
            className="h-9 w-48 rounded-md border border-hairline bg-raised px-3 text-meta text-ink outline-none focus-visible:border-accent"
          />
          <button
            type="submit"
            className="inline-flex min-h-9 items-center rounded-md border border-hairline px-3 text-meta text-ink-muted hover:border-accent hover:text-accent"
          >
            搜索
          </button>
        </form>
      </div>

      {items.length === 0 ? (
        <div className="mt-10 rounded-card border border-dashed border-hairline px-6 py-12 text-center">
          <p className="font-serif text-h3 text-ink-strong">还没有绘图</p>
          <p className="mt-2 text-body text-ink-muted">新建一张画布，画完保存即可在文章里引用。</p>
          <Link
            href="/admin/drawings/new"
            className="mt-6 inline-flex min-h-11 items-center rounded-full border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent"
          >
            新建绘图
          </Link>
        </div>
      ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-card border border-hairline bg-raised p-4">
              <div className="flex h-36 items-center justify-center overflow-hidden rounded-md bg-sunken">
                {item.thumbnailPath ? (
                  // 缩略图是静态 PNG，后台登录态下直接引用静态路径；不需要 next/image 优化
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={item.thumbnailPath} alt={`${item.title} 的缩略图`} className="max-h-36 w-auto" />
                ) : (
                  <span className="text-meta text-ink-faint">无缩略图</span>
                )}
              </div>

              <div className="mt-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link
                    href={`/admin/drawings/${item.id}`}
                    className="block truncate text-body text-ink hover:text-accent"
                    title={item.title}
                  >
                    {item.title}
                  </Link>
                  <p className="mt-1 truncate font-mono text-caption text-ink-faint">{item.slug}</p>
                </div>
                <span
                  className={cx(
                    'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[0.75rem]',
                    STATUS_BADGE[item.status] ?? 'border-hairline text-ink-muted',
                  )}
                >
                  {item.status === 'published' ? '已发布' : '草稿'}
                </span>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 border-t border-hairline pt-3">
                <span className="text-caption text-ink-faint">{DATE_FORMATTER.format(item.updatedAt)}</span>
                <div className="flex items-center gap-1">
                  <Link
                    href={`/admin/drawings/${item.id}`}
                    className="inline-flex min-h-10 items-center rounded-md px-3 text-meta text-ink-muted hover:text-accent"
                  >
                    编辑
                  </Link>
                  <DeleteDrawingButton drawingId={item.id} title={item.title} />
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
