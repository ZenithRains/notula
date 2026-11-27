# Notula 夜间双 AI 自主共创日志（Overnight Evolution Journal）

本文档按轮次（Cycle）追踪 **Antigravity (Coordinator + Swarm)** 与 **Codex CLI (`gpt-6.2-sol`)** 围绕 `AGENTS.md` 宪章的夜间无人值守闭环演进：独立体检 → 双 AI 辩论定案 → Swarm 分工落地 → 硬门禁 + Codex 对抗审查 + 真机实拍验收 → 本地原子提交。

---

## Cycle 1 — 安全与数值地基加固、跨系统连线几何精修、数字低音 BBox 排布与试听延音链修复

- **时间**：`2026-11-26 22:38 – 23:20 CST`
- **基线版本**：`notula@0.5.0`（`ad6805c`，15 文件 / 63 tests 全绿）
- **本地提交**：`feat(cycle-1): harden input/numeric safety, cross-system curves, figured bass, and audio ties`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论要点
- **Codex 独立挖出的关键问题**：
  1. `markdown.ts` 的 `fence` / `code_inline` 默认 fallback 未转义 HTML，存在 XSS 风险；`annotations.ts` `resolveHighlightColor` 未检查 `Object.hasOwn` 存在原型链碰撞；超大 `\time` / 深嵌套 `\tuplet` 触发 `Rational` `RangeError`；`NaN` / `Infinity` / `Number.MIN_VALUE` 渲染与试听参数可污染 `viewBox` 或时长。
  2. `V^6_5/V` 上下数字实测墨迹净距仅 `0.017 sp`，且 `V^7` 与上标间距偏散。
  3. 跨系统断行中，Preset 11 第二行入行曲线距调号 `#` 仅 `0.250 sp`，跨行二音和弦四段延音线全朝下，`computeSlurDirection` 仅看首尾未看全弧。
  4. 同小节三音延音链在 `timeline.ts` 因 `guard < order.length` 导致第 3 音被重新触发；`package.json` `metrics:extract` 先生成路径后提取度量，顺序倒置。
- **双 AI 辩论采纳与否决**：
  - **否决**「将罗马数字根符（`I/V`）转为静态外挂字体路径」：保持 `PATH-02` 契约，根符与自由教学文本统一走 `<text>` 系统衬线字体以保证行内字重一致，转而通过 Bravura `figbass*` BBox 精密堆叠（`>= 0.18 sp`）与光学字宽定标解决排版美感。
  - **暂缓并入 Cycle 2**「Rehype 结构化 HAST + 解循环依赖瘦身 + ResizeObserver 去重」，同时否决「强制外部传入 `glyphPaths`」，坚持对标 KaTeX 零配置 `standalone: true`。
  - **采纳 Codex 4 项修正条款**：有理数预算改用 `tryRational/tryAdd/tryMul/trySub` 与输入/深度/谱表/加线/Micro 资源封顶；补齐 `systemGap` / `heightEm` / `volume` / `bpm` 有限性夹逼；将入行/出行延音线与 `:|` 反复点净距纳入 DP 求解并保留 `ceil(k/2)` 和弦分弧；Display/Compact/Micro 共用 `buildFiguredBassStack`（`figStackMinGap = 0.18 sp`）。

### 2. Phase C Swarm 落地清单（3 个互斥所有权 Worker）
- `guard-audio`：`src/core/rational.ts`、`src/dsl/lexer.ts`、`src/dsl/parser.ts`、`src/ir/analyze.ts`、`src/svg/emitter.ts`、`src/integrations/markdown.ts`、`src/audio/timeline.ts`、`src/audio/player.ts`、`package.json`、`tests/security-robustness.test.ts`、`tests/audio-timeline.test.ts`。
- `engraving-geo`：`src/layout/annotations.ts`、`src/layout/ties-slurs.ts`、`src/layout/systems.ts`、`src/micro/micro.ts`、`tests/system-breaking.test.ts`、`tests/pedagogy-annotations.test.ts`、`tests/embedding-modes.test.ts`。
- `spec-scribe`：`spec/08`、`spec/09`、`spec/10`、`spec/12`、`spec/13` 与 `spec/REVIEW_CHECKLIST.md`（含 Codex Audit Pass #4 记录）。

### 3. Phase D 对抗审查与真机验收闭环
- **Codex Diff Review #1**：`0 P0 / 8 P1 / 5 P2`（挖出 `\relative` 累计八度逃逸、`measureEndFromEvents` 与 `spacing.ts` `div` 溢出、极窄 `maxWidth` 破坏 `\break`、Micro/谱表规模漏网、Compact 传出弧越过 `:|` 圆点、跨系统圆滑线换向、多条同宿主下标签垂直碰撞、反复内延音时间连续性、以及自定义字形转义等）。
- **Codex Re-Check #2 & Coordinator 精修**：逐项修复全部 8 个 P1（含将 `MAX_LEDGER_STEPS` 精确锁定 `36` 即每侧 16 线、`spacing.ts` 改为安全浮点比值、`analyze.ts` `measureStopped` 按声部隔离、遍历全切片预留传出空间、`timeline.ts` 有理拍位连续性及溢出回退）与全部 P2（仅将 `ties-slurs` 跨系统桥接障碍扩展留待高价值几何增强或确认需求）。Codex 最终复核确认 **`0 P0 / 0 P1`**。
- **硬门禁结果**：`npm run typecheck && npm test && npm run build && npm run build:lib` 全通过；单测从 **15 文件 63 tests** 增长至 **16 文件 100 tests（100/100 passing）**。
- **真机浏览器实拍（`http://localhost:5179`，1280×960，0 console errors）**：
  - Preset 9（`step_4_shot_1.png`）：`V^6_5/V` 与行内正文 `6/5` 上下分明无粘连，行高稳定；
  - Preset 10 Standalone Paths（`step_8_shot_1.png`）：65 个字形全部无字体 `<path>` 渲染，`ii^6_5` 清晰均衡；
  - Preset 11 响应式折行（`step_10_shot_1.png`、`final_step_12.png`）：System 2 m.5 入行延音线与圆滑线起点稳健让出 `#` 调号 `>= 0.45 sp`，System 1 m.4 传出曲线整齐收尾于小节线前。

---

## Cycle 2 — 结构化 HAST 集成、无环 `dist-lib` 拆包、`C`/`C|` 拍号与 `\partial` 弱起小节闭环

- **时间**：`2026-11-26 23:20 – 2026-11-27 00:01 CST`
- **基线版本**：`7553611`（Cycle 1，16 文件 / 100 tests 全绿）
- **本地提交**：`feat(cycle-2): structured HAST rehype, acyclic dist-lib, common/cut time, and partial pickups`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论要点
- **双 AI 辩论定案（两轮收敛）**：
  - **支柱一（生态与体积正交闭环）**：抽出 `src/render.ts` 彻底切断 `src/index.ts <-> src/integrations/markdown.ts` 循环依赖；`src/svg/emitter.ts` 与 `src/micro/micro.ts` 统一基于共享原始 `SvgElementNode` 与严格 `HastElementNode` 构建 `emitSvgHast` / `compileMicroHast`，使 `createRehypeNotulaPlugin` 零 Notula `raw` 节点输出（严格遵循 `property-information` SVG 属性名映射）；`renderNotulaInElement` 升级为单 `ResizeObserver` 按块级量化宽度去重重排；`examples/obsidian-plugin/main.ts` 补齐 `load`/`unload` 生命周期清理。
  - **支柱二（音乐表达力高频刚需）**：新增 `\time C`（4/4 `timeSigCommon`）与 `\time C|`（2/2 `timeSigCutCommon`，相邻 `|` 词法消除与 `|:` 歧义）及在多谱表同步前奏中按真实墨迹宽居中于第 3 线 `y = 0`；完整支持 `\partial <dur>` 弱起小节（含延迟至活跃拍号核验、Gould 末端对齐符杠切分、复调继承与拒收同步、大谱表一致度告警、`systems.ts` 空小节占位与试听时长尊重）；同步修复 `src/audio/timeline.ts` `buildMeasureOrder` 中 `|:` 与 `:|:` 的反复起止边界。
  - **排期边界**：奏法记号与力度记号（Cycle 3）、`AudioContext` 时钟实时跟随高亮（Cycle 4）纳入后续专属轮次全链路闭环交付。

### 2. Phase C Swarm 落地清单（2 个互斥所有权 Worker + Coordinator 收尾）
- `eco-hast`：`src/render.ts`、`src/index.ts`、`src/svg/emitter.ts`、`src/micro/micro.ts`、`src/integrations/markdown.ts`、`examples/obsidian-plugin/main.ts`、`spec/10`、`spec/13`、`tests/integrations.test.ts`、`tests/security-robustness.test.ts`、`tests/dist-smoke.test.ts`。
- `time-partial`：`src/dsl/ast.ts`、`src/dsl/parser.ts`、`src/ir/types.ts`、`src/ir/analyze.ts`、`src/layout/staff.ts`、`src/layout/systems.ts`、`src/audio/timeline.ts`、`playground/main.ts`（新增 **Preset 12**）、`spec/01`、`spec/02`、`spec/05`、`spec/REVIEW_CHECKLIST.md`、`tests/partial-common-time.test.ts`、`tests/dsl-ir.test.ts`、`tests/beaming.test.ts`、`tests/audio-timeline.test.ts`。

### 3. Phase D 对抗审查、包体验证与真机验收闭环
- **Codex 对抗审查闭环**：
  - **Review #1**：`0 P0 / 4 P1 / 5 P2`（修正 Obsidian `load()` 接口、`<< ... >>` 内禁用 `\partial`、`prefixEvents` 进入复调继承与空 `<< {} \\ {} >>` 保留、`bar:` 孤立小节线不误触发弱起核验、`HastElementNode` 与 `strokeDashArray` 严格化等）。
  - **Review #2 & Review #3 (`task-1349`)**：陆续深挖出空 `<< {} \\ {} >>` 在 `\time` 前被 EOF `resolvePendingPartial` 误报错、v1/v2 分支或含 `prefixEvents` 分支拒收 `\partial` 时仍残留 `isPartial`/`capacityOverride`、复调合并重算 `v1Beams` 丢失分支 `cadenzaEventIds` 以及 `dist-smoke.test.ts` 半残构建静默跳过等问题，全部逐一修补并补充 10 组边界回归断言。
  - **Codex 终审 (`task-1386`)**：**`0 P0 / 0 P1 / 0 P2 — Verdict PASS`**。
- **硬门禁与 `dist-lib` 实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过；单测从 **16 文件 100 tests** 增至 **18 文件 115 tests（115/115 passing）**；`dist-lib/integrations.js` (`0.24 kB`) 与 `dist-lib/audio.js` (`9.31 kB` / `3.35 kB` gzip) 彻底零循环且与布局/SVG/字形路径隔离（`tests/dist-smoke.test.ts` 实测通过）。
- **真机浏览器实拍（`http://localhost:5179`，Preset 12，1280×960，0 console errors，Play/Stop 正常）**：
  - Font 模式（`step_6_shot_1.png`）与 Standalone Paths 模式（`step_8_shot_1.png`）：40 个独立 `<path>` 字形渲染，上下大谱表 2 个 `timeSigCutCommon` 精准居中于第 3 线且纵向对齐，弱起三连八 `d8 e8 fis8` 符杠整齐、`|:` / `:|` 反复与罗马数字分析无碰撞。

---

## Cycle 3 — 奏法记号（Articulations）、自由延长（Fermata）与力度记号（Dynamics）全链路闭环

- **时间**：`2026-11-27 00:46 – 01:32 CST`
- **基线版本**：`7cdfbdb`（Cycle 2，18 文件 / 115 tests 全绿）
- **本地提交**：`feat(cycle-3): articulations and dynamics end-to-end engraving, paths, and playback`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论要点
- **Codex 辩论定案与关键修订（`task-1436`）**：
  - **全谱 SMuFL 扩充（79 → 96 字形）**：通过 `scripts/extract-smufl-metrics.mjs` 与 `extract-smufl-paths.mjs` 从官方 `Bravura 1.482` 提取 7 个 `*Below` / `articMarcato*` / `fermata*` 与 10 个预组合力度字形（`dynamicPPP`～`dynamicFFF`、`dynamicSforzato`、`dynamicFortePiano`，`max BBox error = 0.0000 sp`），拒绝字体连字依赖，保留 Micro-Inline 原有紧凑文法。
  - **DSL / IR 无歧义扩展**：`parsePostfixes` 细分为 `note | chord | rest | spacer` 四类宿主权限（`rest` 仅允许 `\fermata` 与稳态力度；`spacer` 仅允许稳态力度 `ppp..fff`），精确匹配 `-` / `^` / `_` 修饰与 `\fermata`/力度命令，同时修复未闭合和弦 `<...` 误吞多声部 `\\` / `>>` 的恢复逻辑、补充孤立修饰 `PARSE_ORPHAN_POSTFIX`、倚音提示 `IR_UNSUPPORTED_GRACE_MARK` 与多声部同拍同谱表力度消解 `IR_CONFLICTING_DYNAMIC`。
  - **两阶段 Gould 防碰撞排布（驳回全外置重音）**：Stage A（`staccato`、`tenuto` 优先谱间避线并贴近符头，作为**非豁免**障碍喂给连音括号与同段/跨行圆滑线）；Stage B（普通 `accent` 贴近可入谱表但避让圆滑线，`marcato` 与 `\fermata` 严格外置）；基于 `opticalCenter[0]` 与 `dynamicHorizontalGap = 0.45 sp` 在求解宽度与折行前预留 `Rod`（覆盖 `spacer` 切片与跨小节线相邻宽记号如 `\fff` + `\sfz`）；按系统/谱表/侧别建立统一力度基线并自动触发 `GRAND-02` 大谱表撑开，下方严格高于罗马数字分析行。
  - **共享延长时钟与实时包络音频**：构建跨全谱多声部/大谱表统一的强弱节拍映射（含休止符 `\fermata` 全局同步延拍）、`grace` 负前置预卷（不再硬夹到 `0`）、按时间片状态机跟踪各谱表稳态力度并在向后反复跳转时还原反复入口状态；按延音线首尾拆分重音增强（`accent *1.20`、`marcato *1.30`）与末音时值门控（`staccato 0.50`、`portato 0.75`、`marcato 0.70`）；`player.ts` 取消 `40 ms` 与固定 `0.015` 下限改用比例 ADSR 及 `fp` 双段包络。

### 2. Phase C 落地与 Swarm 并行协作（Coordinator + 2 个互斥 Worker）
- **Stage 1（Coordinator 地基）**：`scripts/extract-smufl-metrics.mjs`、`spec/smufl-mvp-metrics.json`、`src/metrics/*`（96 字形）、`src/dsl/ast.ts`、`src/dsl/parser.ts`、`src/ir/types.ts`、`src/ir/analyze.ts`、`tests/standalone-svg.test.ts`。
- **`engraving-art`**：`src/layout/types.ts`、新建 `src/layout/articulations.ts`、`src/layout/tuplets.ts`、`src/layout/ties-slurs.ts`、`src/layout/annotations.ts`、`src/layout/systems.ts`、`src/svg/emitter.ts`、新建 `tests/articulations-dynamics.test.ts`。
- **`audio-spec`**：`src/audio/timeline.ts`、`src/audio/player.ts`、`tests/audio-timeline.test.ts`、`playground/main.ts`（新增 **Preset 13**）、新建 `spec/14-articulations-dynamics.md` 及 `spec/01`、`spec/13`、`spec/REVIEW_CHECKLIST.md`。

### 3. Phase D 对抗审查、去重精修与真机实拍闭环
- **Codex 对抗审查闭环**：
  - **Review #1 (`task-1540`)**：`0 P0 / 3 P1 / 7 P2`（挖出陡斜率圆滑线跨行与多声部 `t = 0.095`/`0.370` 擦过 Stage A `tenuto`、连音垂直钩撞击 `-.--`、`600 BPM` 32 分倚音受 `4 ms` 下限重叠后方主音、和弦指法 `allBoxes` 误增为 `0.55 sp`、紧缩模式 `s1\fff` 左越谱号、纯休止 `r1\fermata` 提前触发 `onEnd` 以及 `spec/14` 浮点等式/`|` 与 `THIRD_PARTY_NOTICES.md` 计数问题）。
  - **去重与二次精修**：集中修复全部 3 个 P1 与高价值 P2，并将 `ties-slurs.ts` 中重复的圆滑线端点锚定与障碍抬升逻辑抽取为统一共享辅助函数 `buildSlurControls`、`resolveSlurEndpointAnchor`、`collectColumnSlurObstacles`、`liftSlurCurveOverObstacles`，同步提升 `steps` 对控制多边形横跨的采样密度以消除 `t = 0.021` 陡跨擦边（并严格守住 `dist-smoke.test.ts` `320 KiB` 包体上限，未削弱任何断言）。
  - **Codex 终审 (`task-1676`)**：通过 1,000,001 点采样 + de Casteljau 递归凸包证明全包络净距 `>= 0.0383 sp` 且 41 个 `dist-lib` 产物字节级一致，结论：**`0 P0 / 0 P1 / 0 P2 — Verdict PASS`**。
