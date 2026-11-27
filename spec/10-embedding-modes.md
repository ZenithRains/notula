# 10. 三级嵌入模式规范（Display / Compact / Micro）

本文档定义 Notula 对标 KaTeX 面向网页、Markdown 与乐理笔记的三级嵌入渲染模式：`**Display Block**`、`Compact-Inline` 与 `Micro-Inline`。

---

## 1. 三级嵌入总览

| 模式 | `mode` | 适用场景 | 高度特征 | 拍号/小节线策略 |
| :--- | :--- | :--- | :--- | :--- |
| **`Display Block`** | `'display'`（默认） | `1–16` 小节乐句、和声例题、华彩谱例 | 完整五线谱（`7–12 sp`） | 完整前导区、支持 `targetWidth` 与 Debug |
| **`Compact-Inline`** | `'compact'` | 正文/表格中嵌入单个和弦或 `2–4` 音短动机 | 紧凑五线谱（`em` / `px` 缩放） | 默认隐藏拍号、省略末尾隐式 `|`、紧凑留白 |
| **`Micro-Inline`** | `'micro'` | 正文行内音名升降、单个时值符号、数字低音/和弦微标 | **`1.2–1.6 em`**，不撑破行高 | **无五线谱**，纯符号盒模型横向排版 |

---

## 2. `Display Block` 与 `Compact-Inline` 规范

### `EMB-01` `Display Block` 块级主力模式 `[STANDARD]`
- **出处**：KaTeX `displayMode: true` 对标设计。
- **定义**：沿用 `spec/00`–`spec/09` 全部默认常量（`paddingX = 1.2 sp`, `paddingY = 1.5 sp`, `pxPerSp = 10`），默认以块级容器展示 1–16 小节谱例。`emitSvg` 与 `emitSvgHast` 共享内部 `SvgElementNode` 模型，分别输出单次 XML 转义的 SVG 字符串或无 `type: 'raw'` 的标准 HAST `element` 节点。

### `EMB-02` `Compact-Inline` 紧凑行内微谱例 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：乐理教材行内小谱例排版惯例。
- **定义**：当调用 `compile(source, { mode: 'compact' })` 时：
  1. **拍号省略**：除非调用方显式传 `hideTimeSig: false`，默认 `hideTimeSig = true`（短动机/单和弦通常不占拍号宽）；
  2. **末尾隐式小节线抑制**：若最后一个小节是由换行/EOF 自动闭合（或仅带普通 `|` 且无显式结尾需求），在 `Compact-Inline` 模式下不绘制末尾 `|`；显式 `||`、`|.`, `:|` 等特殊小节线照常保留；
  3. **紧凑留白参数** `[VERIFY-BOOK]`：
     - `clefLeftPad = 0.40 sp`（标准 `0.75 sp`）；
     - `preambleToFirstNoteGap = 0.70 sp`（标准 `1.25 sp`）；
     - `preBarlineGap = 0.45 sp`（标准 `0.90 sp`）；
     - SVG 外边距：`paddingX = 0.45 sp`，`paddingY = 0.55 sp`；
  4. **行内单位与对齐**：支持 `sizeUnit?: 'px' | 'em'`（`compact` 模式默认若未指定 `pxPerSp`，可按 `px` 或 `emPerSp = 0.22 em` 输出 `style="vertical-align: middle;"` 嵌入文本行内）。
- **可测不变量（Invariants）**：
  - 同一段 `<c' e' g'>1` 在 `mode: 'compact'` 下的 `LayoutTree.width` 严格小于 `mode: 'display'` 下的 `LayoutTree.width`。

---

## 3. `Micro-Inline` 真·行内音乐符号引擎

