# 05. 自动符杠分组、斜率与防碰撞规范

本文档定义按拍号自动分组符杠（Beaming）、断杠规则（Beamlets）以及基于弹性几何与 **Sit / Straddle / Hang 贴线量化** 的印刷级符杠排版算法。

---

## 1. 语义分组规则（Beam Grouping）

### `BEAM-01` 拍号默认自动符杠分组（Auto-Beaming）`[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 153–157、Gardner Read *Music Notation* p. 80–84。
- **定义**：
  - 仅对可成杠时值（`duration >= 8`，即 `8, 16, 32`）生效；遇到**休止符（`r`）**、**全/二分/四分音符**或**小节线**时自动打断当前组。
  - 若存在显式手动符杠 `[ ... ]`（`DSL-03`），手动组覆盖范围内的自动分组规则。
  - **单拍子（Simple Meters）**：
    - `2/4`、`3/4`：按**每 1 个四分音符拍（`1/4`）**为一组（最多可合并同拍内全为 8 分音符或混合细音符）。
    - `2/2`（含 `\time C|`）：按**每 1 个二分音符拍（`1/2`）**为一组。
    - `4/4`（含 `\time C`）：基础按**每 1 个四分音符拍（`1/4`）**为一组；**4 八分音符特例**：第 1–2 拍若**全部**由 4 个连续八分音符（`1/8`）构成（不含 16/32 分），合并为 1 组（半小节 `1/2`）；第 3–4 拍同理。**绝不跨越第 2–3 拍中线**（`barPos = 1/2`） `[VERIFY-BOOK]`！
  - **弱起小节末尾对齐自动符杠（End-Aligned Pickup Beaming）** `[STANDARD]`：
    - 当第 0 小节存在 `\partial`（`partialCapacity < measureTime.measureCapacity`）时，保留 `MeasureIR` 中事件的 0 起点 `ev.beatStart`，在 `computeMeasureBeams` 内部仅对非华彩音符的拍位查询与 `4/4` 半小节跨界判断施加偏移 `beatOffset = measureTime.measureCapacity - partialCapacity`。
    - 例：`\time 4/4 \partial 4. d'8 e'8 f'8 |`（`beatOffset = 5/8`）中三音分别落于第 3 拍（`5/8`）与第 4 拍（`3/4, 7/8`），自动成组为独立 `d'8` + `[e'8 f'8]`。
  - **复拍子（Compound Meters）**：
    - `6/8`、`9/8`、`12/8`：按**每 1 个附点四分音符拍（`3/8`）**为一组。
    - `3/8`：若全小节连续可成杠音符，合并为 1 组（`3/8`）。
  - **单音退化**：组内仅剩 1 个音符时不成符杠，退化为带独立符尾（Flag）的音符。

### `BEAM-02` 次级符杠断裂与断杠（Secondary Beams & Beamlets）`[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 155–159。
- **定义**：
  - 设音符的符杠层数 `beamCount(dur)`：`8 -> 1`, `16 -> 2`, `32 -> 3`，`64 -> 4`，`128 -> 5`。
  - **主符杠（第 1 层）**贯穿整组首音至末音。
  - **次级符杠（第 `k >= 2` 层）**：
    - 仅在相邻两音符均满足 `beamCount >= k` **且**不跨越主拍点（sub-beat boundary，如在 `4/4` 合并 4 个八分音符的大组中遇到 16 分音符时，次级符杠在拍边界处断开）时连通。
    - 若某音符的 `beamCount >= k`，但其左右两侧相邻音符（或越过拍界）均不与它连通，则生成短断杠（Stub/Beamlet）：理想长度为 `beamletLength = 1.1 sp`，且不得超过对应相邻柱间距的 `45%`（即 `min(1.1, 0.45 * availableGap)`，避免相邻柱极窄时断杠撞到邻干）。
  - **断杠朝向原则**：
    - 首音：指向**右侧**（组内）；
    - 末音：指向**左侧**（组内）；
    - 组内中间音：
      1. 优先指向与本音构成同一节奏节拍单元（同一主拍内）且非断点边界一侧；
      2. 若两侧均合法（如均匀拍子内部切分），固定指向**左侧**（传统上向右连向下一拍较易误读为延后，向左更明确归属）；
      3. 若左侧位于次拍界外且右侧不可用（退化情况），向可用一侧延伸；若两侧间距均不足以容纳最小 `0.4 sp` 断杠，裁剪至安全长度。

