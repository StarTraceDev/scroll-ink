import type { HealthStatus } from '@/types';

/**
 * 健康检查的判定逻辑（纯函数，不碰任何依赖）。
 *
 * 为什么单独抽出来：
 * - route 只负责「探测 + 组装响应」，判定规则集中在一处便于审阅；
 * - 纯函数可以直接单测，不需要真的把数据库停掉来验证 down / skipped 的区别。
 */
export type CheckResult = {
  status: HealthStatus;
  latencyMs?: number;
  note?: string;
};

/** 探测超时：超过这个时间就认为依赖不可用，避免探针被拖死 */
export const PROBE_TIMEOUT_MS = 800;

/**
 * 汇总判定：
 * - 任一依赖 down → 整体 down（故障）；
 * - 否则有 degraded → 整体 degraded（可服务但降级）；
 * - skipped 不算异常：依赖未配置属于预期状态，不能因此判定站点故障。
 */
export function overallStatus(checks: Record<string, CheckResult>): HealthStatus {
  const statuses = Object.values(checks).map((item) => item.status);
  if (statuses.includes('down')) return 'down';
  if (statuses.includes('degraded')) return 'degraded';
  return 'ok';
}

/** 整体状态 → HTTP 状态码：down 用 503 让负载均衡摘掉实例，其余 200 */
export function httpStatusFor(status: HealthStatus): number {
  return status === 'down' ? 503 : 200;
}
