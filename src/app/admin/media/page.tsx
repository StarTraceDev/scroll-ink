import type { Metadata } from 'next';
import Link from 'next/link';
import { DeleteMediaButton } from '@/components/admin/DeleteMediaButton';
import { MediaUploader } from '@/components/admin/MediaUploader';
import { paginationSchema } from '@/server/content/pagination';
import { requireSession } from '@/server/auth/session';
import { listMedia } from '@/server/media/service';

/**
 * 媒体库。
 *
 * 只展示未删除的记录；被引用的数量直接标在卡片上，
 * 让「能不能删」在点删除之前就有预期，而不是等 409 才知道。
 */

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: '媒体库',
  robots: { index: false, follow: false },
};

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const DATE_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export default async function AdminMediaPage({ searchParams }: PageProps) {
  await requireSession();
  const raw = await searchParams;

  const parsed = paginationSchema(100).safeParse({
    page: raw.page ?? undefined,
    pageSize: raw.pageSize ?? '24',
  });
  const query = parsed.success ? parsed.data : paginationSchema(100).parse({ pageSize: 24 });

  const { items, meta } = await listMedia(query);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-title font-semibold text-ink-strong">媒体库</h1>
        <p className="text-meta text-ink-muted">
          共 {meta.total} 个文件。上传后统一转为 WebP 并剥离元数据，同内容文件自动复用。
        </p>
      </div>

      <MediaUploader />

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-hairline px-4 py-10 text-center text-meta text-ink-muted">
          还没有上传任何图片。
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((media) => (
            <li key={media.id} className="flex flex-col gap-2 rounded-lg border border-hairline bg-raised p-3">
              {/* 用原生 img：图片是运行时产物，不走 next/image 的构建期优化 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={media.thumbUrl ?? media.url}
                alt={media.filename}
                loading="lazy"
                className="aspect-[4/3] w-full rounded-md border border-hairline object-cover"
              />
              <p className="truncate text-meta text-ink" title={media.filename}>
                {media.filename}
              </p>
              <p className="text-[0.7rem] text-ink-muted">
                {media.width}×{media.height} · {formatBytes(media.sizeBytes)} · {DATE_FORMATTER.format(new Date(media.createdAt))}
              </p>
              <p className="text-[0.7rem] text-ink-faint">
                {media.referenceCount > 0 ? `被 ${media.referenceCount} 篇文章引用` : '未被引用'}
              </p>
              <div className="flex items-center justify-between gap-2">
                <a
                  href={media.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[0.75rem] text-ink-muted underline-offset-4 hover:text-accent hover:underline"
                >
                  打开原图
                </a>
                <DeleteMediaButton mediaId={media.id} filename={media.filename} />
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
                href={`/admin/media?page=${meta.page - 1}`}
                className="motion-fast rounded-md border border-hairline-strong px-3 py-2 text-ink hover:bg-sunken/70"
              >
                上一页
              </Link>
            ) : null}
            {meta.page < meta.totalPages ? (
              <Link
                href={`/admin/media?page=${meta.page + 1}`}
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