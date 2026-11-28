# Spec 13 — 零字体独立 SVG Path 导出、Web Audio 试听与生态集成

本规范定义 Notula Phase 4（v0.5.0）及后续生态交付能力：零字体独立 SVG 矢量路径导出（`PATH-01`–`PATH-02`）、确定性 Web Audio 试听引擎、连续力度包络、实时跟随高亮、分段速度时钟、一二房回放隔离、装饰音、踏板物理延音、和弦琶音滚动发声、呼吸/顿音分句缩尾与杆上震音快速分拍实现（`AUD-01`–`AUD-12`）、零依赖 Markdown / Rehype / Obsidian 集成层（`ECO-01`）以及预打包 Obsidian 社区发布插件契约（`EXT-01`）。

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
  - 纯 Web Audio API 合成（零 MP3 / SoundFont 加载）：支持 `'piano'`（基频三角波 + 柔和二倍泛音 + 动态低通滤波器 + 比例包络 ADSR + 主通道限幅压缩器）、`'triangle'` 与 `'sine'`。
  - **比例包络、短时值保真与 `fp` 二段衰减**：
    - `dur = Math.max(0.004, ev.durationSec * (ev.sustainVelocity === undefined ? 0.96 : 1))`（严禁强制 `40 ms` 最低时长，确保 600 BPM 32 分跳音保留清脆短促听感）；
    - `attack = Math.min(0.008, dur * 0.25)`，`release = Math.min(0.06, Math.max(0.004, dur * 0.28))`，`peakGain = Math.min(0.32, 0.24 * velocity)`；
    - 当 `ev.sustainVelocity !== undefined`（如 `\fp`）时，在 `dropTime = Math.min(startTime + dur, startTime + attack + Math.min(0.04, dur * 0.25))` 快速线性降至 `sustainGain = Math.min(0.32, 0.24 * ev.sustainVelocity)`，随后指数衰减至 `Math.max(0.0005, sustainGain * 0.85)`；
    - 常规音符延音衰减终点采用比例地板 `Math.max(0.0005, peakGain * 0.45)`（替代固定 `0.015` 下限），使 `ppp`/`pp` 保持轻柔动态对比。
  - **音量与速度安全夹紧**：`options.volume` 经 `Number.isFinite` 校验并夹紧至 `[0.02, 1]`（默认 `0.35`），并将夹紧后的合法 `bpm` 传入 `buildPlaybackTimeline`。
  - 提供完整生命周期控制：`play()`, `stop()`, `isPlaying()`, `onEvent(activeEventIds, elapsedSec)`, `onEnd()`；随时调用 `stop()` 立即平滑静音并清理全部定时器与振荡器节点。

---

## AUD-03：奏法时值门控、力度状态机、共用延长音时钟与起首倚音前置
- **置信度**：`[STANDARD]`（局部经验权重 `[VERIFY-BOOK]`）
- **规则出处**：MIDI 力度映射习惯、记谱反复回放语义与多谱表同步时钟原则。
- **数学定义**：
  1. **全谱共用延长音时钟（Shared Score-Wide Fermata Clock）**：
     - 遍历展开后的每个播放小节出现次序 `occIdx`，收集**所有谱表与所有声部**中携带 `fermata` 的音符、和弦与**休止符**事件；
     - 在每个触发事件的有理释放时刻 `release = beatStart + duration` **正前方**插入延长音保持量 `holdSec = 0.5 * eventWrittenDurSec`（同一 `occIdx` 内若多个谱表/声部在相同有理释放点同时带有延长音，取 `max(holdSec)`；不同释放点逐次累加）；
     - 全部小节起始时间、音符起音时间、发声结束时间与 `totalDurationSec` 一律经此共用时钟映射，确保多声部与大谱表严格同步（例如 120 BPM 下上方 `c'2\fermata` 配下方四分音符 `c4 d4 e4 f4`，下方起音时刻严格为 `0, 0.5, 1.5, 2.0 s`）；且事件自身的 `fermata` 覆盖本段上的 `staccato` / `marcato` 缩短门控。
  2. **起首倚音前置（Opening Grace Pre-Roll）**：
     - 倚音按 `graceStart = hostStartSec - totalGrace` 排布（取消 `Math.max(0, ...)` 硬截断）；若全谱存在任意 `startSec < 0` 的倚音，计算 `minRawStart` 并将全谱所有事件的 `startSec` 与 `totalDurationSec` 统一前移 `-minRawStart`，保证多音起首倚音（如 `\grace { d16 e16 } c4`）顺序不重叠且多谱表第 0 拍保持严格对齐；倚音力度随当前宿主稳态力度缩放（`Math.max(0.10, steadyVel * 0.76)`）。
  3. **分谱表时序拍位切片力度状态机与反复回跳恢复**：
     - 对每张谱表按展开次序 `occIdx` 与升序有理拍位切片 `beatStart` 顺序扫描全部事件（包含 `rest` 与 `spacer`）；
     - 进入反复片段起点时保存当前谱表稳态力度 `savedSteadyVel`，遇向后反复回跳（`:|` / `:|:` 第一遍结束）时恢复 `savedSteadyVel`，彻底防止第一遍末尾的 `\f` 泄漏至第二遍未标注开头的段落；
     - **稳态力度映射表**（默认 `mf = 0.72`）：`ppp: 0.24`、`pp: 0.34`、`p: 0.46`、`mp: 0.59`、`mf: 0.72`、`f: 0.84`、`ff: 0.94`、`fff: 1.00`；
     - **`\sfz`**：仅对当前拍位新起音计算瞬态力度 `Math.min(1.0, Math.max(0.92, steadyVel + 0.22))`，**不改变** `steadyVel`；
     - **`\fp`**：起音 `velocity = 0.88`，写出 `AudioNoteEvent.sustainVelocity = 0.46`，并将后续事件 `steadyVel` 更新为 `0.46`（`p`）。
  4. **延音线链首尾分离映射与 `4 ms` 时值地板**：
     - 起音力度增益仅取自延音线链**首段**（`accent: * 1.20`、`marcato: * 1.30`，整体夹紧 `<= 1.0`）；
     - 时值门控倍率仅取自延音线链**末段**（`fermata: 1.00` > `staccato + tenuto: 0.75` > `staccato: 0.50` > `marcato: 0.70` > `tenuto / unmarked: 1.00`），且仅作用于末段映射时长：$$\text{soundingDur} = \text{priorMappedDur} + \text{terminalMappedDur} \times \text{gate}$$
       （例如 120 BPM 下 `c'4-> ~ c'4-.` 在 `1.0 s` 记谱跨度上发声 `0.5 + 0.5 * 0.5 = 0.75 s`）；
     - 音符最短时长地板由 `0.03 s` 下调至 **`MIN_NOTE_DURATION_SEC = 0.004 s`（4 ms）**，保证 600 BPM 下 32 分跳音（`6.25 ms`）与普通 32 分音（`12.5 ms`）保持可区分时长。
- **可测不变量（Invariants）**：
  - `ppp..fff` 严格单调递增；`\sfz` 后接无标记音符恢复此前 `steadyVel`；`\fp` 后接无标记音符稳定为 `0.46`；`|: c'2 d'2 | e'2 f'2\f :|` 第二遍 `c'2` 力度为 `0.72`。
  - 120 BPM 下 `c'2\fermata d'2` 配下方 `c4 d4 e4 f4` 时，下方音符 `startSec` 精确为 `[0, 0.5, 1.5, 2.0]`。
  - 600 BPM 下 `c'32-.` 产出 `durationSec === 0.00625 s`（`< 0.03 s` 且 `>= 0.004 s`）。

