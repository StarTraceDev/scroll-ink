import type { Metadata } from 'next';
import Link from 'next/link';
import { DrawingEditor } from '@/components/admin/DrawingEditor';
import { requireSession } from '@/server/auth/session';

/**
 * 新建绘图。
 *
 * 只做两件事：鉴权（未登录直接跳登录页）与渲染编辑器外壳。
 * 画布本体由编辑器内部的 `next/dynamic({ ssr: false })` 异步加载，
 * 这个页面的服务端产物里没有任何 Excalidraw 代码。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '新建绘图',
  robots: { index: false, follow: false },
};

export default async function NewDrawingPage() {
  await requireSession();

  return (
    <div className="py-10">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">NEW DRAWING</p>
        <h1 className="mt-2 font-serif text-h2 text-ink-strong">新建绘图</h1>
        <p className="mt-2 text-meta text-ink-muted">
          画完点保存，系统会同时导出 SVG（前台展示）与 PNG（列表缩略图）。
        </p>
      </header>

      <DrawingEditor />

      <div className="mt-8">
        <Link href="/admin/drawings" className="text-meta text-ink-muted hover:text-accent">
          ← 返回绘图列表
        </Link>
      </div>
    </div>
  );
}
