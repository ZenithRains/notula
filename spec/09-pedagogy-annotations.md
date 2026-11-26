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
- **语义调色板默认值（支持 `RenderOptions.palette` 覆写）**：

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
- **纯函数文本宽度估算（Latin + CJK 混排）**：
  - 严禁调用 DOM `measureText()`；使用 ASCII 字符比例宽表（窄字符 `0.34`、常规 `0.56`、宽字符 `0.78`）+ CJK 全角汉字固定宽 `1.0 * fontSizeSp`，叠加 `+8%` 经验余量并计入左右微距得到 `bbox`。
- **跨列 / 跨小节下方标签 Rod 防碰撞**：
  - 间距扫描阶段记录上一个带有下方标签的列 `{ x_i, relMaxX_i }`。对后续任意带下方标签的列 `j`（**即使中间隔有若干无标签音符或小节线**），强制施加：
    $$x_j - x_i \ge \text{relMaxX}_i - \text{relMinX}_j + 0.45\text{ sp}$$
    `[VERIFY-BOOK]`，并将首尾标签若超出谱表左右边界的伸出量纳入行总宽与左右边距。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 导音高亮 + 罗马数字和声分析 + 经过音标签
\clef treble \key c \major \time 4/4
<c' e' g'>4_"I" <d' f' a'>4_"ii6" <g b d' f'@leading>4_"V^6_5" <c' e' g'>4@primary_"I" |
\hl passing { d'8^"PT" e'8 } f'4-3 g'4-4 c''4-5 |.
```
