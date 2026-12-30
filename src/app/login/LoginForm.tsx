'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import {
  PASSWORD_MAX_LENGTH,
  validateLoginForm,
  type LoginFormErrors,
} from '@/lib/login-validation';
import { cx } from '@/lib/utils';

/**
 * 登录表单（客户端组件）。
 *
 * 交互要点，逐条对应可用性要求：
 * - 客户端校验：提交前跑 validateLoginForm，字段级错误挂在输入框下方并自动聚焦第一个出错字段；
 * - 提交中状态：按钮 disabled + aria-busy + 文案变化，防止重复提交（重复提交还会浪费限流次数）；
 * - 错误提示：整体错误放 role="alert" 容器，屏幕阅读器会立即播报；
 * - 键盘可用：原生 form + onSubmit，Enter 即可提交；没有用任何需要鼠标的交互；
 * - 焦点可见：全局 :focus-visible 提供焦点环，输入框本身不写 outline: none；
 * - 自动补全：email 用 username（密码管理器认这一对），密码用 current-password，
 *   并关掉自动更正/首字母大写，避免移动端把邮箱首字母改成大写。
 *
 * 为什么成功后用 window.location.assign 整页跳转：
 * Cookie 是 HttpOnly 的，客户端读不到；整页跳转能让服务端在渲染 RSC 时读到的就是新 Cookie。
 * 用 router.push 会出现「跳过去了但服务端仍认为未登录」的短暂错位。
 */

export type LoginFormProps = {
  /** 登录成功后的回跳地址，已在服务端清洗过（防开放重定向） */
  next: string;
};

type SubmitState = 'idle' | 'pending' | 'error';

export function LoginForm({ next }: LoginFormProps) {
  const emailId = useId();
  const passwordId = useId();
  const emailErrorId = `${emailId}-error`;
  const passwordErrorId = `${passwordId}-error`;
  const formErrorId = `${emailId}-form-error`;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LoginFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [state, setState] = useState<SubmitState>('idle');

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const pending = state === 'pending';

  /** 提交前校验；返回是否通过。出错时聚焦第一个问题字段 */
  function runValidation(): boolean {
    const errors = validateLoginForm({ email, password });
    setFieldErrors(errors);

    if (errors.email) {
      emailRef.current?.focus();
      return false;
    }
    if (errors.password) {
      passwordRef.current?.focus();
      return false;
    }
    return true;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    setFormError(null);
    if (!runValidation()) {
      setState('error');
      return;
    }

    setState('pending');
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // 同源请求也显式带上 Cookie，避免未来跨域部署时踩坑
        credentials: 'same-origin',
        body: JSON.stringify({ email: email.trim(), password }),
      });

      if (response.ok) {
        // 整页跳转：让服务端在首次渲染时就能读到新下发的 Cookie
        window.location.assign(next);
        return;
      }

      const payload: unknown = await response.json().catch(() => null);
      setFormError(readErrorMessage(payload, response.status));
      setState('error');
      setPassword('');
      passwordRef.current?.focus();
    } catch {
      setFormError('网络异常，请稍后重试');
      setState('error');
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
      {formError ? (
        <p
          id={formErrorId}
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/8 px-3 py-2 text-meta text-danger"
        >
          {formError}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <label htmlFor={emailId} className="text-meta font-medium text-ink">
          邮箱
        </label>
        <input
          ref={emailRef}
          id={emailId}
          name="email"
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          disabled={pending}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={fieldErrors.email ? true : undefined}
          aria-describedby={fieldErrors.email ? emailErrorId : undefined}
          className={cx(
            'motion-fast h-11 rounded-md border bg-sunken px-3 text-body text-ink',
            'placeholder:text-ink-faint disabled:opacity-60',
            fieldErrors.email ? 'border-danger' : 'border-hairline-strong',
          )}
          placeholder="admin@example.com"
        />
        {fieldErrors.email ? (
          <p id={emailErrorId} className="text-meta text-danger">
            {fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor={passwordId} className="text-meta font-medium text-ink">
          密码
        </label>
        <input
          ref={passwordRef}
          id={passwordId}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          disabled={pending}
          maxLength={PASSWORD_MAX_LENGTH}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={fieldErrors.password ? true : undefined}
          aria-describedby={fieldErrors.password ? passwordErrorId : undefined}
          className={cx(
            'motion-fast h-11 rounded-md border bg-sunken px-3 text-body text-ink',
            'placeholder:text-ink-faint disabled:opacity-60',
            fieldErrors.password ? 'border-danger' : 'border-hairline-strong',
          )}
          placeholder="请输入登录密码"
        />
        {fieldErrors.password ? (
          <p id={passwordErrorId} className="text-meta text-danger">
            {fieldErrors.password}
          </p>
        ) : null}
      </div>

      <Button
        type="submit"
        size="lg"
        disabled={pending}
        aria-busy={pending}
        aria-describedby={formError ? formErrorId : undefined}
        className="mt-1 w-full"
      >
        {pending ? '登录中…' : '登录'}
      </Button>

      <p className="text-meta text-ink-muted">
        连续输错会触发临时锁定：同一账号 5 次锁定 10 分钟，同一网络地址 20 次锁定 30 分钟。
      </p>
    </form>
  );
}

/** 从统一错误响应体里取出可展示的文案，拿不到就给兜底文案 */
function readErrorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object' && 'error' in payload) {
    const error = (payload as { error?: { message?: unknown } }).error;
    if (error && typeof error.message === 'string' && error.message.length > 0) {
      return error.message;
    }
  }
  if (status === 429) return '尝试次数过多，请稍后再试';
  if (status === 401) return '邮箱或密码错误';
  return '登录失败，请稍后重试';
}