---

## AUD-04：`AudioContext` 时钟实时试听高亮与 DOM/HAST 音符溯源契约
- **置信度**：`[STANDARD]`
- **规则出处**：Web Audio `AudioContext.currentTime` 时钟同步语义、`POLY-03` 同度合并契约与非侵入式 CSS 类状态管理。
- **数学定义与接口契约**：
  1. **布局溯源注入（`sourceId` / `sourceIds` -> `data-event-id` / `dataEventId`）**：
     - 发声元素及其归属事件图形（`notehead`、`flag`、`dot`、`accidental`、`stem`、`ledgerLine` 以及**单音短倚音斜线** `graceSlash`）携带归属事件 ID（`sourceId` / `sourceIds`）。
     - `emitSvg` / `emitSvgHast` 通过 `applyEventIdAttr` 将去重非空 ID 以空格分隔写入 `data-event-id`（覆盖 Font `<text>`、Standalone `<path>`、`stem`/`ledgerLine` `<rect>` 与单音 `graceSlash` `<line>`），并在 `SVG_ATTR_TO_HAST` 中映射为 `dataEventId`。
     - **跨声部同度合并双归属（`POLY-03`）**：合并为单符头的同度音由 `v1` 承载 `sourceIds = [v1.event.id, v2.event.id]`（输出如 `data-event-id="ev-1 ev-4"`）作用于共享 `notehead`、`accidental`、`ledgerLine` 与 `dot`，而两个声部各自保留独立单归属的 `stem`（`ev-1` 与 `ev-4`）与 `flag`。
     - **中性与共享图形豁免**：共用的 `beam`（`<polygon>`）、`tie` / `slur`（`<path>`）、`tupletBracket` / `tupletDigit`、多音成杠短倚音斜线（`graceSlash`）、奏法/力度/指法/休止符（`articulation`、`dynamic`、`fingering`、`rest`）与文本标注**绝不输出** `data-event-id`。
  2. **视觉时间跨度（`PlaybackVisualSpan` & `PlaybackTimeline.visualSpans`）**：
     - `buildPlaybackTimeline` 额外输出 `visualSpans: readonly PlaybackVisualSpan[]`（含 `{ eventId, startSec, endSec }`），准确涵盖延音线合并跨度、共用延长音时钟保持（`AUD-03`）与起首倚音前置平移。
  3. **`AudioContext` 时钟驱动回调（`AudioPlayerOptions.onActiveEvents`）**：
     - `NotulaPlayer` 新增 `onActiveEvents?: (activeEventIds: readonly string[], elapsedSec: number) => void`（保留 `onEvent` 兼容）；
     - 播放期间以 `ctx.currentTime - baseStart` 为唯一时钟基准，借助 `requestAnimationFrame`（无宿主 `rAF` 时安全降级）比对 `visualSpans` 集合变化并仅在激活事件集合改变时回调 `onActiveEvents(activeIds, elapsedSec)`，在 `stop()` 与播放结束时清理调度并复位高亮。
  4. **Class-Only 高亮控制器（`attachPlaybackHighlight`）**：
     - 从 `notula` 与 `notula/audio` 统一导出 `attachPlaybackHighlight(root, options?) -> PlaybackHighlightController { update, onActiveEvents, onEvent, onEnd, clear, dispose }`；
     - 扫描 `root` 下带 `data-event-id` 的元素按空格分词建立多归属索引；切换激活状态时**仅增删 `.notula-playing` CSS 类**，严禁改写元素内联 `fill` / `stroke` 属性，从而在清除 `.notula-playing` 后无损恢复 `@hl` 教学着色；
     - 宿主样式仅匹配发声类选择器：`.notula-score .notula-playing.notula-{notehead,flag,dot,accidental,stem,ledgerLine}`（`fill: var(--accent) !important`）与 `.notula-score .notula-playing.notula-graceSlash`（`stroke: var(--accent) !important`）；
     - Playground `Copy SVG` 读取编译缓存 `lastCompiledRes.svg`，`Download .svg` 导出零字体纯函数 `standalone: true` SVG（二者均**禁止读取预览 DOM 的 `innerHTML`**），杜绝瞬态 `.notula-playing` 类污染导出产物；Obsidian 插件维护 `activeBlock` 单例与 `stopActiveBlock()` 保证多块互斥播放、多窗口宿主文档样式注入及 `ResizeObserver`/卸载安全清理。
- **可测不变量（Invariants）**：
  - Font SVG（`<text>`）、Standalone Paths SVG（`<path>`）、HAST（`dataEventId`）、`stem`/`ledgerLine`（`<rect>`）及单音 `graceSlash`（`<line>`）均携带准确 `data-event-id`；`beam`、`tie`、`slur`、`tupletBracket`、`tupletDigit` 及多音成杠 `graceSlash` 均不携带 `data-event-id`。
  - `<< { c'4-. r4 r2 } \\ { c'4 r4 r2 } >>` 的合并符头及加线输出 `data-event-id="ev-1 ev-4"`，而两声部各自符干仅分别携带 `ev-1` 与 `ev-4`。
  - 多块同时交互时点击新块 Play 立即停止旧块、将旧块按钮重置为 `'Play'` 并清除其高亮。

---

