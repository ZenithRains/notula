# Spec 11 — 同行双声部（Polyphony）与钢琴大谱表（Grand Staff）

本规范定义 Notula Phase 3（v0.4.0）的同行双声部复调排版（`POLY-01`–`POLY-06`）与多谱表 / 钢琴大谱表系统组装规范（`GRAND-01`–`GRAND-03`）。

---

## POLY-01：多声部有理数时间切片对齐（BeatSlice Alignment）
- **置信度**：`[STANDARD]`
- **规则出处**：Gourlay (1987) *Spacing a Line of Music*; Elaine Gould *Behind Bars* pp. 39–41, 498–503
- **数学定义**：
  1. 在同一小节 `m` 内，所有谱表（`staffId`）与声部（`voiceId`）中的事件按小节内有理数拍位 `beatStart` 归并为严格递增的时间切片序列 `BeatSlice[]`。
  2. 同一 `BeatSlice` 内的所有事件共享同一基准水平坐标 `sliceX`，各列内部变音记号与二度错位仅允许向负方向扩展 `leftExtent` 或按局部偏移展开。
  3. 连续两个切片 `slice[k]` 与 `slice[k+1]` 之间的 Gourlay 理想弹簧宽度取切片差时值 `deltaT = slice[k+1].time - slice[k].time`，而不是单个声部内延续更长音符的时值：
     $$W_{\text{spring}}(k) = s_{\min} \cdot \left(1 + 0.55 \log_2\frac{\Delta t}{d_{\min}}\right)$$
  4. 任意两个相邻切片之间的最小刚性约束（Rod）取所有参与车道 `(staff, voice)` 的交叉包络极大值：
     $$\text{deltaX}(k) = \max_{(s,v)} \left( x_{\text{prev}}(s,v) + \text{rightExtent}_{\text{prev}}(s,v) - \text{leftExtent}_{\text{curr}}(s,v) + \text{minInterColumnGap} \right)$$
- **可测不变量**：
  - 上下两声部（或大谱表高/低音谱表）中同一 `beatStart` 的音柱基准 `x` 严格相等（相差 `0.000 sp`），除显式二度/交错局部碰撞位移外保持垂直对齐。
  - 二分音符对抗四个八分音符时，八分音符声部的连续列按八分音符步距分布，不受另一声部二分音符宽度的整拍挤压。
- **黄金测试乐句**：
  ```lilypond
  \clef treble \time 2/4 << { c''2 } \\ { e'8 f'8 g'8 a'8 } >>
  ```

---

