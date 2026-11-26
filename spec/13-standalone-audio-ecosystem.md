# Spec 13 — 零字体独立 SVG Path 导出、Web Audio 试听与生态集成

本规范定义 Notula Phase 4（v0.5.0）的三大生态与教学交付能力：零字体独立 SVG 矢量路径导出（`PATH-01`–`PATH-02`）、确定性 Web Audio 试听引擎（`AUD-01`–`AUD-02`）及零依赖 Markdown / Rehype / Obsidian 集成层（`ECO-01`）。

---

## PATH-01：Bravura 1.482 官方字形轮廓提取与边界核验
- **置信度**：`[VERIFIED-SMUFL]`
- **规则出处**：Steinberg Official `Bravura.otf` (SIL OFL 1.1) 与 [smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)
- **数学定义**：
  1. 构建期工具脚本 [extract-smufl-paths.mjs](file:///Users/catoarcus/Scores/scripts/extract-smufl-paths.mjs) 从官方 `Bravura.otf`（`unitsPerEm = 1000`，即 `1 sp = 250 fu`）按 SMuFL PUA Unicode 码位提取全部 79 个核心字形的矢量路径 `d`。
  2. 使用 Y 轴朝下的标准 SVG 坐标原点提取 `glyph.getPath(0, 0, unitsPerEm)`（不额外引入 `@font-face` 或运行期字体解析库），生成 `src/metrics/bravura-glyph-paths.ts`。
  3. 对每一个提取字形强制校验几何包络：
     $$\max\left(\left|\frac{x_1}{250} - bBoxSW_x\right|,\; \left|\frac{x_2}{250} - bBoxNE_x\right|,\; \left|\frac{-y_2}{250} - bBoxSW_y\right|,\; \left|\frac{-y_1}{250} - bBoxNE_y\right|\right) \le 0.05\text{ sp}$$
- **可测不变量**：
  - 79 个 `SmuflGlyphName` 全部拥有非空合法 SVG Path 字符串（以 `M` 或 `m` 开头），且任何字形提取后边界误差均 $\le 0.05\text{ sp}$。

---

## PATH-02：零字体独立 `<path>` SVG 输出（Display / Compact / Micro）
- **置信度**：`[STANDARD]`
- **数学定义**：
  1. 当渲染选项传入 `standalone: true` 时，`emitSvg` 与 `compileMicro` 将原本的 `<text font-family="Bravura, serif">` 替换为直接内联的矢量 `<path>`：
     $$\text{scale} = \frac{4 \cdot \text{item.scale} \cdot \text{pxPerSp}}{\text{unitsPerEm}}$$
     ```xml
     <path class="notula-glyph notula-<role>" data-glyph="<name>" transform="translate(gx,gy) scale(s)" d="..." fill="..." />
     ```
  2. 不生成 `<defs>` 与 `#id` 引用，确保同一 HTML/Markdown 页面中同时存在数十个 Notula `<svg>` 片段时零 DOM ID 冲突。
  3. 文本标注层在 `standalone: true` 下退化为纯系统通用衬线栈 `Georgia, 'Times New Roman', serif`，实现 100% 无外链字体、可离线粘贴进 Obsidian / PPT / Figma / 任意浏览器。
- **可测不变量**：
  - `renderToString(src, { standalone: true })` 与 `renderMicroToString(expr, { standalone: true })` 产物中**绝对不含** `font-family="Bravura` 与 `<text class="notula-glyph`，且完整保留 `data-hl` 与 `fill` 教学高亮语义。

---

## AUD-01：纯函数确定性试听时间线映射（`buildPlaybackTimeline`）
- **置信度**：`[STANDARD]`
- **规则出处**：ISO / MIDI 音高与十二平均律基准（$f = 440 \cdot 2^{(\text{midi} - 69)/12}\text{ Hz}$）
- **数学定义**：
  1. 给定 `ScoreIR` 与参数 `{ bpm = 100, expandRepeats = true }`，按 `secPerWhole = (60 / bpm) * 4` 将有理数拍位 `beatStart` 与时值 `duration` 精确映射为秒级调度事件。
  2. 当 `expandRepeats = true` 时，自动识别 `|: ... :|` 与 `:|: ... :|` 构造小节回放序列，将重复乐段展开两次执行。
  3. **跨小节 / 跨系统 / 局部和弦延音线合并**：按 `(occurrenceIdx, eventId, diatonicPitch, alter)` 追踪 `StaffIR.ties` 链；仅合并实际被 `~` 连接的声部音高时长，和弦中未连线的其余声部音符正常再次发声。
  4. **倚音前置**：若宿主音符携带 `gracePrefix`，按 `graceDur = min(0.075s, hostDur * 0.35 / k)` 在宿主音起始前紧凑前置触发（高音与低音所有谱表、双声部事件统一按实际发声时间与 MIDI 排序）。
- **可测不变量**：
  - 在 `bpm = 120` 下四分音符精确占 `0.5 s`、三连音八分音符精确占 `1/6 s`；
  - `A4`（MIDI `69`）对应 `440.000 Hz`；
  - `<c' e'>4 ~ <c' f'>4` 精确产出 3 个发声事件（`c'` 持续 `1.0 s`，`e'` `0.5 s`，`f'` 于 `0.5 s` 起音持续 `0.5 s`）。

---

## AUD-02：轻量零资源 Web Audio 合成播放器（`NotulaPlayer`）
- **置信度**：`[STANDARD]`
- **设计要求**：
  - 纯 Web Audio API 合成（零 MP3 / SoundFont 加载）：支持 `'piano'`（基频三角波 + 柔和二倍泛音 + 动态低通滤波器 + 柔和 ADSR + 主通道限幅压缩器）、`'triangle'` 与 `'sine'`。
  - 提供完整生命周期控制：`play()`, `stop()`, `isPlaying()`, `onEvent(activeEventIds, elapsedSec)`, `onEnd()`；随时调用 `stop()` 立即平滑静音并清理全部定时器与振荡器节点。

---

## ECO-01：Markdown / Rehype / 自动渲染与 Obsidian 插件集成契约
- **置信度**：`[STANDARD]`
- **设计要求**：
  1. 严格零第三方运行期依赖：
     - **围栏代码块**：```` ```notula ````（支持 `compact` / `maxWidth=64` 等行首参数）默认以 `standalone: true` 同步渲染，避免和 KaTeX `$...$` 数学语法冲突。
     - **行内代码**：`` `notula:<expr>` `` 路由至 `Micro-Inline`（1.2–1.6 em），`` `notula-compact:<dsl>` `` 路由至 `Compact-Inline`（`sizeUnit: 'em'`）。
  2. 提供三大直接可用接口：
     - `notulaMarkdownItPlugin`（兼容 `markdown-it`）
     - `createRehypeNotulaPlugin`（零依赖 HAST 树转换器，兼容 `unified` / `rehype`）
     - `renderNotulaInElement`（类似 KaTeX `renderMathInElement`，支持按容器实测宽度换算响应式 `maxWidth` 及可选 `ResizeObserver`）。
  3. 于 `examples/obsidian-plugin/` 提供开箱可用的 Obsidian 社区插件参考实现（支持响应式宽度与点击试听）。