### `EMB-03` `Micro-Inline` 无五线谱符号微引擎（`1.2–1.6 em` 行高锁定）`[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`metNoteWhole`..`metNote32ndUp`、`metAugmentationDot`、`restWhole`..`rest32nd`、`accidental*`、`figbass0..9`、`figbassSharp/Flat/Natural`）。
- **对外 API**：
  - `renderMicroToString(expr: string, options?: MicroRenderOptions): string`、`compileMicroHast(expr: string, options?: MicroRenderOptions): HastNode`（或 `compile(expr, { mode: 'micro' })`）。
  - `compileMicro` 与 `compileMicroHast` 共享 `svg/emitter` 的 `SvgElementNode` -> `serializeSvgNode` / `svgNodeToHast` 管线：SVG 字符串仅执行一次 XML 转义，HAST 输出标准 `{ type: 'element', tagName, properties, children }`（保留未转义文本子节点 `{ type: 'text', value }` 与标准 SVG HAST 属性映射，绝不产生 `type: 'raw'` 或双重转义）。
- **核心微语法（独立入口、保留大小写、空白仅在引号外分隔微项）**：
  1. **音名 + 临时记号 / 独立临时记号（严格区分大小写）**：
     - 音名变音：`[A-G](#|##|x|b|bb|n)?`（如 `F#` 为 F 升、`Bb` 为 B 降、`C##` 为重升 C、`Ebb` 为重降 E、`Bn` 为还原 B、裸 `B` 为音名 B）；
     - 独立变音：小写/符号 `#`、`##`、`x`、`b`（降号）、`bb`（重降号）、`n`（还原号）；
     - 排版：音名字母用 `TextBox`（基线 `y = 0`，`fontSizeSp = 2.8 sp`），右侧紧跟缩放后的 `accidental*` 字形（`scale = 0.65`, 上抬居中于字高）。
  2. **行内独立时值音符与休止符**：
     - `\note (1|2|4|8|16|32)(.|..)?`：直接渲染 Bravura 官方行内节拍记号字形 `metNoteWhole`、`metNoteHalfUp`、`metNoteQuarterUp`、`metNote8thUp`、`metNote16thUp`、`metNote32ndUp`（实测 `bBoxNE.y` 为 `0.592..3.692 sp`，其中 `metNote32ndUp` BBox `[0, -0.564]..[2.152, 3.692]` 高 `4.256 sp`），附点使用 `metAugmentationDot`。
     - `\rest (1|2|4|8|16|32)(.|..)?`：渲染 `rest*` 字形；`restWhole`/`restHalf` 附带一条居中参考横线（长 `1.8 sp`，线宽 `0.13 sp` 计入墨迹盒），以区分下垂全休止与坐线二分休止。
  3. **和声 / 数字低音行内微标（共享 `buildFiguredBassStack` 盒模型）**：
     - `\rn "V^6_5/V"` / `\rn "I^6_4"`：罗马数字主干基线对齐 `y = 0`，右侧调用与 `PED-04` 共享的 BBox 驱动堆叠引擎 `buildFiguredBassStack` 垂直排布 `figbass0..9`（实测高 `0.980..1.032 sp`）、`figbassSharp/Flat/Natural`；
     - `\fig "#6/4/3"`：每层 `/` 分隔的符号中，前导 `#`/`b`/`n`（`figbassSharp/Flat/Natural`，高 `1.237..1.440 sp`）与同层数字横向紧邻同行排布，各层严格保持 `figStackMinGap = 0.18 sp` `[VERIFY-BOOK]` 垂直墨迹净距（`upperRow.minY - lowerRow.maxY >= 0.18 sp`），并按 1 层上标 vs 2+ 层对齐基线规则锚定 `y = 0`。
     - `\deg{3}` / `\deg{#4}` / `\deg{b6}` / `\deg "n7"`：行内音级标号，支持 `\cmd{...}` 花括号参数语法（与 `"..."`、空白分隔参数兼容）；以 `scale = 1.05` 调用 `buildScaleDegreeLocalItems` 排版，将 `PolygonShape`（`<polygon class="notula-degreeCaret" points="..." />`）纳入 `getItemBBox` 包围盒计算与 SVG 输出（字体模式与 `standalone` 零字体模式均支持），非法参数安全回退为 `microText`。
