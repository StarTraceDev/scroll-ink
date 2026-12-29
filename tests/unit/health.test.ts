import { describe, expect, it } from 'vitest';
import { httpStatusFor, overallStatus, type CheckResult } from '@/server/health/status';

/**
 * 健康检查判定逻辑测试。
 * 重点：skipped 与 down 必须区分——前者是「没配」，后者是「配了连不上」，
 * 混在一起会让监控把「未启用 Redis」报成线上故障。
 */
const ok = (): CheckResult => ({ status: 'ok' });
const down = (): CheckResult => ({ status: 'down', note: '连接失败' });
const skipped = (): CheckResult => ({ status: 'skipped', note: '未配置' });

describe('overallStatus', () => {
  it('全部 ok 时为 ok', () => {
    expect(overallStatus({ web: ok(), database: ok(), cache: ok() })).toBe('ok');
  });

  it('有 skipped 但无 down 时仍为 ok', () => {
    expect(overallStatus({ web: ok(), database: ok(), cache: skipped() })).toBe('ok');
  });

  it('任一 down 即为 down', () => {
    expect(overallStatus({ web: ok(), database: down(), cache: ok() })).toBe('down');
    expect(overallStatus({ web: ok(), database: ok(), cache: down() })).toBe('down');
  });

  it('有 degraded 且无 down 时为 degraded', () => {
    expect(overallStatus({ web: ok(), database: ok(), cache: { status: 'degraded' } })).toBe(
      'degraded',
    );
  });
});

describe('httpStatusFor', () => {
  it('down 返回 503，便于负载均衡摘除实例', () => {
    expect(httpStatusFor('down')).toBe(503);
  });

  it('ok / degraded / skipped 不影响可用性，返回 200', () => {
    expect(httpStatusFor('ok')).toBe(200);
    expect(httpStatusFor('degraded')).toBe(200);
    expect(httpStatusFor('skipped')).toBe(200);
  });
});
