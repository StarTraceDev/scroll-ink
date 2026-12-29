import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { ThemeScript } from '@/components/theme/ThemeScript';
import { siteConfig } from '@/config/site.config';
import { publicEnv } from '@/lib/env';

/**
 * 元数据基线。
 * 约定：各页面只覆盖 title / description / openGraph，不从零构造 metadata，
 * 避免漏掉 metadataBase 导致 OG 图变成相对路径。
 */
export const metadata: Metadata = {
  metadataBase: new URL(publicEnv().NEXT_PUBLIC_SITE_URL),
  title: {
    default: `${siteConfig.name} · ${siteConfig.description}`,
    template: `%s · ${siteConfig.name}`,
  },
  description: siteConfig.description,
  applicationName: siteConfig.service.name,
  authors: [{ name: siteConfig.author }],
  openGraph: {
    type: 'website',
    locale: 'zh_CN',
    siteName: siteConfig.name,
    title: siteConfig.name,
    description: siteConfig.description,
  },
  robots: { index: true, follow: true },
};

/** 主题色随系统偏好切换，避免移动端浏览器地址栏与页面底色割裂 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fafaf9' },
    { media: '(prefers-color-scheme: dark)', color: '#121214' },
  ],
};

/**
 * 根布局：只负责 html/body 与主题初始化。
 * suppressHydrationWarning 是必需的：首屏脚本会在 hydration 前改动 html 的 class，
 * 服务端输出与客户端结果不一致属于预期行为。
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang={siteConfig.locale} suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body className="min-h-dvh bg-canvas font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