- **黄金测试乐句**：`c'64[ d' e'128 f']` 包含四道全长符杠，第五道只连接末两音。

---

## 2. 符杠几何排版（Beam Geometry & Optical Engraving）

### `BEAM-03` 符杠组符干朝向 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 22。
- **定义**：收集组内所有音符的所有符头 `staffStep`：
  - 若 `|sMax| > |sMin|` -> 整组**朝下（`down`）**；
  - 若 `|sMin| > |sMax|` -> 整组**朝上（`up`）**；
  - 若距离相等 -> 比较组内全部音符 `staffStep` 均值 `meanStep`（`> 0` 朝下，`< 0` 朝上，`== 0` 默认朝下）。

### `BEAM-04` 凹凸音型强制水平与斜率上限（Concave/Convex & Slope Cap）`[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Ted Ross *The Art of Music Engraving* p. 95–102、Gould *Behind Bars* p. 26–29。
- **定义**：
  - **退化前防御（Precondition Guard）**：若组内柱数 `n < 2`、任意柱 X 坐标非有限数值、X 非严格递增或 `xSpan = x_{n-1} - x_0 <= 0.001 sp`，**在任何除法之前直接退出成杠流程**，退化为独立带符尾音符。
  - 设组内各柱极端音高：朝上时取各柱最高音 `y_i`（起点取各柱最低音）；朝下时取各柱最低音 `y_i`（起点取各柱最高音），水平坐标为对应符干中心 `x_i`。
  1. **端点相等或凹凸包络强制水平规则**：
     - 若 `y_0 == y_{n-1}`，强制水平（目标垂直落差 `targetDeltaY = 0`）；
     - 若 `n >= 3` 且任意中间音符严格越出两端范围（朝上时 `y_i > max(y_0, y_{n-1})`，朝下时 `y_i < min(y_0, y_{n-1})`），强制水平 `targetDeltaY = 0`。
  2. **有限斜率候选生成与上限夹紧**：
     - 设原始首尾差 `dy = y_{n-1} - y_0`（方向为 `sign(dy) ∈ {-1, 0, +1}`），`maxSlope = 0.40` `[VERIFY-BOOK]`，理论最大合法垂直落差 `maxDeltaY = min(1.5, maxSlope * xSpan, |dy|)`；对于 2 音符二度级进组（`n == 2 && |dy| <= 0.51 sp`），进一步收紧 `maxDeltaY = min(maxDeltaY, 0.37 sp)`，使其在谱表内保持水平或温和的 Sit-to-Hang（`±0.37 sp`）而不跨线产生楔形。
     - 若未强制水平：以压缩落差 `desiredDeltaY = clamp(dy * 0.65, -maxDeltaY, +maxDeltaY)` 为参考，生成有限候选垂直落差集合 `ΔY ∈ { 0, ±0.37, ±0.5, ±1.0, ±1.5 }`（仅保留与 `dy` 同号且 `|ΔY| <= maxDeltaY` 者，并包含接近 `desiredDeltaY` 者）。