## AUD-05：渐强/渐弱连线连续增益包络（`GainContourPoint` & `contourGain`）
- **置信度**：`[STANDARD]`（无终点力度默认步进 `±0.18` 为 `[VERIFY-BOOK]`）
- **规则出处**：`AUD-03` 共用延长音时钟与分段线性动态包络模型。
- **数学定义**：
  1. **分谱表连续力度轮廓 $v(t)$**：
     - 同时兼容 `expandRepeats: true` 与 `expandRepeats: false`：对每个 `StaffIR.hairpins` 中的 `HairpinIR`，在展开步序 `steps` 中匹配连续完整的小节穿越段（`startMeasure..endMeasure` 无中途反复回跳 `restoreOnEntry`），经共用延长音时钟映射为播放秒区间 $[t_0, t_1]$（要求 $t_1 > t_0$）。
     - 按时间递增建立分谱表分段线性轮廓段 `ContourSegment[]`：
       - **起点力度 $v_0$**：取 $t_0$ 处先结算前序终止与同时刻稳态力度（含前一个裸 `\!` 持久力度或同拍位稳态记号）后的有效稳态力度；
       - **终点力度 $v_1$**：若 `hp.endReason === 'dynamic'`，取 `STEADY_DYNAMIC_VELOCITIES[hp.endDynamic]`；否则（裸 `\!`）取 `clamp(v_0 + (kind === 'cresc' ? 0.18 : -0.18), 0.24, 1.00)` `[VERIFY-BOOK]`，并于 $t_1$ 之后持久成为 `steadyVel`；
       - **连续时间推进**：休止符（`rest`）、空白占位符（`spacer`）及 `fermata` 保持时间均通过共用播放时钟自然推进 $\frac{t - t_0}{t_1 - t_0}$；
       - **反复边界恢复**：遇向后反复回跳 `restoreOnEntry` 时清除任何未闭合并恢复入口 `savedSteadyVel`，严禁跨越反复线泄漏未完成轮廓。
  2. **起音采样、瞬态 `sfz`/`fp` 与倚音**：
     - 音符起音名义力度 `velocity` 采样起音时刻的轮廓值（叠加以首段 `accent`/`marcato` 增益）；在包含 hairpin 的谱表上，当倚音真实前置播放时刻 `gStart` 落入活跃 hairpin 轮廓段或跨越反复回归边界的预置前滚区（`entry.restoreOnEntry && gStart < occStartSec`）时按 `gStart` 时刻采样连续轮廓，无 hairpin 的谱表及其他情形保持 `AUD-03` 主音稳态基值规则（`Math.max(0.10, baseVel * 0.76)`）；
     - `\sfz` 处于激活 hairpin 内时，保持瞬态强起音 `Math.min(1.0, Math.max(0.92, contourAtBeat + 0.22))` 且写出 `sustainVelocity = contourAtBeat`（hairpin 外保持 `sustainVelocity = undefined`），且不改变轮廓走势；`\fp` 仅在 hairpin 外或显式 `\!` 后出现并独立重置 `steadyVel = 0.46`。
  3. **延音线合并与门控后归一化 `gainContour`**：
     - 在**延音线合并与末段门控**确定最终 `[startSec, startSec + durationSec]` 之后，仅对重叠至少一段 hairpin 轮廓且存在非零斜率（`isHairpin && |v1 - v0| > 1e-9`）或段落间阶跃跳变（`|v_next.v0 - v_prev.v1| > 1e-9`，例如在延音中途遇 `\!\fp` 复位）的非倚音发声 `AudioNoteEvent` 生成 `gainContour: readonly GainContourPoint[]`（`{ offsetSec, multiplier }`）。
     - 所有倍率一律除以起音稳态参考值 `steadyAtAttack` 归一化，避免与 `ev.velocity` 双重相乘：首点 `{ offsetSec: 0, multiplier: 1 }`，保留 `(0, durationSec)` 内全部轮廓拐点（遇同 `offsetSec` 阶跃跳变时同时保留跃变前末点与跃变后新起点），末点 `{ offsetSec: durationSec, multiplier: contour(end) / steadyAtAttack }`；由于 `offsetSec` 相对 `ev.startSec`，天然对起首倚音前置平移 `shiftSec` 不变。
  4. **`NotulaPlayer` 单串联 `contourGain` 调度**：
     - 在 `scheduleNote` 中，若 `ev.gainContour` 存在且含多点（或非 `1` 倍率），在共享 `env` 之后串联单个 `contourGain = ctx.createGain()`（`env.connect(contourGain); contourGain.connect(dest)`，使 `'piano'` 双振荡器共同受控且不改变 ADSR、`stop()` 或 `visualSpans`）。
     - 对首点及任何同 `offsetSec` 阶跃跳变点调用 `setValueAtTime(max(0.01, mult_i), startTime + offset_i)`（避免斜坡抹平 `\fp` 阶跃），其余推进时刻依次调用 `linearRampToValueAtTime(max(0.01, mult_i), startTime + offset_i)`，末点自然保持至包络释音结束。
- **可测不变量（Invariants）**：
  - `c'2\p\< ~ c'4 d'4\f` 仅产生 1 个 `c'` 振荡器起音事件并在单串联 `contourGain` 上完成连续斜坡；跨 `\p\< ... \f\> ... \pp` 的延音链产出包含中间拐点的多段 `gainContour`。
  - 大谱表共用 `fermata` 保持或休止符延长期间，另一谱表的 hairpin 按实际流逝播放秒连续推进；裸 `\!` 产生活性 `±0.18`（夹紧 `[0.24, 1.00]`）并持久影响后续音符及后续 hairpin。
  - 反复第 2 遍恢复入口稳态力度与轮廓；`expandRepeats: false` 仅生成单遍轮廓；`\sfz` 在 hairpin 内保留瞬态强音同时连续缩放；`\fp` 独立重置为 `0.46`；在含 hairpin 的谱表上，倚音于落入活跃 hairpin 轮廓段或跨越反复回归边界预置前滚区（`entry.restoreOnEntry && gStart < occStartSec`）时按真实前置播放时间 `gStart` 采样，无 hairpin 的谱表及其他情形回退至 `AUD-03` 主音稳态基值规则，且起首倚音平移下 `gainContour.offsetSec` 保持不变。

---

## AUD-06：分段常值速度时钟（Piecewise-Constant Tempo Clock）
- **置信度**：`[STANDARD]`
- **规则出处**：`TEMPO-01` (`ScoreIR.tempos`)、`AUD-03` 共用延长音时钟与分段常值有理拍-秒积分模型。
- **数学定义**：
  1. **显式固定覆盖 vs 谱面速度驱动**：
     - 当 `options.bpm !== undefined && Number.isFinite(options.bpm)` 时，将其夹紧至 `[10, 600]` 作为唯一固定速度 `overrideBpm`，整首乐谱全程以固定 `secPerWhole = (60 / overrideBpm) * 4` 播放；
     - 否则由 `ScoreIR.tempos` 驱动分段常值速度时钟：默认初始速度 `activeQuarterBpm = 100`、`savedQuarterBpm = 100`，任何有限 `t.quarterBpm` 夹紧至 `[10, 600]`；纯文字速度记号（如 `\tempo "a tempo"`，`quarterBpm === undefined`）保持 `activeQuarterBpm` 不变。
  2. **反复保存/恢复顺序与拍段切分**：
     - 对 `steps = buildMeasureOrder(primaryMeasures, expandRepeats)` 展开的每个播放出现 `occIdx`，先于 `fermata` 积分与 `occStartSec` 累算构建 `[0, measureDurationsWhole[mIdx]]` 的 `TempoSegment[]`：
       1. 在进入 `occIdx` 时，**先执行反复保存/恢复**（`if (step.restoreOnEntry) activeQuarterBpm = savedQuarterBpm; if (step.saveOnEntry) savedQuarterBpm = activeQuarterBpm;`），**随后**再应用 `steps[occIdx].mIdx` 拍位 `0` 的速度记号，确保第一遍后半段变速不泄漏至第二遍无标记开头，同时若反复首拍自带 `\tempo` 则在恢复后正常生效；
       2. 按升序 `TempoMarkIR` 将 `[0, measureDurationsWhole[mIdx]]` 切分为 `(b0, b1, secPerWhole)` 片段（`secPerWhole = (60 / clamp(quarterBpm, 10, 600)) * 4`），小节末尾 `activeQuarterBpm` 延续至下一播放出现。
  3. **延长音积分、统一时钟映射与 `PlaybackTimeline.bpm` 契约**：
     - 每个 `fermata` 事件的记谱跨度 `[ev.beatStart, ev.beatEnd]` 经当前 `occIdx` 的分段常值速度段积分求得 `writtenDurSec`，再按 `holdSec = 0.5 * writtenDurSec` 计算保持时长（同点释放仍取 `max(holdSec)`、异点累加）；
     - `mapTimeSec(occIdx, beatRat, approxBeat)` 在 `[0, beat]` 上对 `occTempoSegments[occIdx]` 积分并叠加 `occStartSec[occIdx]` 与已到达 `occHolds[occIdx]`；所有音符起止、延音线跨度、hairpin 节点（`t = mapTimeSec`）、倚音前置与 `visualSpans` 统一由该映射导出，同时保持 `hasStaffHairpins` 的 `O(n)` 快速旁路；
     - `PlaybackTimeline.bpm` 固定报告初始有效四分音符速度：`overrideBpm ?? initialOcc0Beat0QuarterBpm ?? 100`（夹紧 `[10, 600]`）。
  4. **默认自动速度集成**：Playground 与 `examples/obsidian-plugin/main.ts` 默认不传入硬编码 `bpm`（传 `bpm: undefined`），直接遵循谱面 `\tempo` 分段速度并在无 `\tempo` 时回退 `100 BPM`；Playground 另提供可选手动 BPM 覆盖输入框。
