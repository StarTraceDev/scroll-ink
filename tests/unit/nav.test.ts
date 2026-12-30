import { describe, expect, it } from 'vitest';
import { isActivePath } from '@/lib/nav';

describe('isActivePath', () => {
  it('根路径只在首页命中', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/posts', '/')).toBe(false);
    expect(isActivePath('/posts/hello', '/')).toBe(false);
  });

  it('子路径命中父级导航项', () => {
    expect(isActivePath('/posts', '/posts')).toBe(true);
    expect(isActivePath('/posts/hello', '/posts')).toBe(true);
    expect(isActivePath('/posts/hello/edit', '/posts')).toBe(true);
  });

  it('前缀相同的兄弟路由不互相命中', () => {
    // 这是最容易写错的一处：startsWith 不加分隔符会把 /posts-archive 判成 /posts
    expect(isActivePath('/posts-archive', '/posts')).toBe(false);
    expect(isActivePath('/archives', '/archives')).toBe(true);
  });

  it('忽略结尾多余斜杠', () => {
    expect(isActivePath('/posts/', '/posts')).toBe(true);
    expect(isActivePath('/posts', '/posts/')).toBe(true);
  });

  it('空路径视为首页', () => {
    expect(isActivePath('', '/')).toBe(true);
  });
});