'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/Button';
import { apiFetch } from '@/lib/admin-client';

/**
 * 媒体上传。
 *
 * 错误文案直接带错误码：上传失败的原因（413 体积 / 415 类型 / 422 尺寸 / 429 限流）
 * 对使用者有意义，笼统说「上传失败」等于让人无从下手。
 */
export function MediaUploader() {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setPending(true);
    setMessage(null);

    let success = 0;
    const failures: string[] = [];
    for (const file of Array.from(files)) {
      const form = new FormData();
      form.append('file', file);
      const result = await apiFetch<{ url: string }>('/api/admin/media/upload', {
        method: 'POST',
        body: form,
      });
      if (result.ok) success += 1;
      else failures.push(`${file.name}：${result.message}（${result.code}）`);
    }

    setPending(false);
    if (failures.length === 0) {
      setMessage({ type: 'ok', text: `已上传 ${success} 个文件` });
    } else {
      setMessage({ type: 'error', text: failures.join('；') });
    }
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button onClick={() => inputRef.current?.click()} disabled={pending}>
          {pending ? '上传中…' : '上传图片'}
        </Button>
        <span className="text-[0.75rem] text-ink-muted">JPG / PNG / WebP / GIF，单文件 ≤ 5MB</span>
      </div>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.target.value = '';
        }}
      />
      {message ? (
        <p role="status" className={message.type === 'ok' ? 'text-meta text-success' : 'text-meta text-danger'}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}