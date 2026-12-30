/**
 * 站点级静态配置。
 *
 * 约定：
 * - 这里只放「构建期确定、运行时不变」的信息；可变配置（开关、导航项）后续接入后台 settings 表；
 * - 站点名、作者、描述等文案先按设计文档 baseline 占位，内容模块接入后由后台覆盖。
 */
export const siteConfig = {
  /** 中文站名，用于 <title> 与页头 */
  name: '未名集',
  /** 英文站名，用于版式装饰与 RSS 标题 */
  nameEn: 'SCROLL INK',
  /** 一句话定位，用于首页副标题与 meta description */
  description: '把复杂的前端工程，写成能读懂的文字。',
  /** 作者署名 */
  author: '周牧',
  /** 站点语言，影响 <html lang> 与 RSS */
  locale: 'zh-CN',
  /** 服务标识与版本，健康检查接口读取；发版时同步升 version */
  service: { name: 'scroll-ink', version: '0.1.0' },
  /** 主导航：只放四个入口，超过五个在 768px 宽度下会挤掉主题切换按钮 */
  nav: [
    { href: '/', label: '首页' },
    { href: '/posts', label: '文章' },
    { href: '/archives', label: '归档' },
    { href: '/search', label: '搜索' },
    { href: '/about', label: '关于' },
  ],
  /** 页脚「浏览」导航：分类与标签总览放在这里，不进页头（页头容纳不下） */
  browse: [
    { href: '/categories', label: '分类' },
    { href: '/tags', label: '标签' },
    { href: '/search', label: '搜索' },
  ],
} as const;

export type SiteConfig = typeof siteConfig;