- **硬门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过；单测从 **18 文件 115 tests** 增至 **19 文件 132 tests（132/132 passing）**；`dist-lib/index-*.js` `240.47 kB`（`69.35 kB` gzip）、`dist-lib/audio.js` `14.04 kB`（`4.77 kB` gzip）、`dist-lib/analyze-*.js` `85.10 kB`（`19.04 kB` gzip）、`dist-lib/integrations.js` `0.24 kB`，零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，Preset 13，1280×960，0 console errors，Play/Stop 正常）**：
  - Font 模式（`step_4_shot_1.png`、`step_6_shot_1.png`）与 Standalone Paths 模式（`step_8_shot_1.png`、`step_16_shot_1.png`）：67 个独立 `<path class="notula-glyph">` 全部非空、零 `<text class="notula-glyph">`；圆滑线顺畅包绕内部 `-.`/`--`，大谱表内 `sfz`/`fp` 居间舒展，`r4\fermata` 清晰对称，下方力度 `p`/`sfz` 严格位于 `I`/`ii` 罗马数字之上；`maxWidth = 38` 窄栏折为 4 行零横向溢出（`step_18_shot_1.png`）。

---

## Cycle 4 — Web Audio 实时跟随高亮、`POLY-03` 双归属溯源与 `dist-lib` 压缩闭环

- **时间**：`2026-11-27 01:32 – 02:06 CST`
- **基线版本**：`031542a`（Cycle 3，19 文件 / 132 tests 全绿）
- **本地提交**：`feat(cycle-4): AudioContext follow-along playback highlight, unison provenance, and compacted dist-lib`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论要点
- **Codex 辩论定案**：
  - **严格遵循 `AGENTS.md` 四层纯函数解耦**：在 `LayoutTree` 图元与 SVG/HAST 输出间引入 `sourceId` / `sourceIds` -> `data-event-id` / `dataEventId`（覆盖 `notehead`、`accidental`、`dot`、`flag`、`stem`、`ledgerLine` 与单音 `graceSlash`），明确豁免共用 `beam`/`tie`/`slur`/`tuplet*`/多音成杠斜线及 `fingering`/`articulation`/`dynamic`/`rest`（含附点休止符的附点）。
  - **`POLY-03` 跨声部同度合并双归属**：共享符头、变音号、附点与加线携带空格分隔双事件 ID（如 `ev-1 ev-4`），拆开的声部符干各自保持单归属。
  - **共用时值时钟与非侵入 Class-Only 高亮**：`buildPlaybackTimeline` 输出 `PlaybackVisualSpan` 同步延长音/跨系统延音线/起首倚音前卷并过滤休止符；`NotulaPlayer` 以 `ctx.currentTime - baseStart` 为唯一基准并守卫 50ms lookahead、挂起拒绝/重入及结束态 `activeNodes`；`attachPlaybackHighlight` 仅切换 `.notula-playing` 类，零内联属性改写以无损恢复 `@hl` 教学着色。
  - **`dist-lib` ES 模块压缩**：`vite.lib.config.ts` 引入 Rollup `transformWithEsbuild` 压缩插件，`dist-lib/index-*.js` 由 `240.47 kB` 降至 `215.28 kB`、`analyze-*.js` 由 `85.10 kB` 降至 `73.99 kB`。

### 2. Phase C 落地与 Swarm 并行协作（Coordinator + 2 个互斥 Worker）
- **Coordinator**：`vite.lib.config.ts`、`src/layout/{types,staff,stems-chords,grace,polyphony}.ts`、`src/svg/emitter.ts`。
- **`audio-clock`**：`src/audio/timeline.ts`、`src/audio/player.ts`、新建 `src/audio/highlight.ts`、`src/audio/index.ts`、`tests/audio-timeline.test.ts`。
- **`ui-spec-sync`**：`playground/style.css`、`playground/main.ts`、`examples/obsidian-plugin/main.ts`（含 `ownerDocument` 多窗口样式注入及 `ResizeObserver` 高亮快照恢复）、新建 `tests/playback-highlight.test.ts`、`spec/13-standalone-audio-ecosystem.md`（新增 `AUD-04`）、`spec/REVIEW_CHECKLIST.md`。

### 3. Phase D 对抗审查、全门禁与真机实拍闭环
- **Codex 对抗审查闭环**：
  - **Review #1 (`task-1780`)**：`0 P0 / 4 P1 / 5 P2`（Obsidian 缺失样式表、50ms lookahead 提前触发、`resume()` 拒绝卡死、重入 `play()`、Resize 重绘丢高亮、1024/1 超短倚音下限、`onEnd` 前清 `activeNodes`、中性标注归属、`Download .svg` 一致性）。
  - **Review #2 (`task-1877`)**：`0 P0 / 0 P1 / 5 P2`（亚纳秒 lookahead、附点休止符附点归属、Obsidian 独立窗口文档样式、末帧清空回调替换防护、默认导出仍含字体）-> 修复后进入终审。
  - **Codex 终审 (`task-1921`)**：**`0 P0 · 0 P1 · 0 P2 — Verdict PASS`**。
- **硬门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过；单测增至 **20 文件 143 tests（143/143 passing）**；`dist-lib/index-*.js` `215.28 kB`（`66.69 kB` gzip）、`dist-lib/analyze-*.js` `73.99 kB`（`17.69 kB` gzip）、`dist-lib/audio.js` `18.90 kB`（`6.04 kB` gzip）、`dist-lib/integrations.js` `0.23 kB`，零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，Preset 13 & Preset 9，`454df2de`）**：播放中仅发声类切换 `.notula-playing` 蓝色高亮（连线/奏法/力度保持黑色），点击 Stop 后 `.notula-playing` 清零并无损恢复 `@leading`/`#dc2626` 等教学着色，0 console errors。
- **主动错峰休眠**：已完成 Cycle 3 & Cycle 4 两轮闭环，提交后清理 Worker 并进入 45 分钟（`2700s`）零消耗防撞墙休眠。

---

## Cycle 5 — 调号转调取消还原（`STAFF-07`）与渐变力度连线（`HAIRPIN-01..04` + `AUD-05`）闭环

- **时间**：`2026-11-27 02:51 – 04:11 CST`（Cycle 4 45 分钟冷却结束于 `02:51:46 CST`）
- **基线版本**：`d1dd581`（Cycle 4，20 文件 / 143 tests 全绿）
- **本地提交**：`feat(cycle-5): key signature cancellations and dynamic hairpins with continuous audio contour`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论定案
- **Codex 辩论定案（Strict Clean-Room + Zero Runtime Deps）**：
  - **Deliverable 1 — 调号转调与小节内 `\key`/`\clef` 延迟生效（`STAFF-07`）**：新增 `MeasureIR.previousKey`、`buildKeySignatureGlyphSequence`（组内 `0.25 sp`、非空双组间 `keyCancelGroupGap = 0.35 sp`，全部还原记号均按新谱号查找五线谱步位），支持升号减号/升号增号/降号减号/降号增号/跨家族换徽与全归 C 大调全部 6 种转调矩阵，系统行首回 C 大调保持 `showKey` 渲染还原组，内嵌变调与 `targetWidth` 齐平右移对齐；小节中途 `\key` / `\clef` 发射 `IR_MID_MEASURE_KEY` / `IR_MID_MEASURE_CLEF` 并完整延迟至下一小节生效，保留当拍已有临时记号规则，并处理复调空白分支/短分支与 `endShowClef` / `endShowKey` 显式重复声明。
  - **Deliverable 2 — 渐变力度连线与连续音量包络（`HAIRPIN-01..04` + `AUD-05`）**：DSL 新增紧邻词素 `\<` / `\>` / `\!` 与 `^\<` / `_\<` / `^\>` / `_\>`（含 `PARSE_INVALID_HAIRPIN_PLACEMENT` / `PARSE_ORPHAN_POSTFIX`），IR 新增 `HairpinIR` 跨声部合并、反复跨线校准与冲突诊断（`IR_HAIRPIN_*`）；排版层通过 `HAIRPIN-03` 结束事件 `O(1)` 预索引保证 DP 前 `>= minSpan (1.5 sp)` 与共拍 `sharedOnsetGap (0.4 sp)`，统一 `DYN-03` 光学基线（`computeHairpinOpticalCenterOffset(metrics)` 动态由激活 `metrics.glyphs.dynamicPiano` 与 `dynamicForte` 垂直中点均值计算，Bravura 下为 `0.424 sp`）、带外扩 `dynGap + r` 的 `\sfz` 避让裁剪与跨 2/3+ 系统接缝迁移插值（`clamp(i/(k+1), 0.35, 0.65)`），以及 `itemToObstacleBoxes` / `getItemBBox` / `measureItemsVerticalEnvelope` / `computeItemsFullBBox` 全圆帽 `r = hairpinThickness / 2 (0.08 sp)` 包络、Font/Standalone/HAST `strokeLineCap: 'round'` `<line class="notula-hairpin">`；音频层新增 `AUD-05`（分段线性发声轮廓、裸 `\!` `±0.18` 夹紧 `[0.24, 1.00]`、反复复原、无 hairpin 谱表零开销快路径、延音归一化 `gainContour` 与 `NotulaPlayer` 单串联 `contourGain` 调度，守住 `\fp` 同点双跳阶跃与倚音 `AUD-03` 回退）。

### 2. Phase C 落地与 Swarm 并行协作（Coordinator + 2 个互斥 Worker）
- **Coordinator**：`src/dsl/{ast,lexer,parser}.ts`、`src/ir/{types,analyze}.ts`、`src/svg/emitter.ts`、`tests/key-changes-hairpins.test.ts`（新建）。
- **`engraving-keys-hairpins`**：`src/layout/{types,staff,articulations,systems,annotations}.ts`。
- **`audio-spec-presets`**：`src/audio/{timeline,player}.ts`、`playground/main.ts`（新增 Presets 14 & 15）、`tests/{audio-timeline,dist-smoke}.test.ts`、`spec/{02,13,14,REVIEW_CHECKLIST}.md`。

### 3. Phase D 对抗审查、全门禁与真机实拍闭环
- **Codex 对抗审查与收敛链（共 10 轮严格闭环）**：
  - `task-2094` (`0 P0 / 5 P1 / 3 P2`) -> `task-2199` (`0 P0 / 2 P1 / 2 P2`) -> `task-2268` (`0 P0 / 1 P1 / 3 P2`) -> `task-2326` (`0 P0 / 1 P1 / 4 P2`) -> `task-2368` (`0 P0 / 0 P1 / 3 P2`) -> `task-2397` (`0 P0 / 0 P1 / 5 P2`) -> `task-2448` (`0 P0 / 0 P1 / 3 P2`) -> `task-2492` (`0 P0 / 0 P1 / 2 P2`) -> `task-2517` (`0 P0 / 0 P1 / 1 P2`) -> 终审 **`task-2535`（`0 P0 · 0 P1 · 0 P2 — Verdict PASS`）**。
- **硬门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过；单测增至 **21 文件 152 tests（152/152 passing）**；`dist-lib/index-DLWn_GI8.js` `226.51 kB`（`69.74 kB` gzip）、`dist-lib/analyze-Dg_-pcNi.js` `88.47 kB`（`21.12 kB` gzip）、`dist-lib/audio.js` `24.91 kB`（`7.71 kB` gzip）、`dist-lib/integrations.js` `0.23 kB`，零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，Presets 14 & 15，`15b2db50`）**：Preset 14 三行系统（`652.8 × 802.9 px`，Font `63` `<text>` vs Standalone `73` `<path>`）清晰渲染 C 大调还原组与跨家族升降号取消；Preset 15（`.notula-hairpin` 常宽 `16` 条 / `wrap=36` 折行 `20` 条，零 `data-event-id`，`\sfz` 净空与跨系统开口接缝齐整，Play 中 `.notula-playing` = `5` 且 Stop 后归 `0`，0 console errors）。

---

## Cycle 6 — 倚音群精确排版（`GRC-02`/`GRC-03`）与离散速度记号 / 分段常值试听时钟（`TEMPO-01..03` + `AUD-06`）闭环

- **时间**：`2026-11-27 04:11 – 05:03 CST`
- **基线版本**：`3a72553`（Cycle 5，21 文件 / 152 tests 全绿）
- **本地提交**：`feat(cycle-6): true grace-group engraving and discrete tempo markings with piecewise audio clock`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论定案
- **Codex 辩论定案（Strict Clean-Room + Zero New Glyphs + Zero Runtime Deps）**：
  - **Deliverable 1 — 倚音群精确排版还债（`GRC-02` / `GRC-03`）**：IR 新增按块隔离的 `graceBlockId` 与 `graceBeamGroup`（兼容 `[` / `]` 手动分杠与 `\hl` 时值/括号继承），修复二分/四分/全音符与孤立 8/16/32 分倚音误连符杠问题；排版层按 `graceScale = 0.65` 缩放附点 `augmentationDot` 并沿用 `DOT-01` 避线，复用 `beaming.ts` 共享 `buildBeamSegmentsFromCounts` 绘制次级符杠与断杠小符杠，采用度量推导符干线宽（`metrics.engravingDefaults.stemThickness * 0.75`，Bravura 默认 `0.09 sp`）、`3.5 * 0.65 = 2.275 sp` 未成杠干高与主杠中心线裁剪；每个 `acciaccatura` 块仅输出 1 条斜线 `graceSlash` 并将全墨迹包围盒纳入宿主左缘 `0.45 sp` 净空。
  - **Deliverable 2 — 离散速度与节拍器记号（`TEMPO-01`–`TEMPO-03` + `AUD-06`）**：复用 `spec/smufl-mvp-metrics.json` 已提取的 7 个 SMuFL 节拍器字形（`metNoteWhole`..`metNote32ndUp`、`metAugmentationDot`）；DSL 新增 `\tempo` 三种形态及严格错误恢复（含引号未闭合换行/续行转义与非法字符拦截）；IR 限定顶行顺次声部且保留前置 `\grace`、跨声部同步扫描防大谱表误报并保持显式 `|` 小节线；排版层仅在 `Display Block` 顶行按 `timeSigMinX` / `closeBar.leftX` / `sliceX` 锚定，执行精确三次贝塞尔圆滑线极值与全障碍碰撞清障（下缘 `>= max(3.2, overlapMaxY + 0.85) sp`）及尾随闭合小节线外延速度对 `naturalWidth`、DP 折行、`finalWidth`、齐平与 `overflowed` 的完整计量；音频层实现 `AUD-06` 分段常值 `TempoSegment[]` 时钟（反复入口存/取档、纯文本保持、`fermata` 分段积分、`options.bpm` 强覆盖、Playground 与 Obsidian 默认 `Auto` 谱面速度）。

### 2. Phase C 落地与 Swarm 并行协作（Coordinator + 2 个互斥 Worker + AST Helper 瘦身）
- **Coordinator**：`src/dsl/{ast,lexer,parser}.ts`（含 `diag()` helper 消除冗余并保留 `Integrations` 包体裕量）、`src/ir/{types,analyze}.ts`、`src/layout/{types,beaming}.ts`、`tests/tempo-grace.test.ts`（新建）。
- **`engraving-grace-tempo`**：`src/layout/{grace,annotations,systems}.ts`。
- **`audio-ui-specs`**：`src/audio/timeline.ts`、`index.html`、`playground/main.ts`（Preset 16 + Auto Tempo 默认）、`examples/obsidian-plugin/main.ts`、`spec/{08,09,13,REVIEW_CHECKLIST}.md`。

### 3. Phase D 对抗审查、全门禁与真机实拍闭环
- **Codex 对抗审查与收敛链（共 4 轮严格闭环）**：
  - **Review #1 (`task-2757`)**：`0 P0 / 3 P1 / 5 P2` -> **Review #2 (`task-2881`)**：`0 P0 / 2 P1 / 3 P2`（`parser.ts` 词法非法字符直检、`systems.ts` 尾随自由拍闭合小节线速度宽度与溢出判定、`analyze.ts` `\grace` 跨 `\tempo` 保留、单测与 `TEMPO-02`/`REVIEW_CHECKLIST` 同步）-> **Review #3 (`task-2942`)**：`0 P0 / 0 P1 / 2 P2`（字面量 `2.275 sp` 断言及 `TEMPO-03` / Section 13 文案齐平）-> 终审 **`task-2968`（`0 P0 · 0 P1 · 0 P2 — Verdict PASS`）**。
