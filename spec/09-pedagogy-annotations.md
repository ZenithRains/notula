# 09. 教学局部高亮与理论分析标注层规范

本文档定义 Notula 面向乐理教育者、音乐理论家与交互式网页文档的两大核心差异化能力：**局部语义高亮着色（Semantic Highlighting）**与**理论分析标注层（Analytical Annotations & Fingerings）**。

---

## 1. 局部语义高亮（Semantic Highlighting）

### `PED-01` `\hl` 区块高亮、`@tag` 音符后置高亮与后缀文法 `[STANDARD]`
- **出处**：教育谱例色彩编码规范、Notula 战略规范。
- **统一后缀文法（与 `DSL-01` / `DSL-02` / `ACC-05` 统一）**：
  1. **区块高亮**：`\hl <ColorOrRole> { Statement* }`（`<ColorOrRole>` 为角色标识符或十六进制颜色字面量 `"#dc2626"`；允许嵌套，内层覆盖外层）。
  2. **音符与事件级统一后缀顺序**：
     - 音高本体：`Pitch := PitchName OctaveMarks? ("!" | "?")? ("@" ColorOrRole)?`（其中内部 `@role` 仅在和弦 `<...>` 内部有效，故 `<c' e' g'@red>4` 仅将 `@red` 绑定至 `g'`）。
     - 独立音符及闭合和弦在可选时值与附点之后进入统一交错后缀循环：`(~ | "(" | ")" | "[" | "]" | "@" ColorOrRole | "^" StringLit | "_" StringLit | Fingering)*`，故 `b'4@leading` 绑定整个事件；词法中角色名在 `_`、`-`、`>`、`^`、`"` 等标点边界自动停止，确保 `@primary_"I"` 与 `@red-1` 准确切分。
     - 重复项处理：同一事件重复 `@role` 取后者并告警，重复指法按顺序保留并排布。
- **语义调色板默认值与原型链安全解析（支持 `RenderOptions.palette` 覆写）**：
  - `resolveHighlightColor(tagOrHex, customPalette)` 必须使用 **`Object.hasOwn(customPalette, tagOrHex)`** 与 **`Object.hasOwn(DEFAULT_PALETTE, tagOrHex)`** 查找自有属性，且校验返回值满足 `typeof val === 'string' && val.trim().length > 0`；
  - 严禁通过普通方括号索引 `palette[tagOrHex]` 命中 `Object.prototype` 继承属性（如 `toString`、`constructor`、`__proto__`、`valueOf`），防止返回函数对象或抛出异常（未命中自有键且非合法 `#rgb`/`#rrggbb`/`#rrggbbaa` 时安全回退至 `DEFAULT_PALETTE.primary`）。

| 语义角色 / 别名 | 默认十六进制色值 | 典型教学用途 |
| :--- | :--- | :--- |
| `primary` / `blue` | `#2563eb` | 主音、主和弦、骨干音 |
| `leading` / `red` / `accent` | `#dc2626` | 导音、核心解决音、离调目标 |
| `passing` / `green` | `#15803d` | 经过音、辅助音、和弦外音 |
| `secondary` / `amber` / `orange` | `#d97706` | 副属和弦、替代和声 |
| `pivot` / `purple` | `#7c3aed` | 转调中介和弦（Pivot Chord） |
| `muted` / `gray` | `#6b7280` | 伴奏声部、弱化对比背景 |

- **颜色传播与继承铁律**：
  1. **音高关联元素**：音符的 `notehead`、其对应的 `accidental`（含提示记号）以及其对应行上的 `dot`（附点）继承该音高的高亮色；
  2. **符干、加线与独立符尾**：当事件（单音或和弦）中**所有**音符具有完全相同的非空高亮色时，该事件的 `stem`、`flag` 及专属 `ledgerLine` 继承该颜色；否则保持默认墨色；
  3. **共享符杠（Beam）**：仅当一个符杠组内**全部**音符均具有完全相同的非空高亮色时，该 `beam` 多边形继承该颜色；否则保持默认墨色；
  4. **连线与分析文字**：若 `tie` 两端同色则继承该色；`^"..."` / `_"..."` 若所在事件整体被 `\hl` 或 `@tag` 着色，默认继承该事件主高亮色。
- **`LayoutTree` 契约扩展**：
  - `GlyphBox`、`LineShape`、`PolygonShape`、`BezierCurveShape` 与 `TextBox` 均增加可选字段 `color?: string` 与 `highlightTag?: string`。
  - SVG Emitter 对带有 `color` 的图元显式输出对应 `fill` / `stroke` 属性，否则继承外层默认墨色。
- **可测不变量（Invariants）**：
  - `<c' e' g'@red>4` 中，`g'` 符头 `color === '#dc2626'`，`c'` 与 `e'` 符头 `color === undefined`，且 `stem.color === undefined`。
  - `\hl leading { b'8 c''8 }` 中，两个音符符头、符干与共同主符杠均具有 `color === '#dc2626'`。
  - `\hl toString { c'4 }`、`\hl constructor { d'4 }`、`e'4@__proto__` 均解析为合法字符串颜色（`DEFAULT_PALETTE.primary`），绝不返回函数或抛出异常。

---

## 2. 理论分析标注层（Fingerings, Roman Numerals & Labels）

