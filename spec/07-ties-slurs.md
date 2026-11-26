# 07. 延音线（Tie）与圆滑线（Slur）规范

本文档定义单声部及和弦内的延音线（`~`）与圆滑线（`(` `)`）的 DSL 语法、Music IR 跨小节变音延续语义，以及基于 Bravura 官方厚度参数的**变宽双三次贝塞尔闭合填充曲线**排版算法。

---

## 1. 延音线（Tie）语法、IR 语义与几何

### `TIE-01` 后置 `~` 语法与跨小节临时记号延续 `[STANDARD]`
- **出处**：LilyPond 风格后置记法、Gould *Behind Bars* p. 64–66, 80。
- **DSL 定义**：
  - 延音线记号 `~` 紧跟在 `NoteEvent` 或 `ChordEvent`（及其时值）之后（允许空白间隔），表示将当前事件中与**紧随其后的下一个音乐事件**同音高的音符连接起来（如 `c'4 ~ c'4`、`<c' e' g'>2 ~ <c' e' g'>4`）。
  - 语法约束：不可跟在休止符 `r` 之后；若紧随其后是休止符、非同音高音符或 EOF，发出语义告警 `IR_UNMATCHED_TIE` 并忽略该 `~`（和弦中则匹配两个和弦间 `(diatonicPitch, alter)` 相同的各音，若完全无交集则告警）。
- **IR 变音记号延续规则（与 `IR-04` 联动）**：
  - 当音符 `A`（在 `diatonicPitch` 上带有变音 `alter`）通过 `~` 跨越小节线连接到下一小节首音符 `B`（同 `diatonicPitch` 且同 `alter`）时：
    1. `B` 本身**不重复显示临时记号**（`displayedAccidental = null`，除非 `B` 显式附加了强制记号 `!` 或提示记号 `?`）；
    2. **本小节作用域继承**：如果在本小节中紧接着再次出现同一个音高的音符 `C`（即同小节内延音线结束后的后续音），在现代记谱惯例中为消除歧义，`barState` 在进入新小节时仍仅按调号复位，或仅跳过被延音线直接连接的 `B` 本身，若 `C` 的 `alter` 不同于调号，则 `C` 仍显示临时记号（或按 `Gould p. 80`：延音只豁免 `B` 本身，不自动延续给未连线的 `C`！本规范严格采用：**仅豁免直接被延音线连接的 `B`，不修改新小节的 `barState` 给后续独立音符 `C` 免除记号**）。
- **可测不变量（Invariants）**：
  - `cis'1 ~ cis'1`：第二小节 `cis'` 的 `displayedAccidental === null`。
  - `cis'1 ~ cis'2 cis'2`：第二小节第一个 `cis'2` 不出升号，第二个独立 `cis'2`（因该小节调号为 C 大调）显式重新标出升号。

### `TIE-02` 延音线弧向规则 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 64–67。
- **定义**：
  - **单音（带符干）**：弧向与符干朝向**相反**（朝上符干 -> 弧线朝下 `dir = -1`；朝下符干 -> 弧线朝上 `dir = +1`）。
  - **单全音符（无符干）**：`staffStep <= 0` 朝下（`dir = -1`），`staffStep > 0` 朝上（`dir = +1`）（与虚拟符干方向相反，与中线标准一致；若处于中线 `0`，取朝下或朝上？Gould p. 64：全音符在中线 `0` 及其以上弧朝上 `+1`，中线以下弧朝下 `-1`！故锁定：`staffStep >= 0 ? +1 : -1`）。
  - **和弦多条延音线**：将已匹配的各音按 `staffStep` 从高到低排序（设共 `k` 条，若 `k == 1` 按单音或位置决定；`k >= 2`）：
    - 最上方 `ceil(k / 2)` 条朝上（`dir = +1`），下方 `floor(k / 2)` 条朝下（`dir = -1`）（若 `k` 为奇数且中间音位于中线附近，归入下方或按中线分割：精确做法是索引 `< Math.ceil(k / 2)` 朝上，其余朝下，使和弦外包弧线上下对称张开）。

