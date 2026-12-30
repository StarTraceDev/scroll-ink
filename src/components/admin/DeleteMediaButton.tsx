'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/admin-client';

/**
 * 删除媒体（软删除）。
 *
 * 服务端会先查 post_media：仍被文章引用时返回 409 并在 details.posts 里给出文章标题，
 * 这里把清单展开显示 —— 只说「删除失败」等于让用户自己去猜哪篇文章在用。
 */
export function DeleteMediaButton({ mediaId, filename }: { mediaId: string; filename: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete() {
    if (!window.confirm(`确定删除图片「${filename}」？\n\n被文章引用时不会删除，会提示先去移除引用。`)) return;
    setPending(true);
    setError(null);
    const result = await apiFetch<{ id: string }>(`/api/admin/media/${mediaId}`, { method: 'DELETE' });
    setPending(false);
    if (result.ok) {
      router.refresh();
      return;
    }
    if (result.code === 'CONFLICT') {
      const details = result.details as { posts?: Array<{ title: string }> } | undefined;
      const titles = details?.posts?.map((post) => `《${post.title}》`).join('、') ?? '';
      setError(titles ? `${result.message}：${titles}` : result.message);
      return;
    }
    setError(`${result.message}（${result.code}）`);
  }

  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => void handleDelete()}
        disabled={pending}
        className="motion-fast self-start rounded-md px-2 py-1 text-[0.75rem] text-danger hover:bg-danger/10 disabled:opacity-45"
      >
        {pending ? '删除中…' : '删除'}
      </button>
      {error ? (
        <span role="alert" className="text-[0.7rem] leading-snug text-danger">
          {error}
        </span>
      ) : null}
    </span>
  );
}