### `PED-02` 分析标签 `^"..."` / `_"..."` 与指法 `-0`..`-5` 语法 `[STANDARD]`
- **出处**：传统乐理和声分析标注法 + LilyPond 风格后置文本/指法附着文法。
- **DSL 语法定义**（置于 `NoteEvent`、`ChordEvent` 之后；`^"..."` 与 `_"..."` 亦允许置于 `RestEvent` 之后，如 `r4_"GP"`）：
  - **上方分析短标签**：`^"text"`（如 `^"PT"`、`^"susp."`、`^"HC"`）。
  - **下方和声 / 罗马数字 / 低音分析**：`_"text"`（如 `_"I"`、`_"ii6"`、`_"V^6_5/V"`、`_"Ger+6"`、`_"PAC"`）。
  - **指法数字（Fingerings）**：`-0`..`-5`（默认上方 `+1`）、`^0`..`^5`（强制上方）、`_0`..`_5`（强制下方），先消费完整整数 token 再校验 `0 <= val <= 5`（如 `-12` 整体报错 `PARSE_INVALID_FINGERING`）。和弦多指法按**输入顺序从下到上**对应和弦各音（或依次向外堆叠）。
  - 词法边界：指法与文本标注置于音高/时值之后，绝不与八度号或数字时值混淆。
- **结构化和声罗马数字微解析器（Roman Numeral Micro-Parser）**：
  - 当 `_"..."` 的内容符合乐理罗马数字模式时，解析为：**前置变音 + 罗马数字主干 + 调式/性质修饰 + 上下标数字栈 + 副属斜杠后缀**（例如 `V^6_5/V` 或 `V6/5/V`）：
    - `b` -> `♭`、`#` -> `♯`、`o` -> `°`、`%` -> `ø`；
    - 区分**数字栈斜杠**（如 `6/5`, `6/4`, `4/3`, `4/2` 中斜杠两侧均为数字，拆成上下垂直对齐的 `figbass*` 数字栈，横向取两层最大宽度并入整体子盒）与**副属斜杠**（如 `/V`, `/ii`, `/vi` 中斜杠后接罗马字母，按主干同基线横排）；
    - 普通非和声文本（如 `_"theme A"`、`_"GP"`）按单行学术体基线渲染。

### `PED-03` 指法数字定位与避让 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`fingering0`..`fingering5`：实际高度 `1.008..1.032 sp`，墨迹底边 `bBoxSW.y = -0.012..+0.004 sp`）、Gould *Behind Bars* p. 308–312。
- **定义**：
  - **水平居中**：使用各自 `fingeringK` 真实墨迹包围盒水平居中对齐音符主列中心 `headCenterX`。
  - **垂直安全放置**：
    - 计算非文本图元在该列（及跨越该列的符杠/连线/连音符）垂直包络 `[colMinY, colMaxY]`：
    - 若置于上方（`dir = +1`）：底部墨迹 `bbox.minY >= max(colMaxY, 2.0) + fingeringGap`（`fingeringGap = 0.55 sp` `[VERIFY-BOOK]`）；
    - 若置于下方（`dir = -1`）：顶部墨迹 `bbox.maxY <= min(colMinY, -2.0) - fingeringGap`。
    - 和弦多指法自内向外依次堆叠，相邻指法真实墨迹净距 `fingeringStackGap = 0.25 sp` `[VERIFY-BOOK]`。

### `PED-04` `TextBox` 几何、六步结算顺序与跨列/跨小节和声 Rod `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：架构铁律一/二（纯函数无 DOM 测量）、Gould *Behind Bars*（理论分析对齐）。
- **LayoutTree 新增几何结构**：

```ts
export interface TextBox {
  readonly kind: 'text';
  readonly text: string;
  readonly x: number; // sp (anchor X according to align)
  readonly y: number; // sp (Y-up baseline Y)
  readonly fontSizeSp: number;
  readonly align: 'start' | 'center' | 'end';
  readonly role: 'analysisAbove' | 'analysisBelow' | 'romanRoot' | 'romanFigure';
  readonly italic?: boolean;
  readonly bold?: boolean;
  readonly color?: string;
  readonly highlightTag?: string;
  readonly bbox: BBox;
}
```

- **确定性六步排版顺序（严格禁止倒序）**：
  1. 生成局部列、倚音列及每列下方和声标签的相对局部包围盒 `belowRelBounds`（含罗马数字与 `figbass` 数字栈）；
  2. 求解水平 Rod（并入下方标签跨列/跨小节约束），确定所有音乐柱与小节线的最终 X 坐标；
  3. 重建符杠、连音符、延音线与圆滑线（**`graceItems` 墨迹必须加入圆滑线障碍清单**！）；
  4. 放置指法数字（`PED-03`）；
  5. 取最终全行所有非下方标签墨迹（含曲线最终轮廓、倚音、下方指法）最低点 `globalLowestInkY`，定位全行统一和声基线：
     $$y_{\text{below}} = \min(\text{globalLowestInkY},\; -2.2) - 0.65 - \max(\text{labelLocalMaxY})$$
     使所有下方标签及最高数字栈与上方一切乐谱墨迹保持 `>= 0.65 sp` 净空并齐平同一基线 `[VERIFY-BOOK]`；
  6. 放置上方标签（`^"..."`，`fontSizeSp = 1.35 sp` `[VERIFY-BOOK]`），清除柱墨迹/指法/圆滑线/连音符 `>= 0.65 sp`，并与**所有**横向重叠的已放置上方标签逐一比对墨迹底边与顶边（净距 `0.25 sp`），逐级向上抬升。
- **纯函数文本宽度估算与罗马数字光学标定（Latin + CJK 混排）**：
  - 严禁调用 DOM `measureText()`；使用字符比例宽表：
    - 常规字符：窄字符（`ilIj1.,:;'|! `）`0.34`、宽字符（`MWmwV@%&QGO`）`0.78`、其余大写字母 `0.64`、其余字符 `0.56`、CJK 全角汉字（`0x4E00..0x9FFF`、`0x3000..0x30FF`、`0xFF00..0xFFEF`）固定 `1.0 * fontSizeSp`；
    - **罗马数字光学标定宽表** `[VERIFY-BOOK]`：`I = 0.36`、`i = 0.30`、`V = 0.72`、`v = 0.52`、`X = 0.70`、`x = 0.52`、`♭ = 0.44`、`♯ = 0.50`、`° = 0.40`、`ø = 0.56`、`/ = 0.38`、`+ = 0.56`；
    - `estimateTextWidthSp(text, fontSizeSp, italic = false, safetyBoost = 1.08)`：对罗马数字主干与副属后缀使用 `safetyBoost = 1.04`（斜体另乘 `1.04`），对普通分析文本默认使用 `safetyBoost = 1.08`，避免过宽估计导致紧邻和声柱被过度撑开。