- **可测不变量（Invariants）**：
  - `\tempo "Allegro" 4 = 120 c'2 \tempo "Meno mosso" 4. = 66 d'2 | \tempo "a tempo" e'1` 在无覆盖时产出 `tl.bpm === 120`、`c'2` 占 `1.0 s`、`d'2`（`quarterBpm = 99`）占 `120 / 99` 秒、`e'1` 保持 `quarterBpm = 99`（纯文字不复位）。
  - 跨变速区间或带有 `fermata` 的音符严格按分段速度积分计算 `writtenDurSec` 与 `holdSec = 0.5 * writtenDurSec`；反复回跳恢复入口保存的 `savedQuarterBpm`；传入 `{ bpm: 80 }` 覆盖整曲为 `80 BPM` 且 `tl.bpm === 80`。

---

## AUD-07：一二房（Volta）两遍回放、状态隔离与嵌套反复安全回退
- **置信度**：`[STANDARD]`
- **规则出处**：`REP-02` (`ScoreIR.voltas` / `ScoreIR.hasInvalidRepeats`)、`AUD-03` 反复状态快照与 `AUD-06` 分段速度时钟。
- **数学定义**：
  1. **线性与嵌套反复守卫**：
     - `buildMeasureOrder(measures, expandRepeats, voltas, hasInvalidRepeats)` 在 `expandRepeats === false` 或 `hasInvalidRepeats === true`（嵌套或重叠反复小节线触发 `IR_NESTED_REPEAT`）时，一律安全回退为线性顺序 `[0 .. min(measures.length, MAX_PLAYBACK_OCCURRENCES) - 1]`，绝不按错位反复小节线误跳。
  2. **一二房两遍展开序列**：
     - 当 `expandRepeats === true` 且 `!hasInvalidRepeats` 时，对每个有效 `VoltaRegionIR`：
       - **第 1 遍**：按顺序播放公共段 `[repeatStartMeasure .. ending1Start - 1]`，进入并播放一房 `[ending1Start .. ending1End]`（并在 `repeatStartMeasure` 入口设置 `saveOnEntry = true`）；
       - **回跳与第 2 遍**：在 `ending1End` 的 `:|` 处跳回 `repeatStartMeasure`（设置 `restoreOnEntry = true`），重播公共段 `[repeatStartMeasure .. ending1Start - 1]`，在 `ending1Start - 1` 末尾**跳过整个一房 `[ending1Start .. ending1End]`** 直跳 `ending2Start`，连续播放二房 `[ending2Start .. ending2End]`；
       - **二房出口与连环双反复**：到达 `ending2End` 后结束当前 Volta 作用域并重置下一反复起点 `repeatStart = ending2End + 1`（因此若 `ending2End` 以 `:|:` 闭合，不回跳原一二房，而是正确开启后续 `ending2End + 1` 的新反复段）。
  3. **零状态泄漏保证（State Isolation）**：
     - 第 2 遍重入 `repeatStartMeasure` 时的 `restoreOnEntry = true` 同步复位该谱表稳态力度 `steadyVel`、清除任何未闭合渐强渐弱 `activeHp = null`、并复位 `activeQuarterBpm` 至入段前快照；随后重新演进公共段且完全跳过一房（仅匹配连续相邻小节索引的跨小节 `HairpinIR` 也不在 `[ending1Start - 1 -> ending2Start]` 处误匹配）；
     - 跨小节延音线查找 `findContiguousNextEntry` 仅在相邻展开出现 `occIdx -> occIdx + 1` 上匹配且禁止跨 `restoreOnEntry` 回跳合并；一房内部的力度记号、渐强渐弱、速度变更、延音线与圆滑线绝不泄漏至第 2 遍或二房。
- **可测不变量（Invariants）**：
  - `|: c'1 | \volta 1 d'1 :| \volta 2 e'1 ||` 在 `expandRepeats: true` 下精确播放 `[0, 1, 0, 2]`（`[C4, D4, C4, E4]`），在 `expandRepeats: false` 下播放 `[0, 1, 2]`；含 `:|:` 结尾的二房继续正确展开后续反复段。
  - `|: c'1 |: d'1 :| e'1 :|`（`hasInvalidRepeats === true`）在 `expandRepeats: true` 下回退播放 `[0, 1, 2]`。
  - 在 `\volta 1` 内标注 `\f\<` / `\ff`、`\tempo 4 = 240` 或从公共小节延音进入 `\volta 1`（`c'1~ | \volta 1 c'1 :| \volta 2 d'1`）时，第 2 遍与 `\volta 2` 严格恢复公共段入口状态并保持各自音符与时长完全独立。

---

## AUD-08：装饰音（Trill / Prall / Mordent / Turn）调性感知试听实现
- **置信度**：`[STANDARD]`（步长曲线与短音回退门限为 `[VERIFY-BOOK]`）
- **规则出处**：`ORN-01` (`NoteOrChordEventIR.ornament`)、`AUD-01` 延音线合并、`AUD-05` 连续渐变包络与 `AUD-06` 分段常值速度时钟。
- **数学定义**：
  1. **和弦最高音展开规则**：
     - 对 `NoteOrChordEventIR` 仅取最高音高（最大 `midi`，同 `midi` 按最大 `diatonicPitch` 及 `alter` 稳定决断）展开 `ev.ornament`；单音取该唯一音高；和弦其余较低音高维持常规单音 `AudioNoteEvent` 全时长发声。
  2. **延音线链全跨度覆盖**：
     - 当合并延音线链首音携带 `ev.ornament`（如 `e'2\trill~ | e'2`）时，仅在起音节点实现一次（被 `absorbedTargets` 吸收的后续延续音不再触发），并以完整合并延音时长 `dur` 作为装饰音总展开时长（`trill` 在完整时长上交替震荡；`prall` / `mordent` / `turn` 在起音快速完成装饰并由本音延留剩余时长）。
  3. **调性感知自然音级邻音**：
     - 基于当前小节 `MeasureIR.key.fifths` 与主音 `PitchIR.letter`、`octave` 计算自然上邻音与下邻音：
       - 上邻音音名序号 `upIdx = (LETTER_INDEX[letter] + 1) % 7`（若 `b -> c` 则 `octave + 1`）；
       - 下邻音音名序号 `dnIdx = (LETTER_INDEX[letter] + 6) % 7`（若 `c -> b` 则 `octave - 1`）；
       - 邻音升降号查当前小节 `fifths` 调号映射表（如 G 大调 `fifths = +1` 下 `e'` 上邻音为 `f#'` MIDI `66`；F 大调 `fifths = -1` 下 `a'` 上邻音为 `bb'` MIDI `70`；C 大调 `c'` 下邻音为 `b` MIDI `59`）。
  4. **四种实现模式、短音回退门限与渐变包络采样**：
     - 当前拍长 `beatSec = 60 / segQuarterBpm` 取自当前展开出现 `occIdx` 于 `ev.beatStart` 命中的 `TempoSegment`。
     - **`trill`**：主音起音交替序列 `main -> upper -> main -> upper ...`，步长 $\text{stepSec} = \min(0.085,\; \max(0.055,\; \text{beatSec} / 8))$，贪心切分总时长 `dur`（若尾部剩余 `< stepSec * 0.5` 且已有 `>= 2` 子音，则并入末子音使末子音精确止于 `startSec + dur`）；当 `dur < 0.12 s` 时回退为单个未装饰音符。
     - **`prall`**：`main -> upper -> main`，前两子音时长 $q = \min(0.065,\; 0.22 \cdot \text{dur})$，第三子音延留 $\text{dur} - 2q$；当 `dur < 0.14 s` 时回退为单音。
     - **`mordent`**：`main -> lower -> main`，前两子音时长 $q = \min(0.065,\; 0.22 \cdot \text{dur})$，第三子音延留 $\text{dur} - 2q$；当 `dur < 0.14 s` 时回退为单音。
     - **`turn`**：`upper -> main -> lower -> main`，前三子音时长 $q = \min(0.10,\; \text{dur} / 4)$，第四子音延留 $\text{dur} - 3q$；当 `dur < 0.16 s` 时回退为单音。
     - 所有子音完整保留 `eventId`、`staffId`、`voiceId`（`visualSpans` 保持宿主整段 `[visMinStart, visMaxEnd)` 跟随高亮不变），起止时刻严格非负且单调递增并精确收尾于 `startSec + dur`；在含 hairpin 谱表上对每个子音 `[subStart, subStart + subDur]` 独立采样 `velocity` 与归一化 `gainContour`（夹紧 `[0.01, +inf)`），使渐强/渐弱连线平滑贯穿全部颤音子音。
