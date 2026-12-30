import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DrawingEditor } from '@/components/admin/DrawingEditor';
import { requireSession } from '@/server/auth/session';
import { getAdminDrawing } from '@/server/services/drawing.service';
import { ApiError } from '@/server/http/errors';

/**
 * 编辑绘图。
 *
 * 服务端先把场景 JSON 取出来交给编辑器做 `initialData`，
 * 画布组件本身仍是动态加载的客户端包——刷新页面后仍能看到上一次保存的内容，
 * 这也是任务里「保存、刷新后能继续编辑」的落点。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '编辑绘图',
  robots: { index: false, follow: false },
};

type PageProps = { params: Promise<{ id: string }> };

export default async function EditDrawingPage({ params }: PageProps) {
  const session = await requireSession();
  const { id } = await params;

  let drawing: Awaited<ReturnType<typeof getAdminDrawing>>;
  try {
    drawing = await getAdminDrawing(id, session);
  } catch (error) {
    // 不存在 / 已删除 / 不属于自己，对后台用户统一是「找不到」
    if (error instanceof ApiError && (error.code === 'NOT_FOUND' || error.code === 'FORBIDDEN')) notFound();
    throw error;
  }

  return (
    <div className="py-10">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">EDIT DRAWING</p>
        <h1 className="mt-2 font-serif text-h2 text-ink-strong">{drawing.title}</h1>
        <p className="mt-2 text-meta text-ink-muted">
          slug：<span className="font-mono">{drawing.slug}</span> · 前台地址 /drawings/{drawing.slug}
        </p>
      </header>

      <DrawingEditor
        drawingId={drawing.id}
        initialTitle={drawing.title}
        initialSlug={drawing.slug}
        initialStatus={drawing.status}
        initialScene={drawing.scene}
      />

      <div className="mt-8 flex items-center gap-4">
        <Link href="/admin/drawings" className="text-meta text-ink-muted hover:text-accent">
          ← 返回绘图列表
        </Link>
        {drawing.status === 'published' ? (
          <Link
            href={`/drawings/${encodeURIComponent(drawing.slug)}`}
            target="_blank"
            className="text-meta text-accent hover:text-accent-hover"
          >
            在前台查看 ↗
          </Link>
        ) : null}
      </div>
    </div>
  );
}
