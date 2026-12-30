import { Button } from '@/components/ui/Button';
import { Tag } from '@/components/ui/Tag';
import { siteConfig } from '@/config/site.config';

/** 表面色板：顺序即视觉层级，由「页面底」到「下沉块」 */
const SURFACES = [
  { token: 'canvas', className: 'bg-canvas', note: '页面底 / 宣纸' },
  { token: 'raised', className: 'bg-raised', note: '卡片 / 浮层' },
  { token: 'sunken', className: 'bg-sunken', note: '代码块 / 输入框' },
] as const;

/** 文字色板：从标题到装饰共五档，末两档标注了使用禁区 */
const INKS = [
  { token: 'ink-strong', className: 'text-ink-strong', note: '标题', ratio: '16.4:1' },
  { token: 'ink', className: 'text-ink', note: '正文', ratio: '13.1:1' },
  { token: 'ink-muted', className: 'text-ink-muted', note: '次要信息', ratio: '6.1:1' },
  { token: 'ink-faint', className: 'text-ink-faint', note: '仅装饰', ratio: '3.5:1' },
] as const;

/** 语义色板 */
const ACCENTS = [
  { token: 'accent', className: 'bg-accent', note: '朱砂 / 链接 / 焦点' },
  { token: 'accent-hover', className: 'bg-accent-hover', note: '悬停加深' },
  { token: 'danger', className: 'bg-danger', note: '错误' },
  { token: 'success', className: 'bg-success', note: '成功' },
] as const;

/** 字号阶梯：每一档都写清用途，避免后续随手挑一个「看起来差不多大」的 */
const TYPE_SCALE = [
  { token: 'display', className: 'font-serif text-display', sample: '墨分五色', note: '首屏主标题' },
  { token: 'h1', className: 'font-serif text-h1', sample: '一棵会生长的树', note: '页面标题' },
  { token: 'h2', className: 'font-serif text-h2', sample: '宣纸与墨', note: '章节标题' },
  { token: 'h3', className: 'font-serif text-h3', sample: '笔锋提按', note: '小节标题' },
  { token: 'h4', className: 'text-h4 font-semibold', sample: '卡片标题', note: '卡片 / 列表标题' },
  { token: 'lead', className: 'text-lead', sample: '导语用这一档，比正文略大，行高放宽。', note: '导语' },
  { token: 'body', className: 'text-body', sample: '正文用这一档，中文行高 1.8，行长控制在 42 字内。', note: '正文' },
  { token: 'meta', className: 'text-meta', sample: '次要信息：日期、作者、阅读量。', note: '次要信息' },
  { token: 'caption', className: 'text-caption', sample: '注释与标注，最小不低于 12px。', note: '注释' },
] as const;

/**
 * 设计语言样张页（占位首页）。
 *
 * 定位说明：这不是业务页面，而是「样式标本」—— 把全站会用到的基础元素各摆一份，
 * 后续写文章页、列表页时直接照着套，不必再重新定样式。
 * 真正的主视觉（Three.js 水墨生长）将在「首页视觉」模块替换本页首屏。
 */