### `TIE-03` 延音线端点定位与谱线避让 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 65–67。
- **定义**：
  - 设左端符头外接右缘为 `leftHead.bbox.maxX`（若左音带附点，需跳过最右附点：`startAnchorX = max(leftHead.maxX, lastDot.maxX)`），右端符头左缘为 `rightHead.bbox.minX`（若右音带临时记号，应以右音临时记号左缘为界还是跨越？常规延音线终点停在符头上方/下方，不撞临时记号即可；对紧邻小节线或极短跨度需保证水平跨度 `spanX >= 0.8 sp`）。
  - **水平端点**：
    - `x0 = startAnchorX + tieHorizontalGap`（`tieHorizontalGap = 0.25 sp` `[VERIFY-BOOK]`）；
    - `x3 = rightHead.bbox.minX - tieHorizontalGap`；
    - 若 `x3 - x0 < 0.6 sp`（极端紧邻时退让），缩减间隙使 `x0` 移至左符头中心偏右、`x3` 移至右符头中心偏左，保证 `x3 > x0 + 0.4 sp`。
  - **垂直端点与弧高**：
    - `y0 = y3 = noteY + dir * 0.35 sp` `[VERIFY-BOOK]`（贴近符头外弧但不遮挡符头）。
    - **默认弧高 `archHeight`**：`clamp(0.45 + 0.08 * (x3 - x0), 0.55, 1.35) sp` `[VERIFY-BOOK]`。
    - **谱线中峰避让**：若弧峰 `yPeak = y0 + dir * archHeight` 落于某条谱线 `[L - 0.12, L + 0.12]`（`L ∈ {-2, -1, 0, 1, 2}`）内，将弧高向外微调 `+0.22 sp`（向谱线外侧跨过谱线，进入线间清晰呈现）。

---

## 2. 变宽双三次贝塞尔闭合曲线算法（Tie & Slur 通用）

### `TIE-04` 变宽双贝塞尔闭合轮廓构建（零自交数学保证）`[VERIFIED-SMUFL]`
- **出处**：`spec/smufl-mvp-metrics.json`（Bravura 1.482 官方真值：`tieEndpointThickness = 0.10`, `tieMidpointThickness = 0.22`, `slurEndpointThickness = 0.10`, `slurMidpointThickness = 0.22`）。
- **LayoutTree 新增形状接口**：

```ts
export interface BezierCurveShape {
  readonly kind: 'bezierPath';
  readonly role: 'tie' | 'slur';
  // 外弧三次贝塞尔 (P0_out -> P3_out) 与 内弧三次贝塞尔 (P3_in -> P0_in) 围成闭合填充区域
  readonly outer: readonly [Point, Point, Point, Point];
  readonly inner: readonly [Point, Point, Point, Point];
}
```

- **精确法向偏置公式（保证零自交、零尖刺）**：
  - 设基准三次贝塞尔曲线 `B(t)`（`t ∈ [0, 1]`）的控制点为 `P0, P1, P2, P3`。
  - 取弦方向向量 `V = P3 - P0`，长度 `L = hypot(V.x, V.y)`（退化保护：若 `L < 1e-4` 不绘制）。
  - 定义**统一常值单位法向量 `N`**，指向弧线外凸一侧（`dir = +1` 朝上、`dir = -1` 朝下）：
    - 弦向量左法线 `(-V.y / L, V.x / L)`（当 `V.x > 0` 时其 `y` 分量 `> 0`，即朝上！）；故直接取 `N = dir * (-V.y / L, V.x / L)`。
  - 设端点厚度 `e = 0.10 sp`，中点厚度 `m = 0.22 sp`。由三次贝塞尔在 `t = 0.5` 处的 Bernstein 基权重 `(1/8, 3/8, 3/8, 1/8)` 可解出内部控制点偏移总厚 `c`：
    $$0.25 \cdot e + 0.75 \cdot c = m \implies c = \frac{m - 0.25 e}{0.75} = \frac{0.22 - 0.025}{0.75} = 0.26\text{ sp}$$
  - 构造外弧与内弧控制点（沿**同一常值单位法向量 `N`** 双向对称偏移）：
    - `P0_out = P0 + (e / 2) * N`，`P3_out = P3 + (e / 2) * N`
    - `P1_out = P1 + (c / 2) * N`，`P2_out = P2 + (c / 2) * N`
    - `P0_in  = P0 - (e / 2) * N`，`P3_in  = P3 - (e / 2) * N`
    - `P1_in  = P1 - (c / 2) * N`，`P2_in  = P2 - (c / 2) * N`
  - **数学不变量证明**：由于四点均沿同一常值法向量 `N` 偏移，对于任意 `t ∈ [0, 1]`，外弧与内弧在 `N` 方向上的差值恒为 `((1-t)^3 + t^3) * e + 3t(1-t)((1-t) + t) * c > 0`：
    - `t = 0` 与 `t = 1` 处精确等于 `e = 0.10 sp`；
    - `t = 0.5` 处精确等于 `0.25 * 0.10 + 0.75 * 0.26 = 0.22 sp`；
    - 在短跨度或高曲率下**绝对不会出现传统切线法向偏置导致的自交打结（looping）**！
  - SVG Emitter 输出为单条闭合 `<path d="M P0_out C P1_out P2_out P3_out L P3_in C P2_in P1_in P0_in Z" />`（实心填充 `fill`，无需 `stroke`）。

---

## 3. 圆滑线（Slur）语法、弧向与防碰撞算法

