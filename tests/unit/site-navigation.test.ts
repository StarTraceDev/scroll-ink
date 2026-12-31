import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { siteConfig } from '@/config/site.config';
import {
  ADMIN_HOME_HREF,
  LOGIN_HREF,
  WRITE_POST_HREF,
  accountLinks,
} from '@/lib/account-nav';

/**
 * 导航可达性回归。
 *
 * 背景：首页曾经刻意不套站点外壳，站内没有任何入口；修好入口之后，
 * 「导航写了一个不存在的地址」就变成最容易复发的缺陷 —— 类型检查看不出来，
 * 只有点进去才发现是 404。这里直接对着 App Router 的文件结构断言每个导航项都有页面，
 * 以后再改导航配置，缺页面会先在单测里失败。
 */

const APP_DIR = fileURLToPath(new URL('../../src/app/', import.meta.url));

/** 把站内地址映射到可能的 page 文件位置（站内页面多放在 (site) 路由组，首页在外层） */
function pageCandidates(href: string): string[] {
  const segments = href.split('/').filter(Boolean).join('/');
  const leaf = segments ? `${segments}/page.tsx` : 'page.tsx';
  return [`${APP_DIR}(site)/${leaf}`, `${APP_DIR}${leaf}`];
}

function hasPage(href: string): boolean {
  return pageCandidates(href).some((file) => existsSync(file));
}

describe('站点导航', () => {
  it('页头每一个导航项都能落到真实页面', () => {
    for (const item of siteConfig.nav) {
      expect(hasPage(item.href), `${item.href}（${item.label}）没有对应页面`).toBe(true);
    }
  });

  it('页脚「浏览」入口也能落到真实页面', () => {
    for (const item of siteConfig.browse) {
      expect(hasPage(item.href), `${item.href}（${item.label}）没有对应页面`).toBe(true);
    }
  });

  it('导航覆盖「首页 / 文章 / 归档 / 搜索 / 关于」五项', () => {
    expect(siteConfig.nav.map((item) => item.href)).toEqual([
      '/',
      '/posts',
      '/archives',
      '/search',
      '/about',
    ]);
  });
});

describe('身份入口', () => {
  it('未登录只给登录入口，登录后回到后台', () => {
    const links = accountLinks(false);

    expect(links).toHaveLength(1);
    expect(links[0]?.kind).toBe('login');
    expect(links[0]?.label).toBe('登录');
    expect(links[0]?.href).toBe(LOGIN_HREF);
    // next 必须可解码回后台首页，否则登录成功后会落到登录页自己身上
    const next = new URL(LOGIN_HREF, 'http://localhost').searchParams.get('next');
    expect(next).toBe(ADMIN_HOME_HREF);
  });

  it('已登录给「写文章」与「后台」两个入口，写文章在前', () => {
    const links = accountLinks(true);

    expect(links.map((link) => link.kind)).toEqual(['write', 'admin']);
    expect(links[0]?.href).toBe(WRITE_POST_HREF);
    expect(links[1]?.href).toBe(ADMIN_HOME_HREF);
  });

  it('写文章直达新建页，后台概览与绘图页都存在', () => {
    expect(WRITE_POST_HREF).toBe('/admin/posts/new');
    expect(hasPage(ADMIN_HOME_HREF)).toBe(true);
    expect(hasPage('/admin/drawings')).toBe(true);
  });
});
