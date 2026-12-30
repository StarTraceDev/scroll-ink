import type { Metadata } from 'next';
import { prisma } from '@/lib/prisma';
import { countActiveSessions } from '@/server/auth/refresh-store';
import { requireSession } from '@/server/auth/session';
import { checkCache, checkDatabase } from '@/server/health/probes';

/**
 * 后台概览 /admin。
 *
 * 这一页刻意做成「真实数据看板」而不是欢迎语占位：
 * - 会话信息（角色、access 过期时间、活跃会话数）来自当前令牌与 refresh_tokens 表；
 * - 依赖状态直接复用健康检查的探测函数，后台能看到和 /api/health 一致的结论；
 * - 最近认证活动读 audit_logs，正好验证「登录成功/失败/登出/令牌复用都落库」这条要求。
 *
 * 注意 audit_logs.id 是 BigInt，渲染前必须转字符串，否则 React 会抛序列化错误。
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '后台概览',
  robots: { index: false, follow: false },
};

const ACTION_LABELS: Record<string, string> = {
  'auth.login.success': '登录成功',
  'auth.login.failure': '登录失败',
  'auth.login.blocked': '登录被限流',
  'auth.logout': '登出',
  'auth.refresh.success': '刷新令牌',
  'auth.refresh.reuse': '令牌复用（高危）',
  'auth.token.revoke': '吊销令牌',
};

const STATUS_LABEL: Record<string, string> = {
  ok: '正常',
  skipped: '未启用',
  down: '异常',
};

const STATUS_CLASS: Record<string, string> = {
  ok: 'text-success',
  skipped: 'text-ink-muted',
  down: 'text-danger',
};

const ROLE_LABEL: Record<string, string> = {
  admin: '管理员',
  author: '作者',
};

/** 固定按东八区格式化：服务端渲染，避免时区不一致导致 hydration 差异 */
function formatTime(value: Date): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(value);
}

export default async function AdminOverviewPage() {
  const session = await requireSession();

  const [activeSessions, recentAudits, database, cache] = await Promise.all([
    countActiveSessions(session.userId),
    prisma.auditLog.findMany({
      where: { action: { startsWith: 'auth.' } },
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: { id: true, action: true, createdAt: true, ipHash: true, userId: true },
    }),
    checkDatabase(),
    checkCache(),
  ]);

  const accessExpiresAt = new Date(session.expiresAt * 1000);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-title font-semibold text-ink-strong">概览</h1>
        <p className="text-meta text-ink-muted">
          当前以 {ROLE_LABEL[session.role] ?? session.role} 身份登录，页面数据直接来自数据库与健康探测。
        </p>
      </div>

      <section aria-labelledby="session-heading" className="rounded-lg border border-hairline bg-raised p-5 shadow-card">
        <h2 id="session-heading" className="text-body font-semibold text-ink-strong">
          当前会话
        </h2>
        <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-[0.75rem] text-ink-muted">身份</dt>
            <dd className="text-meta text-ink">{ROLE_LABEL[session.role] ?? session.role}</dd>
          </div>
          <div>
            <dt className="text-[0.75rem] text-ink-muted">Access Token 到期</dt>
            <dd className="text-meta text-ink">{formatTime(accessExpiresAt)}</dd>
          </div>
          <div>
            <dt className="text-[0.75rem] text-ink-muted">该账号活跃会话</dt>
            <dd className="text-meta text-ink">{activeSessions} 个</dd>
          </div>
          <div>
            <dt className="text-[0.75rem] text-ink-muted">令牌策略</dt>
            <dd className="text-meta text-ink">Access 15 分钟 · Refresh 7 天轮换</dd>
          </div>
        </dl>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="health-heading" className="rounded-lg border border-hairline bg-raised p-5 shadow-card">
          <h2 id="health-heading" className="text-body font-semibold text-ink-strong">
            依赖状态
          </h2>
          <ul className="mt-4 flex flex-col gap-3">
            <li className="flex items-center justify-between gap-3">
              <span className="text-meta text-ink">PostgreSQL</span>
              <span className={`text-meta ${STATUS_CLASS[database.status] ?? 'text-ink-muted'}`}>
                {STATUS_LABEL[database.status] ?? database.status}
                {database.latencyMs !== undefined ? ` · ${database.latencyMs}ms` : ''}
              </span>
            </li>
            <li className="flex items-center justify-between gap-3">
              <span className="text-meta text-ink">Redis</span>
              <span className={`text-meta ${STATUS_CLASS[cache.status] ?? 'text-ink-muted'}`}>
                {STATUS_LABEL[cache.status] ?? cache.status}
                {cache.latencyMs !== undefined ? ` · ${cache.latencyMs}ms` : ''}
              </span>
            </li>
          </ul>
          <p className="mt-4 text-[0.75rem] text-ink-muted">
            Redis 未启用时限流降级为进程内计数，多实例之间不共享失败次数。
          </p>
        </section>

        <section aria-labelledby="audit-heading" className="rounded-lg border border-hairline bg-raised p-5 shadow-card">
          <h2 id="audit-heading" className="text-body font-semibold text-ink-strong">
            最近认证活动
          </h2>
          {recentAudits.length === 0 ? (
            <p className="mt-4 text-meta text-ink-muted">暂无记录。完成一次登录后这里会出现审计条目。</p>
          ) : (
            <ul className="mt-4 flex flex-col gap-2.5">
              {recentAudits.map((entry) => (
                <li key={String(entry.id)} className="flex items-baseline justify-between gap-3">
                  <span
                    className={
                      entry.action === 'auth.refresh.reuse'
                        ? 'text-meta text-danger'
                        : 'text-meta text-ink'
                    }
                  >
                    {ACTION_LABELS[entry.action] ?? entry.action}
                  </span>
                  <span className="shrink-0 text-[0.75rem] text-ink-muted">
                    {formatTime(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-[0.75rem] text-ink-muted">
            审计只存 IP 摘要（sha256），不记录邮箱明文与任何令牌。
          </p>
        </section>
      </div>
    </div>
  );
}