- **基线锚定与 `1.2–1.6 em` 预算缩放（不撑破正文行盒）**：
  - 内部 `LayoutTree` 使用 `sp`（Y-up，`y = 0` 为正文文本基线）。
  - 选项 `heightEm` 经 `Number.isFinite(heightEm) && heightEm > 0` 校验后再**夹紧至 `[1.2, 1.6]`**；任何非有限数（`NaN`、`±Infinity`、`undefined`）或非正值（`0`、负数如 `-1`）均在夹紧前直接回退至默认 **`1.45 em`** 预算，确保 `0` 或 `-1` 与默认行为完全一致（默认总高 `<= 1.45 em`）。
  - 分配基线上下各自 `em` 预算（以默认目标总高 `1.45 em` 为基准按 `heightEm / 1.45` 等比缩放：`ascentBudgetEm = 1.15 * (heightEm / 1.45)`，`descentBudgetEm = 0.30 * (heightEm / 1.45)`）：
    $$\text{emPerSp} = \min\left(\frac{\text{ascentBudgetEm}}{\max(2.6,\; \text{maxY})},\; \frac{\text{descentBudgetEm}}{\max(0.65,\; -\text{minY})}\right)$$
  - SVG 尺寸与基线对齐：`svgHeightEm = (maxY - minY) * emPerSp`（保证默认模式下 `svgHeightEm <= 1.45 em`，任意合法 `heightEm` 下 `<= heightEm`），`svgWidthEm = totalSpW * emPerSp`，`vertical-align: ${(minY * emPerSp).toFixed(3)}em`（精确将内部 `y = 0` 锚定到宿主行基线，所有数值经 `fmt(n)` 非有限数守卫退化为 `'0'`，注：最终是否撑高宿主行盒取决于宿主自身的上下行距预算）。
- **可测不变量（Invariants）**：
  - 默认 `Micro-Inline` 输出总高度严格满足 `heightEm <= 1.45`（合法正值自定义 `heightEm` 始终夹紧于 `[1.2, 1.6]` 区间；传入 `0`、`-1`、`NaN`、`±Infinity` 均回退默认 `1.45 em` 预算并产出与未传 `heightEm` 完全一致的输出），且不包含 5 条五线谱线（`staffLine` 数量 `=== 0`）。
  - `\fig "#6/4/3"` 与 `\rn "V^6_5/V"` 相邻数字低音层间垂直真实墨迹净距满足 `upperRow.minY - lowerRow.maxY >= 0.18 - 1e-6 sp`。
  - `\note 32`、`\rn "V^6_5/V"`、`\rest 1` 与 `\fig "#6/4/3"` 各自 `y = 0` 基线对齐无裁切且 `svgWidthEm > 0`。
- **黄金测试乐句（Golden Test Snippets）**：
  ```text
  \note 32  \rest 1.  F#  Bb  \rn "V^6_5/V"  \fig "#6/4/3"
  ```