- **可测不变量（Invariants）**：
  - G 大调 `e'4\trill` 严格产出 `64/66` 交替序列，F 大调 `a'4\prall` 产出 `[69, 70, 69]`，C 大调 `c'4\mordent` 产出 `[60, 59, 60]`，`e'4\turn` 产出 `[65, 64, 62, 64]`。
  - `<c' e' g'>2\trill` 仅对 `G4`（`67`）展开 `67 <-> 69`，而 `C4` 与 `E4` 维持 `1.0 s` 单音；`e'2\trill~ | e'2` 仅展开一次并覆盖完整 `2.0 s`；`d''2\p\<\trill~ | d''4\f` 各颤音子音呈现单调递增的起音力度与上升 `gainContour`。
  - 低于对应门限（`0.12 / 0.14 / 0.16 s`）的短音符安全回退为单一 `AudioNoteEvent`。

---

## AUD-09：钢琴延音踏板物理延音、重踩截断与大谱表跨谱联动
- **置信度**：`[STANDARD]` / `[VERIFY-BOOK]`
- **规则出处**：`PEDAL-01` (`StaffIR.pedals`)、`AUD-03` 共用延长音时钟、`AUD-06` 分段速度时钟与 `AUD-07` Volta 状态隔离。
- **数学定义**：
  1. **分谱表踏板区间收集（`[downSec, upSec]`）**：
     - 遍历展开后的播放小节出现次序 `steps: PlaybackMeasureStep[]` 为每张谱表构建踏板踩下时间区间列表：
       - **反复/Volta 境界隔离**：遇 `step.restoreOnEntry === true` 时，若当前存在活跃 `pedalDownStart !== null` 且 `occStartSec[occIdx] > pedalDownStart + 1e-12`，立即在 `occStartSec[occIdx]` 处闭合 `[pedalDownStart, occStartSec[occIdx]]` 并重置 `pedalDownStart = null`，确保一房未闭合踏板绝不泄漏至第 2 遍或二房；
       - 按时序扫描 `staff.pedals` 中归属 `step.mIdx` 的每个 `PedalMarkIR`，以共用速度+延长音时钟计算精确触发时刻 `onsetSec = mapTimeSec(occIdx, mark.beatStart, toNumber(mark.beatStart))`：
         - `'on'` 且当前抬起：开启 `pedalDownStart = onsetSec`；
         - `'on'` 且当前已踩下（隐式重踩）：若 `onsetSec > pedalDownStart + 1e-12` 则先闭合 `[pedalDownStart, onsetSec]`，再重开 `pedalDownStart = onsetSec`；
         - `'off'` 且当前已踩下：若 `onsetSec > pedalDownStart + 1e-12` 则闭合 `[pedalDownStart, onsetSec]`，并置 `pedalDownStart = null`；
       - 序列末尾若仍处于 `pedalDownStart !== null`，则在全谱原始总时长 `tCursor` 处闭合 `[pedalDownStart, tCursor]`。
  2. **作用范围（Grand Staff vs 单/独立谱表）**：
     - 当 `ir.groupKind === 'grandStaff'` 时，合并全部谱表的踏板区间并作用于大谱表内**所有谱表**的音符（真实钢琴制音踏板同时延留左手与右手全部琴弦）；
     - 其他谱表编组（`'single'` / `'stacked'`）仅将各自 `staff.pedals` 区间应用于同 `staffId` 音符。
  3. **前置后处理、`visualSpans` 不变性与同音重击截断**：
     - 在**起首倚音前置平移（`shiftSec`）之前**对 `rawAudioEvents` 执行踏板延音后处理，同时保持 `rawVisualSpans` / `visualSpans` **100% 不变**（跟随高亮仍严格反映记谱与奏法门控时值，不被踏板拉长）；
     - 对所有（含倚音 `isGrace` 与常规音符）与同作用域内任意 `[downSec, upSec]` 相交（`ev.startSec < upSec - 1e-6 && ev.startSec + ev.durationSec > downSec + 1e-6`）的音符事件，先计算匹配区间并集最大释放边界 `targetEnd = max(evEnd, upSec)`；
     - **同音高重击截断（Same-Pitch Re-strike Cap）**：若同踏板作用域内存在后续同 MIDI 音高音符起音 `nextStart` 满足 `ev.startSec + 1e-6 < nextStart < targetEnd`，将 `targetEnd` 截断至最早的 `nextStart`（防止踏板期间连续重复同音导致无限重叠共振）；
     - 最终更新 `durationSec = Math.max(ev.durationSec, targetEnd - ev.startSec)`。
- **可测不变量（Invariants）**：
  - `c'4\sustainOn d'4 r4 e'4\sustainOff`（120 BPM）下 `c'4` 与 `d'4` 延音至 `1.5 s`，而 `visualSpans` 保持 `[0, 0.5)` 与 `[0.5, 1.0)` 不变。
  - 隐式 `\sustainOn -> \sustainOn` 与切分 `\sustainOff\sustainOn` 均在重踩时刻精确截断前序延音并重新开启下一踏板区间；未闭合曲末 `\sustainOn` 延留至 `totalDurationSec`。
  - 踏板期内同音高重击（如 `c'4\sustainOn d'4 c'4 e'4\sustainOff`）将首音 `c'4` 严格截断至次次 `c'4` 起音处，而 `d'4` 完整延续至 `\sustainOff`。
  - Grand Staff 下左手 `\sustainOn ... \sustainOff` 同时延留右手跳音旋律，`stacked` 多谱表则互不干涉；`\volta 1` 内未闭合 `\sustainOn` 在 `restoreOnEntry` 处闭合，第 2 遍与 `\volta 2` 保持干净无踏板。

---

