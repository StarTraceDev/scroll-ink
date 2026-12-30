'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/admin-client';
import { cx } from '@/lib/utils';

/**
 * 删除绘图（软删除）。
 *
 * 与删除文章同一套交互：原生 confirm 二次确认（键盘 / 读屏 / 移动端最稳），
 * 成功后 `router.refresh()` 让服务端重新取列表，不做前端数组删改——
 * 前后端各维护一份列表迟早会不一致。
 */
export function DeleteDrawingButton({ drawingId, title }: { drawingId: string; title: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!window.confirm(`确定删除《${title}》？\n\n删除后前台立即不可见，正文里引用它的图片会显示为缺失。`)) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await apiFetch<{ id: string }>(`/api/admin/drawings/${drawingId}`, { method: 'DELETE' });
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    router.refresh();
  }

  return (
    <span className="flex flex-col items-end">
      <button
        type="button"
        onClick={() => void handleDelete()}
        disabled={pending}
        className={cx(
          'motion-fast inline-flex min-h-10 items-center rounded-md px-3 text-meta text-danger hover:bg-danger/10',
          pending && 'opacity-45',
        )}
      >
        {pending ? '删除中…' : '删除'}
      </button>
      {error ? (
        <span role="alert" className="mt-1 text-[0.75rem] text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}
