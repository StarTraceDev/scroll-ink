/**
 * 水墨 shader 集合：宣纸底（含远山与薄雾）、枝干墨带、梅瓣、落花、地面墨晕。
 *
 * 原则是「墨不是贴图」：所有边缘晕染、干笔露白、浓淡渐变都在片元里算出来，
 * 不引用任何图片。
 *
 * 这一版和上一版的根本区别：枝干不再是「一堆软圆点」，而是连续的条带面。
 * 因此边缘软化发生在条带内部（横向平滑 falloff），不会因为圆的叠加长出毛绒边。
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

/**
 * 一层远山：脊线由低频噪声叠出来，山体只往下长。
 * 山脚再淡出一次，否则底部会变成一整条灰地板；要的是"山峰轮廓"，不是灰块。
 */
float ridgeMask(vec2 uv, float aspect, float base, float amp, float freq, float seed) {
  float x = uv.x * aspect;
  float ridge = base
    + amp * fbm(vec2(x * freq + seed, seed * 1.7))
    + amp * 0.5 * vnoise(vec2(x * freq * 3.2 + seed * 2.0, seed));
  // 山脊附近最浓、往山脚渐淡：填到底就成了一条灰地板，看不出山
  float depth = ridge - uv.y;
  float body = smoothstep(-0.022, 0.006, depth) * (1.0 - smoothstep(0.015, 0.115, depth));
  return body * smoothstep(0.0, 0.03, uv.y);
}

void main() {
  vec2 uv = vUv;
  vec3 col = uPaper;

  // 纵向极轻的明暗：下方略沉，像纸压在桌面上
  col = mix(col, uPaperDeep, (1.0 - uv.y) * 0.12);

  // 宣纸纤维：拉长的噪声 + 细颗粒，只到"看得出是纸"为止
  float fib = fbm(vec2(uv.x * 110.0 * uAspect, uv.y * 22.0));
  float fib2 = vnoise(vec2(uv.x * 480.0 * uAspect, uv.y * 90.0));
  float grain = vnoise(uv * vec2(1400.0 * uAspect, 900.0));
  col += (fib - 0.5) * 0.034 + (fib2 - 0.5) * 0.016 + (grain - 0.5) * 0.010;

  // 远山：两层极淡虚化的水墨山影，占画面底部约 18%，轮廓要能看出来
  float far1 = ridgeMask(uv, uAspect, 0.145, 0.05, 2.6, 3.1);
  float far2 = ridgeMask(uv, uAspect, 0.085, 0.038, 4.2, 9.7);
  col = mix(col, uInk, far1 * 0.1 * uHaze);
  col = mix(col, uInk, far2 * 0.135 * uHaze);

  // 薄雾：一条极缓慢横向流动的淡墨带，没有明确形状
  float band = smoothstep(0.03, 0.09, uv.y) * (1.0 - smoothstep(0.11, 0.26, uv.y));
  float flow = fbm(vec2(uv.x * 1.15 * uAspect - uTime * 0.011, uv.y * 3.2 + uTime * 0.0035));
  float mist = band * smoothstep(0.34, 0.74, flow);
  col = mix(col, uInk, mist * 0.07 * uHaze);
  // 雾里再提一层纸白，让墨雾是"薄的"而不是脏的
  col = mix(col, uPaper, band * (1.0 - mist) * 0.12 * uHaze);

  // 极轻暗角，收拢视线，不产生硬边
  float vig = 1.0 - smoothstep(0.55, 1.05, length((uv - 0.5) * vec2(uAspect, 1.0) * 1.25));
  col *= mix(0.984, 1.0, vig);

  gl_FragColor = vec4(col, 1.0);
}
`;

/* -------------------------------------------------------------- 枝干墨带 ---- */

/**
 * 一笔一条带：顶点就是笔路的左右两侧，宽度在 CPU 端已经单调收窄。
 * 生长只认 aT：片元按 uProgress 决定这条带露到哪儿，反向滚动就是原路收回。
 */
export const inkVertexShader = `
uniform float uProgress;

attribute float aSide;
attribute float aAlong;
attribute float aT;
attribute float aAlpha;
attribute float aTone;
attribute float aDry;
attribute float aSeed;
attribute float aLeaf;

varying float vSide;
varying float vAlong;
varying float vT;
varying float vAlpha;
varying float vTone;
varying float vDry;
varying float vSeed;
varying float vLeaf;

