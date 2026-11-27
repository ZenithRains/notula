# 07. 延音线（Tie）与圆滑线（Slur）规范

本文档定义单声部及和弦内的延音线（`~`）与圆滑线（`(` `)`）的 DSL 语法、Music IR 跨小节变音延续语义，以及基于 Bravura 官方厚度参数的**变宽双三次贝塞尔闭合填充曲线**排版算法。

---

## 1. 延音线（Tie）语法、IR 语义与几何

### `TIE-01` 后置 `~` 语法与跨小节临时记号延续 `[STANDARD]`
- **出处**：LilyPond 风格后置记法、Gould *Behind Bars* p. 64–66, 80。
- **DSL 定义**：
  - 延音线记号 `~` 紧跟在 `NoteEvent` 或 `ChordEvent`（及其时值）之后（允许空白间隔），表示将当前事件中与**紧随其后的下一个音乐事件**同音高的音符连接起来（如 `c'4 ~ c'4`、`<c' e' g'>2 ~ <c' e' g'>4`）。
  - 语法约束：不可跟在休止符 `r` 之后；若紧随其后是休止符、非同音高音符或 EOF，发出语义告警 `IR_UNMATCHED_TIE` 并忽略该 `~`（和弦中则匹配两个和弦间 `(diatonicPitch, alter)` 相同的各音，若完全无交集则告警）。
- **IR 变音记号延续与确定性结算顺序（与 `IR-04`、`IR-05`、`GRC-01`、`ACC-05` 联动）**：
  - 对每个主音/和弦事件按以下**固定四步顺序**结算：
    1. 确定宿主事件所属小节，若存在 `pendingAutoClose` 则先消费并复位新小节 `barState`；
    2. 按谱面顺序结算紧邻该宿主的 `gracePrefix` 倚音临时记号（写入当前小节 `barState`）；
    3. 按已展开的 `(diatonicPitch, alter)` 匹配来自前一主音/和弦的 `pendingTie`（即使中间隔有小节线或 `\grace { ... }`，如 `c'4 ~ \grace { d'8 } c'4` 仍保留延音）；
    4. 逐音决定宿主显示记号与 `barState` 写回：
       - 若音符带有 `!` 或 `?`：强制显示记号并**写回** `barState`；
       - 否则若该音符被跨小节延音线连接（匹配且同变音）：**豁免显示（`displayedAccidental = null`），且跳过本次 `barState` 写回**（故后续同小节独立音符 `C` 若不同于调号仍需显式标出记号）；
       - 否则按 `IR-04` 标准规则查表并写回 `barState`。
- **可测不变量（Invariants）**：
  - `cis'1 ~ cis'1`：第二小节 `cis'` 的 `displayedAccidental === null`。
  - `cis'1 ~ cis'2 cis'2`（无论中间有无显式 `|`）：三个音的显示记号依次为 `[+1, null, +1]`，且仅结算一次小节。
  - `c'4 ~ \grace { d'8 } c'4`：延音线保留，第二个主音 `c'4` 起拍时间为 `1/4`。

### `TIE-02` 延音线弧向规则 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 64–67。
- **定义**：
  - **单音（带符干）**：弧向与符干朝向**相反**（朝上符干 -> 弧线朝下 `dir = -1`；朝下符干 -> 弧线朝上 `dir = +1`）。
  - **单全音符（无符干）**：`staffStep >= 0`（中线及以上）弧朝上（`dir = +1`），`staffStep < 0`（中线以下）弧朝下（`dir = -1`）。
  - **和弦多条延音线**：将已匹配的各音按 `staffStep` 从高到低排序（设共 `k` 条，若 `k == 1` 按单音或位置决定；`k >= 2`）：
    - 最上方 `ceil(k / 2)` 条朝上（`dir = +1`），下方 `floor(k / 2)` 条朝下（`dir = -1`）。

