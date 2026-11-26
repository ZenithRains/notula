# Spec 13 — 零字体独立 SVG Path 导出、Web Audio 试听与生态集成

本规范定义 Notula Phase 4（v0.5.0）的三大生态与教学交付能力：零字体独立 SVG 矢量路径导出（`PATH-01`–`PATH-02`）、确定性 Web Audio 试听引擎（`AUD-01`–`AUD-02`）及零依赖 Markdown / Rehype / Obsidian 集成层（`ECO-01`）。

---

## PATH-01：Bravura 1.482 官方字形轮廓提取与边界核验
- **置信度**：`[VERIFIED-SMUFL]`
- **规则出处**：Steinberg Official `Bravura.otf` (SIL OFL 1.1) 与 [smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)
- **数学定义**：
  1. 构建期提取管线（`npm run metrics:extract`）严格保持**先度量后路径**顺序：`node scripts/extract-smufl-metrics.mjs && node scripts/extract-smufl-paths.mjs`，确保路径生成依赖的最新 `smufl-mvp-metrics.json` 与 `bravura-metrics.ts` 已先落地。
  2. 工具脚本 [extract-smufl-paths.mjs](file:///Users/catoarcus/Scores/scripts/extract-smufl-paths.mjs) 从官方 `Bravura.otf`（`unitsPerEm = 1000`，即 `1 sp = 250 fu`）按 SMuFL PUA Unicode 码位提取全部 79 个核心字形的矢量路径 `d`，使用 Y 轴朝下的标准 SVG 坐标原点提取 `glyph.getPath(0, 0, unitsPerEm)`（不额外引入 `@font-face` 或运行期字体解析库），生成 `src/metrics/bravura-glyph-paths.ts`。
  3. 对每一个提取字形强制校验几何包络：
     $$\max\left(\left|\frac{x_1}{250} - bBoxSW_x\right|,\; \left|\frac{x_2}{250} - bBoxNE_x\right|,\; \left|\frac{-y_2}{250} - bBoxSW_y\right|,\; \left|\frac{-y_1}{250} - bBoxNE_y\right|\right) \le 0.05\text{ sp}$$
- **可测不变量**：
  - 79 个 `SmuflGlyphName` 全部拥有非空合法 SVG Path 字符串（以 `M` 或 `m` 开头），且任何字形提取后边界误差均 $\le 0.05\text{ sp}$；`metrics:extract` 先执行 `extract-smufl-metrics.mjs` 再执行 `extract-smufl-paths.mjs`。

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
  4. **SVG Emitter 数值与 XML 转义安全边界**：`emitSvg` 对渲染参数执行有限数夹紧（`pxPerSp` 夹紧 `[1, 200]` 默认 `10`、`emPerSp` 夹紧 `[0.05, 2]` 默认 `0.22`、`paddingX`/`paddingY` 夹紧 `[0, 50]`），`fmt(n)` 对非有限数回退 `'0'`，`escapeXml` 完整转义 `&`、`<`、`>`、`"` 与 `'`（`&apos;`）。
  5. **共享 `SvgElementNode` 树与零双重转义 HAST 输出**：`emitSvg` / `emitSvgHast`（Display / Compact）与 `compileMicro` / `compileMicroHast`（Micro）内部统一先构建仅包含原始未转义属性字符串与原始文本子节点的 `SvgElementNode` 树：
     - `serializeSvgNode` 仅在序列化 SVG 字符串时执行一次 `escapeXml`；
     - `svgNodeToHast` 直接生成标准 HAST `element` 节点（`{ type: 'element', tagName, properties, children }`，文本子节点 `{ type: 'text', value: rawText }`，绝不产生 `type: 'raw'`），并遵循 `property-information/lib/svg.js` 属性映射：`class` -> `className: string[]`、`font-family` -> `fontFamily`、`font-size` -> `fontSize`、`font-style` -> `fontStyle`、`font-weight` -> `fontWeight`、`text-anchor` -> `textAnchor`、`stroke-width` -> `strokeWidth`、`stroke-linecap` -> `strokeLineCap`、`stroke-dasharray` -> `strokeDashArray`、`data-glyph` -> `dataGlyph`、`data-hl` -> `dataHl`，保留 `viewBox`、`xmlns`、`width`、`height`、`style`、`fill`、`stroke`、`d`、`x`、`y`、`x1`、`y1`、`x2`、`y2`、`r`、`cx`、`cy`、`points`、`transform`。
- **可测不变量**：
  - `renderToString(src, { standalone: true })` 与 `renderMicroToString(expr, { standalone: true })` 产物中**绝对不含** `font-family="Bravura` 与 `<text class="notula-glyph`，且完整保留 `data-hl` 与 `fill` 教学高亮语义。
  - `emitSvgHast` 与 `compileMicroHast` 输出树中不存在任何 `type: 'raw'` 节点，且原始文本与属性值（含 `'`、`"`、`<`、`>`、`&`）不被预先 XML 转义。

---

## AUD-01：纯函数确定性试听时间线映射（`buildPlaybackTimeline`）
- **置信度**：`[STANDARD]`
- **规则出处**：ISO / MIDI 音高与十二平均律基准（$f = 440 \cdot 2^{(\text{midi} - 69)/12}\text{ Hz}$）
- **数学定义**：
  1. **参数安全校验**：给定 `ScoreIR` 与参数 `{ bpm = 100, expandRepeats = true }`，先将 `bpm` 经 `Number.isFinite` 校验并夹紧至 `[10, 600]`（非法 `NaN`、`Infinity`、`<= 0` 或极小正数 `Number.MIN_VALUE` 均安全回退至 `100` 或夹紧，防止 `secPerWhole = (60 / bpm) * 4` 溢出为 `Infinity`/`NaN`）。
  2. **反复展开与上限保护**：当 `expandRepeats = true` 时，自动识别 `|: ... :|` 与 `:|: ... :|` 构造小节回放序列，将重复乐段展开两次执行；总回放小节展开次数上限为 **`MAX_PLAYBACK_OCCURRENCES = 512`**，防止重复轰炸（DoS）。
  3. **同小节与跨小节延音线链（`visited` 去重 + 精确拍位连续性校验）**：
     - 按 `(occIdx, eventId, diatonicPitch, alter)` 构成唯一实例键追踪 `StaffIR.ties` 链（兼容同小节内复音/多音符延音链以及跨小节、跨反复展开）。
     - 每条延音线链初始化 `visited = new Set<string>()` 并先注入起点键；每次沿链推进前同时检查两项条件：
       1. `visited.has(nextOccKey)` 为假；
       2. **有理拍位严格连续**：同小节出现内要求 `curEntry.beatEnd == nextEntry.beatStart`；跨相邻播放小节（`nextOccIdx === curOccIdx + 1`）要求 `curEntry.beatEnd == curEntry.measureEnd` 且 `nextEntry.beatStart == 0`（仅在有理加法溢出时退化为 `<= 1e-6 s` 秒差兜底），杜绝因另一声部微小华彩/连音时值造成的微秒级间隙被误吸合并。
     - 满足条件才累加 `nextEntry.durSec` 并同时写入 `visited` 与 `absorbedTargets`；链遍历受 `orderedNotes.length + 1` 步数守卫保护，杜绝循环或重复累加时长。
     - 仅合并实际被 `~` 连接的声部音高时长，和弦中未连线的其余声部音符正常再次发声。
  4. **倚音前置**：若宿主音符携带 `gracePrefix`，按 `graceDur = min(0.075s, hostDur * 0.35 / k)` 在宿主音起始前紧凑前置触发（高音与低音所有谱表、双声部事件统一按实际发声时间与 MIDI 排序）。
- **可测不变量**：
  - 在 `bpm = 120` 下四分音符精确占 `0.5 s`、三连音八分音符精确占 `1/6 s`；传入 `bpm: NaN`、`Infinity` 或 `Number.MIN_VALUE` 时不产出 `NaN`/`Infinity` 时间戳。
  - `A4`（MIDI `69`）对应 `440.000 Hz`；
  - `<c' e'>4 ~ <c' f'>4` 精确产出 3 个发声事件（`c'` 持续 `1.0 s`，`e'` `0.5 s`，`f'` 于 `0.5 s` 起音持续 `0.5 s`）；同小节三连延音 `c'4 ~ c'4 ~ c'4`（及含反复展开）精确合并为单个 `3/4` 音符且总时长无重复叠加。
  - 反复展开总小节数绝不超过 `512`。

---

## AUD-02：轻量零资源 Web Audio 合成播放器（`NotulaPlayer`）
- **置信度**：`[STANDARD]`
- **设计要求**：
  - 纯 Web Audio API 合成（零 MP3 / SoundFont 加载）：支持 `'piano'`（基频三角波 + 柔和二倍泛音 + 动态低通滤波器 + 柔和 ADSR + 主通道限幅压缩器）、`'triangle'` 与 `'sine'`。
  - **音量与速度安全夹紧**：`options.volume` 经 `Number.isFinite` 校验并夹紧至 `[0.02, 1]`（默认 `0.35`），并将夹紧后的合法 `bpm` 传入 `buildPlaybackTimeline`。
  - 提供完整生命周期控制：`play()`, `stop()`, `isPlaying()`, `onEvent(activeEventIds, elapsedSec)`, `onEnd()`；随时调用 `stop()` 立即平滑静音并清理全部定时器与振荡器节点。

---

## ECO-01：Markdown / Rehype / 自动渲染与 Obsidian 插件集成契约
- **置信度**：`[STANDARD]`
- **设计要求**：
  1. **严格零第三方运行期依赖与无环模块分层**：
     - `src/render.ts` 独立承载 `CompileResult`、`RenderOptions`、`compile`、`renderToString`、`renderToHast` 与 `render`；`src/index.ts` 对外统一重导出。
     - `src/integrations/markdown.ts` 仅从 `../render.js`、`../svg/emitter.js`、`../micro/micro.js` 导入，**严禁导入 `../index.js`**，消除 `index <-> integrations` 循环依赖并确保 `dist-lib/audio.js` 静态闭包绝不拉入排版、字形路径或 Markdown 集成代码。
     - **围栏代码块**：```` ```notula ````（支持 `compact` / `micro` / `maxWidth=64` 等行首参数）默认以 `standalone: true` 同步渲染，避免和 KaTeX `$...$` 数学语法冲突。
     - **行内代码**：`` `notula:<expr>` `` 路由至 `Micro-Inline`（1.2–1.6 em），`` `notula-compact:<dsl>` `` 路由至 `Compact-Inline`（`sizeUnit: 'em'`）。
  2. **XSS 防护与集成参数校验**：
     - 在 `notulaMarkdownItPlugin` 的 **`fence` 与 `code_inline` 两条异常/降级回退分支**中，必须通过 `escapeHtml` 转义 `&`、`<`、`>`、`"`、`'`，禁止将未转义的用户源码直接拼接进 `<pre><code>...</code></pre>` 或 `<code>...</code>`；
     - 在调用 `renderToString` / `renderToHast` 或换算行宽前，强制校验集成数值选项：`defaultPxPerSp` 夹紧 `[4, 64]`（默认 `12`）、`maxWidthSp` 夹紧 `[12, 500]`（非有限或非法时为 `undefined`）、`emPerSp` 夹紧 `[0.05, 2]`（默认 `0.25`）。
  3. 提供三大直接可用接口：
     - `notulaMarkdownItPlugin`（兼容 `markdown-it`）
     - `createRehypeNotulaPlugin`（零依赖 HAST 树转换器，兼容 `unified` / `rehype`）：在 Display、Compact 与 Micro（Font 与 Standalone）全模式下**一律**输出标准 HAST 元素 `{ type: 'element', tagName: 'div' | 'span', properties: { className: [...] }, children: [svgHastNode] }`（绝不产出 `type: 'raw'`），并解析可选 `code.data?.meta` 围栏参数（`parseFenceParams('notula ' + meta)`）。
     - `renderNotulaInElement`（类似 KaTeX `renderMathInElement`）：当 `autoResize: true` 且 `options.maxWidthSp === undefined` 时，创建单个 `ResizeObserver` 维护 `Map<Element, Set<BlockRecord>>`（支持多个代码块共享同一宿主容器），仅重绘 `entry.target` 对应的代码块；将有效宽度按 `0.5 sp` 量化（`Math.floor(Math.max(24, rawW / pxPerSp - 2) * 2) / 2`），跳过 `rawW <= 0`（隐藏元素不污染已缓存宽度）与量化宽度未变化的回调；`destroy()` 断开观察器并清空映射表。
  4. 于 `examples/obsidian-plugin/` 提供开箱可用的 Obsidian 社区插件参考实现：通过 `ctx.addChild(...)` 注册每块 `MarkdownRenderChild` 兼容清理并在 `onunload()` 中销毁全部观察器与停止播放；容器尺寸变化时仅更新 `stage.innerHTML`，保证工具栏 `Play`/`Stop` 按钮状态与事件监听持续有效。
- **可测不变量（Invariants）**：
  - 包含 `<script>` / `"` / `'` 的恶意输入在 ```` ```notula ```` 围栏或 `` `notula:<expr>` `` 行内代码触发解析/渲染回退时，HTML 输出中绝不出现未转义 `<script>` 或裸引号。
  - `defaultPxPerSp: NaN`、`maxWidthSp: Infinity`、`emPerSp: -5` 均被夹紧或安全回退，不产生 `NaN` 宽度或 `Infinity` 样式属性。
  - `createRehypeNotulaPlugin` 所替换生成的所有 Notula 子树节点中零 `type: 'raw'` 节点（上游传入的非 Notula 既有 `raw` 节点保持原样透传）；`dist-lib/audio.js` 的静态导入闭包与 sourcemap 不包含 `layout/`、`bravura-glyph-paths` 或 `integrations/`。
- **黄金测试乐句（Golden Test Snippets）**：
  ```markdown
  ```notula compact maxWidth=64
  \clef treble \time 3/4 c'4 ~ c'4 d'4 | e'2. |.
  ```

  行内示例：`notula:\rn "V^6_5/V"` 与 `notula-compact:c'4 e'4 g'4`
  ```
