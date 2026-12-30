/**
 * 水墨 shader 集合：宣纸底、枝干墨迹、梅花、落花。
 *
 * 原则是"墨不是贴图"：晕染靠噪声调制的多段边缘，枯笔飞白靠沿笔向的条状噪声露纸，
 * 浓淡靠 density 驱动 tone 插值（焦墨→淡墨）。所以不用任何图片贴图。
 */

const NOISE = `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    v += amp * vnoise(p);
    p *= 2.03;
    amp *= 0.5;
  }
  return v;
}
`;

/* ---------------------------------------------------------------- 宣纸底 ---- */

export const paperVertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const paperFragmentShader = `
uniform vec3 uPaper;
uniform vec3 uPaperDeep;
uniform vec3 uInk;
uniform float uAspect;
uniform float uTime;
uniform float uHaze;
varying vec2 vUv;
${NOISE}

void main() {
  vec2 uv = vUv;
  vec3 col = uPaper;

  // 纵向极轻的明暗：下方略沉，像纸压在桌面上
  col = mix(col, uPaperDeep, (1.0 - uv.y) * 0.30);

  // 宣纸纤维：拉长的噪声 + 细颗粒，只到"看得出是纸"为止
  float fib = fbm(vec2(uv.x * 110.0 * uAspect, uv.y * 22.0));
  float fib2 = vnoise(vec2(uv.x * 480.0 * uAspect, uv.y * 90.0));
  float grain = vnoise(uv * vec2(1400.0 * uAspect, 900.0));
  col += (fib - 0.5) * 0.034 + (fib2 - 0.5) * 0.016 + (grain - 0.5) * 0.010;

  // 远山：两层极淡的脊线，只在地平线附近露一点轮廓
  float ridge1 = 0.150 + 0.042 * fbm(vec2(uv.x * 2.4 * uAspect + 3.1, 0.7));
  float m1 = smoothstep(ridge1 + 0.003, ridge1 - 0.055, uv.y);
  col = mix(col, uInk, m1 * 0.072);

  float ridge2 = 0.090 + 0.030 * fbm(vec2(uv.x * 3.6 * uAspect + 9.7, 2.3));
  float m2 = smoothstep(ridge2 + 0.003, ridge2 - 0.038, uv.y);
  col = mix(col, uInk, m2 * 0.050);

  // 薄雾：一层几乎没有形状的流动，随时间极慢漂移
  float drift = fbm(vec2(uv.x * 1.5 * uAspect - uTime * 0.0055, uv.y * 2.1 + uTime * 0.0035));
  float mist = smoothstep(0.40, 0.02, uv.y) * (0.28 + 0.72 * drift);
  col = mix(col, uPaper, mist * 0.30 * uHaze);

  // 极轻暗角，收拢视线，不产生硬边
  float vig = 1.0 - smoothstep(0.55, 1.05, length((uv - 0.5) * vec2(uAspect, 1.0) * 1.25));
  col *= mix(0.982, 1.0, vig);

  gl_FragColor = vec4(col, 1.0);
}
`;

/* ------------------------------------------------------------------ 枝干 ---- */

/**
 * 一笔一印：每个实例是一个软边墨点。
 * 顶点按 aT 决定它随滚动进度何时"落墨"，片元用噪声做不规则边与露纸的干笔。
 */
export const inkVertexShader = `
uniform float uProgress;
attribute vec2 aPos;
attribute float aRadius;
attribute float aRot;
attribute float aT;
attribute float aAlpha;
attribute float aTone;
attribute float aSeed;
attribute float aDry;
attribute float aLeaf;
attribute float aWash;
attribute float aAspect;

varying vec2 vUv;
varying float vAlpha;
varying float vTone;
varying float vSeed;
varying float vDry;
varying float vLeaf;
varying float vWash;

void main() {
  float vis = smoothstep(aT - 0.006, aT + 0.012, uProgress);
  vec2 local = position.xy * aRadius * 2.0 * (0.78 + 0.22 * vis);
  local.x *= aAspect;
  float c = cos(aRot);
  float s = sin(aRot);
  local = vec2(local.x * c - local.y * s, local.x * s + local.y * c);

  vUv = position.xy * 2.0;
  vAlpha = aAlpha * vis;
  vTone = aTone;
  vSeed = aSeed;
  vDry = aDry;
  vLeaf = aLeaf;
  vWash = aWash;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(local + aPos, 0.0, 1.0);
  if (vis <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
}
`;

