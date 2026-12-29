/**
 * 给任意 Promise 加超时上限。
 *
 * 用途：健康检查、外部依赖探测这类「必须快速返回」的场景。
 * 为什么不用 AbortController：ioredis / pg 的连接超时各有自己的配置，
 * 这里要的是「整体不超过 N 毫秒就下结论」，超时后不再等待原 Promise 的结果。
 */
export class TimeoutError extends Error {
  constructor(public readonly timeoutMs: number) {
    super(`操作超时（${timeoutMs}ms）`);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(task: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(timeoutMs)), timeoutMs);
    task.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