export default function HomePage() {
  return (
    <div className="flex flex-col gap-[var(--section-gap)] py-12 sm:py-16">
      <section className="flex flex-col gap-5">
        <p className="font-mono text-caption tracking-[0.22em] text-ink-faint">
          {siteConfig.nameEn} · DESIGN SYSTEM v{siteConfig.service.version}
        </p>
        <h1 className="max-w-content font-serif text-display text-ink-strong">设计语言样张</h1>
        <p className="max-w-content text-lead text-ink-muted">
          {siteConfig.description}
          本页把色板、字号、正文排版与基础组件各摆一份，作为后续页面的取样式。
        </p>
        <p className="max-w-content text-meta text-ink-muted">
          主题切换在右上角：支持亮色、暗色与跟随系统三态，切换时以按钮为圆心向外扩散换色，
          不支持 View Transitions 的浏览器降级为整页颜色渐变。
        </p>
      </section>

      <section aria-labelledby="palette-title" className="flex flex-col gap-5">
        <SectionTitle id="palette-title" index="01" title="色板" />
        <p className="max-w-content text-meta text-ink-muted">
          亮色以宣纸为底、墨色为字，暗色重新调过中性色阶而不是简单反相：
          底色抬到 #161513 避开纯黑，文字降到 #DED8CC 避开纯白，朱砂提亮到 #E07A62 以免糊成暗红。
          括号内为实测对比度，正文与次要信息均高于 WCAG AA 的 4.5:1。
        </p>

        <div className="grid gap-3 sm:grid-cols-3">
          {SURFACES.map((item) => (
            <div key={item.token} className="flex flex-col gap-2">
              <div
                className={`h-16 rounded-card border border-hairline ${item.className}`}
                aria-hidden="true"
              />
              <p className="font-mono text-caption text-ink">bg-{item.token}</p>
              <p className="text-caption text-ink-muted">{item.note}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2 rounded-card border border-hairline bg-raised p-4">
            <p className="text-caption tracking-[0.16em] text-ink-faint">文字</p>
            {INKS.map((item) => (
              <p key={item.token} className="flex flex-wrap items-baseline gap-2">
                <span className={`text-body ${item.className}`}>{item.note}</span>
                <span className="font-mono text-caption text-ink-muted">
                  {item.token} · {item.ratio}
                </span>
              </p>
            ))}
          </div>
          <div className="flex flex-col gap-3 rounded-card border border-hairline bg-raised p-4">
            <p className="text-caption tracking-[0.16em] text-ink-faint">语义色</p>
            {ACCENTS.map((item) => (
              <div key={item.token} className="flex items-center gap-3">
                <span
                  className={`h-6 w-10 shrink-0 rounded-sm ${item.className}`}
                  aria-hidden="true"
                />
                <span className="font-mono text-caption text-ink">{item.token}</span>
                <span className="text-caption text-ink-muted">{item.note}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section aria-labelledby="type-title" className="flex flex-col gap-5">
        <SectionTitle id="type-title" index="02" title="字号阶梯" />
        <div className="flex flex-col divide-y divide-hairline border-y border-hairline">
          {TYPE_SCALE.map((item) => (
            <div key={item.token} className="flex flex-col gap-1 py-4 sm:flex-row sm:items-baseline sm:gap-6">
              <span className="w-24 shrink-0 font-mono text-caption text-ink-faint">
                text-{item.token}
              </span>
              <span className={`${item.className} text-ink-strong`}>{item.sample}</span>
              <span className="text-caption text-ink-muted sm:ml-auto">{item.note}</span>
            </div>
          ))}
        </div>
        <p className="max-w-content text-meta text-ink-muted">
          标题用衬线（题跋感），正文用无衬线（长读不累），两者都不加载 Web Font。
          字号全部用 clamp 流体化，移动端不挤压、大屏不失控。
        </p>
      </section>

      <section aria-labelledby="prose-title" className="flex flex-col gap-5">
        <SectionTitle id="prose-title" index="03" title="正文排版" />
        <div className="prose-ink max-w-content">
          <p>
            中文长文的可读性主要取决于三件事：行高、行长、段间距。本项目正文行高
            <strong> 1.8</strong>，版心 <code>--container-content: 42rem</code>，
            折合约 42 个汉字一行；段落不缩进、段间距 1em，与网页阅读习惯一致。
          </p>
          <p>
            行内可以混排 <em>强调</em>、<a href="#main">链接</a>、
            <code>const ink = &apos;#141310&apos;</code> 这样的代码，以及
            <abbr title="Web Content Accessibility Guidelines">WCAG</abbr> 缩写。
            链接色取朱砂，在纸底上对比度 6.5:1，不用颜色之外的额外装饰也能分辨。
          </p>
          <ul>
            <li>无序列表用于并列条件，不用来排版</li>
            <li>每项之间留 0.4em，密集但不粘连</li>
            <li>嵌套层级不超过两层，再深就该换表格</li>
          </ul>
          <ol>
            <li>先定 token，再写组件</li>
            <li>先用语义层，再考虑扩展原始层</li>
            <li>能用一行说明白的注释，不写三行</li>
          </ol>
          <blockquote>
            留白不是「没画满」，而是构图的一部分。页面也一样：
            留白决定了读者的视线在哪里停。
          </blockquote>
          <pre>
            <code>{`/* 主题切换只需要改 <html> 的 class，颜色全部来自 CSS 变量 */
document.documentElement.classList.toggle('dark', isDark);`}</code>
          </pre>
          <p>
            超长链接与长英文单词不应撑破版心，例如
            <a href="https://example.com">
              https://example.com/a/very/long/path/that/should/wrap/instead/of/overflowing/the/container
            </a>
            —— 这段文字在 390px 宽度下也不会产生横向滚动。
          </p>
          <table>
            <thead>
              <tr>
                <th scope="col">场景</th>
                <th scope="col">取值</th>
                <th scope="col">理由</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>正文行高</td>
                <td>1.8</td>
                <td>中文笔画密，行距过小会糊成一片</td>
              </tr>
              <tr>
                <td>正文行长</td>
                <td>42rem</td>
                <td>约 42 字，接近印刷最佳行长</td>
              </tr>
            </tbody>
          </table>
          <hr />
          <p className="text-meta text-ink-muted">
            以上元素由 <code>.prose-ink</code> 统一提供样式，接入 Markdown 渲染时直接套用即可。
          </p>
        </div>
      </section>

      <section aria-labelledby="component-title" className="flex flex-col gap-5">
        <SectionTitle id="component-title" index="04" title="组件" />
        <div className="flex flex-col gap-6 rounded-card border border-hairline bg-raised p-5">
          <div className="flex flex-col gap-3">
            <p className="text-caption tracking-[0.16em] text-ink-faint">按钮</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button>主要操作</Button>
              <Button variant="secondary">次要操作</Button>
              <Button variant="ghost">轻量操作</Button>
              <Button disabled>禁用态</Button>
            </div>
            <p className="text-caption text-ink-muted">
              最小高度 44px，键盘聚焦时由全局 :focus-visible 提供朱砂色焦点环。
            </p>
          </div>

          <div className="flex flex-col gap-3 border-t border-hairline pt-5">
            <p className="text-caption tracking-[0.16em] text-ink-faint">标签</p>
            <div className="flex flex-wrap items-center gap-2">
              <Tag>工程实践</Tag>
              <Tag>性能优化</Tag>
              <Tag tone="accent">精选</Tag>
              <Tag>设计系统</Tag>
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-hairline pt-5">
            <p className="text-caption tracking-[0.16em] text-ink-faint">卡片</p>
            <div className="flex flex-col gap-2 rounded-card border border-hairline bg-canvas p-4 shadow-card">
              <p className="text-h4 font-semibold text-ink-strong">列表卡片</p>
              <p className="text-meta text-ink-muted">
                raised 底 + hairline 描边 + 极浅投影；暗色下投影减弱，靠描边分层。
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** 章节标题：编号用装饰性小字，标题本身仍是语义 h2 */
function SectionTitle({ id, index, title }: { id: string; index: string; title: string }) {
  return (
    <div className="flex items-baseline gap-3">
      <span className="font-mono text-caption text-ink-faint" aria-hidden="true">
        {index}
      </span>
      <h2 id={id} className="font-serif text-h2 text-ink-strong">
        {title}
      </h2>
    </div>
  );
}