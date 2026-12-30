'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/admin-client';
import { cx } from '@/lib/utils';

/**
 * 删除文章（软删除）。
 *
 * 二次确认用原生 confirm 而不是自造弹窗：
 * 这是一个不可逆（对用户而言）的操作，浏览器原生确认框在键盘、读屏、移动端上都最稳，
 * 自造弹窗需要额外处理焦点陷阱与 Esc，收益只是好看一点。
 */
export function DeletePostButton({ postId, title }: { postId: string; title: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!window.confirm(`确定删除《${title}》？\n\n删除是软删除，可在数据库层面恢复；前台会立即不可见。`)) {
      return;
    }
    setPending(true);
    setError(null);
    const result = await apiFetch<{ id: string }>(`/api/admin/posts/${postId}`, { method: 'DELETE' });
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