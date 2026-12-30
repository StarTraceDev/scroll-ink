import { getRedis } from '@/lib/redis';
import { Errors } from '@/server/http/errors';
import { createMemoryStore, redisStore, type RateLimitStore } from '@/server/auth/rate-limit';

/**
 * 上传限流（docs/05 §1.4 限流表：`/api/admin/media/upload` 每用户 30 次/分钟）。
 *
 * 为什么按用户而不是按 IP：
 * - 上传必须先登录，身份比 IP 稳定（移动网络出口 IP 会整片共享，按 IP 限会误伤同办公室的人）；
 * - 图床滥用的动机通常是「某个账号被拿来当免费存储」，锁账号正好对症。
 *
 * 降级策略与登录限流保持一致：Redis 不可用时不阻断上传，只打日志。
 * 理由是不让「缓存挂了」升级成「后台不能用」；风险是这段时间限流失效，
 * 这属于已知取舍，写在模块说明里，不假装它不存在。
 */

export const UPLOAD_WINDOW_SECONDS = 60;
export const UPLOAD_MAX_PER_WINDOW = 30;

export function uploadLimitKey(userId: string): string {
  return `ratelimit:upload:${userId}`;
}

export type UploadLimitVerdict = { allowed: true; remaining: number } | { allowed: false; retryAfter: number };

/** 纯判定：把「计数 + 上限」翻译成放行/拒绝，便于单测覆盖边界 */
export function judgeUploadLimit(count: number, ttl: number, max = UPLOAD_MAX_PER_WINDOW): UploadLimitVerdict {
  if (count <= max) {
    return { allowed: true, remaining: Math.max(0, max - count) };
  }
  return { allowed: false, retryAfter: ttl > 0 ? ttl : UPLOAD_WINDOW_SECONDS };
}

let fallback: RateLimitStore | null = null;

/** 优先 Redis；拿不到客户端时退到进程内计数（单实例开发环境够用） */
function pickStore(): RateLimitStore {
  const useRedis = getRedis() !== null;
  if (useRedis) return redisStore;
  fallback ??= createMemoryStore();
  return fallback;
}

/**
 * 消耗一次上传配额。超限抛 429（带 retryAfter，前端可据此提示等待多久）。
 * 注意：计数在「处理之前」自增 —— 上传失败也占配额，否则可以用畸形文件刷 CPU。
 */
export async function consumeUploadQuota(userId: string): Promise<UploadLimitVerdict> {
  const key = uploadLimitKey(userId);
  const store = pickStore();

  let count: number;
  try {
    count = await store.increment(key, UPLOAD_WINDOW_SECONDS);
  } catch {
    // Redis 中途挂了：放行并让日志记录（此处不打日志，避免与请求日志重复）
    return { allowed: true, remaining: UPLOAD_MAX_PER_WINDOW };
  }

  const ttl = await store.ttl(key).catch(() => UPLOAD_WINDOW_SECONDS);
  const verdict = judgeUploadLimit(count, ttl);
  if (!verdict.allowed) {
    throw Errors.rateLimited('上传过于频繁，请稍后再试', {
      retryAfterSeconds: verdict.retryAfter,
      limit: UPLOAD_MAX_PER_WINDOW,
      windowSeconds: UPLOAD_WINDOW_SECONDS,
    });
  }
  return verdict;
}