## AUD-10：和弦琶音错峰滚动发声（Chord Arpeggio Roll）
- **置信度**：`[STANDARD]` / `[VERIFY-BOOK]`
- **规则出处**：`ARP-01` (`NoteOrChordEventIR.arpeggio`)、`AUD-08` 装饰音展开、`AUD-09` 物理延音踏板与 `AUD-04` 视觉跟随高亮。
- **数学定义**：
  1. **音高滚动排序（Pitch Ordering）**：
     - 当 `NoteOrChordEventIR` 携带 `ev.arpeggio`（`'normal' | 'up' | 'down'`）且 `ev.notes.length >= 2` 时，按方向对 `ev.notes` 索引排序分配滚奏序号 `rollIdx ∈ [0, n - 1]`：
       - `'normal'` / `'up'`：按 `midi` 升序排列（同音高以 `diatonicPitch` 升序及原索引稳定决断）；
       - `'down'`：按 `midi` 降序排列（同音高以 `diatonicPitch` 降序及原索引稳定决断）。
  2. **有界错峰步长与极短音回退**：
     - 基于事件基础记谱时长 `baseDurSec = hostDurSec`（即同一出现内 `mappedEndSec - hostStartSec`）计算每音阶梯偏移：
       $$\text{stepSec} = \begin{cases} \min\!\left(0.045,\; \dfrac{0.45 \cdot \text{baseDurSec}}{n - 1}\right), & \text{if } \text{baseDurSec} \ge 0.08\text{ s} \\ 0, & \text{otherwise} \end{cases}$$
     - 对序号为 `rollIdx` 的音高：
       - 起音时刻：$\text{pitchStartSec} = \text{hostStartSec} + \text{rollIdx} \cdot \text{stepSec}$；
       - 发声时长：当 $\text{stepSec} > 0$ 时 $\text{pitchDurSec} = \max(0.04,\; \text{durationSec} - \text{rollIdx} \cdot \text{stepSec})$（常规及非极短门控下各音同步收尾于 `hostStartSec + durationSec`）；当 $\text{stepSec} = 0$ 时保留原 `durationSec`（同步齐奏且不破坏 `4 ms` 门控地板）。
  3. **装饰音、渐变增益、踏板延音与 `visualSpans` 不变性**：
     - 若顶音同时携带 `ev.ornament`（`pitch === ornamentTargetPitch`），`buildOrnamentSlices` 直接从 `pitchStartSec` 起跨 `pitchDurSec` 展开颤音/波音/回音；
     - `gainContour` 在 `[pitchStartSec, pitchStartSec + pitchDurSec]` 上独立截取；
     - `AUD-09` 踏板后处理按实际滚奏 `startSec` 参与 `[downSec, upSec]` 相交判定与同 MIDI 重击截断（`\sustainOn` 下全部错峰音均被延留至 `\sustainOff`）；
     - `rawVisualSpans` / `visualSpans` 保持 `[hostStartSec, hostStartSec + maxPitchDur]` 不变，确保高亮框自拍点起覆盖整组和弦。
- **可测不变量（Invariants）**：
  - 120 BPM 下 `<c' e' g' c''>2\arpeggio` 与 `\arpeggioUp` 按 `[60, 64, 67, 72]` 于 `[0, 0.045, 0.09, 0.135] s` 起音并同止于 `1.0 s`；`<c' e' g' c''>8\arpeggio` 按比例步长 `0.0375 s` 错峰；`\arpeggioDown` 按 `[72, 67, 64, 60]` 自高向低滚奏。
  - `<c' e' g'>32\arpeggio`（`0.0625 s < 0.08 s`）安全回退为 `stepSec = 0` 齐奏；`<ees' g' bes' ees''>2\arpeggio\sustainOn r4 r4\sustainOff` 中 4 个错峰音全部延留至 `1.5 s`，而 `visualSpans` 保持 `[0, 1.0)` 不变。

---

## AUD-11：呼吸记号与顿音分句缩尾（Breath Mark & Caesura Phrasing）
- **置信度**：`[STANDARD]` / `[VERIFY-BOOK]`
- **规则出处**：`PHR-01`（`NoteOrChordEventIR.breathMark` / `RestEventIR.breathMark`）、`AUD-03` 末段门控与延音链映射、`AUD-08` 装饰音、`AUD-10` 琶音滚奏及 `AUD-04` `visualSpans` 不变性。
- **数学定义**：
  1. **末段分句缩尾上限（`breathCap`）**：
     - 在每个发声音符或和弦（含跨小节/同小节延音线链，终止于 `curEntry`）计算完标准门控时长：
       $$\text{durationSec} = \max(\text{MIN\_NOTE\_DURATION\_SEC},\; \text{priorMappedDur} + \text{terminalMappedDur} \cdot \text{gate})$$
       之后，检查延音链**终点事件** `curEntry.ev.breathMark`（非终点延音段上的 `breathMark` 不截断整条延音链）：
     - 若 `curEntry.ev.breathMark === 'comma'`（`\breathe`）：
       $$\text{cutSec} = \min(0.16,\; \max(0.06,\; \text{terminalMappedDur} \cdot 0.22))$$
     - 若 `curEntry.ev.breathMark === 'caesura'`（`\caesura`）：
       $$\text{cutSec} = \min(0.32,\; \max(0.14,\; \text{terminalMappedDur} \cdot 0.40))$$
     - 计算分句截断上限并与当前门控时长取较小值（避免与 `\staccato` 发生双重削减）：
       $$\text{breathCap} = \text{priorMappedDur} + \max(\text{MIN\_NOTE\_DURATION\_SEC},\; \text{terminalMappedDur} - \text{cutSec})$$
       $$\text{durationSec} = \min(\text{durationSec},\; \text{breathCap})$$
  2. **装饰音、琶音同步继承与时钟/`visualSpans` 不变性**：
     - 缩尾后的 `durationSec` 直接用于计算 `pitchDurSec`（同时作用于常规和弦音、滚奏琶音音高及顶音装饰音 `buildOrnamentSlices`），使装饰音与琶音在句尾整齐共享同一呼吸离键空隙；
     - 严禁改变任何小节、声部、大谱表或后续音符的 `startSec` 节拍时钟（休止符上的 `\breathe`/`\caesura` 仅作视觉记号而不漂移节拍对齐），且 `visualSpans` 严格维持完整记谱/奏法跨度不变。
- **可测不变量（Invariants）**：
  - 120 BPM 下 `c'4\breathe`（`0.5 s`）产出 `durationSec = 0.39 s`（`cut = 0.11 s`），`c'4\caesura` 产出 `durationSec = 0.30 s`（`cut = 0.20 s`），后继 `d'4` 仍精确于 `0.50 s` 起音；极端短长音符下 `cutSec` 分别稳定夹紧于 `[0.06, 0.16] s` 与 `[0.14, 0.32] s`。
  - `c'2~ | c'4\breathe` 仅于末段切去 `0.11 s`（总长 `1.39 s`），而 `c'2\breathe~ | c'4` 保持 `1.50 s` 不截断；`c'4-.\breathe` 保留 `\staccato` 的 `0.25 s`（绝不二次减去 `0.11 s`）。
  - 大谱表多声部在 `\breathe` / `\caesura`（含休止符标记）后所有 `startSec` 严格齐拍，`visualSpans` 保持原始 `[0, 0.5)` 不变。

---