- **硬门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过；单测增至 **22 文件 156 tests（156/156 passing）**；`dist-lib` 体积汇总与上限均通过：`Main` `352,495 B`（`104,563 B` gzip）、`Audio` `117,571 B`（`31,209 B` gzip）、`Integrations` `324,283 B`（`95,677 B` gzip）、`All JS` `352,726 B`（`104,755 B` gzip），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，Preset 16，`25897ade`）**：Font 模式（`849.72 × 148.49 px`，`.notula-tempoText` `5` 个、`.notula-tempoGlyph` `3` 个、`.notula-graceSlash` `2` 条、`.notula-beam` `8` 条、`.notula-dot` `1` 个）、Standalone Paths 模式（`34` `<path class="notula-glyph">`、`3` `.notula-tempoGlyph` 路径、`0` `<text class="notula-glyph">`）、Wrap 42 三行折行（`532.80 × 435.85 px`，零溢出）、Auto-Tempo 试听（`BPM (Auto: 120…)`，Play 中 `.notula-playing` = `2`，Stop 后归 `0`）及 Compact 省略（`0` 速度图元），0 console errors。
- **主动错峰休眠**：已完成 Cycle 5 & Cycle 6 两轮闭环，提交并清理 Worker 后进入 45 分钟（`2700s`）零消耗防撞墙休眠。


---

## Cycle 7

- **时间**：`2026-11-27 05:49 – 08:10 CST`
- **基线版本**：`54940d1`（Cycle 6，22 文件 / 156 tests 全绿）
- **本地提交**：`feat(cycle-7): SMuFL compaction, unison/tuplet/meter fixes, centered measure rests, and parenthesized cautionaries`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论定案
- **先清高危 P0 债务（`POLY-03`、`TUP-01`、`IR-05`、`ECO-01`、`PATH-02`）**：修复同度合并时 `v2` 符干/符杠/连线/奏法/附点几何归属丢失（`unisonMergedIntoV1` 仅跳过 `heads` 绘制、`v2` 独有变音记号连同双声部 `sourceIds` 转交 `v1` 并推让倚音净空、`!` 对 `?` 冲突拒绝合并）、`\tuplet` 嵌套复调（`IR_POLYPHONY_IN_TUPLET`）与多声部/多谱表拍号冲突（`IR_POLYPHONY_TIME_MISMATCH` / `IR_STAFF_TIME_MISMATCH`）及纯指令分支传播；SVG/HAST 引入 `sanitizeXmlChars` 并改为显式栈迭代遍历；`markdown.ts` 对宽度参数校验 `Number.isFinite(n) && n > 0`。
- **Deliverable 1 — 居中整小节休止符（`REST-02`）**：新增 `\measureRest`（禁止显式时值/附点 -> `PARSE_INVALID_MEASUREREST`，非法上下文 -> `IR_MEASUREREST_INVALID_CONTEXT`，双声部非 `spacer` 冲突 -> `IR_MEASUREREST_VOICE_CONFLICT`；支持稳态力度 `\ppp`–`\fff` 并拒绝 `\sfz` / `\fp`）；保持后续默认时值与试听 `fermata` 同步；DP 预留最小内跨度并按最终前导区/小节线/反复圆点与 `Compact` 虚拟边界中点严格居中（`<= 0.001 sp`），通过按侧键 `${eventId}:${side}` 与 `midX - commonSharedRelX` 精确锚定同拍异侧动态/hairpin 及共享渐强渐弱端点（误差 `0.000 sp`），并修复无弹性杆单小节 `targetWidth` 拉伸保护。
- **Deliverable 2 — 跨小节延音线提示变音与括号原子单元（`ACC-06`、`ACC-07`）**：使用官方脚本重新提取 **98 枚 SMuFL Bravura 字形**（新增 `accidentalParensLeft` `U+E26A` / `accidentalParensRight` `U+E26B`），并完成 6 元组度量压缩与无损 SVG `<path>` 压缩（`0.0000 sp` 误差）；IR 沿同小节任意 `~` 延续抑制跨小节升/降号并在首个独立异音符恢复 `(♮)`/`(♯)`/`(♭)` 括号提示；排版层实现 `parenGap = 0.04 sp` 三字形原子打包、`POLY-04` 整组推移及局部度量缺省回退 `BRAVURA_METRICS`。

### 2. Phase C 落地与 Swarm 并行协作
- **Coordinator & Helpers**：`src/metrics/*`、`scripts/extract-smufl-*.mjs`、`src/dsl/*`、`src/ir/analyze.ts`、`src/integrations/markdown.ts`、`src/svg/emitter.ts`、`src/micro/micro.ts`、`src/layout/systems.ts`。
- **`engraving-rests`**（完工后清理）：`src/layout/{accidentals,polyphony,stems-chords,articulations,systems}.ts`。
- **`specs-presets-tests`**（完工后清理）：`spec/{00,03,04,08,11,REVIEW_CHECKLIST}.md`、`playground/main.ts`（Preset 17）、`tests/{measure-rest-cautionary,standalone-svg}.test.ts`。

### 3. Phase D 对抗审查、全门禁与真机实拍闭环
- **Codex 对抗审查与收敛链**：`01a21a23`（`0 P0 · 0 P1 · 4 P2 FAIL`）-> `01a21a2a`（`0 · 0 · 4 FAIL`）-> `01a21a33`（`0 · 0 · 1 FAIL`）-> `01a21a38`（`0 · 0 · 2 FAIL`）-> `01a21a44`（`0 · 0 · 1 FAIL`）-> `01a21a48`（`0 · 0 · 1 FAIL`）-> `01a21a4f`（`0 · 0 · 4 FAIL`）-> 终审 **`01a21a55` (`task-4326`)：`P0: 0 · P1: 0 · P2: 0 — Verdict: PASS`**。
- **硬门禁与包体实测**：`spec/` 全量规则 ID 唯一性校验通过；`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**23 文件 / 182 tests passing**）；`dist-lib` 闭包体积：`Main (index)` `346,773 B`（`105,255 B` gzip）、`Audio` `114,624 B`（`31,684 B` gzip）、`Integrations` `318,561 B`（`96,515 B` gzip `<= 97,280 B`）、`All JS` `347,004 B`（`105,295 B` gzip），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，Preset 17，`e0b8eb12`）**：验证 Font 与 Standalone Paths 双模式（含居中 `\measureRest`、带括号提示变音、同度合并双杠与自由拍/复调混排），截图存档于 `browser_evidence/e0b8eb12-2b8a-4f80-b332-968ebece04ba/final_step_47.png`，0 console errors，Vite 已关闭。


---

## Cycle 8

- **时间**：`2026-11-27 08:11 – 08:39 CST`
- **基线版本**：`39b0aad`（Cycle 7，23 文件 / 182 tests 全绿）
- **本地提交**：`feat(cycle-8): cross-voice staff accidentals, split-system tuplets, strict markdown-it types, and relative SMuFL paths`

### 1. Phase A/B 全仓审计与收敛定案
经过 Codex 全仓只读盲审（`01a21a57`），发现 `0 P0 · 4 P1` 真问题（两处记谱-试听语义分歧 + 两处对外集成接口问题），随后纳入本轮收敛闭环修复：
- **P1.1 — 同谱表复调共享节拍线变音状态（`IR-04`）**：`src/ir/analyze.ts` 新增 `stepPitchAcc`、`reconcilePolyphonyAccidentals` 与 `IdCounters.pitchMeta`（`WeakMap`），统一维护单份谱表级 `barState` 与 `courtesy`，覆盖：
  - `<< { fis'4 r4 r2 } \\ { r4 f'4 r2 } >> |.` 与反向声部顺序的跨声部临时记号取消（`f'4` 显式标 `♮`）；
  - 前置序奏音符配对向纯休止对位分支（如 `fis'4 << { f'4 r2 } \\ { r1 } >> |.`）；
  - 同拍双声部异变音冲突标记（`99`）并重置本小节后续同自然音高状态；
  - 同拍 `\grace` 倚音按右对齐同步步进共享预切片快照（`<< { \grace { fis'16 } d'4 r2. } \\ { \grace { fis'16 } e'4 r2. } >> |.` 两侧倚音均保留 `♯`），同时严守显式 `!`/`?` 与跨小节/同小节延音抑制链。
- **P1.2 — 跨系统单音连音符延续分段（`TUP-02`）**：`src/layout/tuplets.ts` 将入口条件放宽为 `entries.length === 0 || tup.eventIds.length < 2`，保证显式 `\break` 与自动 `maxWidth` 折行产生单音分段时（如 `\time 3/16 \tuplet 2/3 { c8 | \break d8 } |.`）按动态最小跨度 `max(1.5, inkW + numeralPadding + 0.6)` 与断口半宽 `min(xSpan / 2 - 0.15, ...)` 渲染清晰延续 `2:3` 与四段折角括号。
- **P1.3 — `markdown-it` 严格 TypeScript 泛型契约（`ECO-01`）**：`src/integrations/markdown.ts` 将 `MarkdownItLike`、`MarkdownItRenderRule` 与 `notulaMarkdownItPlugin` 升级为泛型宿主接口（零运行期字节开销），直接兼容上游 `@types/markdown-it` 的 `md.use(notulaMarkdownItPlugin, ...)` 与五参 `RenderRule`。
- **P1.4 — Obsidian 适配器与文档对齐**：`examples/obsidian-plugin/main.ts` 的 `onload(plugin = this as unknown as ObsidianPluginLike)` 支持零参数默认宿主；同步澄清 `examples/obsidian-plugin/README.md` 与 `spec/13-standalone-audio-ecosystem.md`（零依赖结构化接口参考适配器，外部 `Plugin` / `MarkdownRenderChild` / `main.js` 打包纳入 `ROADMAP.md`），修复根目录 `README.md` 相对链接。
- **无损 SMuFL 相对 SVG 路径压缩（`scripts/extract-smufl-paths.mjs`）**：保持 98 枚官方 `Bravura.otf` 轮廓完全无损（内置整数 `0.1` 单位 `verifyPathEquivalence` 全量往返校验通过，`max BBox error = 0.0000 sp`），将绝对 `M/L/C/Q` 转为紧凑相对 `m/h/v/l/c/q/Z`，将 `integrations` 闭包 per-file gzip 体积从 `97,196 B` 直降至 **`89,032 B`**（低于 `97,280 B` 上限 **8 KB+** 裕量）。

### 2. 对抗审查、全门禁与浏览器真机闭环
- **Codex 对抗审查与终审链**：`01a21a57`（`0·4 P1` 盲审）-> `01a21a67`（`0·2 P1 · 1 P2 FAIL`，精准捕获 `fis'4 << { f'4 r2 } \\ { r1 } >>`、`<< { \grace { fis'16 } } \\ { \grace { fis'16 } } >>` 与 Obsidian 文档措辞）-> `01a21a6c`（`0·0·1 FAIL`，对齐 `IR-04` 规则文案）-> 终审 **`01a21a6f` (`task-4584`)：`P0: 0 · P1: 0 · P2: 0 — Verdict: PASS`**。
- **硬门禁与包体实测**：`spec/` 全量规则 ID 唯一性校验通过；`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**23 文件 / 185 tests passing**）；`dist-lib` 闭包体积：`Audio` `116,389 B`（`32,847 B` gzip）、`Integrations` `305,890 B`（`89,203 B` gzip `<= 97,280 B`）、`Main (index)` `334,102 B`（`98,088 B` gzip）、`All JS` `334,333 B`（`98,282 B` gzip），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`Standalone Paths`，`ee1f9ef4`）**：验证 Preset 17（`36` `<path class="notula-glyph">`、`0` `<text class="notula-glyph">`）、`<< { fis'4 r4 r2 } \\ { r4 f'4 r2 } >> |.`（同时渲染 `accidentalSharp` 与 `accidentalNatural`）与 `\time 3/16 \tuplet 2/3 { c8 | \break d8 } |.`（双系统均渲染 `2:3` 与 4 段 `tupletBracket`，零碰撞），截图存档于 `browser_evidence/ee1f9ef4-3143-4d68-afbb-c1c5153813c0/final_step_20.png`，0 console errors，Vite 已关闭。

---

## Overnight Summary (Cycles 1–8)
- **收敛停机点（`2026-11-27 08:39 CST`）**：连续完成 8 轮「实证体检 -> 双 AI 辩论定案 -> Swarm 并行落地 -> Codex 终审 `0·0·0 PASS` -> 浏览器真机实拍 -> 本地原子提交」闭环，最终以 **`P0: 0 · P1: 0 · P2: 0 — Verdict: PASS`**、**23 文件 185 项全绿单测**、`dist-lib` 全库总 gzip `< 96 KiB`（零 runtime `dependencies`）干净收敛，严守 `AGENTS.md` MIT 净室与 Anti-Goals 边界。

---

## Cycle 9 (Sprint 2 Launch)

- **时间**：`2026-11-27 13:41 – 14:49 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `7799904`（Stage A GitHub `ZenithRains/notula` `main` 初始化与 CI 上线基线）

### 1. 本轮核心交付（4 项基线 P1 修复 + 二段式一二房反复 `\volta`）
- **P1.1 — 嵌套/重叠反复守卫（`IR_NESTED_REPEAT` + 线性回退，`AUD-07`）**：`src/ir/analyze.ts` 通过 `scanRepeatDepth`、`scanRepeatOverlap`、`authoredMeasures`（多谱表同步前扫描）与 `openingBarline === '|:'` 重复守卫捕获各类嵌套/重叠反复并置 `ScoreIR.hasInvalidRepeats = true`，`src/audio/timeline.ts` 回退为线性顺序播放 `[0 .. N-1]`。
- **P1.2 — 跨系统反复小节线拆分（`REP-01`）**：`src/layout/systems.ts` `solveSystemMeasures` 在系统断行处将 `:|:` 拆分为切出系统闭合 `:|` 与续行前导区后 `|:`，并将独立后置 `|:` 拆分为切出 `|` 与续行前导 `|:`，DP 规划与最终排版共享一致宽度增量。
- **P1.3 — 左侧教学标注视口边界钳制（`PED-*`）**：`src/layout/annotations.ts` 与 `src/layout/systems.ts` 将贴左边缘的 `analysisAbove`、`analysisBelow`、罗马数字、数字低音钳制至 `bbox.minX >= staffStartX`，同步刷新 `systemBounds[].width` 与 `LayoutTree.overflowed`，消除左侧 `viewBox` 裁切。
- **P1.4 — 宿主自适应 `currentColor` 嵌入（`ECO-01`）**：`src/integrations/markdown.ts`（`NotulaPluginOptions.color` 默认 `'currentColor'`）与 `examples/obsidian-plugin/main.ts` 统一默认使用 `currentColor` 以原生适配暗黑模式，同时严格保持独立 API `emitSvg` / `compileMicro` 的默认 `#18181b` 墨色不变。
- **Phase 5 新特性 — 二段式一二房反复（`REP-02`, `REP-03`, `AUD-07`）**：
  - **DSL / AST / IR**：新增 `\volta 0 | 1 | 2`（含小数参数 `.0` 拒斥 `PARSE_INVALID_VOLTA`）与 `VoltaRegionIR`，覆盖 `|:` 起点、公共小节、`ending1` 闭合 `:|`、禁止一房内调号/拍号/延迟变调（`sigChangeMeasures`）、禁止跨房曲线/渐变（`crossRepeatHairpins` 与 `b >= s2`）、开放/闭合二房末尾及多谱表合成小节边界保护（`rawTopCount`）。
  - **纯 `sp` 排版（`REP-03`）**：顶层谱表上方渲染齐平 `voltaBracket`（SMuFL `repeatEndingLineThickness = 0.16 sp`、`1.5 sp` 折钩、开放二房省略末钩）与 `voltaLabel`（`'1.'`/`'2.'`），并支持跨系统折行拆分与续行标签。
  - **试听隔离（`AUD-07`）**：`src/audio/timeline.ts` 实现 `[repeatStart .. ending1End] -> [repeatStart .. ending1Start - 1] -> [ending2Start .. ending2End]` 两遍序列与跳房状态全隔离（含 `voltaReentry` 防止二遍入口倚音采样一房尾迹），新增 Playground Preset `18. Volta 1st & 2nd Endings`。

