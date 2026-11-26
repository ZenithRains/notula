# Spec 12 — 容器宽度单页响应式折行（Responsive Single-Page System Breaking）

本规范定义 Notula Phase 3（v0.4.0）的单页响应式自动折行引擎（`SYS-01`–`SYS-05`）。遵循 `AGENTS.md` 范围红线：**只做单页多系统折行，不做分页、页眉页脚或分谱提取**。

---

## SYS-01：小节自然宽度与系统前导区估算
- **置信度**：`[STANDARD]`
- **数学定义**：
  1. 任意连续小节闭区间 `[i, j]`（$0 \le i \le j < M$）可作为单个系统传入系统水平求解器 `solveSystemMeasures(i, j)` 计算精确自然宽度 $W_{\text{nat}}(i, j)$，不依赖粗糙近似。
  2. 系统首小节（即 `i`）在 `i > 0` 时自动按 `SYS-03` 计入提示前导区（Courtesy Clef + Key）宽度；在大谱表模式下自动计入 `staffStartX = 1.50 sp` 与末尾小节线宽度。

---

## SYS-02：基于动态规划的单页系统折行与 Ragged-Last-Line 规则
- **置信度**：`[VERIFY-BOOK]`（对照 John S. Gourlay (1987); Knuth-Plass Line Breaking 模型适配短谱例）
- **规则出处**：John S. Gourlay (1987) *Spacing a Line of Music*
- **数学定义**：
  1. 触发条件与有限数守卫：`options.maxWidth` 与 `options.targetWidth` 须先经有限正数校验（`Number.isFinite(v) && v > 0`；传入 `NaN`、`Infinity`、`<= 0` 时安全忽略为未设置）。仅当有效 `maxWidth > 0` 或曲谱中存在显式强制换行符 `\break` 时激活折行；否则保持单系统，与既有渲染完全一致。
  2. 硬换行约束：若某小节 `k` 带有 `breakAfter = true`（来自 `\break` 命令），任何候选行 `[i, j]` 若内部跨越 `k`（即 $i \le k < j$），代价记为 $+\infty$（禁止合并）。
  3. 宽度硬约束：当指定 `maxWidth` 时，若多小节候选行 `[i, j]`（$j > i$）满足 $W_{\text{nat}}(i, j) > \text{maxWidth}$，代价为 $+\infty$；若单小节独占一行（$i = j$）即已超宽，则允许降级成行并标记系统 `overflowed = true`。
  4. 行代价（Demerit）模型（防止“第 1 行塞 7 小节、末尾孤立 1 小节”的头重脚轻排版）：
     - 若存在显式 `maxWidth`：定义伸缩率 $r = \frac{\text{maxWidth} - W_{\text{nat}}(i, j)}{\max(1,\; \text{totalSpringWeight}(i, j))}$，单行代价：
       $$D(i, j) = \begin{cases} 100 \cdot \left(1 - \frac{W_{\text{nat}}(i, j)}{\text{maxWidth}}\right)^2 + 25 \cdot r^2 + \text{singleBarPenalty}, & j < M - 1 \\ 18 \cdot \max\left(0,\; 0.65 - \frac{W_{\text{nat}}(i, j)}{\text{maxWidth}}\right)^2 + 10 \cdot r^2, & j = M - 1 \text{ (末行宽容但避免孤儿小节)} \end{cases}$$
       其中若非孤篇小节而独占一行（$i = j$ 且 $M > 1$），附加 `singleBarPenalty = 12`。
     - 若未指定 `maxWidth`（仅由 `\break` 切分）：按 `\break` 直接切分系统，不做宽度挤压。
  5. **Ragged-Last-Line（末行参差/对齐判定）**：
     - 对所有非末行系统（`p < P - 1`），若设置了 `maxWidth`，则强制通过 `SPC-05` 弹簧拉伸至 `targetWidth = maxWidth`。
     - 对末行系统（`p = P - 1`），仅当其自然宽度满足 $W_{\text{nat}} \ge 0.65 \cdot \text{maxWidth}$ 时拉伸对齐至 `maxWidth`；否则保持自然宽度（Ragged Right，左对齐不强行拉稀）。
