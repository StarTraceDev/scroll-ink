'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { apiFetch, readFieldErrors } from '@/lib/admin-client';
import type { DrawingCanvasHandle } from './DrawingCanvas';

/**
 * 绘图编辑器外壳（后台 `/admin/drawings/new` 与 `/admin/drawings/[id]` 共用）。
 *
 * 为什么把画布拆成另一个文件再 dynamic 引入：
 * Excalidraw 是一个几 MB 的客户端包，只有真正打开绘图编辑页时才该下载。
 * 拆出来后，本文件（标题 / 状态 / 保存按钮）很轻，可以在页面壳里立刻渲染，
 * 画布随后异步到位——用户看到的是「按钮已经在，画布正在加载」，
 * 而不是整页空白等一个大包。
 *
 * 保存流程（一次请求提交三样东西）：
 *   场景 JSON（可再编辑的源）+ 导出 SVG（前台展示物）+ PNG 缩略图（列表用）
 * 导出在浏览器里完成：Excalidraw 的导出 API 依赖 DOM/Canvas，服务端跑不了；
 * 服务端负责的是「清洗 SVG + 落盘 + 入库」。
 */

const DrawingCanvas = dynamic(() => import('./DrawingCanvas'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[68vh] min-h-[420px] w-full items-center justify-center rounded-card border border-dashed border-hairline text-meta text-ink-muted">
      画布加载中…
    </div>
  ),
});

export type DrawingEditorProps = {
  /** 有 id 表示编辑已有绘图，没有则是新建 */
  drawingId?: string;
  initialTitle?: string;
  initialStatus?: 'draft' | 'published';
  initialSlug?: string;
  /** 库里存的场景 JSON */
  initialScene?: unknown;
};

type SaveState = 'idle' | 'saving' | 'saved';

export function DrawingEditor({
  drawingId,
  initialTitle = '',
  initialStatus = 'draft',
  initialSlug,
  initialScene,
}: DrawingEditorProps) {
  const router = useRouter();
  const handleRef = useRef<DrawingCanvasHandle | null>(null);

  const [title, setTitle] = useState(initialTitle);
  const [status, setStatus] = useState<'draft' | 'published'>(initialStatus);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [currentId, setCurrentId] = useState<string | undefined>(drawingId);

  const onApiReady = useCallback((handle: DrawingCanvasHandle | null) => {
    handleRef.current = handle;
  }, []);

  async function handleSave() {
    setError(null);
    setNotice(null);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError('标题不能为空');
      return;
    }

    const handle = handleRef.current;
    if (!handle) {
      setError('画布还没准备好，请稍候再试');
      return;
    }

    setSaveState('saving');
    try {
      const elements = handle.getElements();
      if (elements.length === 0) {
        setError('画布是空的，先在画布上画几笔再保存');
        setSaveState('idle');
        return;
      }

      // 先导出再发请求：导出失败（浏览器端）时不该产生一条只有场景没有图的记录
      const svg = await handle.exportSvg();
      const thumbnailBase64 = await handle.exportPngBase64();

      const body = {
        title: trimmedTitle,
        status,
        scene: {
          type: 'excalidraw',
          version: 2,
          source: 'scroll-ink',
          elements,
          appState: handle.getAppState(),
          files: handle.getFiles(),
        },
        svg,
        thumbnailBase64,
      };

      const result = currentId
        ? await apiFetch<{ id: string; slug: string }>(`/api/admin/drawings/${currentId}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          })
        : await apiFetch<{ id: string; slug: string }>('/api/admin/drawings', {
            method: 'POST',
            body: JSON.stringify(body),
          });

      if (!result.ok) {
        const fieldErrors = readFieldErrors(result.details);
        const detail = Object.values(fieldErrors)[0];
        setError(detail ?? result.message);
        setSaveState('idle');
        return;
      }

      setSaveState('saved');
      setNotice('已保存');
      if (!currentId) {
        // 新建成功后切到编辑地址：后续保存走 PATCH，刷新页面也不会重复建一条
        setCurrentId(result.data.id);
        router.replace(`/admin/drawings/${result.data.id}`);
      }
      // 让列表页的数据失效，返回列表时看到的是最新缩略图与时间
      router.refresh();
    } catch (caught) {
      // 导出阶段可能抛错（画布为空、浏览器拒绝 canvas 导出等），如实提示而不是假装成功
      setError(caught instanceof Error ? `导出失败：${caught.message}` : '导出失败，请重试');
      setSaveState('idle');
    }
  }

  return (
    <div className="mt-6 space-y-6">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <label className="block">
          <span className="text-meta text-ink-muted">标题</span>
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={120}
            placeholder="例如：首页渲染流程"
            className="mt-1 h-11 w-full rounded-md border border-hairline bg-raised px-3 text-body text-ink outline-none focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          />
        </label>

        <label className="block">
          <span className="text-meta text-ink-muted">状态</span>
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value === 'published' ? 'published' : 'draft')}
            className="mt-1 h-11 w-full rounded-md border border-hairline bg-raised px-3 text-body text-ink outline-none focus-visible:border-accent"
          >
            <option value="draft">草稿（前台不可见）</option>
            <option value="published">已发布</option>
          </select>
        </label>
      </div>

      <DrawingCanvas initialScene={initialScene} onApiReady={onApiReady} />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={saveState === 'saving'}
          className="inline-flex min-h-11 items-center rounded-full bg-accent px-6 text-meta text-accent-fg disabled:opacity-60"
        >
          {saveState === 'saving' ? '保存中…' : '保存'}
        </button>

        {currentId ? (
          <Link
            href={`/admin/drawings/${currentId}`}
            className="text-meta text-ink-muted hover:text-accent"
            onClick={() => router.refresh()}
          >
            重新载入
          </Link>
        ) : null}

        {initialSlug || currentId ? (
          <span className="text-meta text-ink-faint">
            前台地址：/drawings/{initialSlug ?? '…'}（需状态为已发布）
          </span>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-md border border-danger/40 bg-danger/5 px-4 py-3 text-meta text-danger">
          {error}
        </p>
      ) : null}
      {notice ? <p className="text-meta text-success">{notice}</p> : null}
    </div>
  );
}
