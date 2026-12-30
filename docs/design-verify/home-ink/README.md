# 首页水墨树 · 视觉与性能验收

滚动驱动的 Three.js 水墨树，实现位置：

- `src/app/page.tsx`（首页，脱离 `(site)` 外壳，全屏沉浸、无导航）
- `src/components/home/InkHero.tsx`（ScrollTrigger 驱动 + 主题/尺寸监听）
- `src/lib/ink-scene/`（`skeleton` 骨架、`stamps` 墨点、`shaders` 着色器、`scene` 场景）

## 1. 截图（滚动进度实拍）

桌面 1440×900（devicePixelRatio 2）：

| 进度 | 文件 |
| --- | --- |
| 0% | `desktop-1440-00.png` |
| 30% | `desktop-1440-30.png` |
| 60% | `desktop-1440-60.png` |
| 85% | `desktop-1440-85.png` |
| 100% | `desktop-1440-100.png` |
| 回滚到 0% | `desktop-1440-back0.png` |

移动 390×844（devicePixelRatio 3，移动 UA）：

| 进度 | 文件 |
| --- | --- |
| 0% | `mobile-390-00.png` |
| 30% | `mobile-390-30.png` |
| 60% | `mobile-390-60.png` |
| 85% | `mobile-390-85.png` |
| 100% | `mobile-390-100.png` |
| 回滚到 0% | `mobile-390-back0.png` |

`back0` 用 `window.scrollTo(0,0)` 回滚后、等待 scrub 追平再截图，用于证明"长得出来也收得回去"：
画面与 `00.png` 一致，没有残留枝、叶、花或飘落花瓣。

截图脚本：本地 `next dev` + `puppeteer-core` 驱动真实 Chrome，滚动到
`scrollHeight × 进度` 后等 1.4s（GSAP `scrub: 0.7` 平滑追平），再 `page.screenshot()`。

## 2. 帧率实测

环境：macOS 26.1 / Apple Silicon、Chrome 有头模式（真实 GPU）、1440×900、
`devicePixelRatio` 封顶 1.5、无后处理。采样方式：页面内 `requestAnimationFrame`
连续 3 秒计数后换算。

| 滚动进度 | FPS | drawCalls | triangles |
| --- | --- | --- | --- |
| 0% | 60 | 4 | 36,772 |
| 30% | 60 | 4 | 36,772 |
| 60% | 60 | 4 | 36,772 |
| 85% | 60 | 4 | 36,772 |
| 100% | 60 | 4 | 36,772 |
| 回滚 0% | 60 | 4 | 36,772 |

原始数据：`fps-gpu-1440.json`。

说明：

- 全程 **4 次 draw call**（宣纸底、墨点实例、梅花实例、落花实例），无 `EffectComposer`。
- 墨点全部走一个 `InstancedBufferGeometry`（上限 26,000 实例），叶、枝、梢共用一次绘制。
- `stats-headless-desktop.json` 是 headless（SwiftShader 软件光栅）下的同一组读数，
  帧率只有个位数，**不代表真机表现**，仅用于留证 `drawCalls / triangles / progress`。
- 页面内可随时读取 `window.__inkScene.getStats()` 复核当前 fps / drawCalls / triangles / progress。

## 3. 交互与美术要点

- 生长只由 `ScrollTrigger`（trigger = 400vh/480vh 的滚动占位块，`scrub: 0.7`）驱动，
  写 `scene.setProgress()`；没有鼠标跟随、没有自动播放。
- 每枚墨点带 `aT`（落墨时间），`uProgress` 同时决定"出现"和"收回"，
  所以反向滚动是严格逆过程，不会"长出来不消失"。
- 墨色层次：主干 `tone ≈ 1`（焦墨），主枝 0.95，次枝 0.74，细枝/叶 0.56；
  单笔沿笔路还有 12% 的由浓到淡衰减。
- 枯笔飞白：沿笔路的干湿起伏 + 随机减淡（`aDry`），粗笔再加两侧稀薄皴擦。
- 边缘晕染：片元里 `fbm` 调制的不规则边 + 墨粒噪声，没有用任何图片贴图。
- 花：五瓣（`cos(5θ)` 圆钝瓣型）淡胭脂，`uProgress` 控制开放与收回；
  飘落花瓣实例数固定 30。
- 叶：成丛的淡墨点（`点叶`），沿枝势扇形散开，疏密随机。
- 0% 只有贴地两笔短树根；宣纸底先出（`canvas` 淡入 1.8s），墨随后浮现。