- **可测不变量**：
  - 均质 8 小节乐句在合理 `maxWidth` 下自动均分为 `4 + 4` 两个系统（不会退化为 `7 + 1`）。
  - 短小末行（如 `W_nat < 0.65 * maxWidth`）保持紧凑自然右边界，不被强行拉满全宽。
  - `\break` 强制把两段分割到相邻两个系统（`layout.systems.length >= 2`）。

---

## SYS-03：续行系统首部提示前导区（Courtesy Preamble）
- **置信度**：`[STANDARD]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 42, 79, 151
- **数学定义**：
  1. 任意非首行系统（`systemIndex > 0`）的首小节，无论其在单行原 IR 中 `showClef` / `showKey` 是否为 `false`，排版时**强制显示**当前激活谱号（`showClef = true`）与非零当前调号（`showKey = m.key.fifths !== 0`）。
  2. 续行首小节的拍号（`showTime`）仅在该小节本身发生显式变拍号或处于特殊指定时显示，通常保留原始 `m.showTime && !hideTimeSig`。
  3. 续行若为 `grandStaff`，同样保留左侧花括弧与 `staffStartX = 1.50 sp` 对齐。
- **可测不变量**：
  - G 大调跨行乐谱的第 2 个系统首部必包含 `clef` 字形与 `keyAccidental` 字形，且第 2 系统默认不重复绘制 `timeSig`。

---

## SYS-04：跨系统断行延音线（Tie）与圆滑线（Slur）拆分
- **置信度**：`[STANDARD]` / `[VERIFY-BOOK]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 67–68, 117–118
- **跨系统常数表（`CROSS_SYSTEM_CONSTANTS`）**：
  - `incomingEdgePad = 0.45 sp` `[VERIFY-BOOK]`：续行系统内传入半弧起点相对该谱表前导区（含谱号、调号、拍号及行首 `|:` 反复小节线）最右真实墨迹 `preambleInkRightByStaff[s]` 的最小安全净空。
  - `minIncomingTieSpan = 1.15 sp` `[VERIFY-BOOK]`：续行系统传入延音线最小水平弧跨；结合 `tieHorizontalGap = 0.25 sp`，`solveSystemMeasures` 在 DP 估算与最终排版中同时保证自 `preambleInkRightByStaff[s]` 至首音符符头左缘至少预留 `0.45 + 1.15 + 0.25 = 1.85 sp`。
  - `minIncomingSlurSpan = 1.10 sp` `[VERIFY-BOOK]`：仅存在续行传入圆滑线时，`solveSystemMeasures` 保证自 `preambleInkRightByStaff[s]` 至首音符符头中心至少预留 `0.45 + 1.10 = 1.55 sp`（若同时受 `maxWidth` 约束导致单小节超宽则标 `overflowed = true`）。
  - `outgoingBarlinePad = 0.20 sp` `[VERIFY-BOOK]`：行尾传出半弧终点相对行末小节线**最左真实墨迹** `closingBarlineLeftInkX`（由 `buildBarlineShapes` / `buildConnectedBarlineShapes` 的竖线与 `:|` 圆点共同取最小 X）的内缩间隙，杜绝传出弧穿过 `:|` 圆点。
