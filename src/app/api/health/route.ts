import { NextResponse } from 'next/server';
import { siteConfig } from '@/config/site.config';
import { isProduction } from '@/lib/env';
import type { HealthStatus } from '@/types';

/**
 * 健康检查占位接口 GET /api/health。
 *
 * 为什么单独立一条探针：部署平台与 uptime 监控需要一个「不碰数据库、不碰缓存、
 * 几百毫秒内必回」的端点，用来区分「进程挂了」和「依赖挂了」。
 * 所以这里只报告各依赖的接入状态，不发起真实连接；
 * 数据库接入后，在 checks.database 里改成真实探测（SELECT 1，带 800ms 超时）。
 */
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** 单个检查项：note 用于说明 skipped 的原因，便于运维排查时不被误判为故障 */
type CheckResult = { status: HealthStatus; note?: string };

export function GET() {
  const checks: Record<string, CheckResult> = {
    web: { status: 'ok' },
    database: { status: 'skipped', note: '数据层尚未接入' },
    cache: { status: 'skipped', note: '缓存层尚未接入' },
  };

  return NextResponse.json(
    {
      status: 'ok',
      service: siteConfig.service.name,
      version: siteConfig.service.version,
      environment: isProduction() ? 'production' : 'development',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      checks,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