## AUD-12：杆上震音快速分拍试听（Stem Tremolo Subdivision Playback）
- **置信度**：`[STANDARD]` / `[VERIFY-BOOK]`
- **规则出处**：`TREM-01`（`NoteOrChordEventIR.tremolo`）、`AUD-01` 延音线合并、`AUD-05` 连续渐变包络、`AUD-06` 分段速度时钟与 `AUD-04` `visualSpans` 不变性。
- **数学定义**：
  1. **适用对象与延音线继承**：
     - 对所有非装饰音目标音高（`!ev.ornament || pitch !== ornamentTargetPitch`）的 `NoteOrChordEventIR`，若起音或延音线末段携带震音标记（`tremDiv = entry.ev.tremolo ?? curEntry.ev.tremolo`，取值 `8 | 16 | 32`），将该音高的发声区间 `[pitchStartSec, pitchStartSec + pitchDurSec]` 拆分为等距快速重复击弦切片。
  2. **分拍切分与 `MAX_TREMOLO_SLICES = 64` 上限守卫**：
     - 依据当前拍长 `entry.beatSec` 计算单拍细分基准时长：
       $$\text{subSec} = \text{entry.beatSec} \cdot \frac{4}{\text{tremDiv}}$$
       （`8 -> 0.5 * beatSec`、`16 -> 0.25 * beatSec`、`32 -> 0.125 * beatSec`）；
     - 切片总数：
       $$\text{sliceCount} = \min\!\left(64,\; \max\!\left(2,\; \left\lfloor\frac{\text{pitchDurSec} + 10^{-6}}{\text{subSec}}\right\rfloor\right)\right)$$
     - 步长与单音发声时长：
       $$\text{stepSec} = \frac{\text{pitchDurSec}}{\text{sliceCount}},\qquad \text{sliceDur} = \max(\text{MIN\_NOTE\_DURATION\_SEC},\; \text{stepSec} \cdot 0.88)$$
     - 第 `k ∈ [0, sliceCount - 1]` 枚切片起音时刻为 $\text{sliceStart} = \text{pitchStartSec} + k \cdot \text{stepSec}$，保留 `eventId: ev.id`、`staffId`、`voiceId`、`midi`、`frequencyHz` 与 `isGrace: false`。
  3. **轻柔反弹力度、渐强包络追踪与 `visualSpans` 不变性**：
     - 首击（`k === 0`）采用全起音力度 `velocity`（若存在 `entry.sustainVel` 则仅首击写出 `sustainVelocity`）；
     - 后续反弹击弦（`k >= 1`）：若所属谱表包含 hairpin（`hasStaffHairpins`），按 `sliceStart` 实时采样连续力度轮廓 $\min(1,\; \text{sampleContourAt}(\text{sliceStart}) \cdot (\text{sustainVel} \neq \text{undefined} ? 1 : \text{attackBoost}))$ 并附带 `[sliceStart, sliceStart + sliceDur]` 切片的 `gainContour`；否则采用轻柔反弹倍率 `velocity * 0.88`；
     - `visualSpans` 保持宿主完整 `[visMinStart, visMaxEnd)` 不变（绝不因震音切片拆碎实时跟随高亮状态），同时因 `sliceDur = 0.88 * stepSec < stepSec` 自然与 `AUD-09` 延音踏板同音重击截断协调（中间击弦保持颗粒感而末击延留至踏板释放）。
- **可测不变量（Invariants）**：
  - `120 BPM` 下 `c'2\tremolo 16` 产出 `8` 枚切片（`stepSec = 0.125 s`、`durationSec = 0.11 s`），`c'4\tremolo 32` 产出 `8` 枚切片（`stepSec = 0.0625 s`），`<c' e' g'>2\tremolo 8` 产出 `3 * 4 = 12` 枚切片，全部携带 `eventId: ev.id` 且 `visualSpans` 保持单段 `[0, 1.0)` 不变。
  - `c'2\p\<\tremolo 16 c'4\f\!` 呈现单调递增的切片起音 `velocity` 与 `gainContour`；极慢长音（如 `\tempo 4 = 20 c'1\tremolo 32~ | c'1~ | c'1`）严格受限于 `MAX_TREMOLO_SLICES = 64` 上限。

---

## ECO-01：Markdown / Rehype / 自动渲染与 Obsidian 插件集成契约
- **置信度**：`[STANDARD]`
- **设计要求**：
  1. **严格零第三方运行期依赖与无环模块分层**：
     - `src/render.ts` 承载 `CompileResult`、`RenderOptions`、`compile`、`renderToString`、`renderToHast`、`renderToSvgTree` 与 `render`，由 `src/index.ts` 对外重导出。
     - `src/integrations/markdown.ts` 直接使用渲染、Micro、SVG 与共享工具模块，**严禁导入 `../index.js`**。`dist-lib/audio.js` 的静态闭包独立于排版、字形路径与 Markdown 集成代码。
     - **围栏代码块**：```` ```notula ````（支持 `compact` / `micro` / `maxWidth=64` 等行首参数）默认以 `standalone: true` 同步渲染，避免和 KaTeX `$...$` 数学语法冲突。
     - **行内代码**：`` `notula:<expr>` `` 路由至 `Micro-Inline`（1.2–1.6 em），`` `notula-compact:<dsl>` `` 路由至 `Compact-Inline`（`sizeUnit: 'em'`）。
     - **深色模式自适应配色（`currentColor` 嵌入默认）**：`NotulaPluginOptions` 提供可选 `color?: string`，在 `notulaMarkdownItPlugin`、`createRehypeNotulaPlugin`、`renderNotulaInElement` 及 `examples/obsidian-plugin` 嵌入适配器中默认透传 `'currentColor'`（自动继承宿主页面深/浅色前景文本颜色），同时保持底层 `emitSvg` / `compileMicro` 独立导出接口的默认颜色 `#18181b` 不变。
  2. **XSS 防护与集成参数校验**：
     - DOM 渲染由 `emitSvgTree` 或 `compileMicroSvgTree` 生成结构化节点，使用 SVG 命名空间建立元素，并将标签写为文本节点。SVG、HAST 与 DOM 的文本和属性值均去除孤立代理码元、非法控制字符和双向格式控制字符。
     - 颜色仅接受 3 至 20 个 ASCII 字母、3/4/6/8 位十六进制值、仅含数字及 `., %/` 的 `rgb(a)` 或 `hsl(a)`、以及形如 `var(--ink)` 的单一 CSS 变量引用。非法颜色回退到默认墨色或默认调色板。
     - 在 `notulaMarkdownItPlugin` 的 **`fence` 与 `code_inline` 两条异常/降级回退分支**中，必须通过 `escapeHtml` 转义 `&`、`<`、`>`、`"`、`'`，禁止将未转义的用户源码直接拼接进 `<pre><code>...</code></pre>` 或 `<code>...</code>`；
     - 在调用 `renderToString` / `renderToHast` 或换算行宽前，强制校验集成数值选项：`defaultPxPerSp` 夹紧 `[4, 64]`（默认 `12`）、`maxWidthSp` 夹紧 `[12, 500]`（非有限或非法时为 `undefined`）、`emPerSp` 夹紧 `[0.05, 2]`（默认 `0.25`）。
  3. 提供三大直接可用接口：
     - `notulaMarkdownItPlugin`（兼容 `markdown-it`）
     - `createRehypeNotulaPlugin`（零依赖 HAST 树转换器，兼容 `unified` / `rehype`）：在 Display、Compact 与 Micro（Font 与 Standalone）全模式下**一律**输出标准 HAST 元素 `{ type: 'element', tagName: 'div' | 'span', properties: { className: [...] }, children: [svgHastNode] }`（绝不产出 `type: 'raw'`），并解析可选 `code.data?.meta` 围栏参数（`parseFenceParams('notula ' + meta)`）。
     - `renderNotulaInElement`（类似 KaTeX `renderMathInElement`）：当 `autoResize: true` 且 `options.maxWidthSp === undefined` 时，创建单个 `ResizeObserver` 维护 `Map<Element, Set<BlockRecord>>`（支持多个代码块共享同一宿主容器），仅重绘 `entry.target` 对应的代码块；将有效宽度按 `0.5 sp` 量化（`Math.floor(Math.max(24, rawW / pxPerSp - 2) * 2) / 2`），跳过 `rawW <= 0`（隐藏元素不污染已缓存宽度）与量化宽度未变化的回调；`destroy()` 断开观察器并清空映射表。
  4. `src/integrations/obsidian.ts` 使用 `ObsidianPluginLike` 与生命周期协议，模块与类型声明均不导入 `obsidian`。实际社区插件由 `examples/obsidian-plugin/` 提供宿主入口。源码视图以 `textContent` 呈现原始 DSL，`Copy` 写入同一份字符串。切换时保留播放状态与高亮，返回谱面后按可见宽度检查是否需要重排。块卸载或插件卸载时释放监听、观察器与复制反馈计时器，并停止对应播放。
     - `notulaMarkdownItPlugin` 须使用泛型宿主接口（`MarkdownItLike<TFenceToken, TInlineToken, TFenceRest, TInlineRest>`），在不引入第三方类型依赖前提下严格通过上游 `markdown-it` `md.use(...)` 与多参数 `RenderRule` 类型检查。
