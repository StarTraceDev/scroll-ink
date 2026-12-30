# 首页水墨树 · 视觉与性能验收

滚动驱动的 Three.js 水墨树，实现位置：

- `src/app/page.tsx`（首页，脱离 `(site)` 外壳，全屏沉浸、无导航）
- `src/components/home/InkHero.tsx`（ScrollTrigger 驱动 + 主题/尺寸监听）
- `src/lib/ink-scene/`（`skeleton` 骨架、`strokes` 条带几何、`shaders` 着色器、`scene` 场景）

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

截图脚本：`next build` + `next start` 的生产构建 + `puppeteer-core` 驱动真实 Chrome，
滚动到 `scrollHeight × 进度` 后等 1.4s（GSAP `scrub: 0.7` 平滑追平），再 `page.screenshot()`。
用生产构建截图可以同时证明 `devIndicators` 已关闭——画面里没有任何 Next.js 开发浮层。

## 2. 帧率实测

环境：macOS 26.1 / Apple Silicon、Chrome 有头模式（真实 GPU）、1440×900、
`devicePixelRatio` 封顶 1.5、无后处理。采样方式：页面内 `requestAnimationFrame`
连续 3 秒计数后换算。

| 滚动进度 | FPS | drawCalls | triangles |
| --- | --- | --- | --- |
| 0% | 60 | 5 | 2,636 |
| 30% | 60 | 5 | 2,636 |
| 60% | 60 | 5 | 2,636 |
| 85% | 60 | 5 | 2,636 |
| 100% | 60 | 5 | 2,636 |
| 回滚 0% | 60 | 5 | 2,636 |

原始数据：`fps-gpu-1440.json`。

说明：

- 全程 **5 次 draw call**（宣纸底、枝干条带、地面墨晕、梅花实例、落花实例），无 `EffectComposer`。
- 所有笔（干、枝、梢、叶）合并进一个 `BufferGeometry`、一次绘制，三角面数量比上一版墨点方案下降一个数量级。
- `stats-headless-desktop.json` 是 headless（SwiftShader 软件光栅）下的同一组读数，
  帧率只作参考，**不代表真机表现**，仅用于留证 `drawCalls / triangles / progress`。
- 页面内可随时读取 `window.__inkScene.getStats()` 复核当前 fps / drawCalls / triangles / progress。

## 3. 交互与美术要点

- 生长只由 `ScrollTrigger`（trigger = 400vh/480vh 的滚动占位块，`scrub: 0.7`）驱动，
  写 `scene.setProgress()`；没有鼠标跟随、没有自动播放。
- 每根笔的每个顶点带 `aT`（落墨时间），`uProgress` 同时决定"出现"和"收回"，
  所以反向滚动是严格逆过程，不会"长出来不消失"。
- 笔是**沿曲线连续采样的条带**，不是重叠墨点：顶点环不交叉、宽度沿长度严格单调收窄并收梢成尖，
  所以枝干不会糊成实心黑棒，边缘也不会被圆形外晕叠出毛边。
- 墨色层次：主干 `tone ≈ 1`（焦墨）、主枝 0.94、次枝 0.84、细枝/叶 0.72；
  单笔沿笔路还有从起笔 1.08 到梢头 0.42 的浓淡衰减，`fbm` 二维斑驳叠在中间。
- 枯笔飞白：沿笔向连续的干湿包络 + 高频断墨，只出现在局部段落，不做整笔排线。
- 边缘晕染：片元里横向 `smoothstep` 软化 + 低频边界起伏，没有用任何图片贴图。
- 颜色 uniform 做了 sRGB→线性转换：渲染器按 sRGB 输出，直接传 `/255` 会把墨色整体提亮成灰。
- 花：五瓣（`cos(5θ)` 圆钝瓣型）极淡胭脂、低饱和偏灰粉，大小不一、约 24 朵，
  花心一颗浓墨蕊点；飘落花瓣实例数固定 30。
- 叶：成组的淡墨短笔（`个字`/`介字` 笔法，每组 2~3 笔），片元里两端收束成纺锤，
  只在部分枝梢生长，疏密不均。
- 远山与薄雾：底部约 18% 两层极淡山影（脊线浓、山脚淡），薄雾是缓慢横向流动的淡墨带。
- 构图：地平线在视口底部 12%，主干自地平线下起笔（底端平切边被画布裁掉，没有裙摆），
  主干高度约占视口 75%，四周大量留白。
- 0% 只有贴地两笔短树根；宣纸底先出（`canvas` 淡入 1.8s），墨随后浮现。
