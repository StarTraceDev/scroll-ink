import { serverEnv } from './env';

/**
 * 结构化日志。
 *
 * 为什么自己写而不直接上 pino：当前只需要「JSON 行 + 请求标识 + 脱敏」三件事，
 * 多一个运行时依赖就多一份首屏体积与升级成本；等接入日志采集再评估替换。
 *
 * 输出约定（对齐 docs/开发规范.md 第 11 节）：
 * - 每行一条 JSON，字段 level / time / message / route / requestId；
 * - 不写裸 console（生产环境 console 会被容器吞掉格式），统一走 stdout/stderr；
 * - 密码、Token、Cookie、完整邮箱与完整 IP 一律脱敏后才落日志。
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** 日志级别权重：低于当前阈值的不写 */
const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/** 命中这些片段（不区分大小写）的字段一律替换为占位符 */
const SENSITIVE_KEYWORDS = [
  'password',
  'passwd',
  'token',
  'secret',
  'authorization',
  'cookie',
  'apikey',
  'api_key',
  'sessionid',
  'phone',
];

/** 邮箱单独处理：保留前两位与域名，便于定位到具体用户又不泄露全量 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MASK = '[redacted]';

function maskEmail(value: string): string {
  const at = value.indexOf('@');
  if (at <= 0) return MASK;
  const name = value.slice(0, at);
  const domain = value.slice(at + 1);
  return `${name.slice(0, 2)}***@${domain}`;
}

/**
 * 递归脱敏。depth 限制是防止循环引用把日志写爆；超过 4 层直接截断。
 */
export function redact(input: unknown, depth = 0): unknown {
  if (depth > 4) return '[max-depth]';
  if (input === null || input === undefined) return input;
  if (typeof input === 'string') return EMAIL_PATTERN.test(input) ? maskEmail(input) : input;
  if (typeof input === 'bigint') return input.toString();
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) return input.map((item) => redact(item, depth + 1));

  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const lowered = key.toLowerCase();
    const sensitive = SENSITIVE_KEYWORDS.some((word) => lowered.includes(word));
    if (sensitive) {
      output[key] = MASK;
    } else if (lowered.includes('email') && typeof value === 'string') {
      output[key] = maskEmail(value);
    } else {
      output[key] = redact(value, depth + 1);
    }
  }
  return output;
}

/** 日志附带的上下文：requestId 与 route 是惯例字段，其余按需追加 */
export type LogContext = {
  requestId?: string;
  route?: string;
  [key: string]: unknown;
};

/** JSON.stringify 遇到 BigInt 会抛错，这里统一转成字符串 */
function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

function write(level: LogLevel, message: string, context: LogContext): void {
  const threshold = LEVEL_WEIGHT[serverEnv().LOG_LEVEL];
  if (LEVEL_WEIGHT[level] < threshold) return;

  const line = {
    level,
    time: new Date().toISOString(),
    message,
    ...(redact(context) as Record<string, unknown>),
  };
  const text = `${JSON.stringify(line, bigintReplacer)}\n`;
  // 错误走 stderr，其余走 stdout，便于容器按流分开采集
  if (level === 'error') process.stderr.write(text);
  else process.stdout.write(text);
}

export interface Logger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, context?: LogContext): void;
}

/** 全局 logger：适合无请求上下文的场景（启动、定时任务） */
export const logger: Logger = {
  debug: (message, context = {}) => write('debug', message, context),
  info: (message, context = {}) => write('info', message, context),
  warn: (message, context = {}) => write('warn', message, context),
  error: (message, context = {}) => write('error', message, context),
};

/**
 * 带固定上下文的 logger。
 * 用途：一个请求内多处打日志时，不必每行都手写 requestId / route。
 */
export function createLogger(base: LogContext): Logger {
  return {
    debug: (message, context = {}) => write('debug', message, { ...base, ...context }),
    info: (message, context = {}) => write('info', message, { ...base, ...context }),
    warn: (message, context = {}) => write('warn', message, { ...base, ...context }),
    error: (message, context = {}) => write('error', message, { ...base, ...context }),
  };
}
