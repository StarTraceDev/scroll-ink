import type { NextConfig } from 'next';

/**
 * Next.js 运行配置。
 * 约定：
 * - 不开启 experimental 特性，避免版本升级时被动失效；
 * - 安全响应头统一在部署层（Nginx）与 middleware 下发，见 docs/开发规范.md「数据与安全」。
 */
const nextConfig: NextConfig = {
  /** 关闭 X-Powered-By，减少技术指纹暴露 */
  poweredByHeader: false,
  reactStrictMode: true,
  /** 类型或 lint 有错时直接让构建失败，不允许「带病构建」 */
  typescript: { ignoreBuildErrors: false },
  eslint: { ignoreDuringBuilds: false },
  /**
   * 固定追踪根为仓库目录。
   * 本机家目录下另有 pnpm-lock.yaml，Next 会误判 workspace 根为家目录，
   * 导致 standalone 产物把整个家目录纳入追踪范围。
   */
  outputFileTracingRoot: process.cwd(),
  /**
   * 关掉开发环境指示器。
   * 首页是全屏沉浸式水墨画面，左下角那个圆形图标会破坏构图，验收截图里不允许出现。
   */
  devIndicators: false,
};

export default nextConfig;