- **可测不变量（Invariants）**：
  - 包含 `<script>` / `"` / `'` 的恶意输入在 ```` ```notula ```` 围栏或 `` `notula:<expr>` `` 行内代码触发解析/渲染回退时，HTML 输出中绝不出现未转义 `<script>` 或裸引号。
  - DOM 挂载的 SVG 元素均属于 SVG 命名空间。尺寸稳定时，源码视图往返切换保留同一个 SVG 节点与高亮索引。
  - `defaultPxPerSp: NaN`、`maxWidthSp: Infinity`、`emPerSp: -5` 均被夹紧或安全回退，不产生 `NaN` 宽度或 `Infinity` 样式属性。
  - `createRehypeNotulaPlugin` 所替换生成的所有 Notula 子树节点中零 `type: 'raw'` 节点（上游传入的非 Notula 既有 `raw` 节点保持原样透传）；`dist-lib/audio.js` 的静态导入闭包与 sourcemap 不包含 `layout/`、`bravura-glyph-paths` 或 `integrations/`。
- **黄金测试乐句（Golden Test Snippets）**：
  ```markdown
  ```notula compact maxWidth=64
  \clef treble \time 3/4 c'4 ~ c'4 d'4 | e'2. |.
  ```

  行内示例：`notula:\rn "V^6_5/V"` 与 `notula-compact:c'4 e'4 g'4`
  ```

---

## EXT-01：零依赖预打包 Obsidian 社区发布插件（Pre-bundled Obsidian Release）
- **置信度**：`[STANDARD]`
- **规则出处**：`ECO-01`、`PATH-02`、`AUD-04` 与 Obsidian Community Plugin 产物规范（`main.js` / `manifest.json` / `styles.css`）。
- **设计要求**：
  1. **零运行期依赖结构化插件工厂（`src/integrations/obsidian.ts`）**：
     - 严格禁止从 `'obsidian'` 直接导入任何符号，亦**不得**从 `src/integrations/index.ts` 重导出（避免拉大 `dist-lib/integrations.js` Gzip 体积）；
     - 宿主类型均在仓库内以结构描述，包括 `ObsidianChildLike`、`ObsidianMarkdownContextLike`、`ObsidianAppLike`、`ObsidianPluginLike`、`ObsidianPluginCtor<T>` 与 `NotulaObsidianOptions<T>`；
     - 导出 `createNotulaObsidianPluginClass(BasePlugin, opts?)` 返回 `class NotulaObsidianPlugin extends BasePlugin`（通过模块级 `WeakMap` 隔离每实例生命周期状态，兼容 `strict: true`、`noImplicitOverride: true`、`noUncheckedIndexedAccess: true` 与 `declaration: true`）。
  2. **双处理器路由、深色模式自适应与惰性试听高亮**：
     - **围栏代码块处理器**（`registerMarkdownCodeBlockProcessor('notula', ...)`）：在 `.notula-obsidian-block.notula-block[data-notula-rendered="1"]` 容器内同步调用 `compile(source, renderOpts)`，默认 `standalone: true` 与 `color: 'currentColor'`（自动继承 Obsidian 浅/深色主题文本前景）；当未显式指定 `maxWidthSp` 时，挂载 `ResizeObserver` 按 `0.5 sp` 量化宽（`Math.floor(Math.max(24, rawW / pxPerSp - 2) * 2) / 2`）重排 `stageEl.innerHTML` 而不破坏工具栏；仅当 `opts.enableAudio !== false` 且乐谱包含发声音符（`ev.kind === 'notes'`）时渲染 `.notula-obsidian-toolbar` 与 `.notula-obsidian-play-btn`（`▶ Play` / `■ Stop`），并在首次点击时**惰性创建** `NotulaPlayer` 与 `attachPlaybackHighlight(stageEl)` 切换 `.notula-playing` 高亮（跨块互斥停止）。
     - **行内后处理器**（`registerMarkdownPostProcessor`）：跳过已渲染 `.notula-obsidian-block` / `[data-notula-rendered="1"]` 节点，将容器内 `<code>notula:...</code>` 与 `<code>notula-compact:...</code>` 委托给 `renderNotulaInElement(el, { defaultPxPerSp, maxWidthSp, emPerSp, standalone, color, palette, autoResize: true })`。
     - **双路生命周期清理**：将所有 `ResizeObserver.disconnect()`、`player.stop()`、`highlighter.clear()`/`dispose()` 与 `handle.destroy()` 同时注册到 `ctx.addChild?.({ onunload })`、`this.register(...)` 与插件级 `activeCleanups`，并在 `override onunload()` 中统一释放后调用 `super.onunload?.()`。
  3. **Vite 虚拟入口 CJS 独立构建（`scripts/build-obsidian.mjs` & `npm run build:obsidian`）**：
     - 使用仓库既有 `vite`（零新增 `dependencies` / `devDependencies`）通过虚拟入口 `\0virtual:notula-obsidian-entry` 导入 `{ Plugin } from 'obsidian'` 并导出 `createNotulaObsidianPluginClass(Plugin)`，以 `formats: ['cjs']`、`external: ['obsidian']`、`minify: 'esbuild'` 输出至 `.gitignore` 忽略的 `dist-obsidian/`：
       - `dist-obsidian/main.js`（单文件自包含 CJS，仅保留 `require("obsidian")` 外部引用与 `module.exports`）；
       - `dist-obsidian/manifest.json`（`id: "notula-scores"`、`name: "Notula Music Scores"`、同步 `package.json` 版本号、`minAppVersion: "1.4.0"`、`isDesktopOnly: false`）；
       - `dist-obsidian/styles.css`（基于 `--background-*` / `--text-normal` / `--interactive-accent` 的暗黑/浅色主题自适应样式与 `.notula-playing` 高亮规则）。
- **可测不变量（Invariants）**：
  - `src/integrations/obsidian.ts` 与生成的 `dist-lib/integrations/obsidian.d.ts` 均无 `'obsidian'` 导入，`package.json` 无该包的运行期依赖，且 `dist-lib/integrations.js` 闭包体积不受影响；
  - `dist-obsidian/main.js` 除 `'obsidian'` 外不存在任何未解析 `require(...)`，经 `new Function('require', 'module', 'exports', code)` 传入 mock `{ Plugin }` 实例化后可正常注册 `'notula'` 与行内后处理器并渲染 `<path class="notula-glyph` 独立矢量 SVG；
  - `onunload()` 与 `ctx.addChild` 卸载均能幂等断开观察器并停止试听高亮。
