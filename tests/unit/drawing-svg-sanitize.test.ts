import { describe, expect, it } from 'vitest';
import { isUsableSvg, sanitizeSvg } from '@/server/drawing/svg-sanitize';

/**
 * SVG 清洗白名单的单测。
 *
 * 覆盖四类风险面（与 docs/06 §5 的安全要求对应）：
 * 1. 可执行内容：`<script>`、`on*` 事件属性、`javascript:` 协议；
 * 2. 可嵌入内容：`<foreignObject>` 里的 HTML、外链 `<image href>`；
 * 3. 可外联内容：`style` 里的 `url(http://...)`（泄露访问者 IP / 追踪像素）；
 * 4. 正常内容不能被误伤：viewBox 大小写、transform、渐变引用、data URI 图片。
 */

describe('sanitizeSvg', () => {
  it('剥掉 script 及其内容', () => {
    const result = sanitizeSvg('<svg><script>alert(1)</script><rect x="1" y="1" width="2" height="2"/></svg>');
    expect(result).not.toContain('script');
    expect(result).not.toContain('alert');
    expect(result).toContain('<rect');
  });

  it('剥掉所有 on* 事件属性', () => {
    const result = sanitizeSvg('<svg onload="alert(1)"><rect onclick="alert(2)" width="4"/></svg>');
    expect(result).not.toContain('onload');
    expect(result).not.toContain('onclick');
    expect(result).toContain('width="4"');
  });

  it('剥掉 foreignObject 与其中的 HTML', () => {
    const result = sanitizeSvg(
      '<svg><foreignObject><div><img src="x" onerror="alert(1)"></div></foreignObject><g/></svg>',
    );
    expect(result.toLowerCase()).not.toContain('foreignobject');
    expect(result).not.toContain('<div');
    expect(result).not.toContain('onerror');
    expect(result).toContain('<g/>');
  });

  it('丢弃外链 href，保留站内引用与 base64 图片', () => {
    const external = sanitizeSvg('<svg><image href="https://evil.example/track.png"/></svg>');
    expect(external).not.toContain('evil.example');

    const anchor = sanitizeSvg('<svg><rect fill="url(#grad)"/></svg>');
    expect(anchor).toContain('url(#grad)');

    const dataUri = sanitizeSvg('<svg><image href="data:image/png;base64,iVBORw0KGgo="/></svg>');
    expect(dataUri).toContain('data:image/png;base64');
  });

  it('丢弃 javascript: 协议', () => {
    const result = sanitizeSvg('<svg><a href="javascript:alert(1)"><text>点我</text></a></svg>');
    expect(result.toLowerCase()).not.toContain('javascript:');
    // <a> 不在白名单，连同内容整块丢弃，避免留下可点区域
    expect(result).not.toContain('<a');
  });

  it('清洗 style 里的外链 url，只保留站内引用', () => {
    const result = sanitizeSvg('<svg><rect style="fill:url(https://evil.example/x.png);stroke:#000"/></svg>');
    expect(result).not.toContain('evil.example');
    expect(result).toContain('stroke:#000');
  });

  it('保留正常图形属性，含 viewBox 大小写与 transform', () => {
    const result = sanitizeSvg(
      '<svg viewBox="0 0 100 50" preserveAspectRatio="xMidYMid meet"><g transform="translate(2,3)"><path d="M0 0L10 10"/></g></svg>',
    );
    expect(result).toContain('viewBox="0 0 100 50"');
    expect(result).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(result).toContain('transform="translate(2,3)"');
    expect(result).toContain('d="M0 0L10 10"');
    // 根元素自动补命名空间
    expect(result).toContain('xmlns="http://www.w3.org/2000/svg"');
  });

  it('保留渐变定义与引用', () => {
    const result = sanitizeSvg(
      '<svg><defs><linearGradient id="grad" x1="0" x2="1"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect fill="url(#grad)"/></svg>',
    );
    expect(result).toContain('<linearGradient id="grad"');
    expect(result).toContain('stop-color="#fff"');
    expect(result).toContain('fill="url(#grad)"');
  });

  it('同名属性只取第一个，避免后者覆盖成危险值', () => {
    const result = sanitizeSvg('<svg><rect fill="#fff" fill="url(javascript:alert(1))"/></svg>');
    expect(result).toContain('fill="#fff"');
    expect(result).not.toContain('javascript:');
  });

  it('没有 svg 根时返回空串', () => {
    expect(sanitizeSvg('<div>不是 svg</div>')).toBe('');
    expect(sanitizeSvg('')).toBe('');
  });

  it('丢弃非白名单元素后，后续内容不应被一起吞掉', () => {
    // 回归用例：早期实现用计数器算深度，<div> 的结束标签不配对会让深度永不归零
    const result = sanitizeSvg('<svg><div><span>x</span></div><circle r="3"/></svg>');
    expect(result).not.toContain('<div');
    expect(result).toContain('<circle r="3"/>');
  });

  it('清洗是幂等的', () => {
    const once = sanitizeSvg('<svg viewBox="0 0 4 4"><rect fill="#000" onclick="x()"/><script>1</script></svg>');
    const twice = sanitizeSvg(once);
    expect(twice).toBe(once);
  });

  it('isUsableSvg 只认真正的 svg 输出', () => {
    expect(isUsableSvg('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).toBe(true);
    expect(isUsableSvg('')).toBe(false);
    expect(isUsableSvg(null)).toBe(false);
    expect(isUsableSvg('<div/>')).toBe(false);
  });
});
