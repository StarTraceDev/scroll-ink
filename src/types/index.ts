/**
 * 跨模块共享的公共类型。
 * 约定：只在「两个以上模块都要用」时才放这里，单一模块的私有类型留在该模块内。
 */

/**
 * 通用操作结果：Server Action 统一返回此结构，避免各处自造 shape。
 * 用单一对象而非联合类型，是为了让调用方不必写类型收窄就能读取 message。
 */
export type ActionResult<T = undefined> = {
  /** 是否成功 */
  ok: boolean;
  /** 失败时的用户可读原因 */
  message?: string;
  /** 失败时的机器可读错误码，便于前端分支处理 */
  code?: string;
  /** 成功时的返回数据 */
  data?: T;
};

/**
 * 健康检查单项状态。
 * skipped 表示「该依赖尚未接入」（如数据库），属于预期状态，不等于故障。
 */
export type HealthStatus = 'ok' | 'degraded' | 'down' | 'skipped';

