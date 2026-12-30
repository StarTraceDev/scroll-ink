/**
 * SVG 白名单清洗（Excalidraw 绘图的展示产物，docs/06 §5 安全约束的延伸）。
 *
 * 为什么必须做、且必须做在服务端：
 * SVG 是**可以执行脚本的 XML 文档**——`<script>`、`onload=`、`<foreignObject>` 里的 HTML、
 * `xlink:href="javascript:..."` 都能在 `<img>` 之外的嵌入方式下执行。
 * 前台虽然只用 `<img>` 引用（现代浏览器在 img 上下文中不执行脚本），但
 * ① 独立展示页可能在将来改成内联 SVG；② 用户可能直接打开 SVG 地址；③ 分享到第三方时会被内联。
 * 所以「不执行脚本」不能只依赖引用方式，必须在落盘与出图时都把危险内容剥掉。
 *
 * 实现取舍：字符串级扫描 + 白名单重建，而不是用 HTML 解析器（rehype-raw）。
 * 原因：hast / HTML 解析器会把属性名小写化（`viewBox` → `viewbox`）、
 * 丢掉命名空间（`xlink:href`），重建出来的 SVG 在浏览器里直接变形或空白。
 * SVG 的大小写与命名空间是语义的一部分，必须原样保留。
 *
 * 白名单是最小必要集：只放 Excalidraw 实际会导出的元素与属性。
 * 白名单之外的标签整体丢弃（连同内容），属性逐个校验取值——
 * 「删除」而不是「转义」，因为转义后的残留标签在 SVG 里会变成可见乱码。
 */

/** 允许出现的元素：覆盖 Excalidraw 导出的形状、文本、图片、滤镜与渐变 */
const ALLOWED_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'path',
  'rect',
  'line',
  'polyline',
  'polygon',
  'circle',
  'ellipse',
  'text',
  'tspan',
  'textPath',
  'image',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'linearGradient',
  'radialGradient',
  'stop',
  'filter',
  'feBlend',
  'feColorMatrix',
  'feComposite',
  'feDisplacementMap',
  'feDropShadow',
  'feFlood',
  'feGaussianBlur',
  'feMerge',
  'feMergeNode',
  'feMorphology',
  'feOffset',
  'feTile',
  'feTurbulence',
]);

/**
 * 明确禁止的元素。即使 `ALLOWED_ELEMENTS` 之外的东西都会被丢弃，
 * 这里仍单独列出：一是这些元素的内容必须整块丢掉（不能只丢开标签），
 * 二是代码里写清楚「为什么不行」，比隐式规则更好维护。
 */
const BLOCKED_ELEMENTS = new Set([
  'script',
  'style', // <style> 可写 @import 拉外部样式，Excalidraw 只用 style 属性，不需要它
  'foreignObject', // 里面可以嵌任意 HTML，是 SVG 里最常见的 XSS 入口
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'canvas',
  'link',
  'meta',
  'base',
  'form',
  'input',
  'button',
  'textarea',
  'animate',
  'animateMotion',
  'animateTransform',
  'set', // 动画元素可以改写 href / 属性，绕开静态检查
]);

/** 允许出现的属性（不区分元素，统一白名单） */
const ALLOWED_ATTRIBUTES = new Set([
  // 结构
  'id',
  'class',
  'transform',
  'viewBox',
  'preserveAspectRatio',
  'version',
  'xmlns',
  'xmlns:xlink',
  'role',
  'aria-hidden',
  'aria-label',
  // 几何
  'd',
  'points',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'dx',
  'dy',
  'rotate',
  'pathLength',
  // 涂色
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'color',
  'paint-order',
  'vector-effect',
  'style',
  'clip-path',
  'clip-rule',
  'mask',
  'filter',
  'display',
  'visibility',
  'overflow',
  // 文本
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'alignment-baseline',
  'letter-spacing',
  'word-spacing',
  'direction',
  'unicode-bidi',
  'text-decoration',
  'textLength',
  'lengthAdjust',
  'startOffset',
  'method',
  'spacing',
  // 渐变 / 图案 / 滤镜参数
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'patternUnits',
  'patternContentUnits',
  'patternTransform',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'orient',
  'filterUnits',
  'primitiveUnits',
  'stdDeviation',
  'in',
  'in2',
  'result',
  'mode',
  'type',
  'values',
  'tableValues',
  'slope',
  'intercept',
  'amplitude',
  'exponent',
  'operator',
  'k1',
  'k2',
  'k3',
  'k4',
  'flood-color',
  'flood-opacity',
  'baseFrequency',
  'numOctaves',
  'seed',
  'scale',
  'xChannelSelector',
  'yChannelSelector',
  // 引用（取值另行校验，只允许站内 #id 或内嵌 data URI）
  'href',
  'xlink:href',
]);

