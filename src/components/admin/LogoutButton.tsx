'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/Button';

/**
 * 登出按钮。
 *
 * 为什么要从 document.cookie 读 csrf：
 * csrf Cookie 刻意没有加 HttpOnly —— 它必须能被前端读到，才能放进 X-CSRF-Token 头。
 * 这是双提交方案的固有形态：真正的秘密是「Cookie 与 Header 必须一致」，
 * 攻击者的跨站页面读不到本站 Cookie，也就伪造不出这个头。
 *
 * 成功后整页跳转到登录页，而不是只清本地状态：Cookie 变化必须让服务端重新渲染。
 */
export function LogoutButton() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleLogout() {
    if (pending) return;
    setPending(true);
    setError(null);

    const csrfToken = readCookie('csrf');

    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: csrfToken ? { 'X-CSRF-Token': csrfToken } : undefined,
      });

      if (response.ok) {
        window.location.assign('/login');
        return;
      }

      // 403 多数是 CSRF 令牌过期（Cookie 被清过），让用户手动刷新一次即可
      setError(response.status === 403 ? '会话校验失败，请刷新页面后重试' : '登出失败，请稍后重试');
    } catch {
      setError('网络异常，请稍后重试');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button variant="secondary" size="md" onClick={handleLogout} disabled={pending} aria-busy={pending}>
        {pending ? '登出中…' : '登出'}
      </Button>
      {error ? (
        <p role="alert" className="text-meta text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** 读取非 HttpOnly 的 Cookie（只用于 csrf，其他令牌都读不到） */
function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  for (const part of document.cookie.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return undefined;
}