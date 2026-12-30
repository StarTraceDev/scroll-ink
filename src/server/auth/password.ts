import { hash, verify } from '@node-rs/argon2';

/**
 * 密码哈希。
 *
 * 算法固定 argon2id（@node-rs/argon2 的 hash() 默认即为 argon2id，不要改成 argon2i/d）。
 * 参数取 OWASP 2024 推荐值，见 docs/09-安全与性能保障.md §6：
 * - memoryCost 19456 KiB（19MiB）：抬高单次计算的内存成本，直接压制 GPU/ASIC 并行破解
 * - timeCost 2：单次约 30~60ms，登录场景可接受，批量撞库成本被放大
 * - parallelism 1：服务端单核跑满即可，避免并发登录时把 CPU 抢空
 *
 * 为什么不改参数值：改小等于降低安全性，改大需要同步调整服务器内存预算与登录超时，
 * 属于需要压测才能拍板的事，不在本模块范围内擅自改动。
 */
export const ARGON2_OPTIONS = {
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

/** 生成密码哈希。返回值形如 `$argon2id$v=19$m=19456,t=2,p=1$...`，长度约 97 字符 */
export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, ARGON2_OPTIONS);
}

/**
 * 校验密码。
 *
 * 任何异常都返回 false 而不是抛出：哈希串损坏、库加载失败都应当表现为「密码不对」，
 * 不能让调用方拿到可区分的错误（那等于告诉攻击者账号状态）。
 */
export async function verifyPassword(passwordHash: string, plain: string): Promise<boolean> {
  try {
    return await verify(passwordHash, plain, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

/** 判断一个字符串是否是 argon2id 哈希（seed 校验、密码迁移时用） */
export function isArgon2idHash(value: string): boolean {
  return value.startsWith('$argon2id$');
}