void main() {
  vSide = aSide;
  vAlong = aAlong;
  // 斜锋：一侧稍晚落墨，生长前端不是一条横切的直边
  vT = aT + aSide * 0.0032;
  vAlpha = aAlpha;
  vTone = aTone;
  vDry = aDry;
  vSeed = aSeed;
  vLeaf = aLeaf;

  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const inkFragmentShader = `
uniform vec3 uInkDeep;
uniform vec3 uInkLight;
uniform float uProgress;

varying float vSide;
varying float vAlong;
varying float vT;
varying float vAlpha;
varying float vTone;
varying float vDry;
varying float vSeed;
varying float vLeaf;
${NOISE}

void main() {
  // 生长：沿笔向推进的墨锋，反向滚动就是同一个参数往回走
  // 上界必须落在 1.0 之内：否则进度 100% 时末梢只到七八成不透明，整棵树永远发灰
  float vis = smoothstep(vT - 0.005, vT + 0.005, uProgress);
  if (vis <= 0.001) discard;

  // x：0 = 笔路中心，1 = 笔画边缘
  float x = abs(vSide);

  // ---- 墨色浓淡：低频 fbm 沿笔向缓变，起笔焦墨、行笔渐淡、梢头枯 ----
  // 第二个坐标必须带上横向 x：只随笔向变化的噪声会在笔上切出一条条横向色带（竹节）
  float lowf = fbm(vec2(vAlong * 1.5 + vSeed * 11.0, x * 1.2 + vSeed * 5.7));
  float midf = fbm(vec2(vAlong * 3.4 + vSeed * 3.3, x * 2.6 + vSeed * 9.1));
  float alongTone = mix(1.08, 0.42, pow(vAlong, 0.7));
  float tone = clamp(vTone * alongTone * (0.3 + 1.5 * lowf + 0.24 * midf), 0.0, 1.0);
  // 起笔端一上来就是焦墨的话，压在主干上就是一块横向深补丁
  tone *= mix(0.62, 1.0, smoothstep(0.0, 0.16, vAlong));

  // ---- 横向：中心实、边缘柔和渐隐 ----
  // 边界只做很低频的起伏：高频扰动在几十像素宽的笔上就是锯齿/毛边
  float edgeA = fbm(vec2(vAlong * 1.9 + vSeed * 13.0, vSeed * 3.1));
  float edgeB = fbm(vec2(vAlong * 4.6 + vSeed * 27.0, vSeed * 7.7));
  float xr = x * (1.0 + (edgeA - 0.5) * 0.22 + (edgeB - 0.5) * 0.08);
  float body = 1.0 - smoothstep(0.46, 1.04, xr);
  // 洇染：边缘内侧浓度略降（墨渗进纸纤维），不做成纵向条纹
  body *= mix(0.88, 1.0, smoothstep(0.2, 0.7, edgeA));

  // ---- 枯笔飞白：只出现在局部段落，横向细、沿笔向连续 ----
  // 先算一个"干湿包络"，让同一笔有的地方润、有的地方枯，而不是整笔排线
  float wetEnv = fbm(vec2(vAlong * 1.7 + vSeed * 5.0, vSeed * 2.3));
  float dryBurst = smoothstep(0.3, 0.62, wetEnv);
  float dryAmt = clamp(vDry * mix(0.35, 1.4, vAlong) * dryBurst, 0.0, 1.6);
  float streak = fbm(vec2(x * 15.0 + vSeed * 21.0, vAlong * 3.0 + vSeed * 4.0));
  float white = smoothstep(0.46, 0.78, streak);
  float a = body * (1.0 - white * dryAmt * 0.92);

  // ---- 墨粒：让同一笔也不是均匀的一块 ----
  // x 方向低频且刻意错开格点：落在格点上会沿整根笔拉出一条恒定的纵向亮纹
  float gran = vnoise(vec2(vAlong * 46.0, x * 5.0) + vSeed * 7.31 + 0.41);
  a *= 0.96 + 0.08 * gran;

  // 起笔淡入：主枝从主干里长出来时，硬平头压在主干上会是一块深色补丁
  a *= mix(0.55, 1.0, smoothstep(0.0, 0.07, vAlong));

  // 叶：把锥形条带的两端收掉，中间厚两头尖，才是一片墨叶而不是一个箭头
  if (vLeaf > 0.5) {
    a *= smoothstep(0.02, 0.24, vAlong) * (1.0 - smoothstep(0.7, 0.99, vAlong));
    a *= 1.0 - smoothstep(0.55, 1.0, xr);
  }

  if (a <= 0.003) discard;

  vec3 ink = mix(uInkLight, uInkDeep, tone);
  gl_FragColor = vec4(ink, clamp(a * vAlpha * vis, 0.0, 1.0));
}
`;

/* ------------------------------------------------------------ 地面墨晕 ---- */

export const earthVertexShader = `
uniform float uProgress;

attribute vec2 aOffset;
attribute vec2 aScale;
attribute float aTone;
attribute float aAlpha;
attribute float aT;
attribute float aSeed;

varying vec2 vUv;
varying float vVis;
varying float vTone;
varying float vAlpha;
varying float vSeed;

void main() {
  vVis = smoothstep(aT - 0.01, aT + 0.05, uProgress);
  vUv = position.xy * 2.0;
  vTone = aTone;
  vAlpha = aAlpha;
  vSeed = aSeed;

  vec2 local = position.xy * 2.0 * aScale;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(local + aOffset, 0.0, 1.0);
  if (vVis <= 0.002) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const earthFragmentShader = `
uniform vec3 uInkDeep;
uniform vec3 uInkLight;

varying vec2 vUv;
varying float vVis;
varying float vTone;
varying float vAlpha;
varying float vSeed;
${NOISE}

void main() {
  float r = length(vUv);
  // 边缘被土吃掉：轮廓本身就不规则
  float wob = 0.62 + 0.5 * fbm(vUv * 2.1 + vSeed * 9.0);
  float m = 1.0 - smoothstep(0.2, 1.0, r / wob);
  m = pow(max(m, 0.0), 1.7);
  if (m <= 0.004) discard;

  vec3 ink = mix(uInkLight, uInkDeep, clamp(vTone, 0.0, 1.0));
  gl_FragColor = vec4(ink, clamp(m * vAlpha * vVis, 0.0, 1.0));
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
  float b = clamp((uProgress - aT) / 0.055, 0.0, 1.0);
  vBloom = b * b * (3.0 - 2.0 * b);

  vec2 local = position.xy * aSize * mix(0.3, 1.0, vBloom) * 2.0;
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
uniform vec3 uInkDeep;

varying vec2 vUv;
varying float vBloom;
varying float vSeed;
${NOISE}

void main() {
  float r = length(vUv);
  float ang = atan(vUv.y, vUv.x);

  // 五瓣：圆钝的花瓣，瓣与瓣之间只是浅凹（深凹就变成星星了）
  float lobe = cos(ang * 5.0 + vSeed * 6.2832);
  float petal = mix(0.72, 1.0, smoothstep(-0.6, 0.9, lobe));
  // 每瓣大小不一（写意不匀）
  float vary = 0.88 + 0.2 * fbm(vec2(cos(ang) * 2.2, sin(ang) * 2.2) + vSeed * 12.0);
  float rad = petal * vary;

  // 花瓣本体：中心偏实、边缘渐淡（写意的淡胭脂）
  float body = 1.0 - smoothstep(rad * 0.18, rad, r);
  // 水渍：瓣外一层极淡的洇开
  float stain = (1.0 - smoothstep(rad * 0.98, rad * 1.28, r)) * 0.12;

  float a = max(body, stain) * vBloom;
  if (a <= 0.004) discard;

  vec3 col = mix(uPetal, uPetalDeep, smoothstep(0.2, 1.0, r) * 0.8);

  // 花心：一小点浓墨蕊，外圈几粒更小的蕊点
  float core = 1.0 - smoothstep(0.02, 0.085, r);
  // 蕊点：一小圈淡墨，不要做成五角星尖
  float dotMask = (1.0 - smoothstep(0.09, 0.17, r)) * 0.3;
  col = mix(col, uInkDeep, clamp(core + dotMask, 0.0, 1.0));

  gl_FragColor = vec4(col, a * 0.72);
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
  float y = aOffset.y - life * 0.62;
  float sway = sin((life * 3.2 + aPhase * 6.2832) * 1.5) * 0.024 * (0.3 + life);

  vec2 local = position.xy * aLen * 2.0;
  float rot = aRot + sin(life * 6.2832 + aPhase * 9.0) * 0.9;
  float c = cos(rot);
  float sn = sin(rot);
  local = vec2(local.x * c - local.y * sn, local.x * sn + local.y * c);

  vUv = uv;
  vAlpha = uPetalOn * smoothstep(0.0, 0.10, life) * (1.0 - smoothstep(0.68, 1.0, life));

  gl_Position = projectionMatrix * modelViewMatrix * vec4(vec2(aOffset.x + sway, y) + local, 0.0, 1.0);
}
`;

export const petalFragmentShader = `
uniform vec3 uPetal;
varying vec2 vUv;
varying float vAlpha;

void main() {
  vec2 p = vUv * 2.0 - 1.0;
  // 瓣形：一头圆一头尖，不是小圆片
  float d = length(vec2(p.x * 2.1, p.y * (1.0 + 0.5 * (p.y * 0.5 + 0.5))));
  float a = (1.0 - smoothstep(0.42, 1.0, d)) * vAlpha;
  if (a < 0.012) discard;
  gl_FragColor = vec4(uPetal, a * 0.7);
}
`;
