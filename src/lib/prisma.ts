import { PrismaClient } from '@prisma/client';
import { serverEnv } from './env';

/**
 * Prisma Client 单例。
 *
 * 为什么挂到 globalThis：Next 开发环境热重载会重新执行模块，
 * 每次 new PrismaClient() 都会新建一个连接池，改几行代码就能把 PostgreSQL 的连接数打满。
 * 挂到全局对象后，热重载复用同一实例；生产环境只跑一份产物，不需要也不应该缓存。
 *
 * 约定：只有 src/server/repositories 可以 import 它，页面与组件不得直接持有 Prisma Client。
 */
const globalForPrisma = globalThis as unknown as { prismaClient?: PrismaClient };

/** 按环境决定日志粒度：debug 时打印 SQL，便于排查慢查询 */
function createPrismaClient(): PrismaClient {
  const env = serverEnv();
  return new PrismaClient({
    log:
      env.LOG_LEVEL === 'debug'
        ? [
            { emit: 'event', level: 'query' },
            { emit: 'stdout', level: 'warn' },
            { emit: 'stdout', level: 'error' },
          ]
        : [
            { emit: 'stdout', level: 'warn' },
            { emit: 'stdout', level: 'error' },
          ],
  });
}

export const prisma: PrismaClient = globalForPrisma.prismaClient ?? createPrismaClient();

if (serverEnv().NODE_ENV !== 'production') {
  globalForPrisma.prismaClient = prisma;
}
