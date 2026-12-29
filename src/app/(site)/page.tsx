import { siteConfig } from '@/config/site.config';

/** 骨架阶段的功能清单，用于确认路由与模块边界，接入真实内容后删除 */
const roadmap = [
  { name: '设计语言与基础组件', state: '进行中' },
  { name: '首页水墨生长主视觉', state: '待开发' },
  { name: '文章库与 Markdown 渲染', state: '待开发' },
  { name: '分类 / 标签 / 归档', state: '待开发' },
  { name: '搜索与站内索引', state: '待开发' },
  { name: '后台管理与鉴权', state: '待开发' },
];

/**
 * 占位首页。
 *
 * 当前只验证版式骨架、主题切换与字体栈是否可用；
 * 真正的主视觉（Three.js 水墨生长）由「首页视觉」模块在此文件替换，
 * 因此这里不写任何一次性的临时样式，避免后续返工。
 */
export default function HomePage() {
  return (
    <div className="flex flex-col gap-14 py-16 sm:py-24">
      <section className="flex flex-col gap-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-muted">
          {siteConfig.nameEn} · SKELETON v{siteConfig.service.version}
        </p>
        <h1 className="max-w-3xl font-serif text-display">{siteConfig.name}</h1>
        <p className="max-w-content text-lead text-ink-muted">{siteConfig.description}</p>
        <p className="text-meta text-ink-muted">
          工程骨架已就绪：Next.js 15 App Router + TypeScript 严格模式 + Tailwind CSS 4，
          明暗主题切换已带过渡动画。正文内容将在后续模块接入。
        </p>
      </section>

      <section aria-labelledby="roadmap-title" className="flex flex-col gap-4">
        <h2 id="roadmap-title" className="font-serif text-h3">
          开发路线
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {roadmap.map((item) => (
            <li
              key={item.name}
              className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] border border-hairline bg-canvas-subtle/50 px-4 py-3"
            >
              <span className="text-sm">{item.name}</span>
              <span className="shrink-0 font-mono text-caption text-ink-muted">{item.state}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