/** 属性值里出现这些子串即判定为危险，直接丢弃该属性 */
const DANGEROUS_VALUE_PATTERNS = [
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /data\s*:\s*text\/html/i,
  /expression\s*\(/i,
  /@import/i,
];

/** 用于 HTML 实体反转义：先还原再统一转义，避免 `&amp;` 被二次转义成 `&amp;amp;` */
const ENTITY_MAP: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
};

function decodeEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|#39|apos);/g, (match) => ENTITY_MAP[match] ?? match);
}

function encodeAttribute(value: string): string {
  return decodeEntities(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 属性名归一化：只取本地名用于判断 on* 前缀等（保留原始名输出） */
function localName(attrName: string): string {
  const colon = attrName.indexOf(':');
  return (colon >= 0 ? attrName.slice(colon + 1) : attrName).toLowerCase();
}

/**
 * style 属性单独校验：它是唯一能声明 `background-image: url(...)` 的属性，
 * 一个 `url(https://evil/track.png)` 就是一次外链请求（泄露访问者 IP）。
 * 只放行站内引用 `url(#id)`，其余 url() 一律剔除。
 */
function sanitizeStyleValue(value: string): string | null {
  const withoutExternalUrls = value.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (match, _quote, target: string) => {
    const trimmed = target.trim();
    return trimmed.startsWith('#') ? match : '';
  });

  if (DANGEROUS_VALUE_PATTERNS.some((pattern) => pattern.test(withoutExternalUrls))) return null;
  const cleaned = withoutExternalUrls.trim().replace(/;{2,}/g, ';').replace(/^;+|;+$/g, '');
  return cleaned.length > 0 ? cleaned : null;
}

/** href 只允许站内锚点（渐变/图案引用）与内嵌 base64 图片；任何 http(s)/协议相对都被丢弃 */
function isSafeHref(value: string): boolean {
  const trimmed = decodeEntities(value).trim();
  if (trimmed.startsWith('#')) return true;
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,/i.test(trimmed)) return true;
  return false;
}

type ParsedAttribute = { name: string; value: string | null };

/** 解析一个开始标签里的属性列表：兼容双引号、单引号、无引号与裸属性 */
function parseAttributes(source: string): ParsedAttribute[] {
  const attributes: ParsedAttribute[] = [];
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    const name = match[1] ?? '';
    if (!name) continue;
    const value = match[2] ?? match[3] ?? match[4] ?? null;
    attributes.push({ name, value });
  }
  return attributes;
}

export type SanitizeSvgOptions = {
  /** 清理后被判为空（连 <svg> 都没留下）时的返回值，默认空字符串 */
  fallback?: string;
};

/**
 * 清洗 SVG 字符串。
 *
 * 返回永远只含白名单元素与属性；输入严重不合法（连 `<svg>` 都没留下）时返回 `fallback`，
 * 调用方据此判定「这张图不可用」，避免把半截内容塞进页面。
 *
 * 丢弃策略用**栈**而不是计数器：`<div><span></span></div>` 这类非白名单元素
 * 用计数器会漏掉结束标签的配对，深度永远回不到 0，后面的正常图形会被整块吞掉。
 * 栈顶匹配才出栈，遇不到匹配项就一路丢到当前层结束——安全方向宁可多丢。
 */