- **BBox 驱动的 `figbass` 数字低音堆叠与基线锚定（`buildFiguredBassStack`，与 `EMB-03` 共享）**：
  - 每层数字/变音符号（`figbass0..9`、`figbassSharp`、`figbassFlat`、`figbassNatural` 及回退字符）按左侧真实墨迹对齐（`rowMinX` 对齐），从缩放后的 SMuFL `bBoxSW` / `bBoxNE` 计算该行真实墨迹纵包络 `[rowMinY, rowMaxY]`。
  - 相邻两层严格按 **`figStackMinGap = 0.18 sp`** `[VERIFY-BOOK]` 垂直堆叠（`upperRow.minY - lowerRow.maxY === 0.18 sp`）。
  - 相对基线 `y = 0` 锚定规则：
    - **单层数字**（`figures.length === 1`，如 `I6`、`V7`）：作为右上角标放置，最底层墨迹底边 **`bottomMinY = 0.35 sp`**；
    - **多层堆叠**（`figures.length >= 2`，如 `V^6_5`、`I^6_4`、`6/4/3`）：底层墨迹底边 **`bottomMinY = -0.05 sp`**（贴近主干基线 `y = 0` 上下均衡展开）。
  - **真墨迹伸出与间距**：主干与数字低音栈之间留白 **`rootToFigGap = 0.08 sp`** `[VERIFY-BOOK]`；若存在副属斜杠后缀（如 `/V`），以数字栈实际最大右边界 **`stackMaxX`**（而非名义步进宽度）再加 `0.08 sp` 推进 `cursorX`，杜绝 `/V` 撞上宽升降号或数字墨迹。
- **跨列 / 跨小节下方标签 Rod 防碰撞**：
  - 间距扫描阶段记录上一个带有下方标签的列 `{ x_i, relMaxX_i }`。对后续任意带下方标签的列 `j`（**即使中间隔有若干无标签音符或小节线**），强制施加：
    $$x_j - x_i \ge \text{relMaxX}_i - \text{relMinX}_j + 0.45\text{ sp}$$
    `[VERIFY-BOOK]`，并将首尾标签若超出谱表左右边界的伸出量纳入行总宽与左右边距。
- **可测不变量（Invariants）**：
  - `buildRomanNumeralItems("V^6_5/V", ...)` 与 `buildFiguredBassStack(["6", "4", "3"], ...)` 中任意相邻数字层满足 `upperRow.minY - lowerRow.maxY >= 0.18 - 1e-6 sp`，且 `/V` 左侧边界 `>= stackMaxX + 0.08 - 1e-6 sp`。

### `DEG-01` 音级标号与上尖括号（Scale-Degree Labels with Carets）`[STANDARD]`
- **出处**：乐理音级记谱惯例（$\hat{1}$–$\hat{7}$）及 `spec/smufl-mvp-metrics.json`（`figbass1`..`figbass7`、`figbassSharp`、`figbassFlat`、`figbassNatural`）。
- **DSL 文法与 AST（`ScaleDegreeAst`）**：
  - 支持后置写法：`^\deg "3"`、`^\deg "#4"`、`_\deg "b6"`、`_\deg "n7"` 以及裸 `\deg "3"`（默认 `placement: 'above'`）；仅允许附着于 `note` 与 `chord`。
  - 参数须为匹配 `/^([#bn])?([1-7])$/`（忽略首尾空白）的字符串字面量，否则发出错误 `PARSE_INVALID_DEGREE`；置于 `rest` / `spacer` 触发 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；孤立 `\deg` 触发 `PARSE_ORPHAN_POSTFIX`。
  - 与传统指法 `^3` / `_3` 及分析字符串 `^"^1"` 完全正交、互不干扰。
- **IR 契约（`ScaleDegreeIR`）**：
  - `AnnotationIR.scaleDegrees?: readonly ScaleDegreeIR[]` 仅作用于布局标注层，对音频/MIDI 时间轴零影响；出现在 `\grace` / `\acciaccatura` 内部时发出 `IR_UNSUPPORTED_GRACE_MARK` 警告并忽略。
- **纯 `sp` 几何构造（`buildScaleDegreeLocalItems`）**：
  - 若含升降还原前缀，依次生成 `figbassSharp` / `figbassFlat` / `figbassNatural`（`role: 'figbass'`）并保留 `0.06 * scale` 横向净距后接 `figbass1`..`figbass7`；
  - 数字正上方生成 6 顶点闭合对称上尖括号 `PolygonShape`（`role: 'degreeCaret'`，继承事件 `color` / `highlightTag`）：
    - `cx = (digit.bbox.minX + digit.bbox.maxX) / 2`、`y0 = digit.bbox.maxY + 0.14 * scale`；
    - `halfW = max(0.32 * scale, (digit.bbox.maxX - digit.bbox.minX) * 0.56)`、`chevronH = 0.34 * scale`、`strokeT = 0.11 * scale`；
    - 顶点：`[(cx - halfW, y0 + strokeT), (cx, y0 + chevronH + strokeT), (cx + halfW, y0 + strokeT), (cx + halfW, y0), (cx, y0 + chevronH), (cx - halfW, y0)]`。
  - `pushShiftedItems` 通过 `getItemBBox(moved)` 合并多边形真实包围盒，保证 `belowLabelLocal` 与跨列水平 Rod 完整包含尖括号。
