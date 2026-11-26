# 06. 水平弹性间距、光学修正与小节线规范

本文档定义基于 **John Gourlay (1987)** 弹性间距模型（Spring-and-Rod）的非线性水平排版算法、相邻符干光学微调、以及小节线与行内/块级排版宽度收口规则。

---

## 1. Gourlay 非线性时值空间模型（Springs）

### `SPC-01` 基于最小参考时值的对数理想宽度公式 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：John S. Gourlay (1987) *Spacing a Line of Music* (OSU-CISRC-10/87-TR35)、Gould *Behind Bars* p. 39–41。
- **定义**：
  - **全谱最小参考时值 `d_min`（覆盖全部正时值事件柱：音符、和弦与休止符）**：
    - 遍历全谱**所有**正时值事件（包含休止符！不可仅统计音符，否则 `c'4 r32` 会导致 `r32` 得出负对数间距），取 `minEventDur = min(event.duration)`（空谱默认 `1/8`）。
    - 取 `d_min = min(minEventDur, 1/8)`（即基准上限不宽于八分音符 `1/8`，并设保护下限 `d_min >= 1/64` 防除零）。
  - 基准宽度 `s_min`（`d_min` 占用的理想水平柱距，含自身符头）：
    - 当 `d_min == 1/8` 时，`s_min = 2.6 sp`；当 `d_min == 1/16` 时，`s_min = 2.0 sp`；通用校准：`s_min(d_min) = 2.0 + 0.6 * max(0, log2(d_min / (1/16)))` `[VERIFY-BOOK]`（使得 16 分约为 `2.0 sp`、8 分约为 `2.6..3.0 sp`、4 分约为 `3.5..4.2 sp`）。
  - Gourlay 比例系数 `a = 0.55` `[VERIFY-BOOK]`（经典范围 `0.40 .. 0.60`）。
  - 对任意时值为 `d`（有理数 `num / den`）的事件柱，其理想弹性步进宽度（Spring Ideal Width）：
    $$\text{idealSpace}(d) = \max\Bigl(0.5 \cdot s_{\min},\; s_{\min} \cdot \left(1 + a \cdot \log_2\left(\frac{d}{d_{\min}}\right)\right)\Bigr)$$
  - **单调性与非负保底**：对所有合法事件 `d >= d_min`，`idealSpace(d) >= s_min > 0` 严格成立；对极罕见 `d < d_min`（若低于 `1/64`），下限钳位保证永不为负。

---

## 2. 防碰撞刚性杆模型（Rods & Column Extents）

### `SPC-02` 音乐柱（Column）实际墨迹包围盒与最小净空 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gourlay (1987) Spring-and-Rod 模型。
- **定义**：将每个同期事件（音符、和弦、休止符）封装为一个垂直列 `Column_i`，基准参考点为 `x_i`（主列符头或休止符原点 `0`）。**必须直接从该列已生成的所有 `GlyphBox`（符头、朝上/朝下符尾、休止符如 `rest32nd`、附点、临时记号）及加线 `LineShape` 的实际几何极值**计算相对于 `x_i` 的左伸出 `leftExtent_i`（`<= 0`）与右伸出 `rightExtent_i`（`>= 0`）：
  - `leftExtent_i = min_{item in Column_i}(item.minX)`
  - `rightExtent_i = max_{item in Column_i}(item.maxX)`
  - （例如：独立朝上八分音符符尾右缘在主符头原点计可达 `stemCenterX - 0.06 + 1.056 = 2.116 sp`；`rest32nd` 右缘达 `1.452 sp`——按实际墨迹极值计算可自动覆盖一切上/下符尾、休止符、加线与临时记号，无枚举遗漏。）
  - **统一 Rod 约束（含前导区、首尾列与小节线）**：
    - 前导区最右墨迹至首列：`preambleMinGap = 1.25 sp`（即 `x_firstCol >= preambleMaxX + 1.25 - leftExtent_0`）；
    - 相邻两音乐柱：`rod(i, i+1) = rightExtent_i - leftExtent_{i+1} + minInterColumnGap`，其中 `minInterColumnGap = 0.55 sp` `[VERIFY-BOOK]`；
    - 音乐柱至小节线：`barlineLeftX >= x_last + rightExtent_last + preBarlineGap`；
    - 小节线至下一小节首列：`x_nextFirst >= barlineRightX + postBarlineGap - leftExtent_nextFirst`；
    - **空小节最小宽度**：若小节内没有任何事件，给予 `emptyMeasureMinWidth = 4.0 sp` `[VERIFY-BOOK]`。
  - **最终未拉伸柱距**：
    $$\Delta x_{i \to i+1} = \max\bigl(\text{idealSpace}(d_i),\; \text{rod}(i, i+1)\bigr)$$

---

## 3. 光学间距微调（Optical Spacing Adjustments）