### `TIE-03` 延音线端点定位与谱线避让 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 65–67。
- **定义**：
  - 设左端符头外接右缘为 `leftHead.bbox.maxX`（若左音带附点，需跳过最右附点：`startAnchorX = max(leftHead.maxX, lastDot.maxX)`），右端符头左缘为 `rightHead.bbox.minX`。
  - **水平端点与短跨度保护**：
    - `x0 = startAnchorX + tieHorizontalGap`（`tieHorizontalGap = 0.25 sp` `[VERIFY-BOOK]`）；
    - `x3 = rightHead.bbox.minX - tieHorizontalGap`；
    - 若 `x3 - x0 < 0.4 sp`（极端紧邻时退让），将 `x0` 向左移入左符头中心偏右、`x3` 向右移入右符头中心偏左，保证 `x3 - x0 >= 0.4 sp`。
  - **垂直端点与实际中点拱高**：
    - `y0 = y3 = noteY + dir * 0.35 sp` `[VERIFY-BOOK]`。
    - **实际中点拱高 `archHeight`**：`clamp(0.45 + 0.08 * (x3 - x0), 0.55, 1.35) sp` `[VERIFY-BOOK]`。
    - **三次贝塞尔控制点抬升换算**：因为水平对称三次贝塞尔中点高度 `B(0.5) = 0.75 * controlLift`，故控制点 `P1, P2`（位于 `1/4` 与 `3/4` 处）垂直偏移必须设为 `(4 / 3) * archHeight`！
    - **谱线中峰避让**：按实际中点轮廓 `yPeak = y0 + dir * archHeight` 检查是否落于某条谱线 `[L - 0.12, L + 0.12]`（`L ∈ {-2, -1, 0, 1, 2}`）内；若落入，将 `archHeight` 向外微调 `+0.22 sp` 并重新计算控制点。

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

- **精确法向偏置公式（附严格零自交前置条件）**：
  - 设基准三次贝塞尔曲线 `B(t)`（`t ∈ [0, 1]`）的控制点为 `P0, P1, P2, P3`。
  - 取弦方向向量 `V = P3 - P0`，长度 `L = hypot(V.x, V.y)`，单位弦向向量 `T = V / L`。
  - **零自交前置条件（必须同时满足）**：
    1. 正弦长且水平净跨有效：`L > 1e-4` 且 `P3.x - P0.x > 0.2 sp`；
    2. **弦投影单调有序**：四点在弦方向 `T` 上的投影 `s_i = dot(P_i - P0, T)` 必须满足 `0 = s_0 <= s_1 <= s_2 <= s_3 = L`（由此保证内外两条曲线沿弦向投影严格递增且不相交）。
  - 定义**统一常值单位法向量 `N`**，指向弧线外凸一侧（`dir = +1` 朝上、`dir = -1` 朝下）：`N = dir * (-V.y / L, V.x / L)`。
  - 设端点厚度 `e = 0.10 sp`，中点厚度 `m = 0.22 sp`。解得内部控制点偏置总厚 `c = (m - 0.25 * e) / 0.75 = 0.26 sp`。
  - 构造外弧与内弧控制点（沿**同一常值单位法向量 `N`** 双向对称偏移 `±e/2` 与 `±c/2`）。
  - SVG Emitter 输出为单条闭合 `<path d="M P0_out C P1_out P2_out P3_out L P3_in C P2_in P1_in P0_in Z" />`。

### `TIE-05` 和弦内部单音延音（Per-Pitch Partial Chord Ties）与二度错位/内外弧向规则 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 64–67（Single tie in a chord & seconds cluster tie clearance）；`TIE-01`–`TIE-03`、`AUD-01`。
- **DSL 与 IR 选择性匹配语义（`[STANDARD]`）**：
  - 和弦记号 `<...>` 内的单音允许在 `!`/`?` 后以任意顺序附着 `@highlight` 与局部延音后缀 `~`（如 `<c'~ e' g'>2 <c' f' a'>2`、`<c'~@hl e' g'>2`、`<c'@hl~ e' g'>2`），写入 `AstPitch.tie = true`。
  - 当 `stmt.kind === 'chord' && !stmt.tie` 且部分音高携带 `AstPitch.tie` 时，`analyze.ts` 生成 `explicitPerPitch = true` 的 `pendingTie`（仅包含带 `~` 的音高）；结算下一主音/和弦时，仅与 `pendingTie.pitches` 同 `(diatonicPitch, alter)` 的音生成 `TieLinkIR` 并获得 `tieKind`（`'sameBar' | 'crossBar'`）。
  - 若 `explicitPerPitch === true` 且 `matchedTargets < pendingTie.pitches.length`（例如 `<c'~ e'~ g'>2 <c' f' a'>2` 中 `e'` 未命中），已匹配音保留延音同时发出 `IR_UNMATCHED_TIE` 告警；若和弦同时带有和弦级后缀 `~`（`stmt.tie === true`），整和弦匹配语义优先（`explicitPerPitch = false`）。