### 2. 对抗审查、全门禁与真机实拍闭环
- **Codex 对抗审查**：Pass 1（`01a21ba3`：`0 P0 · 4 P1 · 2 P2`）与 Pass 2（`01a21bae`：`0 P0 · 2 P1 · 3 P2`）全部精准复现并逐一补齐修复与回归单测；Pass 3 受上游 `chatgpt.com/backend-api` 网络路由超时（`workspace routing discovery timed out`）阻塞，已排入 Cycle 10 开场补齐盲审与 `audio.js` 原生体积瘦身。
- **全门禁实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全绿（**24 文件 / 196 tests passing**，`spec/` 全规则 ID 唯一）；`dist-lib` 闭包实测：`Audio` `122,803 B`（`34,370 B` gzip）、`Integrations` `315,071 B`（`91,683 B` gzip）、`Main (index)` `344,217 B`（`100,838 B` gzip）、`All JS` `344,448 B`（`101,030 B` gzip），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`ce890453`）**：Preset 18（`52 sp`、`35 sp` 跨行拆房、Standalone Paths、`▶ Play`/`■ Stop` 高亮）、长左缘 `analysisAbove`（0 左裁切）与 `:|:` 跨行拆分（续行前导 `F♯` 后紧随 `|:`）全部通过，`0 issues`，截图存档于 `browser_evidence/ce890453-a617-4f34-bd17-00b0c744f8d6/final_step_28.png`，Vite 守护进程已关闭。

---

## Cycle 10

- **时间**：`2026-11-27 14:55 – 15:17 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `5e32e19`（Cycle 9 本地提交）

### 1. 本轮核心交付（音频产物压缩裕量回收 + 巴洛克与古典装饰音 `\trill` / `\prall` / `\mordent` / `\turn`）
- **产物管线根因修复与 ~34 KB 原生体积回收（`vite.lib.config.ts`）**：定位到 Vite 6 内置 `vite:esbuild-transpile` 在 `enforce: 'post'` 之后因默认 `build.target` 重新注入 ~33 KB 空白换行的根因；将 `target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14']` 下沉至 `notula-es-minify` 插件并配置 `build.target: 'esnext'`、`build.minify: false`，同时保持精确源码映射（`.js.map`），一举释放出 `~31.7 KB` 的 `audio.js` 闭包压缩裕量。
- **SMuFL 102 字形扩展（`scripts/extract-smufl-metrics.mjs`, `scripts/extract-smufl-paths.mjs`）**：从官方 Bravura 数据提取并核实 `ornamentTrill`、`ornamentShortTrill`、`ornamentMordent`、`ornamentTurn` 4 枚装饰音度量与无损矢量化 `<path>`（`102` glyphs，`upm=1000`，`max BBox error = 0.0000 sp`）。
- **DSL / AST / IR（`ORN-01`）**：在 `src/dsl/` 与 `src/ir/` 支持裸记、上方 `^` 与下方 `_` 装饰音后缀（`\trill` / `\prall` / `\mordent` / `\turn`），保留 `NoteOrChordEventIR.ornament` 语义并覆盖休止符/空白占位符/孤立后缀/倚音/重复修饰冲突诊断；配套清理 `parser.ts` 与 `analyze.ts` 诊断字符串压缩公共分片体积。
- **纯 `sp` 排版与单调叠放避让（`ORN-02`）**：`src/layout/types.ts` 新增 `GlyphRole` `'ornament'`，`src/layout/articulations.ts` 注册 `ornamentGap = 0.50 sp` 与 `OUTER_ORDER.ornament = 3.5`（严格位于重音/强音与延长音之间，以及上方/下方分析文本与速度记号之内），支持复调第二声部自动置下与 `^`/`_` 显式覆盖、严格谱外净空（`>= 2.565 sp`）、无重叠外推避让、`sourceId`/`highlightTag` 传递与 `Standalone Paths` 渲染。
- **调性感知 Web Audio 装饰音实现（`AUD-08`）**：`src/audio/timeline.ts` 仅对和弦最高音触发装饰音（低音正常延音），依据当前小节调号 `KeySignatureIR.fifths` 与音名计算自然音级上/下邻音，完整跨越延音线合并时值（含跨小节线），采样动态渐强/渐弱 `gainContour` 覆盖各细分音，按节拍与短音阈值执行真实时值或回退单音，并保持零排版/路径依赖隔离；同步新增 Playground Preset `19. Baroque Ornaments (Trill, Prall, Mordent, Turn)`。

### 2. 对抗审查、全门禁与真机实拍闭环
- **Codex 审查与人工核验**：触发 1 次只读 `codex exec` 审查（`task-5455`），因上游 `chatgpt.com/backend-api/ps/mcp` 路由发现超时再次中断而及时终止，随即完成 `5e32e19..HEAD` 全量改动人工核验（覆盖 `vite.lib.config.ts` ESM 最小化与 `.map`、`ORN-01`/`ORN-02` 叠放清障与复调、`AUD-08` 调号邻音/跨小节延音/`gainContour`、及 Rule ID 唯一性）。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**25 文件 / 203 tests passing**，`spec/` `87` 条主章节 Rule ID 去重校验 0 重复）；`dist-lib` 闭包实测：`Audio` **`91,201 B`**（`31,707 B` gzip，远低于 `122,880 B` / `35,840 B` 上限）、`Integrations` `246,394 B`（`85,552 B` gzip）、`Main (index)` `270,415 B`（`94,574 B` gzip）、`All JS` `270,633 B`（`94,760 B` gzip），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`92087be0`）**：核验顶栏 `Bravura 1.482 (102 glyphs)`、Preset 19 字体与 `Standalone Paths` 双模式（`10` 枚可见 `path.notula-glyph.notula-ornament`、`0` `<text class="notula-glyph">`）、`▶ Play`/`■ Stop` `.notula-playing` 高亮，及重度叠放句 `\clef treble \time 4/4 c'4-.->^\trill\fermata^"Trill" d'4\prall e'4\mordent f'4\turn |.`（`0 issues`，各层上下零碰撞），截图存档于 `browser_evidence/92087be0-2ddc-427c-9adb-98a093314455/final_step_20.png`，Vite 守护进程已关闭。

---

## Cycle 11

- **时间**：`2026-11-27 15:26 – 15:46 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `fe49d6e`（Cycle 10 本地提交）

### 1. 本轮核心交付（八度移调记号 `\ottava 1 | -1 | 0`：`8va` / `8vb` 跨度与真实音高不变性）
- **SMuFL 106 字形与线宽基线提取（`scripts/extract-smufl-metrics.mjs`, `scripts/extract-smufl-paths.mjs`）**：官方核实并提取 `ottavaAlta`（`U+E511`）、`ottavaBassaVb`（`U+E51C`）、`octaveParensLeft`（`U+E51A`）、`octaveParensRight`（`U+E51B`）4 枚八度记号字形及 `octaveLineThickness = 0.16 sp`（`106 glyphs`，`upm=1000`，`max BBox error = 0.0000 sp`）。
- **DSL / AST / IR（`OTT-01`）**：在 [ast.ts](file:///Users/catoarcus/Scores/src/dsl/ast.ts)、[parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts)、[types.ts](file:///Users/catoarcus/Scores/src/ir/types.ts) 与 [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts) 新增 `\ottava 1 | -1 | 0`（含 `PARSE_INVALID_OTTAVA`、`IR_OTTAVA_IN_POLYPHONY`、`IR_UNSUPPORTED_GRACE_MARK` 与预算裁切守卫），完整保持 `PitchIR` 与 `\relative` 的**真实发声音高不变**，并支持复调语音继承与 `StaffIR.ottavas`（`OttavaSpanIR`）归约；同步在 [audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts) 验证单音、和弦、`8va` 颤音、跨 `\ottava` 边界延音线与大谱表双谱表独立 `\ottava` 下的回放音高不变性。
- **视觉八度平移（`OTT-02`）**：在 [stems-chords.ts](file:///Users/catoarcus/Scores/src/layout/stems-chords.ts)、[grace.ts](file:///Users/catoarcus/Scores/src/layout/grace.ts) 与 [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) `buildPreparedStaves` 统一通过 `diatonicToStaffStep(pitch.diatonicPitch - 7 * (ottavaShift ?? 0), clef)` 将符头、加线、变音记号、附点、符干方向、符杠、弧线、装饰音与倚音整套无侵入平移至 `8va` / `8vb` 记谱谱位。
- **虚线括号、跨系统 `(8va)` / `(8vb)` 续行与 HAST `strokeDashArray`（`OTT-03`）**：
  - [types.ts](file:///Users/catoarcus/Scores/src/layout/types.ts) 新增 `GlyphRole = 'ottava'`、`LineShape.role = 'ottavaBracket'` 与 `dashArray?: readonly [number, number]`；[emitter.ts](file:///Users/catoarcus/Scores/src/svg/emitter.ts) 保障带 `dashArray` 的 `LineShape` 一律发射 `<line stroke-dasharray>`（HAST `strokeDashArray`）而不折叠为 `<rect>`。
  - [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) 新增 `layoutSystemOttavas`（运行于指法之后、力度/渐强/标注/Volta/速度之前，并撑开 `GRAND-02` 大谱表谱距），支持单音居中无钩 `8va`/`8vb`、多音 `[0.55, 0.45] sp` 虚线、仅在末尾系统绘制 `0.85 sp` 垂直终止折钩、跨系统三字形 `(8va)`/`(8vb)` 续行与连续跨度避让。
  - 新增 [ottava.test.ts](file:///Users/catoarcus/Scores/tests/ottava.test.ts)（8 tests）、Playground Preset `20. Ottava Brackets (8va / 8vb Grand Staff)`（[main.ts](file:///Users/catoarcus/Scores/playground/main.ts)）及 `spec/` 规范（[00-architecture-and-smufl.md](file:///Users/catoarcus/Scores/spec/00-architecture-and-smufl.md)、[02-staff-clefs-key-time.md](file:///Users/catoarcus/Scores/spec/02-staff-clefs-key-time.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)）。

### 2. 对抗审查、全门禁与真机实拍闭环
- **Codex 审查与全量核验**：`codex exec`（`task-5643`）仍受上游 `chatgpt.com/backend-api/ps/mcp` 路由超时中断，已及时取消并完成 `fe49d6e..HEAD` 全量差异人工审阅（确认无 `P0/P1/P2` 缺陷）。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**26 文件 / 212 tests passing**，`spec/` `90` 条主章节 Rule ID 去重校验 0 重复）；`dist-lib` 闭包实测：`Audio` `93,472 B`（`32,242 B` gz `<= 122,880 B` / `35,840 B`）、`Integrations` `253,850 B`（`87,976 B` gz）、`Main (index)` `277,871 B`（`96,998 B` gz）、`All JS` `278,089 B`（`97,183 B` gz），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`63d0d305`）**：核验 `Bravura 1.482 (106 glyphs)`、Preset 20 在 `48 sp`（Font + `Standalone Paths` 8 枚 `.notula-ottava` 路径、4 条 `stroke-dasharray="6.6 5.4"` 虚线、`▶ Play`/`■ Stop` `.notula-playing` 高亮）与窄栏 `38 sp` 6 系统折叠（系统 1 `8va` -> 系统 2–4 `(8va)` / `(8vb)` -> 仅末尾系统 4 输出闭合折钩，`0 issues`），截图存档于 `browser_evidence/63d0d305-b6c2-45db-ac44-5f17189b10f5/final_step_29.png`，Vite 守护进程已关闭。

---

## Cycle 12

- **时间**：`2026-11-27 15:47 – 16:02 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `c9a7c43`（Cycle 11 本地提交）