- **上下方排布**：
  - **上方（`placement: 'above'`）**：以 `scale = 1.0` 将 `digitCenterX` 居中对齐音符列中心 `headCenterX`（受 `minXBound` 夹紧），在 `layoutTextAnnotations` 中纳入 `aboveItems` 並避让柱墨迹、指法及横向重叠上方标注（`aboveGap` / `aboveStaggerGap`）。
  - **下方（`placement: 'below'`）**：在 `buildBelowAnnotationLocalItems` 中以 `digitCenterX` 居中对齐，接续堆叠在同列下方罗马数字标签之后并纳入统一系统级和声基线与水平 Rod。
- **可测不变量（Invariants）**：
  - 尖括号顶点中心 `points[1].x` / `points[4].x` 与 `digitCenterX` 误差 `< 0.001 sp`，左右严格对称，底缘严格高于数字墨迹（`y0 - digit.bbox.maxY === 0.14 * scale > 0`），且在上下方均不与音符、指法、罗马数字或相邻上方标签重叠。
  - Standalone SVG 导出包含 `<polygon class="notula-degreeCaret"` 与 `figbass*` `<path>`。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 导音高亮 + 罗马数字和声分析 + 经过音标签
\clef treble \key c \major \time 4/4
<c' e' g'>4_"I" <d' f' a'>4_"ii6" <g b d' f'@leading>4_"V^6_5" <c' e' g'>4@primary_"I" |
\hl passing { d'8^"PT" e'8 } f'4-3 g'4-4 c''4-5 |.
```

---

## 3. 速度记号（Tempo & Metronome Markings）

### `TEMPO-01` `\tempo` 语法与 `TempoMarkIR` 归属校验 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 180–185、LilyPond `\tempo` 常用子集与 Notula 单谱例顶行归属原则。
- **DSL 文法**：
  - `TempoStmt := "\tempo" (StringLit (BeatUnit "."? "=" PositiveInt)? | BeatUnit "."? "=" PositiveInt)`
  - 允许三种形态：文字+节拍器（`\tempo "Allegro" 4 = 120`）、纯节拍器（`\tempo 4. = 66`）与纯文字表情速度（`\tempo "a tempo"`）；
  - 校验：`StringLit` 去除首尾空白后不能为空串；`BeatUnit ∈ {1, 2, 4, 8, 16, 32}`、至多 1 个附点 `.`、`bpm` 为 `[1, 999]` 整数，否则发出错误 `PARSE_INVALID_TEMPO` 并安全恢复至下一语句起始 token。
- **IR 契约（`TempoMarkIR` 与 `ScoreIR.tempos`）**：
  - 归一化四分音符速度：`quarterBpm = bpm * (4 / beatUnit) * (beatDots === 1 ? 1.5 : 1)`（例如 `4. = 66` 得 `quarterBpm = 99`，纯文字记号 `quarterBpm = undefined`）。
  - 仅允许出现在顶行谱表（`staffIndex === 0`），置于非顶行时发警告 `IR_TEMPO_NON_TOP_STAFF` 并忽略；
  - 禁止出现在复调分声部 `<< ... \\ ... >>`、连音符 `\tuplet` 或倚音 `\grace` / `\acciaccatura` 内部，遇到发警告 `IR_TEMPO_INVALID_CONTEXT` 并忽略；
  - 同一 `(measureIndex, beatStart)` 出现多个 `\tempo` 时发警告 `IR_TEMPO_CONFLICT` 并保留首个；
  - 乐谱末尾没有任何后续时值事件（音符/休止符/占位符）跟随的孤立 `\tempo` 发警告 `IR_STRAY_TEMPO` 并忽略；
  - 合法记号按 `(measureIndex, beatStart)` 升序存入 `ScoreIR.tempos?: readonly TempoMarkIR[]`。

### `TEMPO-02` 速度排版组成、SMuFL 节拍器字形度量与水平锚定 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`metNoteWhole`..`metNote32ndUp`、`metAugmentationDot`）、Gould *Behind Bars* p. 180–183。
- **SMuFL 节拍器字形真值（`Bravura 1.482`）**：

| 字形名 | 码位 | `bBoxSW` (`sp`) | `bBoxNE` (`sp`) | `advanceWidth` (`sp`) |
| :--- | :--- | :--- | :--- | :--- |
| `metNoteWhole` | `U+ECA2` | `[0, -0.5]` | `[1.836, 0.592]` | `1.836` |
| `metNoteHalfUp` | `U+ECA3` | `[0, -0.564]` | `[1.364, 2.752]` | `1.364` |
| `metNoteQuarterUp` | `U+ECA5` | `[0, -0.564]` | `[1.328, 2.752]` | `1.328` |
| `metNote8thUp` | `U+ECA7` | `[0, -0.564]` | `[2.132, 2.784]` | `2.136` |
| `metNote16thUp` | `U+ECA9` | `[0, -0.564]` | `[2.084, 2.8]` | `2.088` |
| `metNote32ndUp` | `U+ECAB` | `[0, -0.564]` | `[2.152, 3.692]` | `2.152` |
| `metAugmentationDot` | `U+ECB7` | `[0, -0.2]` | `[0.4, 0.2]` | `0.4` |

- **组件排版与度量**：
  - 文字部分：`TextBox`（`role: 'tempoText'`、`bold: true`、`fontSizeSp = 1.45 sp` `[VERIFY-BOOK]`、`safetyBoost = 1.06` 经 `estimateTextWidthSp` 计算）。
  - 节拍器音符与附点：`GlyphBox`（`role: 'tempoGlyph'`、`metGlyphScale = 0.55` `[VERIFY-BOOK]`），按 `beatUnit ∈ {1,2,4,8,16,32}` 映射 `metNoteWhole`..`metNote32ndUp`，如有 `beatDots === 1` 则附加缩放后的 `metAugmentationDot`；所有水平步进与墨迹边界严格读取 `metrics.glyphs[name]` 缩放后的真实 `bBoxSW` / `bBoxNE`。
  - 显示格式：图文兼备渲染为 `Allegro (<metGlyph>[dot] = 120)`，纯节拍器渲染为 `<metGlyph>[dot] = 120`，纯文字渲染为 `Andante`；所有速度图元绝不携带 `highlightTag` 或 `data-event-id`。
- **水平锚点对齐规则**：
  - 当速度记号处于当前系统首小节（`measureIndex === sys.startMeasure`）、拍位为 `0`（`cmp(beatStart, ZERO) === 0`）且顶行谱表在该系统前导区输出了 `role === 'timeSig'` 字形时，其最左墨迹锚定于 `timeSigMinX = min(item.bbox.minX)`；
  - 若 `beatStart` 严格晚于该小节全部节奏切片（例如无拍号自由拍末尾 `\cadenzaOn c'4 \tempo 4 = 60 | \break d'4 |.`），锚定于该小节闭合小节线左缘 `closeBar.leftX`，并将 `closeBar.leftX + width` 计入 `naturalWidth`、DP 断行宽度、`SystemBounds.width` 与 `overflowed` 判定（谱表横线仍止于闭合小节线）；
  - 其余情形（小节中段、`beatStart > 0` 或无拍号前导系统）锚定于断行后重算的对应拍位列水平坐标 `sliceX`。

### `TEMPO-03` 垂直清障、DP 横向预留、同系统错层与嵌入模式裁剪 `[VERIFY-BOOK]` / `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 180–184、`SYS-02` / `SYS-05` 系统排版流水线。
- **嵌入模式裁剪**：
  - 仅在 **`Display Block`** 模式渲染于顶行谱表（`staffIdx === 0`）上方；在 **`Compact-Inline`** 与 **`Micro-Inline`** 模式中**完全省略**速度记号绘制。