### `BEAM-05` & `BEAM-06` 有限可行解集协同求解（消楔形 + 最小符干保护 + 斜杠内裁）`[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：Ted Ross *The Art of Music Engraving* p. 97–110 + `Bravura.json` (`beamThickness = 0.5`, `beamSpacing = 0.25`, `staffLineThickness = 0.13`) + Gould *Behind Bars* p. 25。
- **背景**：若先贴线量化再单独抬升最小符干，抬升后可能把原本无楔形的符杠重新推入某条谱线产生窄三角白缝（wedges）。因此本规范规定**先定下界、再在有限合法集中联合枚举**。
- **定义**：
  1. **有向符干总长下界（`minStemSpan`）**：
     - 设组内最大杠层数为 `maxBeams ∈ {1, 2, 3}`，多杠层步距 `beamStride = beamThickness + beamSpacing = 0.75 sp`（第 `k` 层偏移为 `k * 0.75 sp`）。
     - 最小总干长下界（由外层主杠外缘 `beamOuterY(x_i)` 至该柱**最靠近符杠一侧符头的中心 Y** 计，朝上为 `headTopY_i`，朝下为 `headBotY_i`；注意符头自身向下/向上占半间 `0.5 sp`，多杠内侧占用 `(maxBeams - 1) * 0.75 + 0.5 sp`）：
       - `maxBeams == 1`: `minStemSpan = 2.5 sp`（净干空间足够）；
       - `maxBeams == 2`: `minStemSpan = 3.0 sp`；
       - `maxBeams == 3`: `minStemSpan = 3.75 sp`（保底容纳 3 层 `2.0 sp` 叠高 + 足够净符干 `[VERIFY-BOOK]`）。
     - 对给定候选 `ΔY`（即 `slope = ΔY / xSpan`），先计算首端主杠外缘的**可行下界 `baseOuterY0`**：
       - 对所有柱 `i` 满足朝上 `outerY0 + slope * (x_i - x_0) - headTopY_i >= minStemSpan`（朝下对称 `headBotY_i - (outerY0 + slope * (x_i - x_0)) >= minStemSpan`）；
       - 叠加上**极端音高触达中线约束**：朝上时 `max(outerY0, outerY0 + ΔY) >= 0`，朝下时 `min(outerY0, outerY0 + ΔY) <= 0`。
       - 得唯一最小合法外缘下界 `minValidOuterY0`（并算得理想参考位置 `idealOuterY0 = minValidOuterY0 + 1.0` 当允许拉长至 `3.5 sp` 时）。
  2. **有限 Sit / Straddle / Hang 候选生成与楔形淘汰**：
     - 谱线中心 `L ∈ {-2, -1, 0, +1, +2}`，半谱线厚 `halfStaff = 0.065 sp`，半杠厚 `halfBeam = 0.25 sp`。
     - 针对位于谱表内区（主杠中心 `centerY ∈ [-2.5, +2.5]`）的候选：以主杠**中心线 `centerY`**（即 `outerY ∓ 0.25`）在各谱线 `L` 上生成三类贴线姿态（计入半谱线厚 `0.065`）：
       - **Straddle（骑线）**：`centerY = L`；
       - **Sit（坐线，下缘贴谱线上缘）**：`centerY = L + halfStaff + halfBeam = L + 0.315 sp`；
       - **Hang（悬线，上缘贴谱线下缘）**：`centerY = L - halfStaff - halfBeam = L - 0.315 sp`。
     - 对每个 `ΔY ∈ { 0, ±0.5, ±1.0 }`，枚举不低于 `minValidOuterY0` 的所有有限 `Sit/Straddle/Hang` 锚点（以及处于谱表外围的自由位置 `minValidOuterY0`），逐一检查所有已生成符杠（主杠、次杠与断杠）的上下缘线在 `[x_0, x_{n-1}]` 区间内与全部 5 条谱线 `[L - 0.065, L + 0.065]` 的关系：
       - 若存在某段区间内符杠与谱线之间出现窄楔形缝隙（`0 < minGap < wedgeThreshold`，`wedgeThreshold = 0.18 sp` `[VERIFY-BOOK]` 且两端点在谱线同侧夹角非零形成锐角缝），**直接淘汰该候选**！
     - 从通过检验的候选中选择与理想干长 `3.5 sp` 总偏差最小者（平局优先 `slope` 更接近目标斜率、外移量最小者）。
  3. **保底必达解（Guaranteed Fallback）**：
     - 若所有谱表内贴线候选均淘汰，直接选用水平符杠（`slope = 0`）并将最内层符杠外推至五线谱外安全位置（朝上时最内层杠下缘 `>= +2.065 + 0.25`，朝下时最内层杠上缘 `<= -2.065 - 0.25`），保证 100% 无楔形且永远终止。
  4. **平行四边形绘制与斜边符干内裁（防止露头尖刺）**：
     - 符杠每层画为竖直平截平行四边形：`topY(x) - bottomY(x) = beamThickness = 0.5 sp`（按斜率 `slope` 倾斜）。
     - 对第 `i` 根中心位于 `x_i` 的垂直符干（水平占 `[x_i - 0.06, x_i + 0.06]`）：
       - 当符杠倾斜（`slope != 0`）时，主杠外缘在符干左右两侧 `±0.06 sp` 处高度差达 `|slope| * 0.12`（最高 `0.048 sp`，半宽差 `0.024 sp`）。为防止符干平顶一角戳出斜边，符干垂直终点**向杠内缩进半幅斜高差**（即 `stemEndY = beamOuterY(x_i) ∓ (0.06 * |slope| + 0.02)`，朝上取减、朝下取加），确保符干末端完全嵌入实心符杠内部、外部轮廓零毛刺！

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 4/4 八分音符四连合并与跨越拍中线断开、16分次级断杠
\clef treble \time 4/4
c'8 d' e' f' g' a' b' c'' | c'8. d'16 e'16 f'8. g'16 e'8 c'16 r4 |