- **和弦单音延音弧向规则（`computeTieGroupDirections`，`[VERIFY-BOOK]`）**：
  - 当两柱间存在多条延音线（`k >= 2`）时沿用 `TIE-02`（上方 `ceil(k / 2)` 条朝上、下方 `floor(k / 2)` 条朝下）。
  - 当两柱间仅有 `k === 1` 条延音线且起始列为多音和弦（`fromCol.heads.length >= 2`）时：
    - 若存在复调 `stemRole === 'up' | 'down'`，优先保持 `POLY-02` 极性（`+1` / `-1`）；
    - 否则记 `hc = fromCol.heads.length`（按 `diatonicPitch` 从低到高排名 `fromRank ∈ [0, hc - 1]`）：
      - 最高音（`fromRank === hc - 1`）弧朝上（`dir = +1`）；
      - 最低音（`fromRank === 0`）弧朝下（`dir = -1`）；
      - 内声部中间音（`0 < fromRank < hc - 1`）按上下半区规则 `dir = fromRank >= hc / 2 ? +1 : -1`。
  - 单音符（`heads.length === 1`）保留 `TIE-02` 原符干反向及全音符中线规则不变。
- **二度簇错位与括弧音符外缘清障（`resolveTieHeadEdgeX`，`[VERIFY-BOOK]`）**：
  - 为避免局部延音线穿过同和弦二度错位邻音符头（`CHORD-01`）或括弧音符装饰字形（`PAR-01`），`layoutTies` 与跨系统半弧 `layoutCrossSystemTieHalf` 共用 `resolveTieHeadEdgeX(entry, head, side)`：
    - `side === 'left'`：从 `entry.x + head.glyph.bbox.maxX` 起，扫掠同柱所有 `Math.abs(h.staffStep - head.staffStep) <= 1` 的邻音符头及对应 `h.parentheses`（若有）外侧右缘 `max(..., entry.x + h.glyph.bbox.maxX, entry.x + parenRight.bbox.maxX)`，并越过同高度行附点（`Math.abs(d.y - head.y) <= 0.6`）取 `max(..., entry.x + d.bbox.maxX)`；
    - `side === 'right'`：从 `entry.x + head.glyph.bbox.minX` 起，扫掠同柱所有 `Math.abs(h.staffStep - head.staffStep) <= 1` 的邻音符头及对应 `h.parentheses`（若有）外侧左缘 `min(..., entry.x + h.glyph.bbox.minX, entry.x + parenLeft.bbox.minX)`。
  - **受装饰延音端点的间距预留（`PAR-01`）**：当延音线起止端点带有 `parentheses`（含跨系统拆分半弧与短跨度相邻延音）时，同步在水平间距求解中为其预留净空，避免短延音线穿过 `noteheadParenthesisLeft` / `noteheadParenthesisRight`。
- **试听分离（`AUD-01`）**：
  - `buildPlaybackTimeline` 仅合并存在 `TieLinkIR` 的音高时值，同和弦其余未延音音高各自独立起音且 `visualSpans` 保持原各拍事件高亮区间不变。
- **可测不变量（Invariants）**：
  - `<c'~ e' g'>2 <c' f' a'>2 |.`：`0` 诊断、仅 1 条 `TieLinkIR`（`c'`）、`dir = -1`、音频输出 `5` 个事件（`c'` 持续 `2.0 s`）。
  - `<c' d'~ f'>2 <c' d' g'>2 |.`：`x0 >= displacedNeighborHeadMaxX + 0.25 - 1e-3`。
  - 跨系统断行 `<c' e' g'~>2 | <d' f' g'>2`：传出与传入半弧均朝上（`outer[1].y > outer[0].y`）。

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
  - **障碍物包络检测与重建式迭代抬升（防漏检与保投影有序）**：
    - 收集当前控制多边形完整 X 跨度 `[min(P0.x..P3.x), max(P0.x..P3.x)]` 内的所有障碍包围盒：**符头 BBox、符干线段、符杠多边形包围盒、加线、连音符括号与数字**（**显式豁免**起止两端的锚定附着对象本身，防止首尾附着触发假碰撞）。
    - **高密度包络采样**：取 `steps = max(24, ceil(span * 8))` 均匀采样 `t ∈ (0, 1)`，同时计入曲线半厚度 `0.11 sp` 与 `slurClearance = 0.28 sp` `[VERIFY-BOOK]`：检查 `(bx, by ∓ 0.11)` 是否侵入障碍物。
    - 若存在障碍碰撞，计算所需垂直抬升量 `deficit`：在最多 `maxIter = 8` 次迭代中，更新抬升后的端点/拱高 `h' = h + deficit * 1.35`，**并按最新弦向量 `(P3' - P0')` 重新按 `0.25 / 0.75 + h' * N'` 重建 `P1', P2'`**（绝对不单独垂向拉扯旧 `P1, P2`，从而在陡弦抬升后依然严格满足 `TIE-04` 弦投影单调有序条件！）。
    - 若达到 `maxIter = 8` 仍有轻微碰撞，保留最后一次安全外移轮廓作为有界回退（保证永不死循环）。