- **DP 断行前横向空间预留**：
  - 在 `solveSystemMeasures` 与 DP 断行前预留同一系统内相邻速度记号的水平间距，并将小节内末尾速度延伸至闭合小节线前；对锚定于闭合小节线左缘的尾随速度（如无拍号自由拍末尾），则将 `closeBar.leftX + width` 纳入 `naturalWidth`、DP 断行宽度、对齐拉伸上限、`SystemBounds.width` 与 `overflowed` 判定（谱表横线仍止于闭合小节线，防止长速度文字互相压叠或无声明越出系统行尾）。
- **垂直净空地板、全障碍避让与错层**：
  - 在顶行 `layoutTextAnnotations` 之后放置，从顶行全量非谱线图元（含圆滑线、延长音、`fermata`、指法、上方力度及上方分析文本 `^"..."`）与同系统已放置速度图元收集水平重叠包围盒：
    $$\text{tempoMinY} \ge \max\left(3.2,\; \text{worstOverlapMaxY} + \text{tempoGap}\right),\quad \text{tempoGap} = 0.85\text{ sp}\;\text{[VERIFY-BOOK]}$$
  - 若与同系统前序速度记号水平重叠，垂直抬升错层以保证墨迹零重叠；
  - 所有已放置速度图元必须同时并入顶行 `staffItems`（在 `measureItemsVerticalEnvelope` 计算前）与全局 `allItems`（在 `computeItemsFullBBox` 计算前），确保 `LayoutTree.maxY`、`totalWidth` 与 `SYS-05` 多系统垂直间距完整覆盖速度墨迹。
- **可测不变量（Invariants）**：
  - `\tempo "Allegro" 4 = 120` 在 `Display` 模式小节首输出 `tempoText`（`bold: true`, `fontSizeSp: 1.45`）与 `tempoGlyph`（`metNoteQuarterUp`, `scale: 0.55`），左缘对齐 `timeSigMinX`，`minY >= 3.2 sp`；在 `Compact-Inline` 模式下产出 0 个速度图元。
  - 长速度记号与高音圆滑线/上方分析标注共存时，任意速度图元底部与下方重叠墨迹顶部保持 `>= 0.85 - 1e-6 sp` 净空且计入 `LayoutTree.maxY`。

### 速度与Grace混合黄金测试乐句（Golden Test Snippets）
```lilypond
\clef treble \key c \major \time 4/4
\tempo "Allegro" 4 = 120
\acciaccatura { g'8 } fis'4 \grace { d'8. e'16 } c'4 \grace { c'8 d'16 e'16 } g'2 |
\tempo "Meno mosso" 4. = 66
\grace { c'4 d'8 } e'4 \grace { e'16[ f'16] g'16 } a'4 g'2 |
\tempo "a tempo"
\acciaccatura { b'16 c''16 } d''4 c''4 b'4 c''4 |.
```
```lilypond
\clef treble \cadenzaOn c'4 \tempo "Allegro molto assai" | \break d'4 |.
```

---

## 4. 实用和弦标记（Lead-Sheet & Slash Chord Symbols）

