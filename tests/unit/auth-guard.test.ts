import { describe, expect, it } from 'vitest';
import {
  ADMIN_HOME,
  buildLoginRedirect,
  decideRouteAccess,
  isLoginPath,
  isProtectedApiPath,
  isProtectedPath,
  sanitizeNextPath,
} from '@/server/auth/guard';

/**
 * 路由守卫判定测试。
 *
 * 这是「未登录访问后台被重定向」与「已登录访问登录页被送回后台」两条规则的可测内核，
 * 同时把开放重定向（//evil.com 这类）的边界单独测一遍。
 */
describe('受保护路径识别', () => {
  it('页面：/admin 及其子路径受保护', () => {
    expect(isProtectedPath('/admin')).toBe(true);
    expect(isProtectedPath('/admin/posts')).toBe(true);
    expect(isProtectedPath('/admin/posts/123')).toBe(true);
    expect(isProtectedPath('/administrator')).toBe(false);
    expect(isProtectedPath('/')).toBe(false);
    expect(isProtectedPath('/posts')).toBe(false);
  });

  it('接口：/api/admin 及其子路径受保护', () => {
    expect(isProtectedApiPath('/api/admin')).toBe(true);
    expect(isProtectedApiPath('/api/admin/users')).toBe(true);
    expect(isProtectedApiPath('/api/auth/login')).toBe(false);
    expect(isProtectedApiPath('/api/health')).toBe(false);
  });

  it('登录页识别', () => {
    expect(isLoginPath('/login')).toBe(true);
    expect(isLoginPath('/login/reset')).toBe(true);
    expect(isLoginPath('/loginx')).toBe(false);
  });
});

describe('decideRouteAccess', () => {
  it('未登录访问后台页面 → 重定向到登录页并带回跳地址', () => {
    const decision = decideRouteAccess({ pathname: '/admin/posts', authenticated: false });
    expect(decision).toEqual({
      action: 'redirect',
      location: `/login?next=${encodeURIComponent('/admin/posts')}`,
    });
  });

  it('回跳地址包含查询串（筛选条件不丢失）', () => {
    const decision = decideRouteAccess({
      pathname: '/admin/posts',
      search: '?page=2&status=draft',
      authenticated: false,
    });
    expect(decision.action).toBe('redirect');
    if (decision.action === 'redirect') {
      const url = new URL(decision.location, 'http://localhost');
      expect(url.searchParams.get('next')).toBe('/admin/posts?page=2&status=draft');
    }
  });

  it('未登录访问受保护接口 → 返回 401 而不是重定向', () => {
    expect(decideRouteAccess({ pathname: '/api/admin/users', authenticated: false })).toEqual({
      action: 'unauthorized',
    });
  });

  it('已登录访问登录页 → 跳回后台首页', () => {
    expect(decideRouteAccess({ pathname: '/login', authenticated: true })).toEqual({
      action: 'redirect',
      location: ADMIN_HOME,
    });
  });

  it('已登录访问后台 → 放行', () => {
    expect(decideRouteAccess({ pathname: '/admin', authenticated: true })).toEqual({
      action: 'allow',
    });
    expect(decideRouteAccess({ pathname: '/admin/posts', authenticated: true })).toEqual({
      action: 'allow',
    });
  });

  it('未登录访问公开页面 → 放行', () => {
    expect(decideRouteAccess({ pathname: '/', authenticated: false })).toEqual({ action: 'allow' });
    expect(decideRouteAccess({ pathname: '/about', authenticated: false })).toEqual({
      action: 'allow',
    });
  });
});

describe('sanitizeNextPath（防开放重定向）', () => {
  it('站内路径原样保留（含查询串）', () => {
    expect(sanitizeNextPath('/admin/posts')).toBe('/admin/posts');
    expect(sanitizeNextPath('/admin/posts?page=2')).toBe('/admin/posts?page=2');
  });

  it('空值回落到后台首页', () => {
    expect(sanitizeNextPath(null)).toBe(ADMIN_HOME);
    expect(sanitizeNextPath(undefined)).toBe(ADMIN_HOME);
    expect(sanitizeNextPath('')).toBe(ADMIN_HOME);
  });

  it('外部地址与协议相对地址一律拒绝', () => {
    expect(sanitizeNextPath('https://evil.example.com')).toBe(ADMIN_HOME);
    expect(sanitizeNextPath('//evil.example.com')).toBe(ADMIN_HOME);
    expect(sanitizeNextPath('/\\evil.example.com')).toBe(ADMIN_HOME);
    expect(sanitizeNextPath('javascript:alert(1)')).toBe(ADMIN_HOME);
  });

  it('回跳指向登录页时避免死循环', () => {
    expect(sanitizeNextPath('/login')).toBe(ADMIN_HOME);
    expect(sanitizeNextPath('/login?next=/admin')).toBe(ADMIN_HOME);
  });
});

describe('buildLoginRedirect', () => {
  it('默认构造后台首页的回跳', () => {
    expect(buildLoginRedirect('/admin')).toBe(`/login?next=${encodeURIComponent('/admin')}`);
  });
});