% 2. 大跳斜率上限与凹凸包络强制水平
\clef treble \time 4/4
c'8 g' c''8 e'' | c'8 c''8 d'8 | g'16 c''16 e'16 a'16 |
```

### `BEAM-07` 两谱表折膝符杠（Cross-Staff Kneed Beaming） `[STANDARD]` / `[VERIFY-BOOK]`

- **规则出处**：钢琴跨谱表记谱惯例。符杠厚度、间距及符干锚点取自 Bravura 1.482 度量表。斜率、最小长度与断杠侧向为本项目的光学规则。
- **数学定义**：
  1. 成组音符分布于两个目标谱表时，上方符干向下，下方符干向上。以最终横向排版的首末符干为跨度。设 `U` 为上谱最近间隙的音头中心最小值，`B` 为下谱最近间隙的音头中心最大值，二者各在本谱局部坐标中取值。下谱中心位于 `-D`，主杠中点纵坐标为 `C = (U + B - D) / 2`。以首末音高差的半间步长乘 `0.65` 计算期望高差，再限制高差不超过 `0.5 sp`、斜率绝对值不超过 `0.15 sp/sp`。
  2. 设 `S = beamThickness + beamSpacing`。第 `k` 层连续副杠或断杠偏移 `+kS`（上谱侧）或 `-kS`（下谱侧）。跨谱连续段取多数侧，票数相同时取该段首音所在侧。相邻成员的符干至少相距 `(0.4 + 0.001) / 0.45 sp`，保留最短断杠。横向重叠的独立杠组按 `GRAND-02` 平移各自主杠中心及所有附属杠层。
  3. 使用目标谱表上的 SMuFL 符干锚点。在符干横坐标处，从该音所属的主杠、副杠与断杠中，沿符干方向 `d` 选取最远边缘 `farEdge`。符干末端为 `farEdge - d * trim`，其中 `d = +1` 表示向上，`d = -1` 表示向下。水平杠取 `trim = 0`，斜杠取 `0.06 * abs(slope) + 0.02 sp`。
- **可测不变量**：主杠、副杠、断杠全部位于两谱墨迹之间，每根符干穿过该音的所有杠层并在最远边缘内收。距间隙最近的音头到符干终点至少为 `2.5 / 3.0 / 3.75 sp`，分别对应一道、两道、三道符杠。带震音的符干进一步预留斜杠墨迹。最小谱表中心距由 `GRAND-02` 决定。
- **黄金测试乐句**：

  ```text
  \grandStaff { \staff { \clef treble s4 } \staff { \clef bass g16[ a8 \staffUp e'32] f'32 } }
  ```
