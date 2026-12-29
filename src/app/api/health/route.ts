import { siteConfig } from '@/config/site.config';
import { isProduction } from '@/lib/env';
import { checkCache, checkDatabase } from '@/server/health/probes';
import { httpStatusFor, overallStatus, type CheckResult } from '@/server/health/status';
import { withRoute } from '@/server/http/handler';

/**
 * 健康检查 GET /api/health。
 *
 * 用途：部署平台探针与 uptime 监控需要一个「几百毫秒内必回」的端点，
 * 用来区分「进程挂了」和「依赖挂了」。所以这里只做轻量只读探测，
 * 不在端点内做写入、迁移或聚合计算（见 docs/开发规范.md 第 11 节）。
 *
 * 状态语义（判定规则见 server/health/status.ts）：
 * - ok      依赖正常；
 * - skipped 依赖未配置（如未部署 Redis），属于预期状态，不是故障；
 * - down    配置了但连不上，属于故障，整体返回 503。
 *
 * 本文件只负责组装响应，探测与判定分别在 probes.ts / status.ts。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = withRoute('/api/health', async () => {
  // 两个探测互不依赖，并发执行，总耗时取决于最慢的那个（含 800ms 超时上限）
  const [database, cache] = await Promise.all([checkDatabase(), checkCache()]);
  const checks: Record<string, CheckResult> = { web: { status: 'ok' }, database, cache };
  const status = overallStatus(checks);

  const body = {
    status,
    service: siteConfig.service.name,
    version: siteConfig.service.version,
    environment: isProduction() ? 'production' : 'development',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    checks,
  };

  return new Response(JSON.stringify(body), {
    status: httpStatusFor(status),
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
});