### `SPC-03` 相邻音符符干朝向光学补偿 `[VERIFY-BOOK]`
- **出处**：Elaine Gould *Behind Bars* p. 40–41、Ted Ross p. 62–64（相邻符干视觉重心修正）。
- **背景**：符干朝上时视觉重心靠右（靠近下一个音符）；符干朝下时视觉重心靠左（靠近前一个音符）。若不修正，视觉间距看起来会不均匀。
- **定义**：在 `idealSpace(d_i)` 基础上叠加小幅光学偏移 `opticalDelta`（**仅作用于 `idealSpace`，不得突破 `rod(i, i+1)` 刚性防碰撞下界**）：
  - 前音符**朝上**（`up`）-> 后音符**朝下**（`down`）：两根符干在中间彼此相对、视觉拥挤 -> **放宽** `opticalDelta = +0.20 sp`（注：仅当无临时记号阻隔且两音符间无过密碰撞时，部分体系认为上干接下干视觉空隙显小需略放宽，而下干接上干中间空旷需略收紧！）。
    - **物理核对（极关键）**：
      - 上干接下干（`[o|]` 接 `[|o]`）：中间被两根符干隔开，符头中心距看似偏大还是被符干占满？由于两符干在中间靠近，视觉“黑区”集中在中间，**需要加宽** `+0.20 sp` 以免两干挤成一条黑柱！
      - 下干接上干（`[|o]` 接 `[o|]`）：两根符干在两侧外部，中间是空的圆弧背对圆弧，视觉中间显得特别空旷，**需要略微收紧** `-0.15 sp`！
      - 同向（`up->up` 或 `down->down`）：`opticalDelta = 0.0 sp`。
  - 最终弹性目标宽度：
    $$\Delta x_{i \to i+1} = \max\bigl(\text{idealSpace}(d_i) + \text{opticalDelta},\; \text{rod}(i, i+1)\bigr)$$

---

## 4. 小节线与末端收口（Barlines & Justification）

### `SPC-04` 小节线几何与小节前后留白 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`Bravura.json` (`thinBarlineThickness = 0.16`, `thickBarlineThickness = 0.5`, `barlineSeparation = 0.4`, `thinThickBarlineSeparation = 0.4`) + Gould *Behind Bars* p. 42。
- **定义**：所有小节线垂直跨越 `[y = -2.0, y = +2.0]`（精确起止由谱表上下外缘包住五线谱：`y1 = -2.0 - 0.065 = -2.065` 至 `y2 = +2.0 + 0.065 = +2.065`，保证与上下谱线平齐不毛边）。
  - `"|"`: 单细线，宽 `0.16`。
  - `"||"`: 双细线，`0.16` + 间隙 `0.4` + `0.16`（总宽 `0.72`）。
  - `"|."`（终止线）: 细线 `0.16` + 间隙 `0.4` + 粗线 `0.5`（总宽 `1.06`）。
  - **小节边界空白**：
    - 小节末音符 `rightExtent` 至小节线左缘最小间隙：`preBarlineGap = 0.90 sp` `[VERIFY-BOOK]`（同时受最后一拍时值 `idealSpace(d_last)` 约束，取 `max`）。
    - 小节线右缘至下一小节首列 `leftExtent` 间隙：`postBarlineGap = 1.00 sp` `[VERIFY-BOOK]`（若有临时记号占左空间，`leftExtent` 自动把整列向右推开，确保升降号不撞小节线）。

### `SPC-05` 行内自然宽度（Inline）vs 块级对齐（Block Justified）`[STANDARD]`
- **出处**：KaTeX 行内/块级排版模式 + Gourlay 弹簧拉伸模型。
- **定义**：
  - **行内模式（Inline / Natural Width）**：直接使用各间隔的 `naturalWidth = Δx`，总宽度 `width` 为末尾小节线最右外缘坐标（如终止线 `"|."` 最右粗线右缘精确等于 `LayoutTree.width`，五线谱谱线跨度 `[0, LayoutTree.width]`）。
  - **块级定宽对齐（Justified Single-Line，如设定 `targetWidth`）**：
    - 防御条件：仅当 `Number.isFinite(targetWidth) && targetWidth > W_nat`、且有效弹簧数 `springs.length > 0`、权重总和 `sumW = Σ w_i > 0`（每根弹簧权重 `w_i = idealSpace(d_i)`，有限正数）时，计算剩余空间 `extra = targetWidth - W_nat > 0`，并按 `delta_i = extra * (w_i / sumW)` 分配给各弹簧；
    - 若 `springs.length === 0`（如纯空谱）或 `targetWidth` 非法 / 小于自然总宽 `W_nat`：不执行拉伸或除零，直接保留自然宽度 `W_nat`（并在超宽时标记溢出标志）。

---

## 5. 可测不变量（Invariants）与黄金测试乐句

- **不变量**：
  1. `idealSpace(1) < 8 * idealSpace(1/8)` 严格成立（同量纲非线性压缩：全音符宽度严格小于 8 倍八分音符宽度），且所有事件柱（含 `r32`）满足 `idealSpace > 0`。
  2. 在任意密集合成乐句中，相邻两个 `Column` 的 `GlyphBox` 水平投影（含临时记号与附点）绝对不碰撞（`col_i.absMaxX + minInterColumnGap <= col_{i+1}.absMinX`）。
  3. 末尾小节线（含 `"|."`）最右粗线的外缘严格等于 `LayoutTree.width`（无谱线超出终止线右缘）。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 非线性时值密度对比（全/二/四/八/十六分混合）
\clef treble \time 4/4
c'1 | c'2 d'2 | c'4 d' e' f' | c'16 d' e' f' g'8 a' b'4 c''4 |.

% 2. 光学干向与小节线后重降号避让
\clef treble \time 4/4
f'4 e''4 f'4 | beses'4 <cis' dis' fis' gis'>4 ||
```
