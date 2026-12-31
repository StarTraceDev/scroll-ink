/**
 * 身份入口（登录 / 写文章 / 后台）的链接表。
 *
 * 为什么抽成纯函数：
 * - 桌面页头与移动端抽屉要渲染同一套入口，两处各写一份三元表达式迟早会走偏；
 * - 「未登录只给登录、已登录给写文章与后台」这条规则可以脱离 React 直接单测，
 *   不必为了验证三个 href 去挂载客户端组件。
 */

export type AccountLinkKind = 'login' | 'write' | 'admin';

export type AccountLink = {
  href: string;
  label: string;
  /** 视觉与语义上的角色：write 是主动作（朱砂底），admin 是次要入口（描边） */
  kind: AccountLinkKind;
};

/** 后台概览：登录后的默认落地点，也是「后台」入口的地址 */
export const ADMIN_HOME_HREF = '/admin';

/** 写文章：直达编辑器新建页，少一层列表页跳转 */
export const WRITE_POST_HREF = '/admin/posts/new';

/**
 * 登录地址带上 next：登录成功后直接落到后台概览。
 * next 的值会进 URL，必须 encodeURIComponent —— 裸斜杠在分享链接、
 * 代理日志与部分客户端的处理里容易被截断，导致回跳失效。
 */
export const LOGIN_HREF = `/login?next=${encodeURIComponent(ADMIN_HOME_HREF)}`;

/**
 * 按登录态给出身份入口。
 * 顺序即渲染顺序：主动作（写文章）在前，次要入口（后台）在后 ——
 * 用户从首页进来最可能想做的是「写一篇」，而不是「看后台看板」。
 */
export function accountLinks(authenticated: boolean): AccountLink[] {
  if (!authenticated) {
    return [{ href: LOGIN_HREF, label: '登录', kind: 'login' }];
  }

  return [
    { href: WRITE_POST_HREF, label: '写文章', kind: 'write' },
    { href: ADMIN_HOME_HREF, label: '后台', kind: 'admin' },
  ];
}