### 1. 本轮核心交付（钢琴延音踏板 `\sustainOn` / `\sustainOff` -> `Ped.` / `*` 与物理延音试听）
- **SMuFL 108 字形扩展（`scripts/extract-smufl-metrics.mjs`, `scripts/extract-smufl-paths.mjs`）**：从官方 Bravura 1.482 提取 `keyboardPedalPed`（`U+E650`，`[0, -0.032]..[4.076, 2.22]`）与 `keyboardPedalUp`（`U+E655`，`[0, 0]..[1.8, 1.8]`），连同 `pedalLineThickness = 0.16 sp`（`108 glyphs`，`upm=1000`，`max BBox error = 0.0000 sp`）。
- **DSL / AST / IR（`PEDAL-01`）**：在 [ast.ts](file:///Users/catoarcus/Scores/src/dsl/ast.ts)、[parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts)、[types.ts](file:///Users/catoarcus/Scores/src/ir/types.ts) 与 [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts) 支持音符/和弦/休止符/空白占位符的 `\sustainOn` / `\sustainOff` 后缀（检出 `PARSE_INVALID_PEDAL_PLACEMENT`、`PARSE_ORPHAN_POSTFIX`、`IR_UNSUPPORTED_GRACE_MARK`），并通过共享 `buildOnsetSlots` 与 `resolveStaffPedals` 校验多声部共享拍序、`IR_PEDAL_DUPLICATE`、`IR_PEDAL_ZERO_DURATION`、`IR_PEDAL_UNMATCHED_OFF`，天然支持同拍换踏板 `\sustainOff\sustainOn` 与隐式重踩 `\sustainOn -> \sustainOn`。
- **纯 `sp` 下方统一基线与大谱表避让（`PEDAL-02`）**：在 [types.ts](file:///Users/catoarcus/Scores/src/layout/types.ts) 新增 `GlyphRole` `'pedal'`，在 [articulations.ts](file:///Users/catoarcus/Scores/src/layout/articulations.ts) 与 [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) 新增 `PEDAL_CONSTANTS`（`glyphScale = 0.80`, `verticalGap = 0.65 sp`, `floorMaxY = -2.6 sp`, `sameOnsetGap = 0.30 sp`, `minHorizontalGap = 0.35 sp`）与 `layoutSystemPedals`，自动完成单标居中、同拍 `* Ped.` 配对、左边界 `staffStartX` 钳制、相邻水平推让、全谱表下方统一直线基线清障（严格置于力度/渐强/`8vb`/罗马数字下方并驱动 `GRAND-02` 大谱表谱距扩张），不发射 `data-event-id` 并支持 Standalone `<path>` 渲染；新增 [pedal.test.ts](file:///Users/catoarcus/Scores/tests/pedal.test.ts)（12 tests）。
- **钢琴制音器物理延音试听（`AUD-09`）**：在 [timeline.ts](file:///Users/catoarcus/Scores/src/audio/timeline.ts) 依据展开出现顺序收集 `[downSec, upSec]`（反复 `restoreOnEntry` 精确截断防泄漏），在 `grandStaff` 模式下跨全部谱表联动、非大谱表保持单谱表隔离、按同 MIDI 重击下一音起音截断并维持 `visualSpans` 记谱高亮时长不变；新增 [audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts) 单测、Playground Preset `21. Piano Sustain Pedal (Ped. / * & Nocturne)`（[main.ts](file:///Users/catoarcus/Scores/playground/main.ts)）与 `spec/` 规范（[00-architecture-and-smufl.md](file:///Users/catoarcus/Scores/spec/00-architecture-and-smufl.md)、[14-articulations-dynamics.md](file:///Users/catoarcus/Scores/spec/14-articulations-dynamics.md)、[13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)）。

### 2. 对抗审查、全门禁、实机验收与休眠策略
- **Codex 审查与全量核验**：`codex exec`（`task-5792`）受上游模型发现超时中断已及时取消，完成 `c9a7c43..HEAD` 全量代码/Playground/规范人工审阅（0 缺陷）。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**27 文件 / 225 tests passing**，`spec/` `92` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包：`Audio` `96,924 B`（`33,331 B` gz `<= 122,880 B` / `35,840 B`）、`Integrations` `261,347 B`（`90,734 B` gz）、`Main (index)` `286,794 B`（`100,263 B` gz）、`All JS` `287,012 B`（`100,448 B` gz），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`7e993648`）**：核验 `Bravura 1.482 (108 glyphs)` 与 Preset 21（`0 issues`，两系统各自整齐 `Ped.` / `*` 基线、切分 `* Ped.` `3.58–3.59 px` 间距、0 `data-event-id`、Standalone `8` 枚 `path.notula-glyph.notula-pedal`、`▶ Play`/`■ Stop` `.notula-playing` 高亮），截图存档于 `browser_evidence/7e993648-c3d3-4853-9bc0-ef7da091fd54/final_step_24.png`，Vite 守护进程已关闭。
- **休眠策略切换**：按用户最新策略（每 2 轮完成闭环后预防性休眠 **10 分钟 / `600 s`**），Cycle 11 + Cycle 12 双轮收官后触发 10 分钟休眠并等待唤醒进入 Cycle 13。

---

## Cycle 13

- **时间**：`2026-11-27 16:13 – 16:30 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `47a0e72`（Cycle 12 本地提交）

### 1. 本轮核心交付（和弦琶音波浪线 `\arpeggio` / `\arpeggioUp` / `\arpeggioDown` 与错峰滚奏试听）
- **SMuFL 112 字形扩展（`scripts/extract-smufl-metrics.mjs`, `scripts/extract-smufl-paths.mjs`）**：从官方 Bravura 1.482 提取 `wiggleArpeggiatoUp`（`U+EAA9`）、`wiggleArpeggiatoDown`（`U+EAAA`）、`wiggleArpeggiatoUpArrow`（`U+EAAD`）与 `wiggleArpeggiatoDownArrow`（`U+EAAE`），全库达到 `112 glyphs`（`max BBox error = 0.0000 sp`），同步更新 [standalone-svg.test.ts](file:///Users/catoarcus/Scores/tests/standalone-svg.test.ts)。
- **DSL / AST / IR（`ARP-01`）**：在 [ast.ts](file:///Users/catoarcus/Scores/src/dsl/ast.ts)、[parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts)、[types.ts](file:///Users/catoarcus/Scores/src/ir/types.ts) 与 [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts) 新增 `ArpeggioKind`（`'neutral' | 'up' | 'down'`）、`\arpeggio` / `\arpeggioUp` / `\arpeggioDown` 后缀解析与严格诊断（`PARSE_INVALID_ARPEGGIO_PLACEMENT`、`PARSE_ORPHAN_POSTFIX`、`IR_CONFLICTING_ARPEGGIO`、`IR_ARPEGGIO_SINGLE_NOTE` 及倚音拦截）。
- **纯 `sp` 垂直拼波排版与 Font/Standalone 双模旋转渲染（`ARP-02`）**：在 [types.ts](file:///Users/catoarcus/Scores/src/layout/types.ts) 与 [emitter.ts](file:///Users/catoarcus/Scores/src/svg/emitter.ts) 扩展 `GlyphRole` `'arpeggio'` 与 `GlyphBox.rotateDeg`（Y-up 精确旋转包络及 SVG `transform="translate(...) rotate(-90) ..."`，不输出 `data-event-id`）；在 [stems-chords.ts](file:///Users/catoarcus/Scores/src/layout/stems-chords.ts)、[polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts) 与 [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) 实现基于 `maxRightOverhang` 的严格共线波浪平铺、箭头对齐、符头/加线/密集变音记号左侧 `0.35 sp` 避让及列宽 `leftExtent`/`rightExtent` 联动，新增 [arpeggio.test.ts](file:///Users/catoarcus/Scores/tests/arpeggio.test.ts)（8 tests）。
- **错峰滚奏音频时序与规范更新（`AUD-10`）**：在 [timeline.ts](file:///Users/catoarcus/Scores/src/audio/timeline.ts) 实现由低到高 / 由高到低错峰滚奏（`min(0.045, dur*0.45/(n-1))`、`< 0.08 s` 极短时值回退齐奏、与 `AUD-09` 延音踏板及顶音装饰音联动且保持 `visualSpans` 记谱高亮不变），新增 [audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts) 测试、Playground Preset `22. Rolled Chord Arpeggios (Up & Down)`（[main.ts](file:///Users/catoarcus/Scores/playground/main.ts)）及 `spec/` 规范（[00-architecture-and-smufl.md](file:///Users/catoarcus/Scores/spec/00-architecture-and-smufl.md)、[14-articulations-dynamics.md](file:///Users/catoarcus/Scores/spec/14-articulations-dynamics.md)、[13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)）。

### 2. 对抗审查、全门禁与真机实拍闭环
- **全量核验与差异审查**：手工逐文件审计 `47a0e72..HEAD` 全部核心改动（[types.ts](file:///Users/catoarcus/Scores/src/layout/types.ts)、[emitter.ts](file:///Users/catoarcus/Scores/src/svg/emitter.ts)、[stems-chords.ts](file:///Users/catoarcus/Scores/src/layout/stems-chords.ts)、[polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts)、[systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts)、[timeline.ts](file:///Users/catoarcus/Scores/src/audio/timeline.ts)），0 缺陷。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**28 文件 / 234 tests passing**，`spec/` `94` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测：`Audio` `98,258 B`（`33,833 B` gz `<= 122,880 B` / `35,840 B`）、`Integrations` `266,097 B`（`92,460 B` gz）、`Main (index)` `292,063 B`（`102,211 B` gz）、`All JS` `292,281 B`（`102,395 B` gz），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`d8519c09`）**：核验 `Bravura 1.482 (112 glyphs)`、Preset 22 在 `Wrap 52 sp` 两系统（`0 issues`，35 枚 `.notula-arpeggio` 旋转波浪严格共线、上下箭头与密集降号/小节线清晰避让、0 `data-event-id`、Standalone `35` 枚 `<path>` 渲染、播放 `.notula-playing` 高亮及停止复原），截图存档于 `browser_evidence/d8519c09-e0b2-4899-b094-0856b0a958ca/final_step_51.png`，Vite 守护进程已关闭。

---

## Cycle 14

- **时间**：`2026-11-27 16:31 – 16:50 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `b024d03`（Cycle 13 本地提交）

### 1. 本轮核心交付（`ACC-04` Bravura `cutOut` 变音记号微嵌合 & 呼吸记号/顿音 `\breathe` / `\caesura`）
- **SMuFL 114 字形扩展（`scripts/extract-smufl-metrics.mjs`, `scripts/extract-smufl-paths.mjs`）**：从官方 Bravura 1.482 提取 `breathMarkComma`（`U+E4CE`，`[0.004, 0.008]..[0.608, 1.004]`）与 `caesura`（`U+E4D1`，`[0, -0.004]..[1.536, 2.128]`），全库升级至 `114 glyphs`（`upm=1000`，`max BBox error = 0.0000 sp`），同步更新 [standalone-svg.test.ts](file:///Users/catoarcus/Scores/tests/standalone-svg.test.ts)。
- **DSL / AST / IR（`PHR-01`）**：在 [ast.ts](file:///Users/catoarcus/Scores/src/dsl/ast.ts)、[parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts)、[types.ts](file:///Users/catoarcus/Scores/src/ir/types.ts) 与 [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts) 新增 `BreathMarkKind`（`'comma' | 'caesura'`）与音符/和弦/休止符/`\measureRest` 后缀 `\breathe` / `\caesura`，提取泛型 `normalizeSimpleKind` 复用于琶音与呼吸记号归一化，校验 `PARSE_INVALID_BREATH_PLACEMENT`、`PARSE_ORPHAN_POSTFIX`、`IR_CONFLICTING_BREATH_MARK` 与 `IR_UNSUPPORTED_GRACE_MARK`。
- **Bravura `cutOut` 密集变音记号微嵌合（`ACC-04`）**：在 [accidentals.ts](file:///Users/catoarcus/Scores/src/layout/accidentals.ts) 导出 `buildAccidentalCutoutRects`（基于官方 `cutOutNE`/`cutOutNW`/`cutOutSE`/`cutOutSW` 锚点及 `cutOutMargin = 0.03 sp` 外扩安全裕量划分水平子矩形，保留 `ACC-07` 括号提示三元组整体包围），保持 `ACC-03` 顶底向内交替序与第 0 列对齐并沿 `forbMax` 降序禁区扫描右向左紧凑排布；跨声部退让（[polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts)）在 `v1` 未撞 `v2` 时保留 `ACC-04` 微嵌合结果；在 [accidentals-ledger.test.ts](file:///Users/catoarcus/Scores/tests/accidentals-ledger.test.ts) 新增 `<beses fes'>4`（`< 2.30 sp`）、`<ees' bes'>4`、`<bes aes' ees''>4` 与混合和弦零碰撞不变量单测。
- **纯 `sp` 呼吸/顿音排版与独立 SVG（`PHR-02`）**：在 [types.ts](file:///Users/catoarcus/Scores/src/layout/types.ts)、[stems-chords.ts](file:///Users/catoarcus/Scores/src/layout/stems-chords.ts)、[polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts)、[systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) 与 [emitter.ts](file:///Users/catoarcus/Scores/src/svg/emitter.ts) 新增 `GlyphRole` `'breathMark'`、`BREATH_CONSTANTS`、全列 `rightExtent` 及 `\measureRest` 宽度的水平清障预留、双声部同拍位去重（优先保留 `'caesura'`）、组内斜杠符杠上方抬升（`beamClearGap = 0.35 sp`）与 `.notula-breath-mark`（零 `data-event-id`、Font + Standalone `<path>` 双模渲染）；新增 [breath-marks.test.ts](file:///Users/catoarcus/Scores/tests/breath-marks.test.ts)（5 tests）。
- **分句离键呼吸试听、Preset 23 与规范路线图闭环（`AUD-11`）**：在 [timeline.ts](file:///Users/catoarcus/Scores/src/audio/timeline.ts) 依据延音链终音 `breathMark` 收紧尾音时值（`\breathe` `[0.06..0.16] s`、`\caesura` `[0.14..0.32] s`）而不叠加裁剪 `\staccato`、不变更 `visualSpans` 与节拍对齐；新增 [audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts) 单测、Playground Preset `23. Breath Marks, Caesura & CutOut Accidentals`（[main.ts](file:///Users/catoarcus/Scores/playground/main.ts)），并同步更新 [ROADMAP.md](file:///Users/catoarcus/Scores/ROADMAP.md) 与 `spec/`（[00-architecture-and-smufl.md](file:///Users/catoarcus/Scores/spec/00-architecture-and-smufl.md)、[04-accidentals.md](file:///Users/catoarcus/Scores/spec/04-accidentals.md)、[14-articulations-dynamics.md](file:///Users/catoarcus/Scores/spec/14-articulations-dynamics.md)、[13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)）。

### 2. 对抗审查、全门禁、真机实拍与双轮冷却
- **全量核验与差异审查**：完成 `b024d03..HEAD` 全量差异人工审阅（修正 `spec/14-articulations-dynamics.md` 与 `emitter.ts` 的 `.notula-breath-mark` 类名一致性），0 缺陷。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**29 文件 / 244 tests passing**，`spec/` `96` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测：`Audio` `99,378 B`（`34,141 B` gz `<= 122,880 B` / `35,840 B`）、`Integrations` `272,304 B`（`94,503 B` gz）、`Main (index)` `298,458 B`（`104,336 B` gz）、`All JS` `298,676 B`（`104,520 B` gz），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`a53ea5b2`）**：核验 `Bravura 1.482 (114 glyphs)`、Preset 3（`0 issues`，10 枚变音零碰撞）与 Preset 23（`0 issues`，6 枚 `.notula-breath-mark` 与 38 枚 `.notula-accidental` 错列微嵌合在 Font 与 Standalone `<path>` 双模下均无重叠且 0 `data-event-id`，播放 `.notula-playing` 高亮及停止复原），截图存档于 `browser_evidence/a53ea5b2-d42a-4dd3-b3d2-43c9ab14f940/final_step_16.png`，Vite 守护进程已关闭。
- **双轮冷却调度**：Cycles 13 + 14 双轮已按序原子提交至本地 `nightly/sprint-2`，遵循错峰续航策略触发 **10 分钟（`600 s`）** 预防性休眠，唤醒后继续 Cycle 15。

---

## Cycle 15

- **时间**：`2026-11-27 17:00 – 17:16 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `712d8fc`（Cycle 14 本地提交）

### 1. 本轮核心交付（`SLUR-05` 跨行/复调混合朝向圆滑线完善 & 音干震音 `\tremolo 8/16/32`）
- **SMuFL 117 字形扩展（`scripts/extract-smufl-metrics.mjs`, `scripts/extract-smufl-paths.mjs`）**：从官方 Bravura 1.482 提取原点居中字形 `tremolo1`（`U+E220`）、`tremolo2`（`U+E221`）与 `tremolo3`（`U+E222`），全库升级至 `117 glyphs`（`upm=1000`，`max BBox error = 0.0000 sp`），同步更新 [standalone-svg.test.ts](file:///Users/catoarcus/Scores/tests/standalone-svg.test.ts)。
- **DSL / AST / IR（`TREM-01`）**：在 [ast.ts](file:///Users/catoarcus/Scores/src/dsl/ast.ts)、[parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts)、[types.ts](file:///Users/catoarcus/Scores/src/ir/types.ts) 与 [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts) 新增 `TremoloDiv`（`8 | 16 | 32`）及 `tremoloStrokeCount` 笔画扣减计算（自动扣除自身符尾/符杠数），并校验 `PARSE_INVALID_TREMOLO`、`PARSE_INVALID_TREMOLO_PLACEMENT`、`PARSE_REST_POSTFIX`、`PARSE_ORPHAN_POSTFIX`、`IR_CONFLICTING_TREMOLO`、`IR_TREMOLO_TOO_COARSE` 与 `IR_UNSUPPORTED_GRACE_MARK`。
- **跨行及复调圆滑线局部避让与声部朝向隔离（`SLUR-05`）**：
  - 在 [ties-slurs.ts](file:///Users/catoarcus/Scores/src/layout/ties-slurs.ts) 为 `collectColumnSlurObstacles` 补全变音记号、附点、未组杠符尾、`restGlyph`、`breathGlyph`、`tremoloGlyph` 及带 `eventId` 标记的 `beamedStems`（不再盲目豁免对立声部符杠）；新增 `filterSlurVoiceColumns` 修复多声部交叉拍列导致的圆滑线上下翻转；在 `layoutCrossSystemSlurHalf` 与 [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) 接入 `beamPolygons` 与 `tupletRes.boxes` 使跨行圆滑线完整拱越连音括号与符杠；在 [ties-slurs.test.ts](file:///Users/catoarcus/Scores/tests/ties-slurs.test.ts) 新增 `SLUR-05` 跨行连音/复调混向单测（6 tests）。
- **纯 `sp` 音干/全音符震音排版与高亮渲染（`TREM-02`）**：在 [types.ts](file:///Users/catoarcus/Scores/src/layout/types.ts)、[stems-chords.ts](file:///Users/catoarcus/Scores/src/layout/stems-chords.ts)、[beaming.ts](file:///Users/catoarcus/Scores/src/layout/beaming.ts)、[polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts)、[systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts) 与 [emitter.ts](file:///Users/catoarcus/Scores/src/svg/emitter.ts) 新增 `GlyphRole` `'tremolo'`、`TREMOLO_CONSTANTS`、未组杠音干自适应加长（含符尾平移）、全音符居外包避让、符杠组 `minStemSpan` 扩张与符杠内沿居中排布，并将 `'tremolo'` 纳入 `PLAYBACK_OWNED_GLYPH_ROLES`（输出 `.notula-tremolo` 与 `data-event-id`）；新增 [tremolo.test.ts](file:///Users/catoarcus/Scores/tests/tremolo.test.ts)（7 tests）。
- **分拍震音实听、Preset 24 与规范闭环（`AUD-12`）**：在 [timeline.ts](file:///Users/catoarcus/Scores/src/audio/timeline.ts) 实现 `MAX_TREMOLO_SLICES = 64` 分拍密集切片播放（含渐强/渐弱动态包络追踪与 `visualSpans` 不变性），新增 [audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts) 单测（32 tests）、Playground Preset `24. Stem Tremolos & Polyphonic Cross-System Slurs`（[main.ts](file:///Users/catoarcus/Scores/playground/main.ts)），同步更新 [ROADMAP.md](file:///Users/catoarcus/Scores/ROADMAP.md) 与 `spec/`（[00-architecture-and-smufl.md](file:///Users/catoarcus/Scores/spec/00-architecture-and-smufl.md)、[07-ties-slurs.md](file:///Users/catoarcus/Scores/spec/07-ties-slurs.md)、[14-articulations-dynamics.md](file:///Users/catoarcus/Scores/spec/14-articulations-dynamics.md)、[13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)）。

### 2. 对抗审查、全门禁与真机实拍闭环
- **全量核验与差异审查**：完成 `712d8fc..HEAD` 全量差异人工审阅（0 缺陷）。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**30 文件 / 254 tests passing**，`spec/` `99` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测：`Audio` `101,190 B`（`34,705 B` gz `<= 122,880 B` / `35,840 B`）、`Integrations` `277,028 B`（`96,021 B` gz）、`Main (index)` `303,786 B`（`106,052 B` gz）、`All JS` `304,004 B`（`106,236 B` gz），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`88e8f6c2`）**：核验 `Bravura 1.482 (117 glyphs)`、Preset 11（`0 issues`，7 条 `.notula-slur`）与 Preset 24（`0 issues`，12 枚 `.notula-tremolo` 均含有效 `data-event-id`、Font 与 Standalone `<path>` 双模居中无遮挡、系统 1 上方跨行圆滑线清晰拱越 `'3'` 连音数字与符杠、播放 `.notula-playing` 联动震音高亮及停止复原），截图存档于 `browser_evidence/88e8f6c2-0e32-4f41-82fd-883df1367d8e/final_step_20.png`，Vite 守护进程已关闭。

---

## Cycle 16

- **时间**：`2026-11-27 17:17 – 17:29 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `1892166`（Cycle 15 本地提交）

### 1. 本轮核心交付（`MICRO-02` 乐理/爵士和弦行内微标、全端 DRY 包体减负 & 文档联动同步）
- **`MICRO-02` 富乐理行内符号扩展（[micro.ts](file:///Users/catoarcus/Scores/src/micro/micro.ts), [embedding-modes.test.ts](file:///Users/catoarcus/Scores/tests/embedding-modes.test.ts), [10-embedding-modes.md](file:///Users/catoarcus/Scores/spec/10-embedding-modes.md)）**：
  - 将 `tokenizeMicro` 的参数吞并收敛至 `ARG_COMMANDS`（`note` / `rest` / `rn` / `fig` / `clef` / `time`），修复零参命令（`\fermata` / `\trill` / `\prall` / `\mordent` / `\turn` / `\breathe` / `\caesura` / `\ppp`–`\fff` / `\sfz` / `\fp`）向后吞词；
  - 新增 Lead-Sheet 与斜杠和弦解析（`F#m7`、`Bbmaj7/D`、`Abm7b5`、`C#dim7`、`G7#11`，严格词法使普通英文单词保持纯文本不被误切）、行内谱号 `\clef treble|bass|alto|tenor`、叠排/简称拍号 `\time 6/8|12/8|C|C|`、行内力度与呼吸顿音（统一使用 `.notula-breath-mark`），在全部 Font 与 Standalone `<path>` 模式下严格保持 `heightEm in [1.2, 1.45]`；
  - 零新增 SMuFL 字形（保持 `117 glyphs`）、对 `dist-lib/audio.js` 零字节增量。
- **跨入口零行为变更 DRY 重构减负（[timeline.ts](file:///Users/catoarcus/Scores/src/audio/timeline.ts), [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts), [parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts), [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts)）**：
  - 源码净精简 `-8,010 B`：提取 `emitSubdividedSlice` / `pushContourSegment` 合并逻辑、`appendToMapArray` / `stripByEventId` / `clearPartial` / `commitSigAndReset`、`isSimplePostfixCmd` / `applyPostfixCommand`、`clampColBelowLabelX` / `calcIncomingHairpinReqX` 等内部复用助手，未改动任何公开 API、诊断码或布局/试听数学。
- **文档与 Playground 联动同步（[main.ts](file:///Users/catoarcus/Scores/playground/main.ts), [README.md](file:///Users/catoarcus/Scores/README.md), [ROADMAP.md](file:///Users/catoarcus/Scores/ROADMAP.md), [REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)）**：
  - Playground `Inline Prose Showcase` 新增第三句直观展示 `\clef alto`、`\time 6/8`、`F#m7`、`Bbmaj7/D`、`\mf` 与 `\fermata` 行内混排；
  - 同步 [README.md](file:///Users/catoarcus/Scores/README.md)（更正 `98` -> `117` Bravura 1.482 字形，并补全 Cycles 9–16 核心能力列表）与 `ROADMAP.md` `Cycles 9–16` 里程碑记录。

### 2. 对抗审查、全门禁、真机实拍与双轮冷却
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**30 文件 / 256 tests passing**，`spec/` `100` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测：`Audio` **`98,051 B`（`34,485 B` gz `<= 35,840 B`，较 Cycle 15 净收回 `220 B` gz / `3,139 B` raw 冗余）**、`Integrations` `276,222 B`（`96,820 B` gz）、`Main (index)` `302,119 B`（`106,751 B` gz）、`All JS` `302,337 B`（`106,936 B` gz），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`e938fe34`）**：核验 `Bravura 1.482 (117 glyphs)`、Preset 1（`0 issues`）、`Inline Prose Showcase`（11 枚 `<svg class="notula-micro">` 高度 `1.261–1.433 em`、Font 与 Standalone 17 枚 `<path>` 双模及 0 `<text class="notula-glyph">`）、以及 `Micro-Inline` 交互渲染 `In \time 6/8 \clef alto F#m7 Bbmaj7/D \mf \fermata \caesura`（`1.374 em`，`0` 吞词与 `0` 重叠），截图存档于 `browser_evidence/e938fe34-baca-4f6f-8b15-15b853f2d5e2/final_step_13.png`，Vite 守护进程已关闭。
- **双轮冷却调度**：Cycles 15 + 16 双轮已原子提交至本地 `nightly/sprint-2`，遵循每 2 轮预防性休眠 **10 分钟（`600 s`）** 策略，唤醒后进入 Cycle 17。

---

## Cycle 17

- **时间**：`2026-11-27 17:40 – 17:51 CST`
- **分支 / 基线**：`nightly/sprint-2` @ `4158df1`（Cycle 16 本地提交）

### 1. 本轮核心交付（`TIE-05` 和弦内部单音延音、二度音程簇几何净空 & 奏法布局 DRY 收敛）
- **DSL / AST / IR 选择性单音延音解析（`TIE-05`）**：
  - 在 [ast.ts](file:///Users/catoarcus/Scores/src/dsl/ast.ts) 为 `AstPitch` 新增 `tie?: boolean`，在 [parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts) 扩展 `parsePitchFromToken(..., allowChordTie)` 以支持 `<c'~ e' g'>`、`<c'~@hl e' g'>` / `<c'@hl~ e' g'>` 等和弦内单音 `~` 标注（同时支持 `!`/`?` 组合）；
  - 在 [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts) 为 `dedupChordPitches` 合并同音延音标志、拦截倚音和弦内 `~`（`IR_UNSUPPORTED_GRACE_MARK`）、并以 `PendingTie.explicitPerPitch` 精确校验未命中靶音时发出 `IR_UNMATCHED_TIE`，零增量保持既有全和弦 `~` 语义。
- **Gould 音弧朝向、二度错位净空与跨行兼容（[ties-slurs.ts](file:///Users/catoarcus/Scores/src/layout/ties-slurs.ts)）**：
  - 在 `computeTieGroupDirections` 中修复和弦单音延音弧向规则（当 `k === 1` 且 `fromCol.heads.length >= 2` 且无复调 `stemRole` 时：最高音固定向上 `+1`、最低音向下 `-1`、中间音按上下半区取向，杜绝顶音延音线向下穿过和弦内部音符）；
  - 提取共享 `resolveTieHeadEdgeX` 统一 `layoutTies` 与 `layoutCrossSystemTieHalf` 的左右端界计算，将同小二度错位音头（`|Δstep| <= 1`）一并纳入净空包络，避免延音线起止点侵入相邻移位符头。
- **奏法外扩 DRY 收敛（[articulations.ts](file:///Users/catoarcus/Scores/src/layout/articulations.ts)）**：
  - 提取 `placeGlyphOutward` 折叠 `layoutInnerArticulations` 与 `layoutOuterArticulations` 中重复的四路 `above`/`below` 推离分支及踏板对称组装，源码净缩减 `-189/+150` 行区域（[index](file:///Users/catoarcus/Scores/src/index.ts)/[integrations](file:///Users/catoarcus/Scores/src/integrations/index.ts) 在功能扩展下维持全绿天花板内）。
- **挂留音频验证、Preset 25 与规范闭环（[audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts), [main.ts](file:///Users/catoarcus/Scores/playground/main.ts)）**：
  - 新增 [dsl-ir.test.ts](file:///Users/catoarcus/Scores/tests/dsl-ir.test.ts)（7 tests）、[ties-slurs.test.ts](file:///Users/catoarcus/Scores/tests/ties-slurs.test.ts)（7 tests）与 [audio-timeline.test.ts](file:///Users/catoarcus/Scores/tests/audio-timeline.test.ts)（33 tests，验证 `<c'~ e' g'>2 <c' f' a'>2` 仅合并延音内声部 `c'` 且保留 `visualSpans` 精度）；
  - 新增 Playground Preset `25. Partial-Chord Ties & Suspensions (4-3 / 7-6)`，并同步更新 [01-dsl-and-music-ir.md](file:///Users/catoarcus/Scores/spec/01-dsl-and-music-ir.md)、[07-ties-slurs.md](file:///Users/catoarcus/Scores/spec/07-ties-slurs.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md) 与 [ROADMAP.md](file:///Users/catoarcus/Scores/ROADMAP.md)。

### 2. 对抗审查、全门禁与真机实拍闭环
- **全量核验与差异审查**：完成 `4158df1..HEAD` 全量差异人工审阅（0 缺陷）。
- **全门禁与包体实测**：`npm run typecheck && npm run build && npm run build:lib && npm test` 全通过（**30 文件 / 259 tests passing**，`spec/` `101` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测：`Audio` `98,492 B`（`34,680 B` gz `<= 35,840 B`）、`Integrations` `276,602 B`（`97,028 B` gz `<= 97,280 B`）、`Main (index)` `302,499 B`（`106,959 B` gz `<= 107,520 B`）、`All JS` `302,717 B`（`107,146 B` gz `<= 112,640 B`），零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`30b09528`）**：核验 `Bravura 1.482 (117 glyphs)`、Preset 25 在 `Wrap 52 sp` 两系统（`0 issues`，10 条 `.notula-tie` 与 55 枚 `.notula-notehead` 零碰撞、顶音向上延音与小二度外扩、跨行挂留及 `▶ Play` / `■ Stop` `.notula-playing` 联动高亮、Standalone `<path>` 10 条延音曲线全齐），截图存档于 `browser_evidence/30b09528-dc8f-4223-adf6-8d9a9cb6d8da/final_step_18.png`，Vite 守护进程已关闭。

---

## Cycle 18 — Obsidian 社区版单文件发布包（`EXT-01`）与无损排版 DRY Gzip 空间回收

- **时间**：2026-11-27 17:51 – 18:03 CST
- **分支 / 基线**：`nightly/sprint-2 @ 67a6b76`
- **Swarm 协同**：`obsidian-release-docs`（`EXT-01` 发布流水线 + 测试 + 文档）+ `layout-dry-reclaim`（排版引擎无损 DRY 重构）+ Coordinator 全门禁、浏览器回归验收与 Codex 对抗审查闭环

### 1. 本轮核心交付
- **Pre-bundled Obsidian 社区插件发布链路（[obsidian.ts](file:///Users/catoarcus/Scores/src/integrations/obsidian.ts), [build-obsidian.mjs](file:///Users/catoarcus/Scores/scripts/build-obsidian.mjs)）**：
  - 新增 `src/integrations/obsidian.ts`（`createNotulaObsidianPluginClass` 工厂，严格不经 `src/integrations/index.ts` 重导出，保持主库 `dist-lib/` **0 B** 增量），支持注册围栏代码块 `notula`（`currentColor` 独立路径 SVG、`ResizeObserver` 量化自动折行、可选懒加载 `NotulaPlayer` 与 `attachPlaybackHighlight` `▶ Play / ■ Stop` 控制）及阅读视图 `notula:` / `notula-compact:` 行内后处理（自动跳过 `[data-notula-rendered="1"]` 与 `.notula-obsidian-block`），并在 `onunload()` 统一销毁音频与监听资源；
  - 新增 [build-obsidian.mjs](file:///Users/catoarcus/Scores/scripts/build-obsidian.mjs) 与 `package.json` `"build:obsidian"` 脚本（并将 `dist-obsidian/` 加入 `.gitignore`），一键输出可直投 Obsidian Community Plugins 的 CJS 产物：`dist-obsidian/main.js`（`293,125 B` / `286.25 KiB`，`external: ['obsidian']`）、`dist-obsidian/manifest.json`（`298 B`，`id: "notula-scores"`）及 `dist-obsidian/styles.css`（`1,884 B`）；
  - 新增 Mock Obsidian 运行时单测（[integrations.test.ts](file:///Users/catoarcus/Scores/tests/integrations.test.ts) 6/6 pass）与 `dist-obsidian` CJS 产物冒烟校验（[dist-smoke.test.ts](file:///Users/catoarcus/Scores/tests/dist-smoke.test.ts) 4/4 pass），并同步更新 [13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)（`EXT-01`）、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)、[README.md](file:///Users/catoarcus/Scores/README.md) 与 [ROADMAP.md](file:///Users/catoarcus/Scores/ROADMAP.md)。
- **排版引擎无损 DRY 空间回收（[annotations.ts](file:///Users/catoarcus/Scores/src/layout/annotations.ts), [grace.ts](file:///Users/catoarcus/Scores/src/layout/grace.ts), [polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts), [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts)）**：
  - 在严守四层纯函数与零 `LayoutTree` 坐标变化前提下折叠重复几何辅助逻辑，源码净缩减 `-3,439 B`，成功为主库（`index`）及集成入口（`integrations`）分别净回收 **`-330 B` gz** 空间，重新拉开与门禁天花板的健康余量。

### 2. 对抗审查、全门禁、真机实拍与双轮冷却
- **全门禁与包体实测（代码定稿后最终一次全量执行）**：`npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全通过（**30 文件 / 261 tests passing**，`spec/` `101` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测：`Audio` `98,492 B`（`34,680 B` gz `<= 35,840 B`）、`Integrations` `273,879 B`（`96,698 B` gz `<= 97,280 B`）、`Main (index)` `299,776 B`（`106,629 B` gz `<= 107,520 B`）、`All JS` `299,994 B`（`106,815 B` gz `<= 112,640 B`），零 runtime `dependencies`。
- **真机浏览器回归实拍（`http://localhost:5179`，`ebed8c84`）**：验证 DRY 重构后零回归——`Bravura 1.482 (117 glyphs)` 徽标、`Preset 10` SATB 四部和声与双声部（51 枚 `.notula-notehead` + 13 枚罗马数字标注 `0 issues`）以及 `Preset 24` 在 `Wrap 52 sp` 下的 2 系统折行及 Font / Standalone Paths（104 枚 `path.notula-glyph`）双模切换全绿，截图存档于 `browser_evidence/ebed8c84-7bfd-47fc-bd50-3b2c9889b3c4/final_step_14.png`，Vite 守护进程已关闭。
- **双轮预防性冷却**：Cycle 17 + Cycle 18 两轮完整闭环均已原子提交，按策略触发 10 分钟（`600 s`）冷却定时，等待自动唤醒进入 Cycle 19 Phase A。

---

## Cycle 19 — 音级标号上尖括号（`DEG-01`）、短倚音自动圆滑线（`GRC-04`）与跨模块 DRY 空间回收

- **时间**：2026-11-27 18:13 – 18:59 CST
- **分支 / 基线**：`nightly/sprint-2 @ f321a6c`
- **Swarm 协同**：`scale-degrees`（`DEG-01` 全链路与 Micro-Inline）+ `acciaccatura-slurs`（`GRC-04` 短倚音弧线与清障）+ `dry-layout-svg` & `dry-dsl-ir`（无损跨模块 DRY 重构）+ Coordinator 全门禁、Codex 双轮评审与真机实拍闭环

### 1. 本轮核心交付
- **调性音级标号与向量上尖括号（`DEG-01` / `EMB-04`：[parser.ts](file:///Users/catoarcus/Scores/src/dsl/parser.ts), [annotations.ts](file:///Users/catoarcus/Scores/src/layout/annotations.ts), [micro.ts](file:///Users/catoarcus/Scores/src/micro/micro.ts)）**：
  - 在音符/和弦后缀支持 `^\deg "3"` / `^\deg "#4"` / `_\deg "b6"` / `_\deg "n7"` 及默认上方 `\deg "3"`（正则严格校验 `/^([#bn])?([1-7])$/`，错误码 `PARSE_INVALID_DEGREE` / `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX` / `PARSE_ORPHAN_POSTFIX`，同时 100% 保持既有 `^3` 指法与 `^"^1"` 普通文本兼容；`\grace` 内发 `IR_UNSUPPORTED_GRACE_MARK`，对音频时间轴零影响）；
  - 提取纯 `sp` 共享构造器 `buildScaleDegreeLocalItems`，零新增字体资产复用 Bravura `figbass1`..`figbass7` 与 `figbassSharp`/`figbassFlat`/`figbassNatural` 字形并在数字正上方绘制六点对称向上 `PolygonShape`（`role: 'degreeCaret'`），同步修复 `pushShiftedItems` 包络统计、实现上方叠加避让与下方复调错层堆栈（杜绝 `<< { _\deg "#4" } \\ { _"V" } >>` 与罗马数字重叠）；
  - 在 `src/micro/micro.ts` 为 `tokenizeMicro` 新增有界 `{...}` 花括号扫描（拦截未闭合 `{`/`"` 回退字面文本）与 `\deg{3}`/`\deg{#4}`/`\deg{b6}` 行内排版（含多边形 `<polygon class="notula-degreeCaret">` 输出与 `heightEm <= 1.45` 约束）。
- **短倚音自动附着变宽圆滑线（`GRC-04`：[grace.ts](file:///Users/catoarcus/Scores/src/layout/grace.ts), [polyphony.ts](file:///Users/catoarcus/Scores/src/layout/polyphony.ts), [systems.ts](file:///Users/catoarcus/Scores/src/layout/systems.ts)）**：
  - 仅为每个宿主前**最后一个** `\acciaccatura` 块首列最低符头锚定 `ColumnLayout.acciaccaturaSlurSource`（普通 `\grace` 不生成，且零修改 `toHostGap`、`leftExtent`、`GRC-03` 斜线数量与 `buildPlaybackTimeline` 时序）；
  - `layoutAcciaccaturaSlurs` 在系统 `slurShapes` 阶段输出 `dir = -1` 变宽双贝塞尔曲线，迭代下推左右端点与控制点以清障陡降音高、宿主临时变音号及中间倚音，并将 `bezierPath`（`role: 'slur'`）真实曲线 `X` 范围纳入 `measureItemsExtent` 宽度包络（消除紧凑模式下大跨度斜线圆滑线裁剪）。
- **零侵入跨模块 DRY 体积回收与 Playground Showcase（[articulations.ts](file:///Users/catoarcus/Scores/src/layout/articulations.ts), [emitter.ts](file:///Users/catoarcus/Scores/src/svg/emitter.ts), [analyze.ts](file:///Users/catoarcus/Scores/src/ir/analyze.ts), [main.ts](file:///Users/catoarcus/Scores/playground/main.ts)）**：
  - 跨 `annotations`/`articulations`/`grace`/`ties-slurs`/`systems` 复用 `collectObstacleBoxes`（保留 `includeCrit = false` 的 32 段奏法精度）、`overlapYRangeAtX`、`cubicPoint`、`getItemBBox`，并从 `emitter.ts` 提取共享 SVG 原语节点生成器供 `micro.ts` 复用，同时在 `parser.ts` / `analyze.ts` 折叠重复路径（`analyze` 强化 `Object.hasOwn` 防原型键污染并恢复连音不匹配与尾随区分诊断）；
  - 新增 Playground Preset `26. Scale Degrees (^1-^7) & Acciaccatura Slurs` 并升级 `INLINE PROSE SHOWCASE` 展示行内 `\deg{3}` / `\deg{#4}` / `\deg{b6}`，同步更新 [08-tuplets-cadenza-grace-repeats.md](file:///Users/catoarcus/Scores/spec/08-tuplets-cadenza-grace-repeats.md)、[09-pedagogy-annotations.md](file:///Users/catoarcus/Scores/spec/09-pedagogy-annotations.md)、[10-embedding-modes.md](file:///Users/catoarcus/Scores/spec/10-embedding-modes.md)、[REVIEW_CHECKLIST.md](file:///Users/catoarcus/Scores/spec/REVIEW_CHECKLIST.md)、[README.md](file:///Users/catoarcus/Scores/README.md) 与 [ROADMAP.md](file:///Users/catoarcus/Scores/ROADMAP.md)。

### 2. 对抗审查、全门禁与真机实拍闭环
- **Codex 对抗审查与修复闭环（`task-6552` 规划辩论 + `task-6759` 差异审查）**：针对 `task-6759` 指出的 7 项隐患（紧凑模式陡斜短倚音弧裁剪、跨度过大或宿主变音号清障、复调下方音级与罗马数字重叠、`SIMPLE_STMT_MAP` 原型键安全、`Micro-Inline` 未闭合参数、奏法障碍 24 vs 32 段采样偏移及连音诊断消息）逐项修复并补充回归单测，全部通过。
- **全门禁与包体实测（最终编辑后全量绿灯）**：`npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全通过（**31 文件 / 272 tests passing**，`spec/` `103` 条主章节 Rule ID 0 重复）；`dist-lib` 闭包实测（较 Cycle 18 在新增双特性下仍全面受控）：`Audio` `94,438 B`（`34,244 B` gz `<= 35,840 B`）、`Integrations` `269,227 B`（`97,048 B` gz `<= 97,280 B`）、`Main (index)` `295,124 B`（`106,980 B` gz `<= 107,520 B`）、`All JS` `295,342 B`（`107,164 B` gz `<= 112,640 B`），`dist-obsidian/main.js` `288,120 B`，零 runtime `dependencies`。
- **真机浏览器实拍（`http://localhost:5179`，`c1a0413a`）**：核验 `Bravura 1.482 (117 glyphs)`、Preset 8（短语+短倚音共 2 条 `.notula-slur` `0` 碰撞）、Preset 16（2 条短倚音自动圆滑线精准避让斜线与 `fis'4` 升号）、Preset 26（`Wrap 52 sp` 2 系统，13 枚 `polygon.notula-degreeCaret` + 3 条 `.notula-slur` + 13 枚 `.notula-romanRoot` `0` 重叠且 `0 issues`，Font 与 Standalone Paths 双模 + `#proseShowcase` `\deg{3}`/`\deg{#4}`/`\deg{b6}` 正常），截图存档于 `browser_evidence/c1a0413a-0e4f-4b1d-b555-12abaa32df3e/final_step_16.png`，Vite 守护进程已关闭。

---

## Cycle 20 — 2026-11-27 19:16 CST (Sprint 2: 八度移调谱号 `CLEF-04` [121 字形] + Terser 开发压缩通道 + 响应式 Preset 栏 & Preset 27)

- **Cycle 20 焦点（Antigravity × Codex 共识）**：
  1. **`CLEF-04` 八度移调谱号（Octave-Transposing Clefs）**：补齐现代合唱男高音（`treble_8` / `gClef8vb`）、高音笛/短笛高八度（`treble^8` / `gClef8va`）、低音提琴/低音吉他低八度（`bass_8` / `fClef8vb`）与高八度低音谱号（`bass^8` / `fClef8va`），让 `diatonicToStaffStep` 一次合成谱号八度偏移并与 `\ottava` 和谐叠加、复用基底谱号调号与还原记号模板，同时零重复打通 `Micro-Inline`（`\clef{treble_8}` 等）与 Web Audio 发音音高。
  2. **构建净空扩容与窄屏可用性修复**：在 `devDependencies` 引入 `terser` 作为 `vite.lib.config.ts` 的后置结构压缩通道（chained sourceMap 保留 `../src/` 映射、`runtime dependencies` 仍为 `[]`），为 `121` 个官方 SMuFL 字形与后续 Sprint 2 特性腾出体积预算；同步修复 `1280×800` 笔记本视口下 `.presets-bar` 换行挤压预览区的布局问题，改为单行横向滚动并在切换预设时原地切换 `.active`。
- **核心改动**：
  - 官方 SMuFL 提取（`scripts/extract-smufl-metrics.mjs`）：新增 `gClef8vb`、`gClef8va`、`fClef8vb`、`fClef8va`，执行 `npm run metrics:extract` 更新 `spec/smufl-mvp-metrics.json`、`src/metrics/bravura-metrics.ts` 与 `src/metrics/bravura-glyph-paths.ts` 至 **`121` glyphs**（`Bravura 1.482`，`max BBox error = 0.0000 sp`）。
  - DSL & 排版 / 微内联（`src/dsl/ast.ts`, `src/dsl/parser.ts`, `src/layout/staff.ts`, `src/micro/micro.ts`）：支持无空格邻接 `_`/`^`+整数后缀及引号写法（非合法后缀如 `alto_8`、`treble_15`、`treble_ 8` 报 `PARSE_UNKNOWN_CLEF`，同时不误伤音符后缀 `^3`/`^\deg`）；`CLEF_SPECS` 统一承载 `baseClef` 与 `refDiatonicPitch`（25/39/17/31），消除 `micro.ts` 中重复的 `CLEF_GLYPH_MAP`；同步更新 `spec/01`、`spec/02`、`spec/10` 与 `spec/REVIEW_CHECKLIST.md`。
  - Terser 构建通道与 Playground 27（`package.json`, `vite.lib.config.ts`, `playground/style.css`, `playground/main.ts`, `README.md`, `ROADMAP.md`）：`notula-terser-compress` 串联 `notula-es-minify`；`@media (max-height: 920px), (max-width: 1360px)` 启用 `.presets-bar` 单行横向滚动，`initPresets()` + `syncActivePreset()` 保留滚动状态；新增 **Preset 27 (`27. Octave Clefs (Tenor treble_8 & Bass_8)`)** 与 `#proseShowcase` 中的 `\clef{treble_8}`。
- **全门禁实测验证（最终编辑后）**：
  - `npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全部通过：**`32/32` 测试文件、`279/279` 单测全绿**（含新增 `tests/octave-clefs.test.ts` 与扩展的 `dsl-ir` / `embedding-modes` / `audio-timeline` / `standalone-svg` 测试）；`spec/*.md` 唯一主规则 ID **`104`** 条无重复。
  - `dist-lib` 闭包体积（Terser + esbuild）：`audio: 34,301 B gz`（<= 35,840 B）、`integrations: 96,797 B gz`（<= 97,280 B）、`index: 106,671 B gz`（<= 107,520 B）、`all JS: 106,858 B gz`（<= 112,640 B），`sourcemaps with ../src/: 3 / 5`，`runtime deps: []`；`dist-obsidian/main.js: 293,399 B`、`manifest.json: 298 B`、`styles.css: 1,884 B`。
- **Codex Diff 对抗式审查**：核心源码/SMuFL/Sourcemap/音频与字体度量零缺陷；仅记录 1 项次要 UX 观察（`playground/main.ts:539` 点击右侧部分露出的 Preset 27 时 `scrollIntoView({ inline: 'nearest' })` 会将按钮完整拉入视口，使 `scrollLeft` 由 `5299` 微调至 `5472` 并保持焦点与可视性，符合预期）。
- **真机浏览器实拍（`http://localhost:5179`，`233bb541`）**：
  - `1280×800`：`.presets-bar` 高 `41 px` 单行横向滚动（27 枚按钮同处一行），滚至右侧点击 Preset 27 不归零滚动位置，`#dslInput`（`435.5 px`）与 `#previewStage`（`253.59 px`）空间充裕，`0` 控制台错误。
  - `1440×1200`：核验 `Bravura 1.482 (121 glyphs)`、Preset 27（`Wrap 52 sp` 2 系统，`0 issues`、`gClef8vb` / `gClef8va` / `fClef8vb` 清晰无碰撞；Standalone Paths 模式 `0` `text.notula-glyph`、`44` `<path data-glyph>`；`#proseShowcase` 15 枚 `svg.notula-micro` 含 `\clef{treble_8}` 基线自然），截图存档于 `browser_evidence/233bb541-ef52-4035-8057-f9900d613b49/final_step_12.png`，Vite 守护进程已关闭。

---

## Cycle 21 — 2026-11-27 19:46 CST (Sprint 2: Display/Compact 实用和弦标记 `CHORD-SYM-01` + 共享 Micro 解析/排版器 + esbuild→Terser 体积扩容)

- **Cycle 21 焦点（Antigravity × Codex 共识）**：
  1. **`CHORD-SYM-01` Display / Compact 实用和弦标记（`\ch "..."` / `^\ch "..."`）**：将原本仅存在于 `Micro-Inline` 的流行/爵士和弦解析与真实 Bravura 变音排版器抽离共用（零新增 SMuFL 字形、零重复），打通 Display 与 Compact 谱表的和弦符号后缀、音符中心左对齐、跨列/跨小节水平 Rod 与换行尾宽预留、`aboveItems` 垂直清障（置于圆滑线/指法/八度线之上、反复方括号与 `\tempo` 之下）、复调同拍去重/冲突告警以及 Web Audio 时间轴 100% 音频中立。
  2. **构建净空扩容与浏览器兼容性加固**：根据 Codex 实测调换 `vite.lib.config.ts` 压缩流水线为 **`esbuild`（Chrome 87 / Safari 14 / ES2020）→ `Terser`（3-pass compress + `mangle: true`）**，在严格保留 `../src/` sourcemap 与全部导出的前提下回收约 **`5+ KiB gz`** 体积净空；并全局将运行时 `Object.hasOwn` 替换为 Safari 14 兼容的 `Object.prototype.hasOwnProperty.call`（`hasOwn`）。
- **核心改动**：
  - DSL & IR（`src/dsl/ast.ts`, `src/dsl/parser.ts`, `src/ir/types.ts`, `src/ir/analyze.ts`）：抽离共享 `parseLeadSheetChordText`（支持 `G7alt` 与 `(b5)`/`(#9)` 等变化延伸音并排斥常规英文散文词）及 Safari 14 `hasOwn`；新增 `LeadSheetChordAst`、`LeadSheetChordIR` 与 `AnnotationIR.chordSymbol`；完整校验 `\ch`/`^\ch`、拒绝 `_\ch`/`-\ch`（`PARSE_INVALID_CHORD_PLACEMENT`）、`PARSE_INVALID_CHORD`、`PARSE_DUPLICATE_CHORD`、`PARSE_ORPHAN_POSTFIX`、倚音 `IR_UNSUPPORTED_GRACE_MARK` 与复调同拍合并/冲突（`IR_CONFLICTING_CHORD_SYMBOL`）。
  - 共享和弦排印、Rod 间距、Micro 复用与 SVG/HAST 输出（`src/layout/types.ts`, `src/layout/annotations.ts`, `src/layout/polyphony.ts`, `src/layout/systems.ts`, `src/micro/micro.ts`, `src/svg/emitter.ts`）：新增 `buildLeadSheetChordLocalItems` 与 `buildChordSymbolLocalSpec`（全组件粗体无衬线 `notula-chordSymbol` 配真实 Bravura `accidental*` 字形，`micro.ts` 复用同一构造器实现零重复）；修正 `estimateTextWidthSp` 中等宽数字 `'1'` 宽度及粗体宽裕系数，确保 `"C111111111111"` 等长和弦永不溢出小节线；第 5 线半线宽计入 `staffTopInkY = 2.065 sp` 以保证 `>= 0.65 sp` 净空；`systems.ts` 接入 `lastChordByStaff` 跨列/跨小节水平 Rod 与系统末和弦 DP 换行尾宽预留。
  - 规范、Preset 28 与文档（`spec/01`, `spec/09`, `spec/10`, `spec/REVIEW_CHECKLIST.md`, `playground/main.ts`, `README.md`, `ROADMAP.md`）：补全 `CHORD-SYM-01`（唯一主规则 ID 升至 `105`），新增 **Preset 28 (`28. Lead-Sheet Chord Symbols (\ch) & Dual Analysis`)** 展示 `\tempo "Swing ballad"` + `\ch "Bbmaj7/D"`/`"G7#11"` + 下方罗马数字双层分析。
- **Codex Diff 对抗式审查与闭环修复（`task-7064`）**：
  - 发现并当场修复全部 5 项具体问题：① Safari 14 缺少 `Object.hasOwn` 报错（已全局切换 `hasOwn` 并加入测试）；② `"C111111111111"` 因 `'1'` 宽估过窄而在 Chrome 越过终止线（已修正 `'1'` 与 `bold` 安全系数）；③ 第 5 线顶边半线厚导致 `c'4\ch "C"` 净空 `0.585 < 0.65 sp`（已对齐 `staffTopInkY = 2.065 sp`）；④ `quality` 与 `/` 缺少 `bold: true`（已统一 `boldText`）；⑤ `"G7alt"` 在 Wrap 测试中被拒触发 `PARSE_INVALID_CHORD`（已扩展正则支持并锁定测试 `diagnostics.length === 0`）。
- **全门禁实测验证（全部修复后）**：
  - `npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全绿：**`33/33` 测试文件、`289/289` 单测全通过**（含新增 `tests/chord-symbols.test.ts` 8 项与扩展的 `embedding-modes` / `audio-timeline` 测试）；`spec/*.md` 唯一主规则 ID **`105`** 条无重复。
  - `dist-lib` 闭包体积（`esbuild` → `terser` 3-pass）：`audio: 33,054 B gz`（<= 35,840 B）、`integrations: 92,562 B gz`（<= 97,280 B，余 **4,718 B**）、`index: 101,907 B gz`（<= 107,520 B，余 **5,613 B**）、`all JS: 102,091 B gz`（<= 112,640 B，余 **10,549 B**），`sourcemaps with ../src/: 3/5`，`runtime deps: []`；`dist-obsidian/main.js: 297,468 B`。
- **真机浏览器实拍（`http://localhost:5179`，`1440×1200`，`da3a23fd`）**：
  - Preset 28（`Wrap 52 sp` 2 系统，`0 issues`、`0` 控制台错误）：`Bbmaj7/D`、`G7#11`、`Cm7`、`F7b9`、`F#dim7`、`Bb6` 全为粗体无衬线配清晰 Bravura 升降号，与 `Swing ballad (♩ = 76)`、连线、第 5 线、小节线及下方 `IV⁶`/`V⁷/V` 罗马数字零重叠；Standalone Paths 模式 `0` `text.notula-glyph`、`8` 枚 `accidentalFlat` + `4` 枚 `accidentalSharp` `<path>` 渲染无误；实测极端长和弦 `c'4\ch "C111111111111" |.` 在 Display 与 Compact 下严格位于终止双小节线及 `viewBox` 之内（余量 `>= 31 px`）。截图存档于 `browser_evidence/da3a23fd-be8e-462e-8c02-ee0d3120fa20/final_step_14.png`，Vite 守护进程已关闭。

---

## Cycle 22 — 2026-11-27 20:14 CST (Sprint 2: 水平曲式与动机分析方括号 `BRK-01` + Preset 29)

- **Cycle 22 焦点（Antigravity × Codex 共识）**：
  - **`BRK-01` 水平曲式与动机分析方括号（`\bracket "..."` / `^\bracket "..."` / `_\bracket "..."` ... `\bracketEnd`）**：零新增 SMuFL 字形（直接复用 `thinBarlineThickness = 0.16 sp`、`LineShape` 与 `TextBox`），服务于短谱例中的动机（`Motiv a`）、乐句与终止式（`HC` / `PAC`）跨小节与跨系统括号标注，实现 DP 断行前宽度预留、碰撞后符头边界真锚定、大谱表系统级上下外层全障碍清障以及 Web Audio 音频中立。
- **核心改动**：
  - DSL & IR（`src/dsl/ast.ts`, `src/dsl/parser.ts`, `src/ir/types.ts`, `src/ir/analyze.ts`）：新增 `BracketMarkAst` 与 `StaffIR.analysisBrackets?: readonly AnalysisBracketIR[]`（独立 `brk_N` 计数器不扰动既有事件 ID）；支持 `1..24` 个非控制 Unicode 码点标签（原始串先于 `.trim()` 校验控制字符），拒绝 `-\bracket`/`-\bracketEnd` 与带方向前缀 `\bracketEnd`（`PARSE_INVALID_BRACKET_PLACEMENT`）及 `PARSE_INVALID_BRACKET` / `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX` / `PARSE_ORPHAN_POSTFIX`；`analyzeVoiceStream` 支持同事件先闭后开链式衔接、`v1` 跨 `<< ... >>` 边界延续配对/嵌套校验以及 `v2` 独立完整保留；`buildPlaybackTimeline` 对增删括号严格保持音频中立。
  - 系统级排版、预留与 SVG/HAST 输出（`src/layout/types.ts`, `src/layout/annotations.ts`, `src/layout/systems.ts`, `src/svg/emitter.ts`）：新增 `'analysisBracket'` / `'analysisBracketLabel'` 角色与 `BRACKET_CONSTANTS`；在 `solveSystemMeasures` 阶段预留可用跨度（起始系统 `max(1.2, labelW + 0.60) sp`、续行 `1.2 sp`）；在 `GRAND-03` 之后执行 `layoutSystemAnalysisBrackets`，锚定碰撞后起止符头墨迹边界（真端钩绝不因长标签被拖离目标音符），真端点画 `0.65 sp` 向内折钩而中段续行恰有 `0` 条端钩，接缝内缩 `0.20 + t/2`（`0.28 sp`），向外避让全部障碍（含踏板、罗马数字、圆滑线、速度、一二房、贯通小节线及先前方括号）`>= 0.40 sp`，并在首段横轨精确中点 `(railX0 + railX1) / 2` 处居中单次渲染标签（夹紧可用区间、轨-标净距 `>= 0.25 sp`、适配 Emoji `> 0xFFFF` 宽估 `1.30`），更新系统与全局包络。
  - 规范、Preset 29 与文档（`spec/01`, `spec/09`, `spec/REVIEW_CHECKLIST.md`, `playground/main.ts`, `README.md`, `ROADMAP.md`）：补全 `BRK-01`（唯一主规则 ID 升至 `106`）、`## 29. Cycle 22 收敛不变量`，新增 **Preset 29 (`29. Analysis Brackets (\bracket Motiv / HC / PAC)`)** 展示大谱表 + `\break` 下跨越系统的 `Motiv a` 与踏板/罗马数字下方的 `HC` / `PAC`。
- **Codex Diff 对抗式审查与闭环修复（`task-7221`）**：
  - 发现并当场修复全部 6 项具体问题与 1 项测试字面量清理：① 24 个 Emoji `😀` 宽度低估致标签超出视口（在 `estimateTextWidthSp` 增加 `> 0xFFFF` `1.30` / BMP 符号 `1.10`）；② 短轨按长标签扩展把真端钩拖离 `f4` 音符（改为真端钩严守目标符头、`labelCenterX` 在可用区间内安全夹紧）；③ `v1` 跨 `<< ... >>` 边界括号断裂及未检嵌套（已线程传递 `startOpenBracket`/`endOpenBracket`）；④ 控制字符校验在 `.trim()` 之后遗漏首尾 `\t`（已前置校验）；⑤ `-\bracket`/`-\bracketEnd` 仅发 `PARSE_INVALID_POSTFIX` 仍生效（已拦截并报 `PARSE_INVALID_BRACKET_PLACEMENT`）；⑥ Preset 29 首段 `Motiv a` 因左端钩半线宽偏右 `0.04 sp`（已对齐 `(railX0 + railX1) / 2`）；同步消除测试中 `Object.hasOwn` 直接读取。
- **全门禁实测验证（全部修复与 spec 同步后）**：
  - `npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全绿：**`34/34` 测试文件、`303/303` 单测全通过**（含新增 `tests/analysis-brackets.test.ts` 13 项与 `tests/audio-timeline.test.ts` 音频中立性测试）；`spec/*.md` 唯一主规则 ID **`106`** 条无重复。
  - `dist-lib` 闭包体积：`audio: 33,591 B gz`（<= 35,840 B）、`integrations: 94,177 B gz`（<= 97,280 B，余 **3,103 B**）、`index: 103,521 B gz`（<= 107,520 B，余 **3,999 B**）、`all JS: 103,705 B gz`（<= 112,640 B，余 **8,935 B**），`sourcemaps with ../src/: 3/5`，`runtime deps: []`；`dist-obsidian/main.js: 303,464 B`。
- **真机浏览器实拍（`http://localhost:5179`，`1440×1200`，`fcf46feb`）**：
  - Preset 29（`Wrap 52 sp` 2 系统，`0 issues`、`0` 控制台错误）：`10` 条 `rect.notula-analysisBracket` 与 `3` 枚居中 `text.notula-analysisBracketLabel`（`Motiv a`、`HC`、`PAC` 各 `1` 枚）；System 1 首段左钩 + 中点居中 `Motiv a`（误差 `< 0.001 px`），System 2 续行无左钩且右钩精确落在 `c''4`；下方 `HC` 与 `PAC` 清晰位于 `ii`/`V7`/`I` 与 `Ped.`/`*` 之下，Font 与 Standalone Paths（`0` `text.notula-glyph`、`52` 枚 Bravura `<path>`）均零碰撞。截图存档于 `browser_evidence/fcf46feb-1b98-475d-9179-a47fee917436/final_step_16.png`，Vite 守护进程已关闭。

---

## Cycle 23 — 2026-11-27 20:51 CST (Sprint 2: 括弧音符与编辑/暗示音 `PAR-01` [123 字形] + Preset 30)

- **Cycle 23 焦点（Antigravity × Codex 共识）**：
  - **`PAR-01` 括弧音符（Parenthesized / Editorial Noteheads：`\parenthesize`）**：提取 Bravura 1.482 官方 `noteheadParenthesisLeft`（`U+E0F5`）与 `noteheadParenthesisRight`（`U+E0F6`）至 **`123` glyphs**（`max BBox error = 0.0000 sp`），在不引入运行期依赖与音高时序变化的前提下，完整支持单音、和弦指定音、倚音缩放、提示变音 `(?)`、二度避让、同音复调合并/分离、延音线与圆滑线跨括弧连接、Standalone `<path>`/`data-event-id` 同步高亮与 Web Audio 100% 音频中立。
- **核心改动**：
  - 官方 SMuFL 提取（`scripts/extract-smufl-metrics.mjs`, `spec/smufl-mvp-metrics.json`, `src/metrics/*`, `tests/standalone-svg.test.ts`）：新增 `noteheadParenthesisLeft`/`Right` 至 **123** 个官方字形并锁定增量字节验证。
  - DSL & IR（`src/dsl/ast.ts`, `src/dsl/parser.ts`, `src/ir/types.ts`, `src/ir/analyze.ts`）：在 `Note` 与 `ChordPitch` 前增加前缀 `Paren ::= "\parenthesize"`（不进入后缀表，连续前缀报 `PARSE_DUPLICATE_PARENTHESIZE` 告警，后接非音高 token 或 EOF 整体报 `PARSE_EXPECTED_PARENTHESIZED_PITCH` 并安全恢复）；在 `AstPitch`/`PitchIR` 增加 `parenthesized?: true`（在 `dedupChordPitches` 执行 OR 合并，主机音与倚音共用）。
  - 共享括弧排版、全链路清障与复调协调（`src/layout/types.ts`, `stems-chords.ts`, `grace.ts`, `accidentals.ts`, `polyphony.ts`, `ties-slurs.ts`, `systems.ts`, `src/svg/emitter.ts`）：新增 `GlyphRole` `'noteheadParenthesis'`（纳入 `PLAYBACK_OWNED_GLYPH_ROLES`）与共享 `layoutNoteheadParentheses`（先结算符头二度错位、符干/符尾、加线再自低向高、先左后右单调外推 `opticalGap = 0.12 * scale`；孤立黑符头精确区间 `[-0.556, -0.120]` 与 `[1.300, 1.736] sp`）；将括弧墨迹传入变音记号、琶音、附点（右推 `+0.45 * scale`）、列宽/DP 断行、同音合并（仅相等标志合并并传递共享 `sourceIds` 供双向音符线、跨声部避让与 `v2` 连线锚点使用）、休止符防碰撞、以及延音线/圆滑线/短倚音圆滑线外缘避让。
  - 规范、Preset 30 与文档（`spec/01`, `spec/03`, `spec/07`, `spec/REVIEW_CHECKLIST.md`, `playground/main.ts`, `README.md`, `ROADMAP.md`）：补全 `PAR-01`（唯一主规则 ID 升至 `107`）、`## 30. Cycle 23 收敛不变量`，新增 **Preset 30 (`30. Editorial Noteheads (\parenthesize)`)** 展示括弧音、警示变音 `(?)`、蓝高亮相配 `@primary` 琶音、跨行延音线与高加线和弦 `c'''`。
- **Codex Diff 对抗式审查与闭环修复（`task-7424`）**：
  - 核实 SMuFL 123 字形脚本可逐字节复现；发现并修复 2 项真实几何缺陷与测试 `Object.hasOwn` 清理：① 复调同音合并后 `v2` 移除了 `parentheses` 导致下声部延音线及短跨度预留穿入共享括弧（已在 `polyphony.ts` 为合并后 `v2` 保留共享括号包络供 `ties-slurs.ts` / `systems.ts` 测距，且保持 `systems.ts:2393` 仅渲染一份）；② 目标和弦隔度括弧（如 `<d''~ \parenthesize c''>8 <d'' \parenthesize f''>8`）超出 `|ΔstaffStep| <= 1` 被漏扫导致连线刺入（已在 `resolveTieHeadEdgeX` 对 `h.parentheses` 增加垂直墨迹重叠检查）；同步将测试中 `Object.hasOwn` 切换为 `hasOwn` / `Reflect.get`。
- **全门禁实测验证（全部修复后）**：
  - `npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全绿：**`35/35` 测试文件、`311/311` 单测全通过**（含新增 `tests/parenthesize.test.ts` 7 项与 `tests/audio-timeline.test.ts` 音频等价性测试）；`src/` `Object.hasOwn` `0` 命中；`spec/*.md` 唯一主规则 ID **`107`** 条无重复。
  - `dist-lib` 闭包体积：`audio: 33,826 B gz`（<= 35,840 B）、`integrations: 96,103 B gz`（<= 97,280 B，余 **1,177 B**）、`index: 105,445 B gz`（<= 107,520 B，余 **2,075 B**）、`all JS: 105,629 B gz`（<= 112,640 B，余 **7,011 B**），`sourcemaps with ../src/: 3/5`，`runtime deps: []`；`dist-obsidian/main.js: 310,130 B`。
- **真机浏览器实拍（`http://localhost:5179`，`7655d77d`）**：
  - 核验 `Bravura 1.482 (123 glyphs)`、Preset 30（`Wrap 52 sp` 2 系统，`0 issues`、`0` 控制台错误）：`10` 枚 `.notula-noteheadParenthesis`（5 组完整括弧，其中 `<e'' \parenthesize f''@primary>` 双括弧继承 `#2563eb` 高亮），`des''?4.` 与 `(♭)` 及附点、琶音箭头、跨行延音线及 `c'''` 加线全数零碰撞；Standalone Paths（`0` `text.notula-glyph`、`10` 枚带 `data-event-id` 的 `noteheadParenthesis*` `<path>`）渲染清晰。截图存档于 `browser_evidence/7655d77d-3402-4d6e-9c3f-05ce330047a2/final_step_28.png`，Vite 守护进程已关闭。

---

## Cycle 24 — Sprint 2 Capstone 收官：Volta+踏板隔离、`heightEm` 兜底、排版 DRY 与全能展示 Preset 31

- **核心工程改动（Antigravity × Codex 收官加固）**：
  - `src/ir/analyze.ts`（`PEDAL-01` / `RPT-02`）：将 `resolveScoreRepeats` 前移至 `resolveStaffPedals` 之前，并在进入 `\volta 2` 时从抬起态仅按 `[repeatStartMeasure .. ending1Start - 1]` 静默重演共同前奏踏板状态（对齐 `src/audio/timeline.ts` 的 `restoreOnEntry`），彻底隔离 1 房与 2 房踏板释放且消除共同前奏 `\sustainOn` 在双结尾 `\sustainOff` 处的误报。
  - `src/micro/micro.ts`（`EMB-03`）：收紧 `compileMicroCore` 对 `heightEm` 的合法性校验（`Number.isFinite(rawHeightEm) && rawHeightEm > 0`），将 `0`、负值、`-0` 及非有限值统一回落到默认 `1.45 em`。
  - `src/layout/spacing.ts` & `src/layout/annotations.ts`：将单谱表 `buildBarlineShapes` 收口委托至 `buildConnectedBarlineShapes(kind, leftX, [0], metrics)`，并将 `layoutSystemAnalysisBrackets` 的 `above`/`below` 几何构造合并为方向参数化路径；同步更新 `spec/10-embedding-modes.md`、`spec/14-articulations-dynamics.md`、`spec/REVIEW_CHECKLIST.md`、`README.md` 与 `ROADMAP.md`。
  - `playground/main.ts` & `tests/sprint2-integration.test.ts`：新增 **Preset 31**（3 小节 24 sp 三行折行 Grand Staff：共存 `treble_8`、`Moderato 4 = 108`、`\ch`、`above/below \bracket`、`(\parenthesize d'4)`、`\volta 1/2`、罗马数字分析及双结尾 `\sustainOn/\sustainOff`）。
- **Codex 审查闭环（`task-7547`）**：确认单结尾内跨房误用（`\volta 1 \sustainOn` 配 `\volta 2 \sustainOff`）按乐理发出 `IR_PEDAL_UNMATCHED_OFF` 并丢弃无效释放（说明在 `expandRepeats: false` 线性试听语义下该无效跨房释放不再触发）；针对 Codex 指出的 `sprint2-integration.test.ts` 碰撞跳过盲区与 `spacing-svg.test.ts` 自比盲区，已补全全要素 2D AABB 零相交断言及 6 类小节线具体几何断言并复测全绿。
- **门禁与产物体积实测（`2026-11-27 21:11 CST`）**：
  - `npm run typecheck && npm run build && npm run build:lib && npm run build:obsidian && npm test` 全绿：`36/36` 测试文件、`315/315` 测试全数通过；`package.json` `dependencies: {}`；`spec/` 含 `30` 个唯一 Rule ID（`0` 重复）；`src/` 零 `Object.hasOwn`。
  - `dist-lib` 闭包 gzip：`index.js` `105,289 B`、`audio.js` `33,954 B`、`integrations.js` `95,943 B`、全量 JS `105,475 B`（`5` 份 sourcemap）；`dist-obsidian`：`main.js` `308,406 B`、`manifest.json` `298 B`、`styles.css` `1,884 B`。
- **真机浏览器实拍（`http://localhost:5179`，`2401cde8`）**：
  - Preset 31（`Bravura 1.482 (123 glyphs)`，`Wrap 24 sp`，`systems: 3`，`0 issues`、`0` 控制台错误）：`3` 行 Grand Staff、`Phrase A` 与 `Pedal` 分析括号跨行（`[2, 0, 2]` 钩）、`treble_8`（`3` 枚 `gClef8vb`）、`1.`/`2.` 反复房子、`(\parenthesize d'4)` 与双结尾 `Ped.`/`*` 全数清晰无碰撞；Standalone Paths（`0` `text.notula-glyph`、`35` 枚 `<path>` 字形）核验通过。截图存档于 `browser_evidence/2401cde8-af25-47b4-8d77-c67eb45bbc15/final_step_18.png`，Vite 守护进程已关闭。