### `EMB-04` `Micro-Inline` 乐理与流行和弦符号扩展（`MICRO-02`）`[VERIFIED-SMUFL]` / `[STANDARD]`
- **出处**：`spec/smufl-mvp-metrics.json`（`gClef` / `gClef8vb` / `gClef8va` / `fClef` / `fClef8vb` / `fClef8va` / `cClef`、`timeSig0..9` / `timeSigCommon` / `timeSigCutCommon`、`dynamicPPP..FFF` / `dynamicSforzato` / `dynamicFortePiano`、`fermataAbove`、`ornamentTrill` / `ornamentShortTrill` / `ornamentMordent` / `ornamentTurn`、`breathMarkComma` / `caesura`）。
- **核心规则**：
  1. **零参数命令词法隔离与花括号参数**：`tokenizeMicro` 仅对 `ARG_COMMANDS = {'note', 'rest', 'rn', 'fig', 'clef', 'time', 'deg'}` 消费紧随其后的参数（支持 `"..."`、`{...}` 花括号或空白分隔词）；无参记号（`\fermata`、`\trill`、`\prall`、`\mordent`、`\turn`、`\breathe`、`\caesura`、`\ppp`..`\fff`、`\sfz`、`\fp`）直接产出 `arg: ''`，绝不吞并后续 token，并受 `MAX_MICRO_TOKENS = 64` 守卫。
  2. **流行和弦与斜线低音（Lead-Sheet & Slash Chords，与 `CHORD-SYM-01` 共享解析与构造）**：直接复用与 Display/Compact 模式 `\ch` / `^\ch` 共享的 `parseLeadSheetChordText` 与 `buildLeadSheetChordLocalItems`（及 `ACC_GLYPH_MAP`，零代码重复）：按 `/` 切分（最多 2 段），要求主干匹配 `[A-G](##|x|#|bb|b|n)?` + 可选和弦性质/延伸音串，且若含斜线低音段则低音须匹配 `^([A-G])(##|x|#|bb|b|n)?$`；英文散文词（如 `And`、`At`、`Be`、`For`、`Go`、`Flat`）不匹配并原样按 `microText` 排版。`Micro-Inline` 传入微排版缩放参数（根音 `2.8 sp`、根音变音 `scale = 0.65` 于 `y = 1.45 sp`、性质内变音 `/(##|x|#|bb|b)(?=\d)/g` `scale = 0.52` 于 `y = 1.25 sp` 与 `2.25 sp` 文本、斜线 `/` `2.4 sp`、低音字母 `2.65 sp` 与低音变音 `scale = 0.62` 于 `y = 1.35 sp`），完整保持 `1.2 <= heightEm <= 1.45` 行内不撑破行高特性。
  3. **行内谱号与拍号**：`\clef` 直接复用 `CLEF_SPECS` 支持全部 8 种谱号（`treble`、`treble_8`、`treble^8`、`bass`、`bass_8`、`bass^8`、`alto`、`tenor`），分别映射 `gClef`/`gClef8vb`/`gClef8va`/`fClef`/`fClef8vb`/`fClef8va`/`cClef`，按 `scale = 2.35 / gm.height` 锚定 `minY = -0.20 sp`（保证 Font 与 Standalone `<path>` 模式均保持 `1.2 <= heightEm <= 1.45`，非法参数回退原文）；`\time C` / `\time C|` 居中于 `y = 0.95 sp`（`scale = 0.85 / 0.72`），数字拍号 `^(\d{1,2})\/(\d{1,2})$` 以 `scale = 0.55`、`y_num = 1.66 sp` 与 `y_den = 0.34 sp` 在 `maxWidth = max(numW, denW)` 内居中堆叠，确保全数字组合满足 `numBottom - denTop > 0.08 sp` 且落在 `[-0.35, +2.35] sp`。
  4. **行内力度、装饰音与分句记号**：`\ppp`..`\fff`/`\sfz`/`\fp` 锚定 `y = 0.45 sp`（`scale <= 0.85` 限高 `2.2 sp`，`role: 'dynamic'`）；`\fermata` 锚定 `y = 0.35 sp`（`scale = 1.1`，`role: 'articulation'`）；装饰音 `y = 0.45 sp`（`scale = 1.0`，`role: 'ornament'`）；`\breathe`（`scale = 1.35`, `y = 0.55 sp`）与 `\caesura`（`scale = 0.92`, `y = 0.15 sp`）统一输出与 `src/svg/emitter.ts` 一致的 `.notula-breath-mark` CSS 类名（同时支持 Font 与 Standalone `<path>` 模式）。
- **可测不变量（Invariants）**：
  - 全部 `MICRO-02` 表达式默认渲染高度严格满足 `1.2 <= heightEm <= 1.45`。
  - `\time 6/8`、`\time 12/8` 上下拍号数字间严格满足 `numBottom - denTop > 0.08 sp`。
  - `\fermata F# \mf \caesura` 完整保留全部 4 个微项且横坐标严格递增无吞参。
- **黄金测试乐句（Golden Test Snippets）**：
  ```text
  \clef alto  \time 6/8  F#m7  Bbmaj7/D  G7#11  \mf  \trill  \fermata  \breathe  \caesura
  ```
