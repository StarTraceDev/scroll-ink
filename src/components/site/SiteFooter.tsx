import { siteConfig } from '@/config/site.config';

/**
 * 前台页脚。
 * 骨架版本只保留版式最小集：版权、协议、构建标识。
 * 后续模块接入站点地图、社交链接、RSS（结构位置已预留）。
 */
export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-hairline/70">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-8 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <p>© 2019–2026 {siteConfig.name} · 内容采用 CC BY-NC-SA 4.0 协议</p>
        <p className="font-mono tracking-[0.12em]">
          {siteConfig.service.name.toUpperCase()} v{siteConfig.service.version}
        </p>
      </div>
    </footer>
  );
}
