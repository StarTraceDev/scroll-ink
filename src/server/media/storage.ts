import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Errors } from '@/server/http/errors';

/**
 * 存储层抽象（docs/06 §5.3）。
 *
 * 现在只有一个本地实现：写到 `public/uploads/...`，由 Next 静态服务直接吐出去。
 * 抽象出接口的意义不是「现在就要上云」，而是让业务层只依赖 put/remove/publicUrl 三个动作，
 * 换成 COS / R2 时不必改上传服务里的任何一行逻辑。
 *
 * 安全约束（三条都是硬要求，不能靠调用方自觉）：
 * 1. key 只允许 `[A-Za-z0-9._/-]`，且不允许 `..`、不允许以 `/` 开头 —— 否则就是目录穿越；
 * 2. 落盘前再次用 resolve 校验最终路径仍在根目录下（双保险，防止规范化后的漏网之鱼）；
 * 3. key 由服务端用内容 hash 生成，不接受任何来自客户端的文件名。
 */
export interface Storage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
  /** 对外可访问的 URL（开发环境是站内相对路径，配了 CDN 就是绝对地址） */
  publicUrl(key: string): string;
}

const KEY_PATTERN = /^[A-Za-z0-9._/-]+$/;

/** 校验并归一化存储 key；不合法直接抛错，不尝试「修复」 */
export function assertSafeKey(key: string): string {
  if (!KEY_PATTERN.test(key) || key.includes('..') || key.startsWith('/')) {
    throw Errors.validation([{ path: 'key', message: '存储路径不合法' }]);
  }
  return key;
}

export function createLocalStorage(rootDir = path.join(process.cwd(), 'public')): Storage {
  const baseUrl = process.env.CDN_BASE_URL?.replace(/\/+$/, '') ?? '';

  return {
    async put(key, body) {
      const safeKey = assertSafeKey(key);
      const target = path.resolve(rootDir, safeKey);
      // resolve 之后再做一次前缀校验：即使有平台相关的路径规范化差异也拦得住
      if (!target.startsWith(path.resolve(rootDir) + path.sep)) {
        throw Errors.validation([{ path: 'key', message: '存储路径越界' }]);
      }

      try {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, body);
      } catch {
        // 不把真实路径与 errno 抛给调用方，只记在日志里（由服务层统一记）
        throw Errors.storageFailed();
      }
    },

    async remove(key) {
      const safeKey = assertSafeKey(key);
      const target = path.resolve(rootDir, safeKey);
      if (!target.startsWith(path.resolve(rootDir) + path.sep)) return;
      try {
        await unlink(target);
      } catch {
        // 删除是幂等操作：文件已经不在，视为成功（软删除媒体时可能重复触发）
      }
    },

    publicUrl(key) {
      const safeKey = assertSafeKey(key);
      return baseUrl ? `${baseUrl}/${safeKey}` : `/${safeKey}`;
    },
  };
}

let shared: Storage | null = null;

/** 进程内单例：存储实现无状态，不必每次请求都新建 */
export function storage(): Storage {
  shared ??= createLocalStorage();
  return shared;
}