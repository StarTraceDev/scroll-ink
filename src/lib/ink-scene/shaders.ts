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
  float vis = smoothstep(vT - 0.005, vT + 0.005, uProgress);
  if (vis <= 0.001) discard;

  // x：0 = 笔路中心，1 = 笔画边缘
  float x = abs(vSide);

  // 一笔分两层：里面是可数的实墨（core），外面是渗进纸纤维的淡墨（rim）。
  // 只有 core 会变成黑胶带；只有 rim 会变成灰雾。两层叠着，笔才有体积又不脏。
  float edgeWave = fbm(vec2(vAlong * 2.6 + vSeed * 9.0, x * 1.1 + vSeed * 4.3));
  float xr = x * (1.0 + (edgeWave - 0.5) * 0.16);

  // 边缘的位置本身要被枯笔啃出缺口：让边界的"半径"随沿笔噪声起伏，
  // 轮廓才会是锯齿状缺墨。只把透明度乘以噪声是"表面排线"，
  // 边界不动的话，无论怎么挖都还是一根齐边的黑胶带。
  // 用 vnoise 而不是 fbm：fbm 是平滑起伏，边界只会"晃"，不会"缺"；
  // vnoise 有明确格点，沿笔向 46 周期落在几十像素宽的笔上就是一颗颗齿。
  float raggedEdge = vnoise(vec2(vAlong * 46.0 + vSeed * 21.0, vSeed * 1.7));
  float jag = 1.0 + (raggedEdge - 0.5) * 0.95 * vDry;
  float core = 1.0 - smoothstep(0.66 * jag, 0.92 * jag, xr);
  float rim = (1.0 - smoothstep(0.8 * jag, 1.14 * jag, xr)) * 0.34;
  float body = max(core, rim);

  // ---- 墨色：块状斑驳 ----
  // 横向只给 1.6 / 2.4 个格点：纵向 7 / 15 格，横向 2 格，
  // 拉出来是方块墨斑。横向给到 6 格以上就是一片竖直刀纹。
  // 起笔焦墨、行笔渐淡、梢头几乎化开：墨分五色的纵向层次全靠这一行
  float alongTone = mix(1.0, 0.36, pow(vAlong, 0.9));
  // 墨色只沿笔向变：横向一旦有 1 格以上的变化，条带中心亮、两边深，
  // 就是一根带高光的管子。横向浓淡交给 alpha（core/rim），这里不参与。
  float blotA = fbm(vec2(vAlong * 7.0 + vSeed * 13.0, vSeed * 5.1));
  float blotB = fbm(vec2(vAlong * 15.0 + vSeed * 31.0, vSeed * 17.0));
  float tone = clamp(vTone * alongTone * (0.5 + 0.72 * blotA + 0.24 * blotB), 0.0, 1.0);
  // 起笔端不能一上来就焦墨：压在主干上会是一块横向深补丁
  tone *= mix(0.68, 1.0, smoothstep(0.0, 0.1, vAlong));

  // ---- 飞白：笔缘缺墨成锯齿 ----
  // 从 xr 0.42 就开始啃边缘，越靠外啃得越凶；笔腹只留少量块状干孔。
  float ragged = fbm(vec2(vAlong * 30.0 + vSeed * 21.0, vSeed * 3.7));
  float edgeCut = smoothstep(0.5, 0.95, xr) * smoothstep(0.45, 0.7, ragged) * vDry;
  float hole = smoothstep(0.7, 0.92, fbm(vec2(vAlong * 9.0 + vSeed * 7.0, xr * 1.7 + vSeed * 2.0)));
  float a = body * (1.0 - edgeCut * 0.9) * (1.0 - hole * vDry * 0.4);

  // 墨粒：横向 2 格以内，只做块状不匀，不做细密排线
  float gran = vnoise(vec2(vAlong * 13.0, xr * 1.8) + vSeed * 7.31);
  a *= 0.93 + 0.1 * gran;

  // 外洇那圈淡墨：不透明度压到四成，边缘才是"渗开"而不是"切齐"
  a *= mix(0.42, 1.0, core);

  // 梢头淡墨：光把颜色调深灰不管用，纸上的"淡"是墨量少——得让透明度降下去
  a *= mix(1.0, 0.86, pow(vAlong, 1.2));

  // 起笔淡入：主枝从主干里长出来时，硬平头压在主干上会是一块深色补丁
  a *= mix(0.72, 1.0, smoothstep(0.0, 0.02, vAlong));

  // 叶：一笔就是一撇，边缘收到 0.88 才开始淡，不许再糊成霉斑
  if (vLeaf > 0.5) {
    a *= smoothstep(0.0, 0.06, vAlong) * (1.0 - smoothstep(0.9, 1.0, vAlong));
    a *= mix(0.55, 1.0, core);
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

  // 花瓣本体：中心偏实、边缘渐淡（写意的淡胭脂）——实心区放宽，花朵才立得住
  float body = 1.0 - smoothstep(rad * 0.34, rad * 1.02, r);
  // 水渍：瓣外一层极淡的洇开（花小，洇开要更克制）
  float stain = (1.0 - smoothstep(rad * 0.98, rad * 1.22, r)) * 0.1;

  float a = max(body, stain) * vBloom;
  if (a <= 0.004) discard;

  vec3 col = mix(uPetal, uPetalDeep, smoothstep(0.2, 1.0, r) * 0.7);

  // 花心只留一个小墨点，不要一圈芝麻
  float core = 1.0 - smoothstep(0.015, 0.062, r);
  col = mix(col, uInkDeep, core * 0.92);

  gl_FragColor = vec4(col, a * 0.86);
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
