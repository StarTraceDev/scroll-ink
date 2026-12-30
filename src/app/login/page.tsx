import type { Metadata } from 'next';
import Link from 'next/link';
import { siteConfig } from '@/config/site.config';
import { ADMIN_HOME, sanitizeNextPath } from '@/server/auth/guard';
import { LoginForm } from './LoginForm';

/**
 * 登录页 /login。
 *
 * 这是个独立页面而不是后台布局的子路由 —— 它必须能在「未登录」状态下渲染，
 * 而 (admin) 布局里的守卫会让它自己变成重定向死循环。
 *
 * 视觉沿用既有设计 token：
 * - 卡片用 bg-raised + border-hairline + shadow-card，与前台卡片同一套层级；
 * - 文字只用 ink / ink-muted 两档，主标题 ink-strong；
 * - 亮暗主题靠 CSS 变量切换，本文件不出现任何 dark: 变体或写死色值。
 *
 * 回跳地址在这里就清洗（sanitizeNextPath），组件层拿到的永远是站内路径，
 * 避免把「开放重定向」的校验散落在客户端。
 */
export const metadata: Metadata = {
  title: '登录',
  description: `${siteConfig.name} 后台登录入口`,
  // 登录页不应被搜索引擎收录
  robots: { index: false, follow: false },
};

type LoginPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams;
  const rawNext = Array.isArray(params.next) ? params.next[0] : params.next;
  const next = sanitizeNextPath(rawNext);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col justify-center gap-8 px-[var(--gutter)] py-16">
      <div className="flex flex-col gap-2">
        <Link
          href="/"
          className="motion-fast w-fit text-meta text-ink-muted underline-offset-4 hover:text-ink hover:underline"
        >
          ← 返回{siteConfig.name}
        </Link>
        <h1 className="text-title font-semibold text-ink-strong">登录后台</h1>
        <p className="text-meta text-ink-muted">
          {next === ADMIN_HOME
            ? '使用管理员或作者账号登录，成功后进入后台。'
            : `登录成功后将回到 ${next}。`}
        </p>
      </div>

      <section
        aria-labelledby="login-form-heading"
        className="rounded-lg border border-hairline bg-raised p-6 shadow-card sm:p-8"
      >
        {/* 视觉上已由 h1 承担标题，这里给屏幕阅读器一个区块标题 */}
        <h2 id="login-form-heading" className="sr-only">
          账号登录
        </h2>
        <LoginForm next={next} />
      </section>

      <p className="text-meta text-ink-muted">
        遇到问题请联系站点管理员。出于安全考虑，登录失败不会提示账号是否存在。
      </p>
    </main>
  );
}