### `SLUR-01` 后置 `(` `)` 语法与作用域 `[STANDARD]`
- **出处**：LilyPond 风格后缀附着语法。
- **定义**：
  - `(` 紧跟在圆滑线**起始音符/和弦之后**（允许置于 `~` 之后或直接跟在音高/时值后），`)` 紧跟在**终止音符/和弦之后**。
  - 约束与诊断：禁止附着于休止符 `r`；MVP 阶段支持单层圆滑线，若在未闭合 `(` 内再出现 `(` 则发出警告 `IR_NESTED_SLUR` 并忽略内层；未闭合 `(` 在 EOF 告警并自动闭合至最后一个有效音符；孤立 `)` 报错忽略；起止指向同一个事件（单音圆滑线）告警忽略。

### `SLUR-02` 圆滑线弧向判定 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 110–113。
- **定义**：收集圆滑线跨度内（含首尾）所有**非休止符事件**的最终确定符干朝向（`up` / `down`，全音符暂按单音方向基准判定）：
  - 若全部为 `up` -> 圆滑线在符头侧（**朝下 `dir = -1`**）；
  - 若全部为 `down` -> 圆滑线在符头侧（**朝上 `dir = +1`**）；
  - 若混有 `up` 与 `down`（或混合休止符导致穿过中线）-> **一律朝上（`dir = +1`）**。

### `SLUR-03` 圆滑线端点锚定与采样点碰撞抬升 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 112–118。
- **定义**：
  - **端点锚定（Endpoint Attachment）**：
    - 当端点音符的**符干方向与弧向相同**（即跨越符干侧，如混合朝向中某端点 `stemDir == 'up'` 而 `slurDir == +1`）：锚点置于该柱**符干末端外侧** `(stemX, stemEndY + dir * 0.45 sp)` `[VERIFY-BOOK]`；
    - 当端点音符在**符头侧**（`stemDir !== slurDir` 或无符干）：锚点置于该柱最外侧符头水平中心 `(headCenterX, outerHeadY + dir * 0.70 sp)` `[VERIFY-BOOK]`。
  - **初始对称控制点**：设弦向量 `dx = x3 - x0`（要求 `dx > 0`），`dy = y3 - y0`，弧线基准长度 `span = hypot(dx, dy)`。
    - 基础拱高 `h0 = clamp(0.65 + 0.14 * span, 0.85, 2.8) sp` `[VERIFY-BOOK]`。
    - 内控制点按弦的 `1/4` 与 `3/4` 处垂直抬高：
      - `P1 = lerp(P0, P3, 0.25) + dir * h0 * unitNormal`（即沿 chord 垂直上凸向量）
      - `P2 = lerp(P0, P3, 0.75) + dir * h0 * unitNormal`
  - **障碍物包络检测与迭代抬升**：
    - 收集圆滑线跨度 `(x0, x3)` 区间内所有中间音符柱（以及首尾两端内部）的障碍包围盒：**符头 BBox、符干线段、符杠多边形包围盒、加线、连音符括号与数字**。
    - 在 `t ∈ { 0.1, 0.2, ..., 0.9 }` 上采样基准贝塞尔曲线 `B(t)`（及外凸/内侧裕量 `slurClearance = 0.28 sp` `[VERIFY-BOOK]`）：
      - 若任一采样点 `(bx, by)` 落入障碍物横向 `[obs.minX, obs.maxX]` 内，且当 `dir = +1` 时 `by < obs.maxY + slurClearance`（或 `dir = -1` 时 `by > obs.minY - slurClearance`），计算所需最小垂直抬升量 `deficit`。
    - 进行最多 `maxIter = 8` 次迭代：每次将控制点 `P1, P2` 沿 `dir` 抬升 `deficit * 1.35`，并将较高/低侧端点适当外移 `0.35 * deficit`（若两端都陷入深包络，则端点同步外抬以防曲率过尖产生怪异“蘑菇头”），直至全部 9 个采样点均满足 `deficit <= 0` 或达到 `maxIter`。

### 可测不变量（Invariants）与黄金测试乐句
- **不变量**：
  1. 任意 `BezierCurveShape` 在 `t = 0` 与 `t = 1` 处的上下弧欧氏距离严格等于 `0.10 sp ± 1e-4`；在 `t = 0.5` 处严格等于 `0.22 sp ± 1e-4`。
  2. `cis'1 ~ cis'1` 第二小节 `cis'` 无升号；`cis'1 ~ cis'2 cis'2` 第二小节第 2 个 `cis'2` 有升号。
  3. 对跨大跳中间音高（如 `c'4( c''4 e'4)`）的圆滑线，采样点 `t = 0.1..0.9` 在 `x ∈ [obs.minX, obs.maxX]` 内与中间 `c''4` 符干顶端的净空 `>= 0.28 sp`。

```lilypond
% 黄金测试乐句
\clef treble \time 4/4
cis'1 ~ | cis'2 cis'2 | c'4( e'8 g'8 c''4 e'4) | <c' e' g'>2 ~ <c' e' g'>4 r4 |.
```