- **数学定义**：
  1. **拆分前统一弧向（严禁分侧各自重算导致方向冲突）**：
     - **延音线方向（`computeTieGroupDirections(ties, columnsById)`）**：使用跨系统全局柱映射 `allColumnsById` 按 `(fromEventId, toEventId)` 分组并按 `diatonicPitch` 降序排列，返回以 `${fromEventId}->${toEventId}:${diatonicPitch}` 为键的极性表：
       - 若组内匹配数 `k > 1`（和弦多音延音）：最上方 `ceil(k / 2)` 条取 `+1`（朝上），其余 `floor(k / 2)` 条取 `-1`（朝下）；
       - 若 `k === 1`（单音延音）：优先遵从 `from.stemRole`（`'up' -> +1`，`'down' -> -1`）；否则若双端均带符干，同向符干取符干反侧、反向符干取 `+1`；否则取任一有干端点反侧；无符干全音符取 `leftHead.staffStep >= 0 ? 1 : -1`。
       - 该函数同时驱动**同系统内部**（`layoutTies`）与**跨系统**（`layoutCrossSystemTieHalf`）延音线。
     - **圆滑线方向（`computeSlurDirection(spannedCols)`）**：收集起止事件之间跨系统全部柱序列，严格按 `SLUR-02`（多声部 `stemRole` 优先，否则全朝上取 `-1`，其余取 `+1`）计算统一极性后传入各分段。
  2. 当一条延音线或圆滑线的起止事件横跨两个不同系统 `sysA < sysB` 时，拆分为多段 `bezierPath` 局部弧线（复用 `TIE-04` 零自交常法向双贝塞尔构造）：
     - **离开系统段（`sysA`）**：从起点锚点出发，延续至 `closingBarlineLeftInkX(sysA) - outgoingBarlinePad`（延音线与圆滑线终点均不超过该界限，确保不触碰 `|`、`||`、`|.`, `:|` 等末尾小节线或反复点墨迹）。
     - **进入系统段（`sysB`）**：从 `preambleInkRightByStaff[s](sysB) + incomingEdgePad` 起笔，弧接至终点目标音锚点（延音线同时执行 `TIE-03` 谱线中峰避让）。
     - **中间完整跨越系统段（`sysA < k < sysB`，适用于圆滑线）**：在中间系统 `k` 内绘制自 `preambleInkRightByStaff[s](k) + incomingEdgePad` 至 `closingBarlineLeftInkX(k) - outgoingBarlinePad` 的桥接圆滑线。
  3. 拆分后的各段共享统一的预计算极性（`+1` / `-1`），跨系统延音线仅在两端高亮标签一致时着色（与同系统 `TIE-01` 语义一致）。
- **可测不变量**：
  - 跨行延音线在 `LayoutTree` 中产出 2 条独立的 `bezierPath`（相邻系统 `sysA < sysB`）；跨行圆滑线至少产出 2 条独立的 `bezierPath`（跨越 3 个系统时产出 3 条，含中间桥接弧），各段极性与单系统未拆分时完全一致。
  - 任意续行系统传入延音线满足 `x0 >= preambleInkRight + 0.45 - 1e-6` 且 `x3 - x0 >= 1.15 - 1e-6`；传出段终点 `x3 <= closingBarlineLeftInkX - 0.20 + 1e-6`（不与 `:|` 圆点重叠）。
  - 2 音、3 音及部分连线和弦跨行拆分后严格满足 `ceil(k / 2)` 上凸、余下 `floor(k / 2)` 下凸。

---

## SYS-05：系统纵向堆叠间距与系统级包络元信息
- **置信度**：`[VERIFY-BOOK]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 488–490
- **数学定义**：
  1. 设第 `p` 个系统在其自身局部坐标系（最上谱表中心线 `y = 0`）的总纵包络为 `[sysMinY[p], sysMaxY[p]]`，最底一条谱表中心线相对系统顶谱线的偏移为 `bottomStaffLocalY[p] <= 0`。
  2. 垂直堆叠规则与有限数守卫：
     - `sysOffsetY[0] = 0`。
     - `systemGap` 经有限正数校验并夹紧至 `[1.0, 20.0] sp`（默认 `3.5 sp`，`NaN` / `Infinity` / `<= 0` 安全回退至 `3.5 sp`），且相邻系统最邻近谱表中心线距离不低于 `10.0 sp`：
       $$\text{sysOffsetY}[p] = \min\Big(\text{sysTopMinY}[p-1] - \text{systemGap} - \text{sysMaxY}[p],\;\; \text{prevBottomStaffAbsY} - 10.0\Big)$$
  3. `LayoutTree` 新增只读属性 `systems?: readonly SystemBounds[]`，记录每个系统的 `index`、`measureIndices`、`width`、全局 `minY` / `maxY` 及所有谱表中心绝对 Y 坐标 `staffCenterYs`。
- **可测不变量**：
  - 对任意 $p \ge 1$，满足 `systems[p].maxY <= systems[p - 1].minY - systemGap + 1e-6`，保证相邻两行乐谱的上方标签、高音加线与上一行的罗马数字基线永不重叠。
- **黄金测试乐句**：
  ```lilypond
  \clef treble \key g \major \time 4/4
  c'4 d' e' f' | g' a' b' c'' ~ | c'' b' a' g' | f'( e' d' c') |
  d'4 e' f' g' | a' b' c'' d'' | c'' b' a' g' | f' e' d' c' |.
  ```
