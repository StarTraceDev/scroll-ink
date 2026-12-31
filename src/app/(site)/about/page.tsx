import type { Metadata } from 'next';
import Link from 'next/link';
import { siteConfig } from '@/config/site.config';
import { absoluteUrl } from '@/lib/utils';

/**
 * 关于页（`/about`）。
 *
 * 为什么必须存在：主导航里有「关于」，页脚也有一份，链接指向的页面不存在时
 * 访客点到的就是 404 —— 导航里出现死链比没有入口更糟。
 *
 * 内容口径：只写站内真实存在的事实（站点定位、作者署名、协议、技术栈），
 * 不编造联系方式、订阅渠道与统计数字。
 */
export const metadata: Metadata = {
  title: '关于',
  description: `${siteConfig.name}是什么、写给谁看，以及这个站用什么搭起来。`,
  alternates: { canonical: absoluteUrl('/about') },
};

const STACK: { label: string; value: string }[] = [
  { label: '框架', value: 'Next.js App Router + React Server Components' },
  { label: '样式', value: 'Tailwind CSS 4，语义色 token 换肤' },
  { label: '内容', value: 'PostgreSQL + Prisma，Markdown 正文与全文检索' },
  { label: '插画', value: 'Three.js 手写 shader + GSAP ScrollTrigger' },
  { label: '绘图', value: 'Excalidraw 后台创作，前台只读静态 SVG' },
];

export default function AboutPage() {
  return (
    <section className="mx-auto w-full max-w-content py-16">
      <header className="border-b border-hairline pb-6">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">ABOUT</p>
        <h1 className="mt-3 font-serif text-h1 text-ink-strong">关于</h1>
        <p className="mt-2 text-meta text-ink-muted">
          {siteConfig.name} · {siteConfig.nameEn}
        </p>
      </header>

      <div className="mt-10 flex flex-col gap-10">
        <div>
          <h2 className="font-serif text-h3 text-ink-strong">这个站</h2>
          <p className="mt-3 text-body text-ink">
            {siteConfig.description}
            这里不追热点、不做资讯搬运，只把一件事讲到能自己动手为止：
            问题是什么、我试过哪些路、最后留下的是什么。
          </p>
        </div>

        <div>
          <h2 className="font-serif text-h3 text-ink-strong">写什么</h2>
          <p className="mt-3 text-body text-ink">
            主要是前端工程：构建、渲染、性能与可维护性；也会写一点工程随笔与阅读笔记。
            每篇都尽量带上可复现的步骤与结论，而不是只给一段漂亮代码。
          </p>
          <p className="mt-3 text-body text-ink-muted">
            想按主题翻可以直接去
            <Link
              href="/categories"
              className="mx-1 text-accent underline underline-offset-4 hover:text-accent-hover"
            >
              分类
            </Link>
            或
            <Link
              href="/tags"
              className="mx-1 text-accent underline underline-offset-4 hover:text-accent-hover"
            >
              标签
            </Link>
            ；找具体关键词用
            <Link
              href="/search"
              className="mx-1 text-accent underline underline-offset-4 hover:text-accent-hover"
            >
              搜索
            </Link>
            。
          </p>
        </div>

        <div>
          <h2 className="font-serif text-h3 text-ink-strong">谁在写</h2>
          <p className="mt-3 text-body text-ink">
            署名 {siteConfig.author}，一个写前端也写字的工程师。
          </p>
        </div>

        <div>
          <h2 className="font-serif text-h3 text-ink-strong">用什么搭的</h2>
          <dl className="mt-4 divide-y divide-hairline border-y border-hairline">
            {STACK.map((item) => (
              <div key={item.label} className="flex flex-wrap gap-x-6 gap-y-1 py-3">
                <dt className="w-16 shrink-0 text-meta text-ink-faint">{item.label}</dt>
                <dd className="text-meta text-ink">{item.value}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <h2 className="font-serif text-h3 text-ink-strong">版权</h2>
          <p className="mt-3 text-body text-ink-muted">
            站内文字采用 CC BY-NC-SA 4.0 协议，转载请注明出处并保持相同方式共享，不得用于商业用途。
          </p>
        </div>

        <div className="flex flex-wrap gap-3 border-t border-hairline pt-8">
          <Link
            href="/posts"
            className="motion-fast inline-flex min-h-11 items-center rounded-pill border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent"
          >
            去读文章 →
          </Link>
          <Link
            href="/archives"
            className="motion-fast inline-flex min-h-11 items-center rounded-pill border border-hairline px-5 text-meta text-ink hover:border-accent hover:text-accent"
          >
            按时间翻 →
          </Link>
        </div>
      </div>
    </section>
  );
}