export function sanitizeSvg(input: string, options: SanitizeSvgOptions = {}): string {
  if (typeof input !== 'string' || input.trim().length === 0) return options.fallback ?? '';

  const output: string[] = [];
  /** 正在被整块丢弃的元素栈：非空时所有 token 与文本都不输出 */
  const droppedStack: string[] = [];
  let sawSvgRoot = false;

  const tagPattern = /<[^>]*>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushText = (text: string) => {
    if (droppedStack.length > 0 || text.length === 0) return;
    // 文本节点原样保留：`<` 已在上面被切分为标签边界，不存在二次注入
    output.push(text);
  };

  while ((match = tagPattern.exec(input)) !== null) {
    pushText(input.slice(lastIndex, match.index));
    lastIndex = tagPattern.lastIndex;

    const raw = match[0];

    // 注释、DOCTYPE、处理指令一律丢弃：都可能携带实体声明或干扰解析的构造
    if (raw.startsWith('<!--') || /^<\?/.test(raw) || /^<!/.test(raw)) continue;

    const isEndTag = /^<\s*\//.test(raw);
    const nameMatch = /^<\s*\/?\s*([a-zA-Z_][-a-zA-Z0-9_.:]*)/.exec(raw);
    if (!nameMatch) continue;
    const name = nameMatch[1] ?? '';
    const selfClosing = /\/\s*>$/.test(raw);

    if (isEndTag) {
      if (droppedStack.length > 0) {
        const index = droppedStack.lastIndexOf(name);
        // 找到同名层就回到它的上一层；找不到说明这个结束标签本身就是野的，忽略
        if (index >= 0) droppedStack.length = index;
        continue;
      }
      if (ALLOWED_ELEMENTS.has(name)) output.push(`</${name}>`);
      continue;
    }

    // 禁止元素与「白名单之外」的元素都整块丢弃
    if (BLOCKED_ELEMENTS.has(name) || !ALLOWED_ELEMENTS.has(name)) {
      if (!selfClosing) droppedStack.push(name);
      continue;
    }

    if (droppedStack.length > 0) continue;

    const attributeSource = raw.slice(nameMatch[0].length, selfClosing ? raw.trimEnd().length - 2 : raw.length - 1);
    const keptAttributes: string[] = [];

    for (const attribute of parseAttributes(attributeSource)) {
      const normalized = attribute.name === 'viewbox' ? 'viewBox' : attribute.name;
      // 同名属性重复出现时以第一个为准：后写的同名属性是典型的「覆盖成危险值」手法
      if (keptAttributes.some((item) => item.startsWith(`${normalized}=`))) continue;
      if (!ALLOWED_ATTRIBUTES.has(normalized)) continue;
      if (localName(normalized).startsWith('on')) continue;

      // 裸属性只放行 xmlns 这类命名空间声明
      if (attribute.value === null) {
        if (normalized === 'xmlns') keptAttributes.push('xmlns="http://www.w3.org/2000/svg"');
        if (normalized === 'xmlns:xlink') keptAttributes.push('xmlns:xlink="http://www.w3.org/1999/xlink"');
        continue;
      }

      const value = attribute.value;

      if (normalized === 'href' || normalized === 'xlink:href') {
        if (!isSafeHref(value)) continue;
        keptAttributes.push(`${normalized}="${encodeAttribute(value)}"`);
        continue;
      }

      if (normalized === 'style') {
        const cleanedStyle = sanitizeStyleValue(value);
        if (cleanedStyle === null) continue;
        keptAttributes.push(`style="${encodeAttribute(cleanedStyle)}"`);
        continue;
      }

      if (DANGEROUS_VALUE_PATTERNS.some((pattern) => pattern.test(value))) continue;
      keptAttributes.push(`${normalized}="${encodeAttribute(value)}"`);
    }

    if (name === 'svg') {
      sawSvgRoot = true;
      // 根元素必须带命名空间，否则被内联进 HTML 后不按 SVG 渲染
      if (!keptAttributes.some((item) => item.startsWith('xmlns='))) {
        keptAttributes.unshift('xmlns="http://www.w3.org/2000/svg"');
      }
      if (!keptAttributes.some((item) => item.startsWith('xmlns:xlink='))) {
        keptAttributes.push('xmlns:xlink="http://www.w3.org/1999/xlink"');
      }
    }

    const attributesText = keptAttributes.length > 0 ? ` ${keptAttributes.join(' ')}` : '';
    output.push(selfClosing ? `<${name}${attributesText}/>` : `<${name}${attributesText}>`);
  }

  pushText(input.slice(lastIndex));

  if (!sawSvgRoot) return options.fallback ?? '';

  const result = output.join('').trim();
  return result.length > 0 ? result : (options.fallback ?? '');
}

/** 清洗结果是否可用（调用方在落盘 / 出图前用它做判定） */
export function isUsableSvg(svg: string | null | undefined): svg is string {
  return typeof svg === 'string' && svg.trim().startsWith('<svg');
}