## POLY-02：双声部符干、符杠、延音线与圆滑线极性锁定
- **置信度**：`[STANDARD]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 21–22, 46–48; Ted Ross p. 88
- **数学定义**：
  1. 单声部段落（`\oneVoice` 或未进入 `<< ... \\ ... >>`）保持 `stemRole = 'neutral'`，按单声部规则（距中线最远者定方向，`y >= 0` 朝下）。
  2. 双声部复调块 `<< { ... } \\ { ... } >>` 内：
     - **Voice 1（`v1`）** 强制 `stemRole = 'up'`：符干朝上，单音/群组符杠朝上，单条延音线弧向 `+1`（上方），圆滑线与连音数字括号侧向 `+1`（上方）。
     - **Voice 2（`v2`）** 强制 `stemRole = 'down'`：符干朝下，单音/群组符杠朝下，单条延音线弧向 `-1`（下方），圆滑线与连音数字括号侧向 `-1`（下方）。
- **可测不变量**：
  - `v1` 即使音高位于上加线（如 `a''4`）在双声部小节内符干仍严格朝上；`v2` 即使音高位于下加线（如 `f3`）符干仍严格朝下。
- **黄金测试乐句**：
  ```lilypond
  \clef treble << { b'8 a'8 } \\ { d'8 e'8 } >>
  ```

---

## POLY-03：同谱表双声部符头碰撞与同度合并决策表
- **置信度**：`[VERIFY-BOOK]`（对照 Gould *Behind Bars* pp. 46–52 / Ross pp. 142–147）
- **规则出处**：Elaine Gould *Behind Bars* pp. 46–52
- **决策表**（设 `v1` 最低音谱级为 `v1Min`，`v2` 最高音谱级为 `v2Max`，黑音符头宽 `headW`，符干厚 `stemThickness = 0.12 sp`）：
  1. **三度及以上且无交叉（`v1Min - v2Max >= 2`）**：零水平位移，两声部音柱中心完全垂直对齐（`v1Dx = 0`, `v2Dx = 0`）。
  2. **同度合并（Unison Merge）**：当 `v1` 与 `v2` 均为单音且 `v1Step === v2Step`、同音符头字形（均为实心音符 `>=4` 分或均为二分音符 `2` 分或均为全音符 `1` 分）、同变音记号、同高亮色标签（或均无高亮）、同附点数量，且若两声部均存在显示变音记号时其 `Boolean(cautionary)` 状态一致（若仅一方为 `?` 而另一方为 `!` 须拒绝合并、退回并置错位）：
     - **几何归属与符头保留（`unisonMergedIntoV1`）**：共享单一垂直基准的符头字形归属 `v1`（`heads`、`ledgerLines`、`dots` 及转交后的 `accidentals` 均附加双溯源 `sourceIds: [v1.id, v2.id]`），将 `v2` 标记 `unisonMergedIntoV1: true` 并仅清空 `v2.accidentals` / `v2.ledgerLines` / `v2.dots`——**严禁清空 `v2.heads` 与 `v2.anchors`**（确保下游 `beaming.ts`、`ties-slurs.ts`、`articulations.ts` 完整绘制 Voice 2 的符杠、延音线与奏法），仅在最终组装图元列表（`systems.ts`）时跳过输出 `unisonMergedIntoV1 === true` 列的 `heads`；
     - **独有 `v2` 变音转交与倚音净空**：若 `v1.accidentals.length === 0 && v2.accidentals.length > 0`，将 `v2.accidentals` 附带 `sourceIds: [v1.id, v2.id]` 转移至 `v1`；若 `v1.graceItems.length > 0`，立即向左平移 `v1.graceItems` 以保证最右倚音墨迹与转交变音左缘之间保持 `>= GRACE_CONSTANTS.toHostGap`（`0.45 sp`）净空；
     - **跨声部附点避让对 `v2` 独立符尾**：`resolveCrossVoiceDots` 在计算 `maxRightHeadOrFlag` 时仍检视 `unisonMergedIntoV1` 列的 `v2.unBeamedFlag`，避免共用附点撞击 `v2` 朝下独立符尾。
  3. **不可合并同度（`v1Step === v2Step` 但形状不同如二分音符对四分音符，或变音/`!` vs `?`/高亮冲突）**：
     - 保留两枚音头，将 `v2` 整体右移 `dx = v1HeadMaxX + 0.10 sp`（全音符或二分/四分清晰并置无重叠）。
  4. **标准二度相撞（`v1Min - v2Max === 1`）**：
     - 保持 `v1` 基准 X 不动，将 `v2`（朝下声部）右移 `dx = headW - stemThickness`（对 `noteheadBlack` 为 `1.18 - 0.12 = 1.06 sp`），使朝上声部左侧附干与朝下声部右侧附干沿同一垂直线（Collinear Stems）完美衔接，两音头斜贴不相交。
  5. **声部交叉或逆向二度（`v2Max > v1Min` 且不可同度合并）**：
     - 朝下声部 `v2` 居左（`dx = 0`），朝上声部 `v1` 右移 `dx = v2HeadMaxX + 0.15 sp`，确保两声部符干彼此完全绕开对方音头墨迹而不穿过音头。
- **可测不变量**：
  - `<< { c'4 } \\ { c'4 } >>` 仅产生 `1` 个 `notehead` 字形和 `2` 条相反方向的 `stem`。
  - `<< { c'2 } \\ { c'4 } >>` 产生 `2` 个 `notehead` 字形且边界框互不重叠。
  - `<< { e'4 } \\ { d'4 } >>` 两条符干满足 `|v1Stem.x1 - v2Stem.x1| < 0.01 sp`。
  - `<< { c'4 } \\ { e'4 } >>` 两声部各自符干不贯穿对方音头 `bbox`。
- **黄金测试乐句**：
  ```lilypond
  \clef treble \time 4/4 << { c'4 e'4 c'2 } \\ { c'4 d'4 e'4 c'4 } >>
  ```

---

## POLY-04：跨声部变音记号全包避让
- **置信度**：`[VERIFY-BOOK]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 80–82
- **数学定义**：
  1. 在水平位移 `POLY-03` 确定之后，汇总 `v1` 与 `v2` 所有已定位音头与加线作为共同障碍集合，执行跨声部变音记号列防撞。
  2. 先排布最靠外/较高声部的变音记号（或按全局外缘向内排布），后排布 `v2` 变音记号；对于由 `accidentalParensLeft` + 记号 + `accidentalParensRight` 组成的括号提示单元（`ACC-07`），在 `resolveCrossVoiceAccidentals` 中归组为统一合并包围盒的**原子移动单元**；若与先置变音记号/音头/加线水平距离 `< accColumnGap (0.18 sp)` 或 `< accidentalToNoteGap (0.28 sp)` 且垂直重叠（加 `accVerticalPad = 0.15 sp`），则将整组原子单元同步向左推移同一 `dx` 至清零碰撞为止，并更新对应列的 `leftExtent`。
- **可测不变量**：
  - `<< { fis'4 } \\ { dis'4 } >>` 两枚升号在 `LayoutTree` 中的二维 BBox 严格不相交，水平间距 $\ge 0.18\text{ sp}$。

---

## POLY-05：跨声部附点联合避让
- **置信度**：`[STANDARD]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 34–35
- **数学定义**：
  1. 同一拍位若两声部中任一声部含附点，联合附点起始横坐标 `dotStartX` 须位于两声部所有音头及独立符尾最右缘 `maxRightInk + 0.45 sp` 之后。
  2. 若同度合并或邻近二度的上下音皆带附点且落在同一 `staffStep`，优先将 `v1` 附点置于 `step + 1`、`v2` 附点置于 `step - 1`（或避让已占用间位），保证 `dot` 之间 `|y_1 - y_2| >= 1.0 sp`。
- **可测不变量**：
  - 同一 `BeatSlice` 内不同附点的 `bbox` 互不交叠，且全部位于两声部所有音头墨迹右侧。

---

## POLY-06：双声部休止符垂直定位与动态推离
- **置信度**：`[VERIFY-BOOK]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 161–164
- **数学定义**：
  1. 单声部休止符维持原定位：`restWhole` 挂第 4 线（`y = +1.0`），其余居中线（`y = 0.0`）。
  2. 双声部内休止符按 `stemRole` 初始偏移：
     - `v1`（`'up'`）：`restWhole` / `restHalf` 置于 `y = +2.0 sp`，四分及更短休止符置于 `y = +1.5 sp`。
     - `v2`（`'down'`）：`restWhole` 置于 `y = -1.0 sp`，`restHalf` 置于 `y = -2.0 sp`，四分及更短休止符置于 `y = -1.5 sp`。
  3. 若同拍位对向声部音头/符干与休止符二维扩展 BBox（含上下 `0.30 sp` 安全裕量）发生交叠，按所在声部极性以 `1.0 sp` 整数倍向外逐级推离，直至无重叠；若 `restWhole` / `restHalf` 被推至五线谱外（`|y| >= 3.0 sp`），随休止符自动绘制一条短辅助线。
- **可测不变量**：
  - `<< { r4 e'4 } \\ { c'4 r4 } >>` 中，`v1` 休止符原点 `y > 0`，`v2` 休止符原点 `y < 0`，且均不与对向音符碰撞。

---

## GRAND-01：多谱表同步前导区列对齐
- **置信度**：`[STANDARD]`
- **规则出处**：Elaine Gould *Behind Bars* pp. 500–504
- **数学定义**：
  1. 同一系统（System）内所有并行谱表在每小节前导区执行列对齐：
     - **谱号列**：所有显示谱号均从同一左缘 `staffStartX + leftPad` 起算，取各谱表谱号最大右缘 `maxClefRight`。
     - **调号列**：所有显示调号从 `maxClefRight + clefToKeyGap` 起算，取各谱表调号最大右缘 `maxKeyRight`。
     - **拍号列**：所有显示拍号居中于同一中心槽位 `slotCenter = maxKeyRight + toTimeSigGap + maxTimeSlotW / 2`。
     - **首音柱起点**：统一设为 `preambleRightEdgeX + preambleGap`，保证不同调号/谱号宽度组合（如高音谱号 vs 低音谱号）下的第 1 拍严格纵向对齐。
- **可测不变量**：
  - 高音谱号（Treble）与低音谱号（Bass）大谱表第 1 小节，两谱表首音切片基准 X 与拍号中心 X 严格相同（误差 `< 1e-6 sp`）。

---

## GRAND-02：动态谱表间距（Dynamic Inter-Staff Spacing）
- **置信度**：`[VERIFY-BOOK]`
- **规则出处**：Elaine Gould *Behind Bars* p. 499
- **数学定义**：
  1. 对同一系统内第 `s-1`（上方）与第 `s`（下方）两条相邻谱表，先分别在局部 `y = 0` 坐标系完成内容（含音头、加线、符干、延音线、圆滑线、倚音、指法与分析标签）排版，获得上方谱表下包络 `staffMinY[s-1]` 与下方谱表上包络 `staffMaxY[s]`。
  2. 两谱表中心线间距由基本视觉地板与墨迹避让共同决定：
     $$D_s = \max\left(10.0,\; (- \text{staffMinY}[s-1]) + \text{staffMaxY}[s] + 1.4\right)$$
  3. 垂直中心线满足 `yOffset[0] = 0`，`yOffset[s] = yOffset[s-1] - D_s`。
- **可测不变量**：
  - 正常音域大谱表两谱表中心间距 $= 10.0\text{ sp}$（两条谱表内边缘净空 $6.0\text{ sp}$）。
  - 高音谱表出现极低加线音（如 `f3`）与低音谱表出现极高加线音（如 `g4`）相对时，间距自动突破 `10.0 sp`，保证墨迹净空 $\ge 1.4\text{ sp}$。

---

### 跨谱表路由与垂直间距

在双谱表 `\grandStaff` 内，`\staffUp` 与 `\staffDown` 设置当前声部后续音符和和弦的目标谱表，跨小节及顺序块延续。复调分支独立维护该状态。源谱表、声部、音名、MIDI、时间与事件标识保留。休止符和占位符留在源谱表。倚音体内的切换触发解析诊断，其他谱表组内的切换触发 `IR_CROSS_STAFF_OUTSIDE_GRAND_STAFF`。

同步小节后，按目标谱表调号、拍点及谱内并发声部重算可见临时记号。切换后的音高按目标谱号和演奏者指定的八度移调定位。按目标谱表及拍点处理列碰撞；若同拍多于两列，先处理反向符干对，再将其余列移至已有墨迹右侧。同一谱表上的成杠组沿用常规排版。

应用 `BEAM-07` 时，先求横向位置及两谱的局部墨迹包络。设 `l` 为下谱局部坐标中主杠允许的最低中心，`u` 为上谱局部坐标中主杠允许的最高中心。二者合并杠层厚度、墨迹净空、符干最短距离与震音余量。没有横向重叠的组保留各自的主杠中点，且满足 `D >= max(2*l - U - B, U + B - 2*u) + abs(deltaY)`。

将水平跨度重叠或相距至多 `0.3 sp` 的组按左端从左到右处理。每遇到重叠的前组，当前组的完整杠带置于其上方，垂直净空至少 `0.45 sp`。令 `c_i` 为平移前的主杠中心，`u_i` 和 `l_i` 为计入斜杠半高差后的中心界限。同一重叠连通分量要求 `D >= max_i(c_i - u_i) + max_i(l_i - c_i)`，用共同平移平衡两侧余量。所有分量的间距下界与 `GRAND-02` 的常规下界取最大值。

用最终谱表偏移构造符杠与符干，再定位震音、延音线、圆滑线、力度及分析标注。延音线与符杠相交时沿杠带一侧或端点绕行。谱间力度及渐变线受阻时移到所属谱表外侧，并避开该侧已有的力度及渐变线。分析标注按最终符干笔画宽度和符杠墨迹留出净空。最终墨迹全部计入 `SYS-05`。

黄金乐句 `\grandStaff { \staff { \clef treble s4 } \staff { \clef bass g''32[ \staffUp c,32] s8. } }` 应自动扩大谱距并保留两条 `3.75 sp` 符干。

黄金乐句 `\grandStaff { \staff { \clef treble \time 3/32 e'32[ \staffDown g32 \staffUp e'32] } \staff { \clef bass \time 3/32 g32[ \staffUp e'32 \staffDown g32] } }` 应在谱间容纳两组三级杠带，保持符干最短距离和至少 `0.45 sp` 的杠带净空。

---

## GRAND-03：参数化大括号、系统连接线与贯通小节线
- **置信度**：`[VERIFY-BOOK]`（SMuFL 字体缩放大括号在不同字高下易比例失真，规范选用纯 `sp` 参数化双 S 三次贝塞尔路径）
- **规则出处**：Ted Ross *The Art of Music Engraving* pp. 166–169; Elaine Gould p. 498
- **数学定义**：
  1. 当存在多谱表系统时，系统左端在 `x = staffStartX + thinBarlineThickness / 2` 绘制贯穿最上谱表顶线（`yTop = yOffset[0] + 2 + staffThickness / 2`）至最下谱表底线（`yBot = yOffset[last] - 2 - staffThickness / 2`）的左边界垂直连接线。
  2. 当 `groupKind === 'grandStaff'` 时：
     - 所有系统左端前移 `staffStartX = 1.50 sp`，于 `xRight = staffStartX - 0.40 = 1.10 sp` 左侧生成宽 `w = 1.05 sp` 的参数化双 S 变宽花括弧（`BraceShape`，涵盖 `minX = 0.05 sp .. maxX = 1.10 sp`），其上下两半关于大谱表中点 `yMid = (yTop + yBot) / 2` 严格对称。
     - 小节线（`|`, `||`, `|.`, `|:`, `:|`, `:|:`）贯通 `yBot .. yTop` 全高；反复小节线圆点 `repeatDot` 同步绘制在**每一条**谱表中心线 `±0.5 sp` 位置。
  3. 当为单谱表（`groupKind === 'single'`）且无左侧括号需求时，保持 `staffStartX = 0.0 sp` 与既有 Phase 1/2 坐标完全一致。
- **可测不变量**：
  - `\grandStaff` 产出的每个系统均包含 1 个 `BraceShape`，且其 `bbox.minX >= 0`、`bbox.maxY` 等于顶谱顶线、`bbox.minY` 等于底谱底线。
  - `|:` / `:|` 大谱表反复小节线总计生成 $2 \times \text{staffCount}$ 枚 `repeatDot`。
- **黄金测试乐句**：
  ```lilypond
  \grandStaff {
    \staff { \clef treble \key g \major \time 3/4 |: d''4 g'2 :| }
    \staff { \clef bass \key g \major \time 3/4 |: b2. :| }
  }
  ```