### `SLUR-05` 跨系统多障碍避让与复调声部隔离方向判定 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 113–118；`SYS-04`、`POLY-02`。
- **定义**：
  1. **全列非豁免障碍物完备收集（`collectColumnSlurObstacles`）**：
     - 除符头、加线、未成杠符干与倚音外，同步收集同列 `head.parentheses`（`PAR-01` `noteheadParenthesis` 包围盒）、`accidentals`、`dots`、`unBeamedFlag`、`restGlyph` 与 `breathGlyph` 的实际 `bbox`（全部附带宿主 `eventId`）；短倚音自动圆滑线（`GRC-04`）同样将 `noteheadParenthesis` 包围盒纳入中间障碍清障；
     - 所有 `beamedStems` 线段障碍亦附带 `eventId: s.sourceId`，且仅当 `exemptId && s.sourceId === exemptId` 时豁免，确保复调对位声部的符干、括弧音符、变音记号、附点、符尾、休止符与呼吸记号在弧线扫掠路径内永不被误豁免。
  2. **声部过滤混合朝向方向判定（`computeSlurDirection` & `layoutSlurs`）**：
     - 当圆滑线起止柱带有 `event.voiceId` 或复调 `stemRole`（`'up' | 'down'`）时，在计算 `forcedRole` 与 `noteDirs` 前严格过滤跨度柱列，仅保留与起/止端同声部（`col.event.voiceId === anchorVoiceId`）的柱序列；
     - 跨系统断行时 `systems.ts` 同样先按 `f.col.event.voiceId` 过滤 `spannedCols` 再调用 `computeSlurDirection`，保证交错拍位的 `v1`（`stemRole: 'up'` -> `dir = +1`）与 `v2`（`stemRole: 'down'` -> `dir = -1`）绝不因夹杂对位声部柱而发生弧向反转。
  3. **跨系统半弧符杠与连音包络清障（`layoutCrossSystemSlurHalf`）**：
     - `layoutCrossSystemSlurHalf` 接收尾随参数 `beams: readonly PolygonShape[] = []` 与 `tupletBoxes: readonly BBox[] = []`（由 `systems.ts` 传入当前系统的 `beamPolygons` 与 `tupletRes.boxes`），在开端边缘抬升（`nearLeftOpen` / `nearRightOpen`）及 `liftSlurCurveOverObstacles` 迭代之前将全部符杠多边形包围盒与连音符括弧/数字包围盒注入 `obsList`，确保跨行传出/传入/桥接半弧彻底避开连音数字、括弧与斜向符杠。
- **可测不变量（Invariants）**：
  - 跨系统断行的连音符圆滑线（如 `\tuplet 3/2 { g'4( a' b' } | \tuplet 3/2 { c''4 b' a' } g'2)`）在断行两侧与全部连音括弧、连音数字及符杠多边形保持零交叉净空。
  - 交错拍位的双声部跨小节/跨系统圆滑线（`<< { c''4 d'' e''4( g'' | a''4) b'' c'''2 } \\ { e'2 g'4( c'' | d'4) e' f'2 } >>`）严格维持 `v1` 朝上（`dir = +1`）、`v2` 朝下（`dir = -1`），且弧线避开对位声部的符干、变音记号、休止符与符杠。

### 可测不变量（Invariants）与黄金测试乐句
- **不变量**：
  1. 任意 `BezierCurveShape` 在 `t = 0` 与 `t = 1` 处的上下弧欧氏距离严格等于 `0.10 sp ± 1e-4`；在 `t = 0.5` 处严格等于 `0.22 sp ± 1e-4`。
  2. `cis'1 ~ cis'1` 第二小节 `cis'` 无升号；`cis'1 ~ cis'2 cis'2` 第二小节第 2 个 `cis'2` 有升号。
  3. 对跨大跳中间音高（如 `c'4( c''4 e'4)`）的圆滑线，采样点 `t = 0.1..0.9` 在 `x ∈ [obs.minX, obs.maxX]` 内与中间 `c''4` 符干顶端的净空 `>= 0.28 sp`。

```lilypond
% 黄金测试乐句
\clef treble \time 4/4
cis'1 ~ | cis'2 cis'2 | c'4( e'8 g'8 c''4 e'4) | <c' e' g'>2 ~ <c' e' g'>4 r4 |
<c'~ e' g'>2 <c' f' a'>2 | <c' d'~ f'>2 <c' d' g'>2 |.
```
