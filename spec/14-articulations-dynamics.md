# Spec 14 — 奏法记号、装饰音、力度记号、延长音与渐变力度连线规范

本规范定义 Notula 的奏法记号（`ART-01`–`ART-04`）、装饰音（`ORN-01`–`ORN-02`）、力度记号（`DYN-01`–`DYN-03`）、渐强/渐弱连线（`HAIRPIN-01`–`HAIRPIN-04`）、钢琴延音踏板记号（`PEDAL-01`–`PEDAL-02`）、和弦琶音记号（`ARP-01`–`ARP-02`）、呼吸记号/顿音（`PHR-01`–`PHR-02`）与杆上震音记号（`TREM-01`–`TREM-02`）从 DSL 语法、Music IR 语义、Bravura 1.482 SMuFL 度量到纯 `sp` 防碰撞排版与跨系统拆分的完整契约；配套试听映射、共用延长音时钟、连续渐变增益包络、调性感知装饰音、物理踏板延音、琶音滚动发声、呼吸分句缩尾与震音分拍实现定义于 [spec/13-standalone-audio-ecosystem.md](file:///Users/catoarcus/Scores/spec/13-standalone-audio-ecosystem.md)（`AUD-03`、`AUD-05`、`AUD-08`、`AUD-09`、`AUD-10`、`AUD-11`、`AUD-12`）。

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
  1. **支持指令（12 种 `DynamicKind`）**：
     - 稳态力度（8 种）：`\ppp`、`\pp`、`\p`、`\mp`、`\mf`、`\f`、`\ff`、`\fff`；
     - 瞬态力度（4 种）：`\sf`、`\sfz`、`\sffff`、`\fp`。
     - 默认自动置下（`placement: 'auto'` 排版解析为 `'below'`），支持显式 `^\<dyn>`（`'above'`）与 `_\<dyn>`（`'below'`）。
  2. **宿主约束与 IR 归一**：
     - 音符与和弦支持全部 12 种力度；休止符（`r<dur>`）与空白占位符（`s<dur>`）仅支持 8 种稳态力度，附着任一瞬态力度时报 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；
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
| `sf` | `dynamicSforzando1` | `U+E536` | `[0, -0.608]` | `[2.416, 1.776]` | `1.3` | `-1.3` | `+1.116` |
| `sfz` | `dynamicSforzato` | `U+E539` | `[0, -0.608]` | `[2.932, 1.776]` | `1.76` | `-1.76` | `+1.172` |
| `fp` | `dynamicFortePiano` | `U+E534` | `[-0.564, -0.608]` | `[2.476, 1.776]` | `1.5` | `-2.064` | `+0.976` |

- **组合力度**：`\sffff` 以 `dynamicSforzando1` 与 `dynamicFFF` 共用基线。后半字形相对于前半字形的水平偏移为 `advance(sf) + advance(ff) - 2 * advance(f)`，两字形的联合墨迹边界参与排版。
- **黄金测试乐句**：`c'4\sf e'4\sffff` 的第二个力度在排版树里占一个联合包围框，独立 SVG 输出两个 SMuFL 路径。

- **可测不变量（Invariants）**：
  - 11 个独立力度字形的 `DynamicLocalSpec` 水平边界满足 `Math.abs((rightInkRel - leftInkRel) - gm.width) < 1e-9`。
  - Standalone `<path>` 模式下，全部力度与奏法字形均具备非空矢量路径 `d` 且无 `<text class="notula-glyph">`。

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

## 3. 渐强与渐弱连线（Hairpins）

### `HAIRPIN-01` DSL 后缀语法与 `StaffIR.hairpins` 语义归约 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法与单谱表时序状态机。
- **定义**：
  1. **DSL 记法**：支持后缀 `\<`（`cresc`）、`\>`（`dim`）、`\!`（`stop`），以及显式方向 `^\<`、`_\<`、`^\>`、`_\>`；`^\!` / `_\!` 触发警告 `PARSE_INVALID_HAIRPIN_PLACEMENT` 并退化为谱表级结束符 `\!`。音符、和弦、休止符 `r` 与空白占位符 `s` 均可作为起止宿主；倚音内标记触发 `IR_UNSUPPORTED_GRACE_MARK` 并忽略；孤立标记触发 `PARSE_ORPHAN_POSTFIX`。
  2. **`StaffIR.hairpins`（`HairpinIR[]`）归约规则**：
     - 同一时间片遇 `\!` 或任意稳态力度（`ppp..fff`）自动闭合当前激活 hairpin（`endReason: 'stop' | 'dynamic'`）；
     - **诊断守卫**：跨越反复小节线（`|:`, `:|`, `:|:`）报 `IR_HAIRPIN_CROSSES_REPEAT`；激活中未先 `\!` 即遇 `\fp` 或起拍含 `\fp` 报 `IR_HAIRPIN_FP_CONFLICT`；起止显式方向冲突报 `IR_HAIRPIN_SIDE_CONFLICT`；目标稳态力度与方向相悖（如 `\f\< ... \p`）报 `IR_HAIRPIN_CONTRADICTORY_DYNAMIC`；无激活时的 `\!` 报 `IR_HAIRPIN_UNMATCHED_STOP`；重叠加开或同拍未终即止报 `IR_HAIRPIN_OVERLAP` / `IR_HAIRPIN_ZERO_DURATION`；文件末未闭合报 `IR_HAIRPIN_UNCLOSED`。
- **可测不变量（Invariants）**：
  - `c'4\p\< d'4 e'4 f'4\f` 生成 1 条 `endReason: 'dynamic'`、`endDynamic: 'f'` 的 `HairpinIR`；`c'4\< d'4\!` 生成 `endReason: 'stop'`；`s4\< s4 s4\f` 合法且零诊断。

---

### `HAIRPIN-02` Bravura SMuFL 线宽、光学中线基准与局部几何常量 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`engravingDefaults.hairpinThickness = 0.16`）与 Gould *Behind Bars* p. 103–106。
- **定义**：
  1. **SMuFL 线宽与圆帽包络 `[VERIFIED-SMUFL]`**：两翼线段宽度取 `BRAVURA_METRICS.engravingDefaults.hairpinThickness = 0.16 sp`，SVG/HAST 渲染采用 `stroke-linecap: round`（`strokeLineCap: 'round'`），圆帽半径 `r = thickness / 2 = 0.08 sp`，不输出 `data-event-id`。
  2. **光学中心对齐基线 `[VERIFY-BOOK]`**：通过 `computeHairpinOpticalCenterOffset(metrics)` 动态由当前 `metrics.glyphs` 中 `dynamicPiano` 与 `dynamicForte` 的垂直边界中点 `(bBoxSW[1] + bBoxNE[1]) / 2` 均值求解（在 Bravura 默认度量下为 `(-0.568 + 1.096)/2 = +0.264 sp` 与 `(-0.608 + 1.776)/2 = +0.584 sp` 之均值 `+0.424 sp`），令连线中心线 `yCenter = baselineY + opticalCenterOffset`，使连线与同基线力度字形及任意自定义 `metrics` 视觉齐平。
  3. **`HAIRPIN_CONSTANTS` `[VERIFY-BOOK]`**：`aperture = 1.0 sp`（`halfAperture = 0.5 sp`）、`dynGap = 0.45 sp`、`minSpan = 1.5 sp`、`minFragSpan = 0.6 sp`、`sharedOnsetGap = 0.4 sp`。
- **可测不变量（Invariants）**：
  - 每条可绘制子段输出 2 条 `role: 'hairpin'`、`thickness = 0.16` 的 `LineShape`（上下两翼对称于 `yCenter`）；全开端翼距 `1.0 sp`，闭合尖端两翼交汇于 `yCenter`。

---

### `HAIRPIN-03` 水平刚性间距、统一基线联动与中间力度水平避让裁剪 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 103–107；Gourlay (1987) Rod 模型。
- **定义**：
  1. **DP 前按结束事件建立水平跨度预索引（O(1) 索引查找）**：在断行 DP 求解之前，仅对起止均在同系统内闭合的候选同系统 hairpin 按结束事件建立预索引表；`solveSystemMeasures` 在求解每组候选小节区间宽度时以 O(1) 键查找获取对应闭合 hairpin（仍严格禁止在 DP 内部执行任何垂直障碍扫描），在起止事件对应拍位切片 `sliceXByEventId` 间注入最小水平净距：至少 `minSpan = 1.5 sp`（叠加同侧起/止力度墨迹及 `dynGap + r`；若同一无字形拍位存在前项 `\!` 与后项新 hairpin 共用起止，额外预留 `sharedOnsetGap = 0.4 sp`）。
  2. **统一基线求解（`layoutDynamicsAndHairpins`）**：在 `layoutFingerings` 之后、`layoutTextAnnotations` 之前，对系统内每个 `(staff, side)` 分组同时收集力度字形与 hairpin 片段，在各自含圆帽全包区间 `[x0 - r, x1 + r]` 与最大开口包络 `yCenter ± (max(leftHalf, rightHalf) + r)` 上执行 `DYN-03` 全局清障（`dynamicGap = 0.65 sp`、`±2.2 sp` 地板），即使该侧仅有 hairpin 无力度字形亦独立求解统一 `baselineY`。
  3. **中间及边缘同侧力度避让裁剪与接缝迁移**：对每个同侧力度字形构造外扩禁用区间 `[fMin, fMax] = [glyphMinX - dynGap - r, glyphMaxX + dynGap + r]` 并检验其是否侵入片段开区间 `(frag.x0, frag.x1)`（当 `fMax <= frag.x0 + 1e-9` 或 `fMin >= frag.x1 - 1e-9` 时安全跳过，从而同时捕获字形本体处于 `[frag.x0, frag.x1]` 内或邻接在外但其避让包络侵入片段边缘的情形，如紧密相邻 `\sfz`），以 `[fMin, fMax]` 切分片段，保留各可绘制子段并丢弃长度 `< minFragSpan (0.6 sp)` 的碎片；仅当某端带有跨系统接缝标识（`hasIncomingSeam` / `hasOutgoingSeam`）且裁剪使最外侧可绘制子段边界发生位移时，该接缝端迁至 surviving edge（`effStart = drawable[0].x0`、`effEnd = drawable[last].x1`；未携带接缝或未被裁动一侧保持原 `frag.x0` / `frag.x1`）。若有效跨度 `effEnd - effStart < minFragSpan (0.6 sp)` 则省略整段；否则在 `[effStart, effEnd]` 上保持端点开口比例 `leftFraction` 与 `rightFraction` 不变并重新按新跨度线性计算斜率，沿 `[effStart, effEnd]` 对各可绘制子段线性插值开口度（纯内部裁剪不移位端点时等价于保持原斜率）。
- **可测不变量（Invariants）**：
  - 同系统闭合 hairpin 在断行 DP 前于起止拍位间满足刚性水平净距 `>= minSpan (1.5 sp)`（同无字形共拍位串联时额外叠加 `sharedOnsetGap = 0.4 sp`）。
  - 带有中间或边缘 `\sfz` 的 `\p\< ... \sfz ... \f` 片段绝不贯穿 `\sfz` 字形墨迹：两侧水平墨迹间隙均 `>= dynGap (0.45 sp)`（中心线净距 `>= dynGap + r`），任何 `< minFragSpan (0.6 sp)` 碎片均被舍弃。
  - 在 `DYN-03` 统一基线下，hairpin 含圆帽与全开口包络与谱干、加线、圆滑线及指法保持垂直防碰撞净空。

---

### `HAIRPIN-04` 跨系统多段线性开口拆分与全四边圆帽边界计入 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 106–107；`SYS-04`。
- **定义**：
  1. **2 及 3+ 系统线形拆分**：若一条 hairpin 跨越 `k >= 1` 处系统断行接缝，第 `i` 处接缝（`1 <= i <= k`）处的分界比例按 `frac = clamp(i / (k + 1), 0.35, 0.65)` 计算（`cresc` 取 `frac`，`dim` 取 `1 - frac`）；若同侧瞬态力度裁动了带有 `hasIncomingSeam` 或 `hasOutgoingSeam` 的接缝边界，按 `HAIRPIN-03` 规则保持该接缝端点开口比例 `leftFraction` / `rightFraction` 于移位后的有效可绘制边界（`effStart` / `effEnd`）并重算 `[effStart, effEnd]` 上的线性斜率：
     - **传出段**：起始锚点（若同拍有同侧力度则加 `rightInkRel + dynGap + r`）至 `closingBarlineLeftInkX - 0.20 - r`；
     - **中间段**：`preambleInkRight + 0.45 + r` 至 `closingBarlineLeftInkX - 0.20 - r`；
     - **传入段**：`preambleInkRight + 0.45 + r` 至终止锚点（若同拍有同侧力度则减 `-leftInkRel + dynGap + r`）。
     - 若任意片段校正后有效长度 `< minFragSpan (0.6 sp)` 则安全省略（严禁产生反向坐标 `x0 >= x1`）。
  2. **四边圆帽墨迹包围盒**：
     - `itemToObstacleBoxes`（`src/layout/articulations.ts`）与 `getItemBBox`（`src/layout/annotations.ts`）对 `role === 'hairpin'` 线段四边统一外扩 `r = thickness / 2`，分别驱动奏法/力度清障及后续罗马数字/上方文本避让；
     - `measureItemsVerticalEnvelope`（`src/layout/systems.ts`）计入线段上下 `±r` 垂直包络，驱动 `GRAND-02` 大谱表距、`SYS-05` 系统间距与全图 `minY` / `maxY`；
     - `computeItemsFullBBox`（`src/layout/systems.ts`）委托 `measureItemsVerticalEnvelope` 获取垂直边界，并将 `role === 'hairpin'` 水平右端圆帽外扩 `+r` 计入 `totalWidth`。
- **可测不变量（Invariants）**：
  - 跨 2 或 3 系统的 hairpin 相邻系统接缝处开口宽度严格衔接，且全 SVG `viewBox` 完整包含起止圆帽墨迹。

---

## 4. 装饰音（Ornaments）

### `ORN-01` DSL 后缀语法、Music IR 归一与诊断码 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法与单事件装饰音语义约束。
- **定义**：
  1. **支持种类（4 类 `OrnamentKind`）**：
     - 无方向（`placement: 'auto'`）：`\trill`（`trill`）、`\prall`（`prall`）、`\mordent`（`mordent`）、`\turn`（`turn`）。
     - 显式方向（`placement: 'above' | 'below'`）：`^\trill` / `_\trill`、`^\prall` / `_\prall`、`^\mordent` / `_\mordent`、`^\turn` / `_\turn`。
  2. **宿主约束与诊断码**：
     - 仅允许附着于音符（`note`）与和弦（`chord`），可与 `~`、`(`、`)`、`[`、`]`、奏法记号、力度记号、`^"..."`、`_"..."`、指法及 `@tag` 任意交错附着；
     - 休止符（`r<dur>` / `\measureRest`）附着装饰音报 `PARSE_REST_POSTFIX`；
     - 空白占位符（`s<dur>`）附着装饰音报 `PARSE_SPACER_POSTFIX`；
     - 孤立装饰音命令报 `PARSE_ORPHAN_POSTFIX`；
     - 倚音块（`\grace` / `\acciaccatura`）内的装饰音报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  3. **IR 归一（`normalizeOrnament`）**：
     - 同事件出现多个装饰音时由 `normalizeSingleMark` 归一为单个 `OrnamentIR`（`{ kind, placement }`）存储于 `NoteOrChordEventIR.ornament`：
       - 若种类冲突，报警告 `IR_CONFLICTING_ORNAMENT` 并保留首次出现的 `kind`；
       - 若同种类显式方向冲突（`'above'` vs `'below'`），报警告 `IR_CONFLICTING_ORNAMENT` 并保留首次显式方向；
       - 若 `'auto'` 与显式方向同现，升级为显式方向。
- **可测不变量（Invariants）**：
  - `e'4\trill`、`e'4^\prall`、`<c' e' g'>2_\mordent`、`e'4-.->^\trill\fermata^"Cadenza"` 均合法且零诊断。
  - `r4\trill`、`s4\turn`、独立 `\mordent` 与 `\grace { d'8\trill } c'4` 分别稳定触发 `PARSE_REST_POSTFIX`、`PARSE_SPACER_POSTFIX`、`PARSE_ORPHAN_POSTFIX` 与 `IR_UNSUPPORTED_GRACE_MARK`。

---

### `ORN-02` Bravura 1.482 装饰音度量、堆叠位次与防碰撞排版 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`，`glyphCount = 102`）与 Gould *Behind Bars* p. 122–127。
- **Bravura 1.482 官方度量真值表 `[VERIFIED-SMUFL]`**：

| `OrnamentKind` | `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `trill` | `ornamentTrill` | `U+E566` | `[0, -0.04]` | `[2.084, 1.56]` | `2.084` | `1.6` |
| `prall` | `ornamentShortTrill` | `U+E56C` | `[0, 0]` | `[2.9, 0.98]` | `2.9` | `0.98` |
| `mordent` | `ornamentMordent` | `U+E56D` | `[0.004, -0.292]` | `[2.916, 1.276]` | `2.912` | `1.568` |
| `turn` | `ornamentTurn` | `U+E567` | `[0, 0]` | `[1.84, 0.872]` | `1.84` | `0.872` |

- **布局常量、侧向规则与垂直堆叠序 `[VERIFY-BOOK]`**：
  1. **`ornamentGap = 0.50 sp`**：装饰音强制位于五线谱外侧（上方 `minY >= 2 + staffLineThickness / 2 + 0.50 = 2.565 sp`，下方 `maxY <= -2 - staffLineThickness / 2 - 0.50 = -2.565 sp`），并清除所有水平重叠墨迹（符头、加线、符干、符杠、延音线、连音、圆滑线及内/外奏法）至少 `0.50 sp`。
  2. **侧向选择（`side ∈ {'above', 'below'}`）**：
     - 优先级：`显式方向 ('above' | 'below') > 复调声部规则 > 单声部默认规则`；
     - 复调 `v2` 在 `placement === 'auto'` 时自动置下（`'below'`）；单声部与 `v1` 默认置上（`'above'`）。
  3. **堆叠顺序位次 `3.5`（介于 `accent/marcato` 与 `fermata` 之间）**：
     - **上方**：`staccato -> tenuto -> slur -> accent/marcato -> ornament -> fermata -> fingering -> above-dynamic -> above-label`
     - **下方**：`staccato -> tenuto -> slur -> accent/marcato -> ornament -> fermata -> fingering -> below-dynamic -> below-Roman-numerals`
  4. **SVG / `LayoutTree` 角色契约**：
     - 产出的 `GlyphBox` 使用 `role: 'ornament'`（`.notula-ornament`），中性不输出 `data-event-id`；支持 `standalone: true` 零字体 `<path>` 导出与 HAST 输出。
- **可测不变量（Invariants）**：
  - 四种装饰音 `bBoxSW` / `bBoxNE` / `width` / `height` 与 [spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json) 精确一致。
  - 当 `e'4-.->^\trill\fermata^"Cadenza"` 同列共存时，垂直位置严格满足 `accent < ornament < fermata < analysisAbove`，且 `ornament` 包围盒严格位于五线谱外 `>= 2.565 sp`。
  - 复调 `<< { c'2 } \\ { g4\trill a4 } >>` 中 `v2` 的 `\trill` 自动置于 `'below'`；`standalone: true` 下零 `<text class="notula-glyph">` 残留。

---

## 5. 钢琴延音踏板记号（Sustain Pedal: `Ped.` / `*`）

### `PEDAL-01` DSL 后缀语法与 `StaffIR.pedals` 状态机归一 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法与单谱表拍位切片踏板状态机。
- **定义**：
  1. **DSL 记法**：支持后缀 `\sustainOn`（`kind: 'on'`）与 `\sustainOff`（`kind: 'off'`），可附着于音符、和弦、休止符 `r<dur>` 与空白占位符 `s<dur>`（支持与其他后缀交错以及同事件连写 `\sustainOff\sustainOn` 切分换踏板）。
  2. **诊断守卫**：
     - 显式方向前缀 `^\sustainOn` / `_\sustainOn` / `^\sustainOff` / `_\sustainOff` 报警告 `PARSE_INVALID_PEDAL_PLACEMENT` 并忽略方向，按默认谱表下方踏板处理；
     - 孤立命令报 `PARSE_ORPHAN_POSTFIX`；倚音块（`\grace` / `\acciaccatura`）内附着踏板命令报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  3. **`StaffIR.pedals`（`PedalMarkIR[]`）归约规则（`resolveStaffPedals`，具反复/Volta 感知）**：
     - **`resolveScoreRepeats` 之后执行**：`resolveStaffPedals` 在 `resolveScoreRepeats` 产出 `VoltaRegionIR[]` 之后运行；当 `!repeatInfo.hasInvalidRepeats` 时按反复结构追踪踏板踩/抬状态，避免线性扫描将 `\volta 1` 状态错误带入 `\volta 2`：
       - 常规小节及 `common -> ending 1` 按书写顺序线性推进 `pedalDown` 状态；
       - 进入各有效 `VoltaRegionIR` 的 `ending2Start` 时，以抬起态（`pedalDown = false`）独立重放该反复区公共段 `[volta.repeatStartMeasure .. volta.ending1Start - 1]` 确立二房入口的真实 `pedalDown` 状态（与 `timeline.ts` 反复展开的入口恢复语义一致）：
         - 公共段踩下的 `\sustainOn` 可同时合法支撑 `\volta 1` 与 `\volta 2` 两端的 `\sustainOff` 双重释放（零 `IR_PEDAL_UNMATCHED_OFF` 误报）；
         - 仅在 `\volta 1` 内部踩下的 `\sustainOn` 不会泄漏至 `\volta 2`（二房入口仍视作从公共段继承的状态，孤立 `\sustainOff` 仍触发 `IR_PEDAL_UNMATCHED_OFF`）。
     - 按 `buildOnsetSlots(measures)` 拍位切片顺次处理各声部（按 `voiceIndex`、`sourceOrder` 稳定排序）：
       - 同拍位重复相同 `kind` 报警告 `IR_PEDAL_DUPLICATE` 并去重；
       - 同拍位先踩后抬（`[on, off]`）构成零时长踏板，报警告 `IR_PEDAL_ZERO_DURATION` 并整对丢弃；
       - 同拍位先抬后踩（`[off, on]`，如 `\sustainOff\sustainOn`）合法保留为先释放再踩下；
       - 踏板处于抬起状态时的 `\sustainOff` 报警告 `IR_PEDAL_UNMATCHED_OFF` 并忽略；
       - 允许踩下态再遇 `\sustainOn`（隐式重踩）以及乐曲末尾未显式闭合的开踏板。
     - 产出的每条 `PedalMarkIR` 记录 `{ id, kind, measureIndex, eventId, beatStart }`。
- **可测不变量（Invariants）**：
  - `c'4\sustainOn d'4 e'4\sustainOff\sustainOn f'4\sustainOff` 零诊断产出 `[on, off, on, off]` 序列，且同拍位 `\sustainOff\sustainOn` 严格保留 `off` 在前、`on` 在后。
  - 首音 `\sustainOff`、同拍位 `\sustainOn\sustainOff` 与重复 `\sustainOn\sustainOn` 分别触发 `IR_PEDAL_UNMATCHED_OFF`、`IR_PEDAL_ZERO_DURATION` 与 `IR_PEDAL_DUPLICATE`。
  - 公共段踩下 `\sustainOn` 并分别于 `\volta 1` 与 `\volta 2` 各释放一次 `\sustainOff` 时，零诊断完整保留两端释放记号；而仅在 `\volta 1` 踩下 `\sustainOn` 时，`\volta 2` 的 `\sustainOff` 仍报 `IR_PEDAL_UNMATCHED_OFF`（一二房踏板状态严格隔离）。

---

### `PEDAL-02` Bravura 1.482 踏板度量、水平防碰撞与统一下方基线 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`，`glyphCount = 108`，`engravingDefaults.pedalLineThickness = 0.16 sp`）与 Gould *Behind Bars* p. 332–335。
- **Bravura 1.482 官方度量真值表 `[VERIFIED-SMUFL]`**：

| `PedalKind` | `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `'on'` | `keyboardPedalPed` | `U+E650` | `[0, -0.032]` | `[4.076, 2.22]` | `4.076` | `2.252` |
| `'off'` | `keyboardPedalUp` | `U+E655` | `[0, 0]` | `[1.8, 1.8]` | `1.8` | `1.8` |

- **布局常量、水平排布与统一基线 `[VERIFY-BOOK]`**：
  1. **`PEDAL_CONSTANTS`**：`glyphScale = 0.80`、`verticalGap = 0.65 sp`、`floorMaxY = -2.6 sp`、`sameOnsetGap = 0.30 sp`、`minHorizontalGap = 0.35 sp`。
  2. **水平锚定与单调防碰撞**：
     - 独立 `'on'` / `'off'` 记号水平光学居中于宿主列 `anchorX`（`gx = anchorX - ((bBoxSW[0] + bBoxNE[0]) / 2) * scale`），且左墨迹夹紧至 `minX >= staffStartX`；
     - 同拍位 `[off, on]` 切分换踏板组：`Ped.` 左墨迹锚于 `onLeftInk = anchorX - 0.35 * onWidth`，`*` 右墨迹紧邻其左保留 `sameOnsetGap = 0.30 sp`（`offRightInk = onLeftInk - 0.30`）；若 `*` 左缘小于 `staffStartX`，整对右移确保不越过系统左界；
     - 系统内全部踏板组按时序从左至右强制维持相邻墨迹间距 `groupMinX >= prevGlyphMaxX + minHorizontalGap (0.35 sp)`。
  3. **统一下方基线与流水线层级**：
     - `layoutSystemPedals` 运行于 `layoutTextAnnotations` 之后、`layoutSystemVoltas` 与 `measureItemsVerticalEnvelope` / `GRAND-02` / `computeItemsFullBBox` 之前；
     - 对同 `(staff, system)` 扫描所有踏板组在水平重叠区间（±`0.1 sp`）上的全部谱表已有墨迹（含谱面、加线、圆滑线、奏法、指法、力度、渐变连线、八度线及罗马数字/数字低音），求解统一水平基线 `baselineY`，使全组满足 `maxY <= -2.6 sp` 且清除重叠最底墨迹至少 `verticalGap = 0.65 sp`；
     - 产出的 `GlyphBox` 使用 `role: 'pedal'`（`.notula-pedal`）、`scale: 0.80`、不设置 `sourceId`（严禁输出 `data-event-id`），支持 Font 与 Standalone `<path>` 渲染并联动 `GRAND-02` 大谱表距与全图边界。
- **可测不变量（Invariants）**：
  - 同 `(staff, system)` 内所有踏板 `GlyphBox` 严格对齐同一 `baselineY`（`|y_i - y_j| <= 0.001 sp`），与上方最底重叠墨迹净空 `>= 0.65 sp` 且 `maxY <= -2.6 sp`。
  - `\sustainOff\sustainOn` 同拍位组间距 `>= 0.30 sp`；相邻踏板组水平间距 `>= 0.35 sp`；首音踏板左缘 `minX >= staffStartX`；`.notula-pedal` 不携带 `data-event-id`；`standalone: true` 下产出 `path.notula-glyph.notula-pedal`。

---

## 6. 琶音记号（Chord Arpeggios: `\arpeggio` / `\arpeggioUp` / `\arpeggioDown`）

### `ARP-01` DSL 后缀语法、Music IR 归一与诊断码 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法与单事件和弦琶音语义约束。
- **定义**：
  1. **支持种类（3 类 `ArpeggioKind`）**：
     - `\arpeggio`（`'normal'`，无方向箭头波浪线，试听按由低到高滚奏）；
     - `\arpeggioUp`（`'up'`，顶部带向上箭头波浪线）；
     - `\arpeggioDown`（`'down'`，底部带向下箭头波浪线）。
  2. **宿主约束与诊断码**：
     - 仅允许附着于音符/和弦语法节点（可与 `~`、`(`、`)`、奏法、力度、踏板、装饰音、文本标注及 `@tag` 交错附着）；
     - 休止符（`r<dur>` / `\measureRest`）附着报 `PARSE_REST_POSTFIX`；空白占位符（`s<dur>`）附着报 `PARSE_SPACER_POSTFIX`；孤立命令报 `PARSE_ORPHAN_POSTFIX`；
     - 显式方向前缀（`^\arpeggio` / `_\arpeggio` 等）报警告 `PARSE_INVALID_ARPEGGIO_PLACEMENT` 并忽略方向按普通后缀处理；
     - 倚音块（`\grace` / `\acciaccatura`）内附着报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  3. **IR 归一（`normalizeArpeggio`）**：
     - 同事件多琶音冲突时，若种类不同报警告 `IR_CONFLICTING_ARPEGGIO` 并保留首个种类；
     - 在和弦同音高去重（`IR_DUPLICATE_PITCH`）之后检查音高数量：若 `notes.length < 2`（单音或去重后仅剩 1 音的和弦如 `<c' c'>`），报警告 `IR_ARPEGGIO_SINGLE_NOTE` 并丢弃琶音；否则写入 `NoteOrChordEventIR.arpeggio: ArpeggioKind`。
- **可测不变量（Invariants）**：
  - `<c' e' g'>2\arpeggio`、`<c' e' g'>2\arpeggioUp`、`<c' e' g'>2\arpeggioDown` 均合法且零诊断。
  - `c'4\arpeggio` 与 `<c' c'>4\arpeggio` 触发 `IR_ARPEGGIO_SINGLE_NOTE` 且 `ev.arpeggio === undefined`；`r4\arpeggio`、`s4\arpeggio`、独立 `\arpeggioUp`、`^\arpeggio` 与 `\grace { c'8\arpeggio }` 分别稳定触发对应诊断码。

---

### `ARP-02` Bravura 1.482 琶音度量、`-90°` 旋转 BBox 与垂直拼贴排版 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`，`glyphCount = 112`）与 Gould *Behind Bars* p. 129–130。
- **Bravura 1.482 官方度量真值表 `[VERIFIED-SMUFL]`**：

| `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) | `advanceWidth` (`sp`) | `anchors.repeatOffset` (`[x, y]`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `wiggleArpeggiatoUp` | `U+EAA9` | `[-0.132, 0]` | `[1.168, 0.476]` | `1.3` | `0.476` | `1.02` | `[1.02, 0]` |
| `wiggleArpeggiatoDown` | `U+EAAA` | `[-0.132, 0]` | `[1.168, 0.476]` | `1.3` | `0.476` | `1.02` | `[1.02, 0]` |
| `wiggleArpeggiatoUpArrow` | `U+EAAD` | `[-0.148, -0.232]` | `[2.104, 0.708]` | `2.252` | `0.94` | `2.104` | `[2.064, 0]` |
| `wiggleArpeggiatoDownArrow` | `U+EAAE` | `[-0.036, -0.172]` | `[2.216, 0.768]` | `2.252` | `0.94` | `2.064` | `[2.064, 0]` |

- **SVG `-90°`（Y-up `+90°` 逆时针）旋转几何与 BBox 变换 `[STANDARD]`**：
  - SMuFL 琶音波浪与箭头字形在字体原点坐标系下水平向右铺排；垂直竖放时 `GlyphBox` 携带 `rotateDeg: -90`（`makeGlyphBox` 同步支持 `rotateDeg?: -90 | 90`），`emitter.ts` 在 `standalone` 模式下发射 `transform="translate(gx,gy) rotate(-90) scale(s)"`、在 `font` 模式下发射 `x="0" y="0" transform="translate(gx,gy) rotate(-90)"`。
  - 对本地未旋转角点 `(u, v) ∈ [bBoxSW[0], bBoxNE[0]] × [bBoxSW[1], bBoxNE[1]]`，SVG `-90°`（即 Y-up `+90°` 逆时针变换 $(u, v) \mapsto (-v, u)$）缩放 `scale` 后的精确 Y-up 包围盒为：
    $$\min X = x - \text{bBoxNE}[1] \cdot s,\quad \max X = x - \text{bBoxSW}[1] \cdot s$$
    $$\min Y = y + \text{bBoxSW}[0] \cdot s,\quad \max Y = y + \text{bBoxNE}[0] \cdot s$$
    （对应 `rotateDeg === 90` 顺时针 $(u, v) \mapsto (v, -u)$：$\min X = x + \text{bBoxSW}[1] \cdot s,\; \max X = x + \text{bBoxNE}[1] \cdot s,\; \min Y = y - \text{bBoxNE}[0] \cdot s,\; \max Y = y - \text{bBoxSW}[0] \cdot s$）。
- **布局常量、垂直拼贴与多声部防碰撞 `[VERIFY-BOOK]`**：
  1. **`ARPEGGIO_CONSTANTS`**：`scale = 1.0`、`toObstacleGap = 0.35 sp`、`verticalOverhang = 0.45 sp`。
  2. **垂直拼贴与居中对齐**：
     - 令最底与最高符头中心为 `botY = heads[0].y`、`topY = heads[last].y`，覆盖目标范围 `[botY - 0.45, topY + 0.45]`（跨度 `targetSpan = (topY - botY) + 0.90 sp`），令拼贴总序列垂直中点对齐 `(botY + topY) / 2`；
     - 波浪步距 `repeatW = gmUp.anchors?.repeatOffset?.[0] ?? gmUp.advanceWidth`（`1.02 sp`）：
       - `'normal'`：`nW = max(2, ceil(targetSpan / repeatW))` 段 `wiggleArpeggiatoUp` 依次向上间隔 `+repeatW`；
       - `'up'`：`arrowLen = gmUpArrow.bBoxNE[0]`（`2.104 sp`），`nW = max(0, ceil((targetSpan - arrowLen) / repeatW))` 段 `wiggleArpeggiatoUp` 接顶部 `wiggleArpeggiatoUpArrow`；
       - `'down'`：`arrowAdv = gmDownArrow.anchors?.repeatOffset?.[0] ?? gmDownArrow.advanceWidth`（`2.064 sp`），底部 `wiggleArpeggiatoDownArrow` 接 `nW = max(0, ceil((targetSpan - arrowAdv) / repeatW))` 段 `wiggleArpeggiatoDown`。
  3. **水平净空、Gourlay 列扩展与复调防碰撞**：
     - 扫描垂直重叠 `[spanMinY - 0.1, spanMaxY + 0.1]` 内的全部 `heads`、`ledgerLines` 与已排布 `accidentals` 取最左墨迹 `obsLeftX`，设 `waveMaxX = obsLeftX - 0.35 sp`，并按箭头翼伸出余量 `maxRightOverhang = max(0, max(-bBoxSW[1] * scale))` 求解共线原点 `originX = waveMaxX - maxRightOverhang`，确保所有子字形 `bbox.maxX <= obsLeftX - 0.35 sp`；
     - 将所有琶音字形纳入 `ColumnLayout.arpeggios` 与 `leftExtent` / `rightExtent`，驱动 Gourlay 水平间距为琶音留出与前音符/小节线之间的宽度；
     - 在复调 `resolveCrossVoiceAccidentals` 完成后二次校验两声部 `arpeggios` 对双声部 `heads`、`ledgerLines` 与错位后 `accidentals` 的水平净空，若侵入则左移对应声部琶音至 `arpMaxX <= obsMinX - 0.35 sp` 并重算列宽；
     - 产出的 `GlyphBox` 使用 `role: 'arpeggio'`（`.notula-arpeggio`），不纳入 `PLAYBACK_OWNED_GLYPH_ROLES`（无 `data-event-id`），同时完整保留 `@hl` `data-hl` / `fill` 教学高亮与 `standalone: true` 矢量 `<path>` 渲染。
- **可测不变量（Invariants）**：
  - 全部琶音字形旋转后 `bbox` 与理论公式误差 `<= 0.001 sp`，且任何子字形（含箭头翼）右缘均满足 `bbox.maxX <= obsLeftX - 0.35 + 1e-6 sp`。
  - 含密集临时记号和弦（如 `<cis' eis' gis' b'>2\arpeggioUp`）与跨声部碰撞列中，琶音绝不与升降号、加线或符头重叠，且 `leftExtent` 防止撞击前一小节线或前驱音符。
  - `.notula-arpeggio` 不携带 `data-event-id`，`font` 与 `standalone` 模式均发射 `rotate(-90)` 且完整支持 `@hl` 着色。

---

## 7. 呼吸记号与顿音（Breath Marks & Caesura: `\breathe` / `\caesura`）

### `PHR-01` DSL 后缀语法、宿主约束与 Music IR 归一 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法与单事件分句呼吸语义约束。
- **定义**：
  1. **支持种类（2 类 `BreathMarkKind`）**：
     - `\breathe`（`kind: 'comma'`，换气逗号 `breathMarkComma`）；
     - `\caesura`（`kind: 'caesura'`，双斜线顿音 `caesura`）。
  2. **宿主约束与诊断码**：
     - 允许作为后缀附着于音符（`note`）、和弦（`chord`）、普通休止符（`r<dur>`）与整小节休止符（`\measureRest`），可与 `~`、`(`、`)`、奏法、力度、渐变连线、踏板、装饰音、琶音、文本标注及 `@tag` 任意交错附着；
     - 空白占位符（`s<dur>`）附着触发警告 `PARSE_INVALID_BREATH_PLACEMENT` 并忽略；
     - 显式方向/连字符前缀（`^\breathe` / `_\breathe` / `-\breathe` / `^\caesura` / `_\caesura` / `-\caesura`）保留记号本身并触发警告 `PARSE_INVALID_BREATH_PLACEMENT`（按默认谱表顶沿分句记号处理）；
     - 孤立命令报 `PARSE_ORPHAN_POSTFIX`；倚音块（`\grace` / `\acciaccatura`）内附着报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  3. **IR 归一（`normalizeBreathMark`）**：
     - 同事件若附着多种呼吸记号，报警告 `IR_CONFLICTING_BREATH_MARK` 并保留首次出现的种类；
     - 写入 `NoteOrChordEventIR.breathMark?: BreathMarkKind` 与 `RestEventIR.breathMark?: BreathMarkKind`。
- **可测不变量（Invariants）**：
  - `c'4\breathe`、`<c' e'>4\caesura`、`r4\breathe`、`\measureRest\caesura` 均合法且零诊断。
  - `s4\breathe` 与 `c'4^\breathe` 触发 `PARSE_INVALID_BREATH_PLACEMENT`；`\grace { d'8\breathe } c'4` 触发 `IR_UNSUPPORTED_GRACE_MARK`；`c'4\breathe\caesura` 触发 `IR_CONFLICTING_BREATH_MARK` 并保留 `'comma'`。

---

### `PHR-02` Bravura 1.482 度量、纯 `sp` 排版与多声部去重 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`，`glyphCount = 114`）与 Gould *Behind Bars* p. 166–168。
- **Bravura 1.482 官方度量真值表 `[VERIFIED-SMUFL]`**：

| `BreathMarkKind` | `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `'comma'` | `breathMarkComma` | `U+E4CE` | `[0.004, 0.008]` | `[0.608, 1.004]` | `0.604` | `0.996` |
| `'caesura'` | `caesura` | `U+E4D1` | `[0, -0.004]` | `[1.536, 2.128]` | `1.536` | `2.132` |

- **纯 `sp` 定位、水平空间预留与复调去重 `[VERIFY-BOOK]`**：
  1. **`BREATH_CONSTANTS` 与垂直基准**：
     - 全部坐标与净空以纯 `sp` 计算：`breathMarkComma` 置于第 5 线（`y = +2.0 sp`）上方外沿，`caesura` 跨第 4–5 线/谱表上沿标准位置放置；
     - 在水平重叠范围内扫描符杠、符干、高加线、符头及同柱奏法等上方墨迹，必要时向上抬升以保持与高音符杠及高音加线的安全净空（`beam clearance`），垂直包络同步计入 `measureItemsVerticalEnvelope` / `GRAND-02` / `SYS-05`。
  2. **右缘水平排布与小节线/后继列预留**：
     - 锚定于宿主列右侧（避开本列符头、符尾、附点、右侧二度假移符头及奏法/弧线端头），通过列/小节水平右延伸预留（`rightExtent` / `barline` 净空）确保字形右缘不与紧邻小节线（含 `:|` / `|:` / `||` / `|.`）或下一拍音符及前导升降号发生碰撞。
  3. **复调去重与中性 SVG 契约**：
     - 当双声部 `<< v1 \\ v2 >>` 在同谱表、同小节、同拍位均标注同位置呼吸/顿音时，按拍位去重仅绘制一枚，避免 `v1`/`v2` 叠印重影；
     - 产出的 `GlyphBox` 使用 `role: 'breathMark'`（`.notula-breath-mark`），不纳入 `PLAYBACK_OWNED_GLYPH_ROLES`（严禁输出 `data-event-id`），同时完整支持 Font `<text>`、Standalone `<path>` 及 `@hl` 着色渲染。
- **可测不变量（Invariants）**：
  - `breathMarkComma` 与 `caesura` 的 `bbox` 严格符合 `spec/smufl-mvp-metrics.json` 实测边界，且全部图形不撞击宿主符头/附点/符杠与后续小节线/音符。
  - 双声部同拍位同时含 `\breathe` 时仅输出 1 枚 `breathMarkComma`；`.notula-breath-mark` 不携带 `data-event-id`。

---

## 8. 杆上震音记号（Stem Tremolos: `\tremolo 8 | 16 | 32`）

### `TREM-01` DSL 后缀语法、斜杠减算规则与 Music IR 归一 `[STANDARD]`
- **出处**：净室原创类 LilyPond 后缀语法；Gould *Behind Bars* p. 224–226。
- **定义**：
  1. **DSL 记法（`TremoloDiv = 8 | 16 | 32`）**：
     - 支持作为后缀附着于音符（`note`）与和弦（`chord`）：`\tremolo 8`、`\tremolo 16`、`\tremolo 32`（可与 `~`、`(`、`)`、`[`、`]`、奏法、力度、渐变连线、踏板、装饰音、呼吸记号、文本标注及 `@tag` 任意交错附着）。
  2. **宿主约束与诊断码**：
     - 参数缺失或非 `8 | 16 | 32` 报 `PARSE_INVALID_TREMOLO`；
     - 显式方向前缀 `^\tremolo` / `_\tremolo` / `-\tremolo` 报警告 `PARSE_INVALID_TREMOLO_PLACEMENT` 并忽略方向；
     - 休止符（`r<dur>` / `\measureRest`）附着报 `PARSE_REST_POSTFIX`；空白占位符（`s<dur>`）附着报 `PARSE_SPACER_POSTFIX`；孤立命令报 `PARSE_ORPHAN_POSTFIX`；
     - 倚音块（`\grace` / `\acciaccatura`）内附着报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略；
     - 同事件多处 `\tremolo` 冲突报警告 `IR_CONFLICTING_TREMOLO` 并保留首个合法分拍值。
  3. **斜杠减算规则（`tremoloStrokeCount(baseDen, div)`）与 coarse 守卫**：
     - 目标总横杠数 `target = (div === 8 ? 1 : div === 16 ? 2 : 3)`，减去宿主基础符杠/符尾数 `beamCountForBaseDen(baseDen)`（`1/2/4 -> 0`、`8 -> 1`、`16 -> 2`、`32 -> 3`）：
       $$\text{strokes} = \text{target} - \text{beamCountForBaseDen}(\text{baseDen})$$
     - 若 `strokes <= 0`（如 `c'8\tremolo 8` 得 `0`、`c'16\tremolo 8` 得 `-1`），发出警告 `IR_TREMOLO_TOO_COARSE` 并忽略（不写入 `ev.tremolo`）；否则写入 `NoteOrChordEventIR.tremolo: TremoloDiv`（如 `c'8\tremolo 32` 减算为 `3 - 1 = 2` 道斜杠）。
- **可测不变量（Invariants）**：
  - `c'1\tremolo 16`、`c'2\tremolo 16`、`c'4\tremolo 32`、`c'8\tremolo 32`（`strokes = 2`）、`<c' e' g'>2\tremolo 8` 均合法且零诊断。
  - `c'8\tremolo 8` 与 `c'16\tremolo 8` 稳定触发 `IR_TREMOLO_TOO_COARSE` 且 `ev.tremolo === undefined`；`c'4\tremolo 64`、`c'4^\tremolo 16`、`r4\tremolo 16`、独立 `\tremolo 16`、`c'4\tremolo 8\tremolo 16` 与 `\grace { c'8\tremolo 16 }` 分别稳定触发对应诊断码。

---

### `TREM-02` Bravura 1.482 度量、纯 `sp` 符干/全音符定位与 SVG 契约 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`，`glyphCount = 117`）与 Gould *Behind Bars* p. 224–227。
- **Bravura 1.482 官方度量真值表 `[VERIFIED-SMUFL]`**（全部原点居中于 `(0, 0)`）：

| `strokes` | `SmuflGlyphName` | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `1` | `tremolo1` | `U+E220` | `[-0.6, -0.372]` | `[0.6, 0.376]` | `1.2` | `0.748` |
| `2` | `tremolo2` | `U+E221` | `[-0.604, -0.748]` | `[0.596, 0.748]` | `1.2` | `1.496` |
| `3` | `tremolo3` | `U+E222` | `[-0.6, -1.12]` | `[0.6, 1.112]` | `1.2` | `2.232` |

- **纯 `sp` 定位、符干加长与成杠净空 `[VERIFY-BOOK]`**：
  1. **`TREMOLO_CONSTANTS`**：`stemTipPad = 0.45 sp`、`headPad = 0.45 sp`、`flagStemExtra = 1.0 sp`、`wholeNoteGap = 0.55 sp`、`scale = 1.0`。
  2. **独立带干音符/和弦（`!isBeamed && unBeamedStem`）**：
     - 记 `dirSign = stemDir === 'up' ? 1 : -1`，最外符头外沿 `headOuterY = stemDir === 'up' ? topHeadStep * 0.5 + 0.5 : botHeadStep * 0.5 - 0.5`，最小所需符干跨度 `reqSpan = gH + headPad + stemTipPad + (unBeamedFlag ? flagStemExtra : 0)`；
     - 若 `|unBeamedStem.y2 - headOuterY| < reqSpan`，自动延长 `unBeamedStem.y2 = headOuterY + dirSign * reqSpan` 并同步垂直平移 `unBeamedFlag`（`y2New - y2Old`）；
     - 震音中心定位在 `(stemCenterXRel, tremY)`：无符尾音符取 `(headOuterY + unBeamedStem.y2) / 2`，带符尾音符取 `headOuterY + dirSign * (headPad + gH / 2 + 0.15)` 避让符尾墨迹。
  3. **全音符（`stemDir === null`）**：
     - 按 `stemRole` 或 `chooseStemDirection(steps)` 决定放置侧 `dirSign`，越过最外符头及对应侧加线 `outerRefY` 留足 `wholeNoteGap = 0.55 sp` 垂直置于 `(headCenterX, outerRefY + dirSign * (wholeNoteGap + gH / 2))`，并将 `tremoloGlyph.bbox` 计入列宽 `leftExtent` / `rightExtent`。
  4. **成杠音组（`beaming.ts` + `systems.ts`）**：
     - `layoutMeasureBeams` 对含震音的成杠组提升最小符干总跨度下限：`minStemSpan = Math.max(minStemSpan, 3.0 + maxTrem * 0.55)`；
     - 符杠斜率与符干确立后，`systems.ts` 按当前音符的 `beamStackH = beamCount * beamThickness + max(0, beamCount - 1) * beamSpacing` 计算最内侧符杠缘 `beamInnerY = bs.y2 - dirSign * beamStackH`，将 `tremolo` 居中于 `(bs.x1, (headOuterY + beamInnerY) / 2)` 并计入障碍供圆滑线/奏法避让。
  5. **SVG / HAST 溯源与矢量输出**：
     - `GlyphBox` 使用 `role: 'tremolo'`（`.notula-tremolo`）与 `sourceId: event.id`，在 Font `<text>` 与 Standalone `<path>` 模式下均输出 `data-event-id`（HAST `dataEventId`），支持 `@hl` 着色与实时试听高亮。
- **可测不变量（Invariants）**：
  - `tremolo1` / `tremolo2` / `tremolo3` 的本地原点居于字形几何中心 `(0, 0)`，`bbox` 与 `spec/smufl-mvp-metrics.json` 误差 `<= 0.001 sp`。
  - 四分/二分/独立八分/成杠八分/十六分震音字形与符头、符尾及最内侧符杠均无垂直重叠（全音符清晰清除外侧加线 `>= 0.55 sp`）；`.notula-tremolo` 在 Font 与 Standalone `<path>` 模式下均携带 `data-event-id` 且无 `<text class="notula-glyph">` 残留。

---

## 9. 黄金测试乐句（Golden Test Snippets）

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

% 3. 跨系统渐变连线、延音包络与中间 \sfz 避让裁剪（显式 \break 触发跨系统拆分）
\clef treble \key c \major \time 4/4
c'2\p\< ~ c'2 ~ | \break c'4 d'4\sfz e'4 f'4\f | g'2\> e'2\! |.

% 4. 大谱表夜曲踏板（Ped. / *、切分换踏板、罗马数字避让与物理延音）
\grandStaff {
  \staff { \clef treble \key g \major \time 3/4 b'4(\p\< d''2\trill | g''4\f) r2 |. }
  \staff { \clef bass \key g \major \time 3/4 g,8\sustainOn_"I" d8 b8 d'8 b8 d8 | c8\sustainOff\sustainOn_"IV" g8 c'8 e'8 c'4\sustainOff |. }
}

% 5. Eb 大调和弦琶音（上行、下行箭头、密集变音避让、踏板联合延音与滚奏）
\grandStaff {
  \staff { \clef treble \key ees \major \time 4/4 <ees' g' bes' ees''>2\arpeggio <bes d' f' aes'>2\arpeggioUp | <ces' ees' ges' bes'>2\arpeggioDown r2 |. }
  \staff { \clef bass \key ees \major \time 4/4 <ees, bes, ees>2\arpeggio\sustainOn_"I" <bes, f aes>2_"V^7" | <g, d g b>2\arpeggio\sustainOff_"V/vi" <ees, bes, ees>2\arpeggio_"I" |. }
}
```