export const inkFragmentShader = `
uniform vec3 uInkDeep;
uniform vec3 uInkLight;

varying vec2 vUv;
varying float vAlpha;
varying float vTone;
varying float vSeed;
varying float vDry;
varying float vLeaf;
varying float vWash;
${NOISE}

void main() {
  float r = length(vUv);

  // 晕染团：一片很淡的墨，边缘被噪声化开，没有轮廓
  if (vWash > 0.5) {
    float wob = 0.82 + 0.34 * fbm(vUv * 1.6 + vSeed * 13.0);
    float m = 1.0 - smoothstep(0.34, 1.0, r / wob);
    m = pow(m, 1.5);
    vec3 washInk = mix(uInkLight, uInkDeep, clamp(vTone * 0.7, 0.0, 1.0));
    gl_FragColor = vec4(washInk, clamp(m * 0.03 * vAlpha, 0.0, 1.0));
    return;
  }


  // 不规则边：墨点不是正圆，边缘被噪声啃掉一块
  float n = fbm(vUv * 2.4 + vSeed * 17.0);
  float edge = 0.74 + 0.24 * n;
  float soft = mix(0.16, 0.19, vLeaf);
  float a = 1.0 - smoothstep(edge - soft, edge + 0.05, r);

  if (a <= 0.002) discard;

  // 墨粒：让每一团墨也不均匀
  float gran = fbm(vUv * 3.4 + vSeed * 31.0);
  a *= 0.78 + 0.34 * gran;

  // 枯笔：墨团里也能露一条纸白
  float fiber = smoothstep(0.88 - vDry * 0.30, 1.0, fbm(vec2(vUv.x * 5.0 + vSeed * 9.0, vUv.y * 1.4)));
  a *= 1.0 - fiber * vDry * 0.5;

  vec3 ink = mix(uInkLight, uInkDeep, clamp(vTone, 0.0, 1.0));
  gl_FragColor = vec4(ink, clamp(a * vAlpha, 0.0, 1.0));
}
`;

/* ------------------------------------------------------------------ 梅花 ---- */

export const flowerVertexShader = `
uniform float uProgress;
attribute vec2 aOffset;
attribute float aSize;
attribute float aRot;
attribute float aT;
attribute float aSeed;

varying vec2 vUv;
varying float vBloom;
varying float vSeed;

void main() {
  float b = clamp((uProgress - aT) / 0.06, 0.0, 1.0);
  vBloom = b * b * (3.0 - 2.0 * b);

  vec2 local = position.xy * aSize * mix(0.24, 1.0, vBloom) * 2.2;
  float c = cos(aRot);
  float sn = sin(aRot);
  local = vec2(local.x * c - local.y * sn, local.x * sn + local.y * c);

  vUv = uv * 2.0 - 1.0;
  vSeed = aSeed;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(local + aOffset, 0.0, 1.0);
  if (vBloom <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
}
`;

export const flowerFragmentShader = `
uniform vec3 uPetal;
uniform vec3 uPetalDeep;

varying vec2 vUv;
varying float vBloom;
varying float vSeed;
${NOISE}

void main() {
  float r = length(vUv);
  float ang = atan(vUv.y, vUv.x);
  float wob = fbm(vUv * 2.4 + vSeed * 13.0);

  // 五瓣：用圆钝的花瓣轮廓，避免做成尖锐的齿轮/星形
  float lobe = smoothstep(-0.62, 0.72, cos(ang * 5.0 + vSeed * 6.2832));
  float rad = mix(0.62, 1.0, lobe) * (0.86 + 0.14 * wob);

  float body = 1.0 - smoothstep(rad * 0.66, rad, r);
  float halo = (1.0 - smoothstep(rad, rad * 1.16, r)) * 0.26;
  float a = max(body, halo) * vBloom;

  // 花心：一点更深的胭脂
  float core = 1.0 - smoothstep(0.05, 0.17, r);
  vec3 col = mix(uPetal, uPetalDeep, clamp(core * 0.85 + (1.0 - body) * 0.3, 0.0, 1.0));

  if (a < 0.012) discard;
  gl_FragColor = vec4(col, a * 0.92);
}
`;

/* ------------------------------------------------------------------ 落花 ---- */

export const petalVertexShader = `
uniform float uTime;
uniform float uPetalOn;
attribute vec2 aOffset;
attribute float aPhase;
attribute float aSpeed;
attribute float aRot;
attribute float aLen;

varying vec2 vUv;
varying float vAlpha;

void main() {
  float life = fract(uTime * aSpeed + aPhase);
  float y = aOffset.y - life * 0.66;
  float sway = sin((life * 3.2 + aPhase * 6.2832) * 1.6) * 0.026 * (0.35 + life);

  vec2 local = position.xy * aLen * 2.0;
  float rot = aRot + sin(life * 6.2832 + aPhase * 9.0) * 0.85;
  float c = cos(rot);
  float sn = sin(rot);
  local = vec2(local.x * c - local.y * sn, local.x * sn + local.y * c);

  vUv = uv;
  vAlpha = uPetalOn * smoothstep(0.0, 0.10, life) * smoothstep(1.0, 0.70, life);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(vec2(aOffset.x + sway, y) + local, 0.0, 1.0);
}
`;

export const petalFragmentShader = `
uniform vec3 uPetal;
varying vec2 vUv;
varying float vAlpha;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float d = length(vec2(p.x * 2.2, p.y));
  float a = (1.0 - smoothstep(0.45, 1.0, d)) * vAlpha;
  if (a < 0.012) discard;
  gl_FragColor = vec4(uPetal, a * 0.72);
}
`;
