# Spec 14 — 奏法记号、力度记号与延长音同步规范

本规范定义 Notula 的奏法记号（`ART-01`–`ART-04`）与力度记号（`DYN-01`–`DYN-03`）从 DSL 语法、Music IR 语义、Bravura 1.482 SMuFL 度量到纯 `sp` 两阶段防碰撞排版的完整契约；配套试听映射与共用延长音时钟定义于 [spec/13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)（`AUD-03`）。

---

## 1. 奏法记号（Articulations）

### `ART-01` DSL 后缀语法与 Music IR 规范化 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法与常规记谱约束。
- **定义**：
  1. **支持种类（5 类 `ArticulationKind`）**：
     - 简写（`placement: 'auto'`）：`-.`（`staccato`）、`--`（`tenuto`）、`->`（`accent`）、`-^`（`marcato`）、`\fermata`（`fermata`）。
     - 显式方向（`placement: 'above' | 'below'`）：`^.`/`_.`、`^-`/`_-`、`^>`/`_>`、`^^`/`_^`、`^\fermata`/`_\fermata`。
  2. **宿主约束与诊断码**：
     - 音符与和弦支持全部 5 类奏法记号（与 `~`、`(`、`)`、`[`、`]`、`^"..."`、`_"..."`、`-1`..`-5`、`@tag` 可任意交错附着）；
     - 休止符（`r<dur>`）仅允许 `\fermata`（附着其余奏法记号报 `PARSE_REST_POSTFIX`）；
     - 空白占位符（`s<dur>`）拒绝一切奏法记号（报 `PARSE_SPACER_POSTFIX`）；
     - 倚音（`\grace` / `\acciaccatura`）内的奏法记号发出警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略；
     - 孤立 `\fermata` 报 `PARSE_ORPHAN_POSTFIX`；非法点号序列（如 `-..`、`^..`）报 `PARSE_INVALID_ARTICULATION`。
  3. **IR 去重与规范排序（`normalizeArticulations`）**：
     - 同事件上同 `kind` 的重复记号去重；若同时出现显式冲突方向（如 `^.` 与 `_.`），报警告 `IR_CONFLICTING_ARTICULATION` 并保留首次出现的方向；若 `'auto'` 与显式方向同现，升级为显式方向。
     - 输出数组按内→外规范顺序 `[staccato, tenuto, accent, marcato, fermata]` 排序存储于 `NoteOrChordEventIR.articulations` / `RestEventIR.articulations`。
- **可测不变量（Invariants）**：
  - `c'4-.--` 规范化后 `articulations` 顺序恒为 `staccato` 在前、`tenuto` 在后。
  - `r4\fermata` 合法且零诊断；`r4-.` 与 `s4\fermata` 分别稳定触发 `PARSE_REST_POSTFIX` 与 `PARSE_SPACER_POSTFIX`。

---

### `ART-02` 两阶段分层排布与方向/锚点决策 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 113–122, 189–191；Ross *The Art of Music Engraving* p. 114–120。
- **定义**：
  1. **两阶段划分**：
     - **阶段 A（内层奏法 `staccato`、`tenuto`）**：在**连音括弧与圆滑线之前**排布，为 `tuplets` 与 `slurs` 暴露实际占用包围盒。
     - **阶段 B（外层奏法 `accent`、`marcato`、`fermata`）**：在**圆滑线之后**排布，整体清除谱面、符杠、连音、延音线、圆滑线及阶段 A 记号。
  2. **侧向选择（`side ∈ {'above', 'below'}`）**：
     - 优先级：`显式方向 ('above' | 'below') > 复调声部规则 > 单声部默认规则`。
     - 复调两声部内：`v1 -> 'above'`，`v2 -> 'below'`。
     - 单声部默认规则：
       - `staccato`、`tenuto`、`accent` 取**符头侧**（与 `col.stemDir` 相反；无符干音符默认 `'above'`）。
       - `marcato` 与 `fermata` 在单声部下默认恒为 `'above'`（`v2` 默认 `'below'`，显式方向优先）。
  3. **水平锚点（`anchorX`）**：
     - 对音符/和弦：取**声部二度/同度碰撞位移后**位于所选侧最外端符头的墨迹中心 X；
     - 对带延长音休止符（`r4\fermata`）：取休止符字形的墨迹中心 X。
- **可测不变量（Invariants）**：
  - 单声部四分音符 `c'4-.`（符干朝上）与 `c''4-.`（符干朝下）分别将 `staccato` 置于 `'below'`（符头侧）与 `'above'`（符头侧）；`c'4-^` 与 `c''4-^` 默认均置于 `'above'`。