### `CHORD-SYM-01` 实用和弦标记（Lead-Sheet & Slash Chord Symbols: `\ch "..."` / `^\ch "..."`）`[STANDARD]` / `[VERIFIED-SMUFL]`
- **出处**：[smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`accidentalFlat` `U+E260`、`accidentalNatural` `U+E261`、`accidentalSharp` `U+E262`、`accidentalDoubleSharp` `U+E263`、`accidentalDoubleFlat` `U+E264`）、Gould *Behind Bars* p. 360–368 与 `EMB-04`（`MICRO-02`）共享文法。
- **DSL 文法与 AST / 诊断码**：
  - `NoteEvent` 与 `ChordEvent` 支持等价的上方和弦标记后缀 `\ch "<chord>"` 与 `^\ch "<chord>"`，解析为 `LeadSheetChordAst { readonly text: string; readonly span: Span }`。
  - **共享和弦文法（`parseLeadSheetChordText`，与 `EMB-04` / `MICRO-02` 共用，零代码重复）**：去除首尾空白后最多 64 个 UTF-16 码元，不得包含内部空白，按 `/` 至多切分 2 段：
    - 主干须匹配 `^[A-G](##|x|#|bb|b|n)?(.*)$`（根音字母 + 可选根音变音 + 可选和弦性质/变化延伸音串，如 `maj7`、`m7`、`dim7`、`7#11`、`7b9`、`6`）；
    - 若存在 `/Bass` 斜线低音段，低音段须匹配 `^[A-G](##|x|#|bb|b|n)?$`。
  - **严格报错与恢复**：
    - 拒绝显式下方放置 `_\ch` / `-\ch`：触发错误 `PARSE_INVALID_CHORD_PLACEMENT`（消费紧随参数 token，防止残余字符串污染后续语句）；
    - 缺失/非字符串/未闭合字面量、空串或未通过 `parseLeadSheetChordText` 校验（如 `"H9"`、含内部空白）：触发错误 `PARSE_INVALID_CHORD`；
    - 置于 `rest` / `spacer`：触发 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；
    - 语句级孤立 `\ch`：触发 `PARSE_ORPHAN_POSTFIX`；
    - 同一音符或和弦事件重复附着 `\ch`：发出警告 `PARSE_DUPLICATE_CHORD` 并保留首个。
- **IR 契约、复调单行归一与音频中立性**：
  - `AnnotationIR.chordSymbol?: LeadSheetChordIR`（继承 `ParsedLeadSheetChord` 并携带原始文本 `raw: string`）。
  - 置于 `\grace` / `\acciaccatura` 内部时发出警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  - **同谱表同拍单标记约束（`<< v1 \\ v2 >>` 合并）**：同一谱表同一有理拍位最多保留 1 个和弦标记（两声部共享谱表上方单行和弦层）：
    - 若 `v1` 与 `v2` 同拍均含 `chordSymbol` 且 `raw` 相同：去重合并至 `v1`；
    - 若 `raw` 不同：按声部顺序发出警告 `IR_CONFLICTING_CHORD_SYMBOL` 并保留 `v1` 的和弦标记；
    - 若仅 `v2` 携带：合并后单次呈现于该谱表上方和弦层。
  - **音频中立性**：`buildPlaybackTimeline` 与 `NotulaPlayer` 完全忽略 `chordSymbol`（增删 `\ch` 对试听事件与时间轴毫无影响）。
- **纯 `sp` 排版构造（与 `EMB-04` 共享 `buildLeadSheetChordLocalItems` 与 `ACC_GLYPH_MAP`）**：
  - **混合字形排版**：根音、性质文本与斜线低音字母生成 `TextBox`（`role: 'chordSymbol'`、`bold: true`；`svg/emitter.ts` 中使用无衬线粗体 `'Helvetica Neue', Arial, sans-serif` 字体栈），而根音变音、变化延伸音内变音（`/(##|x|#|bb|b)(?=\d)/g`）及斜线低音变音全部输出真实 Bravura `accidental*` `GlyphBox`（同时支持字体模式与 `standalone: true` 零字体 `<path>` 导出）。
  - **Verified Bravura 1.482 SMuFL 度量（`spec/smufl-mvp-metrics.json`）**：
    - `accidentalFlat`（`U+E260`）：`bBoxSW: [0, -0.7]`、`bBoxNE: [0.904, 1.756]`、`advanceWidth: 0.904`
    - `accidentalNatural`（`U+E261`）：`bBoxSW: [0, -1.34]`、`bBoxNE: [0.672, 1.364]`、`advanceWidth: 0.672`
    - `accidentalSharp`（`U+E262`）：`bBoxSW: [0, -1.392]`、`bBoxNE: [0.996, 1.4]`、`advanceWidth: 0.996`
    - `accidentalDoubleSharp`（`U+E263`）：`bBoxSW: [0, -0.5]`、`bBoxNE: [0.988, 0.508]`、`advanceWidth: 1.0`
    - `accidentalDoubleFlat`（`U+E264`）：`bBoxSW: [0, -0.7]`、`bBoxNE: [1.644, 1.748]`、`advanceWidth: 1.652`
  - **碰撞后符头锚定**：在 `resolveVoicePairCollision` 之后构造 `chordSymbolLocal`，水平锚定于最终解析后的音符列符头中心 `headCenterX`，并在系统左边界 `minXBound` 处安全夹紧。
  - **跨列 / 跨小节水平 Rod 与 DP 断行预留（`solveSystemMeasures`）**：维护 `lastChordByStaff[staffIdx]`，相邻带和弦标记的列之间（**即使中间隔有无标记音符、休止符或小节线**，跳过 `\measureRest` 整小节休止列）强制施加水平间隙：
    $$x_{\text{nextMin}} \ge x_{\text{prevMax}} + \text{textColumnGap},\quad \text{textColumnGap} = 0.45\text{ sp}\;\text{[VERIFY-BOOK]}$$
    同时将系统首左探出及小节末尾和弦标记的右探出（overhang）计入 `measureEndInk`、`naturalWidth` 与 DP 折行预算，杜绝 `Bbmaj7/D` 紧邻 `G7#11` 横向碰撞、撞破闭合小节线或撑爆 `wrapWidth`。
  - **垂直上方清障与层序（`layoutTextAnnotations`）**：归入 `aboveItems` 清单，清除一切横向重叠的 `preTextItems`（谱表顶线、符干、符杠、圆滑线、奏法、装饰音、指法、`ottava` 线等）保持 `aboveGap = 0.65 sp` `[VERIFY-BOOK]`，并与同向重叠的上方标签/音级标号/先前和弦标记保持 `aboveStaggerGap = 0.25 sp` `[VERIFY-BOOK]` 错层避让；因 `layoutTextAnnotations` 先于 `layoutSystemVoltas` 与 `layoutTempoMarks` 执行，和弦标记自然稳居 `\tempo` 与 `\volta` 括号下方且互不重叠，全部图元完整计入多系统 `LayoutTree` `viewBox`。
- **可测不变量（Invariants）**：
  - `Bbmaj7/D` 与紧邻 `G7#11` 在相邻拍、间隔无标记列或跨小节线时，后一和弦图元组合左缘与前一和弦组合右缘严格满足 `nextGroup.minX - prevGroup.maxX >= 0.45 - 1e-6 sp`。
  - 任意 `chordSymbol` 图元底缘 `minY` 与水平重叠的非文本上方障碍（符干/圆滑线/指法/`ottava`）顶缘严格满足 `minY - obstacleMaxY >= 0.65 - 1e-6 sp`，且在存在同拍 `\tempo` / `\volta` 时位于其下方、零重叠。
  - `standalone: true` SVG 与 HAST 导出均包含 `<path data-glyph="accidentalFlat">` / `<path data-glyph="accidentalSharp">` 真实字形路径；增删 `\ch` 后 `buildAudioTimeline` 结果深度相等。
- **黄金测试乐句（Golden Test Snippet）**：
```lilypond
\clef treble \key bes \major \time 4/4
\tempo "Swing ballad" 4 = 76
d'4\ch "Bbmaj7/D"_"IV^6" f'4^\ch "G7#11"_"V^7/V"( b'!8 a'8 cis''4) |
c''4\ch "Cm7"_"ii^7"( bes'8 a'8) g'4\ch "F7b9"_"V^7" ges'4 |
f'4\ch "F#dim7"_"viio7"( fis'8 a'8) c''4( d''4) |
bes'2\ch "Bb6"_"I"( a'8 g'8 f'4) |.
```

---

## 5. 水平曲式与动机分析方括号（Horizontal Analysis Brackets）

### `BRK-01` 水平曲式与动机分析方括号（Horizontal Analysis Brackets: `\bracket` / `_\bracket` ... `\bracketEnd`）`[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：[smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`engravingDefaults.thinBarlineThickness = 0.16 sp` `[VERIFIED-SMUFL]`）、Gould *Behind Bars* 与曲式/动机分析记谱通则（`[STANDARD]` / `[VERIFY-BOOK]`）。
- **DSL 文法与标签校验（`DSL-01` / `DSL-02`）**：
  - `NoteEvent` 与 `ChordEvent` 后置支持 `[ "^" | "_" ] "\bracket" QuotedLabel`（`^\bracket "..."` 与裸 `\bracket "..."` 默认 `placement: 'above'`，`_\bracket "..."` 为 `placement: 'below'`；`-\bracket` 与 `-\bracketEnd` 触发 `PARSE_INVALID_BRACKET_PLACEMENT`）及 `"\bracketEnd"`（禁止添加 `^` / `_` / `-` 方向前缀，否则触发 `PARSE_INVALID_BRACKET_PLACEMENT`）。
  - **标签规则**：须先校验原始未裁剪字符串不含任何控制字符（`U+0000..U+001F`、`U+007F..U+009F`），再对 `QuotedLabel` 去除首尾空白按 Unicode 码点计数须满足 **`1 <= codePoints <= 24`**；缺失参数、非字符串、未闭合字面量、空串、超过 `24` 码点或含控制字符均触发错误 `PARSE_INVALID_BRACKET`。
  - **宿主与孤立错误**：置于 `rest` / `spacer` 触发 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；语句级孤立 `\bracket` / `\bracketEnd` 触发 `PARSE_ORPHAN_POSTFIX`。
- **Music IR 配对语义与音频中立性（`IR-06`）**：
  - 每个合法闭合方括号记录至 `StaffIR.analysisBrackets?: readonly AnalysisBracketIR[]`，按**单声部单未闭合状态机（Per-Voice Single-Open Pairing）**结算：
    - 同一事件允许同时携带 `\bracketEnd` 与 `\bracket "..."`：**先闭合前一方括号，再开启新方括号**（Close + Open Chaining，如 `a'4\bracketEnd\bracket "b"`）；
    - 复调 `<< { ... } \\ { ... } >>` 中 **`v1` 延续跨多声部块边界的开启状态**（允许单声部开启而在 `<< v1 \\ ... >>` 闭合，或反之；内部嵌套仍报 `IR_NESTED_BRACKET`），`v2` 在块内独立配对并完整保留，双方均不折叠、不覆盖；
    - 诊断码：未配对闭合 `\bracketEnd` 报 `IR_ORPHAN_BRACKET_END`；已有未闭合方括号时再次开启 `\bracket` 报 `IR_NESTED_BRACKET`；声部/谱表末尾仍有未闭合方括号报 `IR_UNCLOSED_BRACKET`；置于 `\grace` / `\acciaccatura` 内部报 `IR_UNSUPPORTED_GRACE_MARK` 告警并忽略。
  - **音频中立性**：`buildPlaybackTimeline` 与 `NotulaPlayer` 完全忽略 `analysisBrackets`（增删 `\bracket` / `\bracketEnd` 对音频时间轴与发音事件深度相等）。
- **DP 断行前可用宽度预留（Pre-Break Usable Width Reservation）**：
  - 标签字号固定 **`labelFontSizeSp = 1.0 sp`** `[VERIFY-BOOK]`（使用 `estimateTextWidthSp(label, 1.0, ...)` 计算标签估算宽度 `labelWidth`）。
  - 在 `solveSystemMeasures` 及 DP 断行前，为分析方括号在所属小节/跨小节跨度内预留最小可用横轨宽度：
    - 起始系统片段（含单系统完整方括号）：至少预留 **`max(1.2, labelWidth + 0.60) sp`** `[VERIFY-BOOK]`；
    - 跨系统续行片段（Continuation fragments）：至少预留 **`1.2 sp`** `[VERIFY-BOOK]`。
- **纯 `sp` 几何锚定、接缝内缩、端钩与系统级大谱表清障**：
  - **碰撞后符头墨迹锚定**：在二度错位与复调避让（`resolveVoicePairCollision`）之后，以起始事件符头墨迹左缘与结束事件符头墨迹右缘作为真端点锚点。
  - **跨系统切片、接缝内缩与端钩（`0.65 sp`）**：
    - 线宽采用 `metrics.engravingDefaults.thinBarlineThickness`（**`0.16 sp`** `[VERIFIED-SMUFL]`），全部横轨与端钩均输出 `LineShape`（`role: 'analysisBracket'`）。
    - 仅在方括号的**真实起点与真实终点**绘制向内垂直折钩，钩长 **`hookLength = 0.65 sp`** `[VERIFY-BOOK]`（`above` 向下、`below` 向上）；跨系统断行接缝处**不画钩**（中段续行片段恰有 **`0` 条端钩**），且接缝端点相对于小节线/前导可用边界内缩 **`seamInset = 0.20 sp + t / 2`** `[VERIFY-BOOK]`（Bravura 下 `0.20 + 0.08 = 0.28 sp`）。
  - **系统级大谱表全障碍清障（`0.40 sp`）**：
    - 在系统内全部分谱局部图元及系统级元素（符干、符杠、延音线、圆滑线、奏法/装饰音/力度/渐变线、指法/罗马数字/音级/和弦标记、踏板 `Ped.`/`*`、速度 `\tempo`、一二房 `\volta` 与大谱表贯通小节线 `connected barlines` 等）安置完成之后执行；
    - 收集同系统内与当前片段水平重叠的全部障碍包围盒（含先前已放置的分析方括号），向外推离至满足 **`obstacleClearance = 0.40 sp`** `[VERIFY-BOOK]` 最小净空。
  - **单次居中标签放置与包络更新**：
    - 标签仅绘制在**第一段（起始片段）**横轨外侧水平中心处，生成 `TextBox`（`role: 'analysisBracketLabel'`、`fontSizeSp = 1.0 sp`、`align: 'center'`）；
    - 标签墨迹与横轨之间保持 **`railToLabelGap = 0.25 sp`** `[VERIFY-BOOK]` 净空；
    - 所有 `analysisBracket` 线段与 `analysisBracketLabel` 文本均并入系统与全局图元边界，更新系统 `minY` / `maxY` 与 `LayoutTree` 总包络。
- **可测不变量（Invariants）**：
  - 所有方括号线条满足 `LineShape.role === 'analysisBracket'` 且 `thickness === 0.16`；每个有效闭合方括号至多产生 `1` 个 `TextBox`（`role === 'analysisBracketLabel'`、`fontSizeSp === 1.0`），按精确轨中点 `(railX0 + railX1) / 2` 对齐并夹紧在首系统可用区间 `[minUsableX + labelW/2, maxUsableX - labelW/2]` 内，轨-标净距 `>= 0.25 - 1e-6 sp`。
  - 未断行方括号恰有 `2` 条 `0.65 sp` 垂直端钩并始终锚定在真实起止符头范围（仅当自身不足 `minFragmentWidthSp = 1.2 sp` 时对称扩展至 `1.2 sp`，不因长标签将端钩拖离所标音符）；跨系统方括号仅首段左端与末段右端各具 `1` 条端钩（中段续行 `0` 条端钩），接缝内缩严格等于 `0.20 + t / 2`（`0.28 sp`）。
  - 任意方括号图元与同系统横向重叠障碍（圆滑线、踏板、罗马数字、速度、一二房、贯通小节线及前序方括号等）保持 `>= 0.40 - 1e-6 sp` 净空；起始系统可用宽度与长标签夹紧保证不越界裁切（`maxUsableX - minUsableX >= max(1.2, labelWidth + 0.60)` 预留），各片段轨跨度 `>= 1.2 - 1e-6 sp`；所有图元边界完全反映在系统 `minY` / `maxY` 与 `LayoutTree.minY` / `maxY` 中。
  - `standalone: true` SVG 与 HAST 输出均包含 `notula-analysisBracket` 与 `notula-analysisBracketLabel` class；增删 `\bracket` / `\bracketEnd` 后 `buildPlaybackTimeline` 输出深度相等。
- **黄金测试乐句（Golden Test Snippet）**：
```lilypond
% 大谱表 + 显式折行 + 倚音 + 语义高亮 + 踏板 + 罗马数字混合分析方括号
\grandStaff {
  \staff {
    \clef treble \key c \major \time 4/4
    \grace { d''16 } c''8[@primary(\bracket "Motiv a" b'8 a'8 g'8]) e''4~ e''4 |
    d''4( c''4 b'2) | \break
    a'4( c''4)\bracketEnd b'4 c''4 |.
  }
  \staff {
    \clef bass \key c \major \time 4/4
    <c, g, e>2\sustainOn_"I" <f, c f>2\sustainOff_"IV" |
    <d, a, f>2\sustainOn_"ii"_\bracket "HC" <g, d f>2\sustainOff_"V^7"\bracketEnd |
    <f, c f>2_"IV" <g, d f>4\sustainOn_"V^7"_\bracket "PAC"
    <c, g, e>4\sustainOff_"I"\bracketEnd |.
  }
}
```