---

### `ART-03` Bravura 1.482 奏法度量、谱间吸附与圆滑线避让 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`，`glyphCount = 96`）与 Gould *Behind Bars* p. 113–117。
- **Bravura 1.482 官方度量真值表 `[VERIFIED-SMUFL]`**：

| `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `articStaccatoAbove` | `U+E4A2` | `[0, 0]` | `[0.336, 0.336]` | `0.336` | `0.336` |
| `articStaccatoBelow` | `U+E4A3` | `[0, -0.336]` | `[0.336, 0]` | `0.336` | `0.336` |
| `articTenutoAbove` | `U+E4A4` | `[-0.004, 0]` | `[1.352, 0.192]` | `1.356` | `0.192` |
| `articTenutoBelow` | `U+E4A5` | `[-0.004, -0.192]` | `[1.352, 0]` | `1.356` | `0.192` |
| `articAccentAbove` | `U+E4A0` | `[0, 0.004]` | `[1.356, 0.98]` | `1.356` | `0.976` |
| `articAccentBelow` | `U+E4A1` | `[0, -0.976]` | `[1.356, 0]` | `1.356` | `0.976` |
| `articMarcatoAbove` | `U+E4AC` | `[-0.004, -0.004]` | `[0.94, 1.012]` | `0.944` | `1.016` |
| `articMarcatoBelow` | `U+E4AD` | `[-0.004, -1.016]` | `[0.94, 0]` | `0.944` | `1.016` |
| `fermataAbove` | `U+E4C0` | `[0.012, -0.012]` | `[2.42, 1.316]` | `2.408` | `1.328` |
| `fermataBelow` | `U+E4C1` | `[0.012, -1.328]` | `[2.42, 0]` | `2.408` | `1.328` |

- **数学定义与启发式常量 `[VERIFY-BOOK]`**：
  1. `ARTICULATION_CONSTANTS`：
     - `staccatoGap = 0.40 sp`、`tenutoGap = 0.40 sp`、`stackGap = 0.30 sp`、`staffLineClearance = 0.12 sp`（谱线禁区 `L ± (staffLineThickness / 2 + 0.06)`，Bravura 下 `0.13 / 2 + 0.06 = 0.125 sp`）。
  2. **谱表内吸附（`[-2, +2]` 范围）**：阶段 A 记号若与音符邻近位置仍在谱表内，从目标参考外缘向外依次尝试谱间中心 `{-1.5, -0.5, 0.5, 1.5}`，要求字形垂直包围盒同时避开全部五条谱线禁区以及水平重叠的符头、加线、附点、符干、符尾、符杠与延音线；若无合适谱间，步出五线谱外并保持至少 `0.40 sp` 净空。
  3. **复合内层堆叠**：同时存在 `staccato` 与 `tenuto` 时，`staccato` 紧贴音符，`tenuto` 位于其外侧，两者净空 `>= stackGap (0.30 sp)`。
  4. **连音与圆滑线非豁免避让**：
     - `layoutTuplets` 接收阶段 A `extraObstacles`，使连音括弧与数字避开内层奏法；
     - `layoutSlurs` 与 `layoutCrossSystemSlurHalf` 均将 `innerArticulationBoxes` 纳入**非豁免障碍物（即使位于端头音符上也不得豁免）**，并在端头音符存在同侧内层奏法时抬升圆滑线端头 `y0` / `y3`，确保连线弧带在端头与跨系统处均不穿过跳音点或保持音线。
- **可测不变量（Invariants）**：
  - 谱表内 `staccato` 与 `tenuto` 的 `bbox` 绝不与任意谱线 `[L - 0.065, L + 0.065]` 发生垂直重叠。
  - `e'8-.( f'8-. g'8-- a'8--)` 与跨系统断行 `-.(` 圆滑线在端头与跨段均满足圆滑线包围盒与内层奏法 `bbox` 垂直不交叉。

---

### `ART-04` 外层奏法（`accent` / `marcato` / `fermata`）与严格垂直堆叠序 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 117–122, 189–191。
- **定义**：
  1. `ARTICULATION_CONSTANTS`：`accentGap = 0.45 sp`、`marcatoGap = 0.50 sp`、`fermataGap = 0.55 sp`。
  2. **`accent`**：贴近所有水平重叠墨迹（符头、加线、符干、符尾、符杠、连音、延音线、圆滑线及阶段 A 记号）外缘至少 `0.45 sp`；若落于谱表内且墨迹触及谱线禁区，向外步进避开谱线。
  3. **`marcato`**：强制位于五线谱外侧（上方 `minY >= 2 + staffLineThickness / 2 + 0.50 = 2.565 sp`，下方 `maxY <= -2 - staffLineThickness / 2 - 0.50 = -2.565 sp`），并清除所有水平重叠墨迹至少 `0.50 sp`。
  4. **`fermata`**：强制位于五线谱外侧且处于一切其他奏法记号与圆滑线的最外层，保持至少 `0.55 sp` 净空（兼容音符、和弦与休止符）。
  5. **单谱表严格垂直堆叠序（内→外）**：
     - **上方**：`staccato -> tenuto -> slur -> accent/marcato -> fermata -> fingering -> above-dynamic -> above-label`
     - **下方**：`staccato -> tenuto -> slur -> accent/marcato -> fermata -> fingering -> below-dynamic -> below-Roman-numerals`
- **可测不变量（Invariants）**：
  - 任何 `marcato` 与 `fermata` 的垂直包围盒严格位于 `[-2.565, +2.565]` 之外。
  - 当指法、下方力度与罗马数字同列共存时，`below-dynamic` 严格位于 `fingering` 与 `below-Roman-numerals` 之间。

---

## 2. 力度记号（Dynamics）

### `DYN-01` DSL 力度指令、SMuFL `opticalCenter` 锚点与多声部归一 `[VERIFIED-SMUFL]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`）与 W3C SMuFL `opticalCenter` 规范。
- **定义**：
  1. **支持指令（10 种 `DynamicKind`）**：
     - 稳态力度（8 种）：`\ppp`、`\pp`、`\p`、`\mp`、`\mf`、`\f`、`\ff`、`\fff`；
     - 瞬态力度（2 种）：`\sfz`、`\fp`。
     - 默认自动置下（`placement: 'auto'` 排版解析为 `'below'`），支持显式 `^\<dyn>`（`'above'`）与 `_\<dyn>`（`'below'`）。
  2. **宿主约束与 IR 归一**：
     - 音符与和弦支持全部 10 种力度；休止符（`r<dur>`）与空白占位符（`s<dur>`）仅支持 8 种稳态力度，附着 `\sfz` / `\fp` 报 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；
     - 倚音内力度报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略；孤立力度报 `PARSE_ORPHAN_POSTFIX`；
     - 同事件多力度冲突报警告 `IR_CONFLICTING_DYNAMIC`（保留首个种类或首个显式方向）；复调 `<< v1 \\ v2 >>` 内同谱表同拍位出现多个力度时，归并至 `v1`（若种类或显式方向冲突则报警告 `IR_CONFLICTING_DYNAMIC`，若 `v1` 为 `'auto'` 则继承 `v2` 显式方向）。
  3. **Bravura 1.482 力度字形与 `opticalCenter` 真值表 `[VERIFIED-SMUFL]`**：
     - 水平定位锚点 `anchorX = gm.anchors?.opticalCenter?.[0] ?? (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2`，使力度标记以视觉重心对齐音符列中心：
       `leftInkRel = gm.bBoxSW[0] - anchorX`，`rightInkRel = gm.bBoxNE[0] - anchorX`。

| `DynamicKind` | `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `opticalCenter[0]` | `leftInkRel` | `rightInkRel` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ppp` | `dynamicPPP` | `U+E52A` | `[-0.368, -0.568]` | `[4.292, 1.096]` | `2.368` | `-2.736` | `+1.924` |
| `pp` | `dynamicPP` | `U+E52B` | `[-0.328, -0.568]` | `[2.912, 1.096]` | `1.708` | `-2.036` | `+1.204` |
| `p` | `dynamicPiano` | `U+E520` | `[-0.356, -0.568]` | `[1.464, 1.096]` | `1.22` | `-1.576` | `+0.244` |
| `mp` | `dynamicMP` | `U+E52C` | `[-0.08, -0.568]` | `[3.3, 1.096]` | `1.848` | `-1.928` | `+1.452` |
| `mf` | `dynamicMF` | `U+E52D` | `[-0.08, -0.66]` | `[3.272, 1.724]` | `1.796` | `-1.876` | `+1.476` |
| `f` | `dynamicForte` | `U+E522` | `[-0.564, -0.608]` | `[1.456, 1.776]` | `1.256` | `-1.82` | `+0.2` |
| `ff` | `dynamicFF` | `U+E52F` | `[-0.54, -0.608]` | `[2.44, 1.776]` | `1.852` | `-2.392` | `+0.588` |
| `fff` | `dynamicFFF` | `U+E530` | `[-0.62, -0.608]` | `[3.32, 1.776]` | `2.472` | `-3.092` | `+0.848` |
| `sfz` | `dynamicSforzato` | `U+E539` | `[0, -0.608]` | `[2.932, 1.776]` | `1.76` | `-1.76` | `+1.172` |
| `fp` | `dynamicFortePiano` | `U+E534` | `[-0.564, -0.608]` | `[2.476, 1.776]` | `1.5` | `-2.064` | `+0.976` |

- **可测不变量（Invariants）**：
  - 全部 10 个力度字形的 `DynamicLocalSpec` 水平边界满足 `Math.abs((rightInkRel - leftInkRel) - gm.width) < 1e-9`。
  - Standalone `<path>` 模式下，全部 10 个力度字形与 10 个奏法字形均具备非空矢量路径 `d` 且无 `<text class="notula-glyph">`。

---

### `DYN-02` 力度水平刚性间距约束（音符列与 Spacer 切片）`[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 101–104；Gourlay (1987) Rod 模型。
- **定义**：
  1. `ARTICULATION_CONSTANTS.dynamicHorizontalGap = 0.45 sp`。
  2. 在执行 `solveMeasureWidths` 与 `solveSystemMeasures` **之前**，同时从音符/休止符列与空白占位符 `spacer` 事件（在对应时间 `sliceX` 建立拍位切片）提取 `DynamicLocalSpec`。
  3. 对同一 `(staff, side)` 上的相邻力度记号（包含同小节内相邻以及跨小节线相邻）：
     - 约束两锚点间距：$$x_{\text{next}} - x_{\text{prev}} \ge \text{prev.rightInkRel} - \text{next.leftInkRel} + 0.45\text{ sp}$$
     - 并在小节左/右边界及纯 `spacer` 小节上为首/尾力度保留与前导区、小节线及系统边界的水平净空，防止 `\fff` 与 `\sfz` 等宽记号在相邻拍或跨小节线处碰撞。
- **可测不变量（Invariants）**：
  - 相邻 `\fff` 与 `\sfz`（不论同小节还是跨小节线）实际字形包围盒水平间隙 `next.bbox.minX - prev.bbox.maxX >= 0.45 - 1e-6 sp`。

---

### `DYN-03` 统一直线基线与大谱表纵向联动 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 102–106。
- **定义**：
  1. `ARTICULATION_CONSTANTS.dynamicGap = 0.65 sp`。
  2. 对当前系统内每一个 `(staff, side)` 分组，扫描该组全部力度在各自 `[anchorX + leftInkRel, anchorX + rightInkRel]` 水平区间上与已有谱面、加线、符干、符杠、圆滑线、奏法记号及指法包围盒的全局最坏垂直入侵量（并施加基础地板约束：`'below'` 侧 `minY <= -2.2 sp`，`'above'` 侧 `maxY >= +2.2 sp`）。
  3. 将同系统、同谱表、同侧的全部力度统一放置在一条水平基线 `baselineY` 上，保证任意力度与重叠墨迹之间至少保持 `0.65 sp` 垂直净空。
  4. **与教学标注及大谱表的联动顺序**：`fingerings` 在 `layoutDynamics` 之前完成定位；`layoutDynamics` 完成后，再排布位于最外层的下方罗马数字/数字低音与上方文本标签；最后将全部 `articulation` 与 `dynamic` 字形并入 `staffItems`，触发 `measureItemsVerticalEnvelope` 与 `GRAND-02` 自动撑开大谱表上下谱距。
- **可测不变量（Invariants）**：
  - 同系统同谱表同侧的所有力度字形共享同一基准 `y` 坐标（`|y_i - y_j| < 1e-6`），且整体清除重叠加线、圆滑线、奏法及指法至少 `0.65 sp`。

---

## 3. 黄金测试乐句（Golden Test Snippets）

```lilypond
% 1. 复合奏法、非豁免圆滑线与延长音同步时钟
\grandStaff {
  \staff {
    \clef treble \key c \major \time 4/4
    e'8-.( f'8-. g'8-- a'8--) g'4-> ~ g'4-. | f'4-^\sfz e'4 d'4\fp r4\fermata |.
  }
  \staff {
    \clef bass \key c \major \time 4/4
    c4\p_"I" g,4 c4 e4 | d4\sfz_"ii" c4 g,4_"V^7" r4\fermata |.
  }
}

% 2. Spacer 力度与跨反复力度状态重置
\clef treble \time 4/4
|: << { r4 c'4 r2 } \\ { s4\ff s2. } >> d'2 e'2\p :|
```
