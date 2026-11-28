# 03. 符干、和弦、附点与休止符规范

本文档定义音符符干方向、SMuFL 锚点精确连接、符干长度、和弦二度音程错位、附点避让以及休止符放置规则。

---

## 1. 符干朝向（Stem Direction）

### `STEM-01` 单音与和弦符干朝向规则 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 21–22、Ross *The Art of Music Engraving* p. 81。
- **定义**：
  - 全音符（`duration == 1`）无符干。
  - **单音（`notes.length == 1`）**：
    - `staffStep >= 0`（位于第 3 线或以上）-> **朝下（`down`）**；
    - `staffStep < 0`（位于第 3 线以下）-> **朝上（`up`）**。
  - **和弦（`notes.length >= 2`）**：设和弦最低音 `sMin`、最高音 `sMax`：
    1. 比较偏离中线距离：`topDist = sMax`（若 `sMax > 0`），`bottomDist = -sMin`（若 `sMin < 0`）；精确使用最远端比较 `if (Math.abs(sMax) > Math.abs(sMin)) -> down`；`if (Math.abs(sMin) > Math.abs(sMax)) -> up`。
    2. **对称平局（`Math.abs(sMax) == Math.abs(sMin)`）**：统一使用全和弦所有音符的 `staffStep` 均值 `meanStep = sum(staffStep) / N`（不混合其他平局规则）：
       - `meanStep > 0` -> **朝下（`down`）**；
       - `meanStep < 0` -> **朝上（`up`）**；
       - `meanStep == 0` -> **默认朝下（`down`）**（与中线默认朝下一致）。
- **可测不变量（Invariants）**：
  - 高音谱号 `b'`（`staffStep = 0`）单音音符符干恒朝下。
  - 高音谱号 `<g' d''>`（`staffStep = -2, +2`，对称平局且 `meanStep = 0`）与 `<g' b' d''>`（`staffStep = -2, 0, +2`，对称平局且 `meanStep = 0`）均恒朝下。
  - 高音谱号 `<g' c'' d''>`（`staffStep = -2, +1, +2`，`meanStep = +1/3 > 0`）恒朝下；`<g' a' d''>`（`staffStep = -2, -1, +2`，`meanStep = -1/3 < 0`）恒朝上。

---

## 2. SMuFL 符干锚点拼接与几何坐标（严禁错位）

### `STEM-02` 符干水平与垂直锚点精确拼接 `[VERIFIED-SMUFL]`
- **出处**：SMuFL Specification（Stem Anchor Semantics）+ `Bravura.json` 真值（`noteheadBlack` / `noteheadHalf`：`width = 1.18`, `stemUpSE = [1.18, 0.168]`, `stemDownNW = [0, -0.168]`, `stemThickness = 0.12`）。
- **核心几何语义（极易出错，必须严格遵守）**：
  - `stemUpSE` 表示**朝上符干底部右下外角**与符头的连接点；因此符干垂直矩形 X 范围覆盖 `[stemUpSE.x - stemThickness, stemUpSE.x]`，即：
    - `stemCenterX = headX + stemUpSE.x - stemThickness / 2`（对 Bravura：`headX + 1.18 - 0.06 = headX + 1.12`）。
    - `stemStartY = headY + stemUpSE.y`（朝上符干起点 `y`，取所有主列/连接符头中最底部或对应音符的起点：`minHeadY + stemUpSE.y`，末端 `stemEndY = maxHeadY + stemLength`）。
  - `stemDownNW` 表示**朝下符干顶部左上外角**与符头的连接点；因此符干垂直矩形 X 范围覆盖 `[stemDownNW.x, stemDownNW.x + stemThickness]`，即：
    - `stemCenterX = headX + stemDownNW.x + stemThickness / 2`（对 Bravura：`headX + 0 + 0.06 = headX + 0.06`）。
    - `stemStartY = headY + stemDownNW.y`（朝下符干起点 `y`：`maxHeadY + stemDownNW.y`，末端 `stemEndY = minHeadY - stemLength`）。
- **与二度错位宽度的数学自洽性验证**：
  - 正常符头左缘在 `headX`，右缘在 `headX + 1.18`。
  - 朝上符干占据 `[headX + 1.06, headX + 1.18]`；若向右错位一个符头，错位符头左缘放置在 `headX + (noteheadWidth - stemThickness) = headX + 1.06`！此时**错位符头左缘与符干左缘完全重合**，共享 `0.12 sp` 符干宽度。
  - 朝下符干占据 `[headX, headX + 0.12]`；若向左错位一个符头，错位符头左缘放置在 `headX - (noteheadWidth - stemThickness) = headX - 1.06`，其右缘在 `headX + 0.12`，**与符干右缘完全重合**！
- **符尾（Flag）锚点连接与实际干端裁剪**：
  - 独立 8/16/32/64/128 分音符（未成符杠组）：名义干端为 `nominalEndY`（由 `STEM-03` 计算）。先将符尾字形的对应锚点对齐至 `(stemCenterX - stemThickness / 2, nominalEndY)`，**再按 SMuFL 锚点符号偏移修正实际绘制的符干末端 `actualEndY`**，确保矩形符干不会凸出弯曲符尾的顶端：
    - 朝上符尾（`flag8thUp` / `flag16thUp` / `flag32ndUp` / `flag64thUp` / `flag128thUp`）：
      - `flagX = (stemCenterX - stemThickness / 2) - anchor.stemUpNW[0]`
      - `flagY = nominalEndY - anchor.stemUpNW[1]`
      - `actualStemEndY = flagY + anchor.stemUpNW[1]`（若 `flagY` 直接对齐 `nominalEndY`，则 `stemUpNW` 处于 `nominalEndY`，即实际符干截在 `flagY + anchor.stemUpNW[1]`，当采用 `flagY = nominalEndY` 放置时符干截于 `nominalEndY + anchor.stemUpNW[1]`；本规范固定**符尾锚点对齐名义干端** `flagY = nominalEndY - anchor.stemUpNW[1]` 使其视觉尖端达到 `nominalEndY`，同时检查符干线不超出字形轮廓顶缘 `flagY + flagBBoxNE[1]`）。
    - 朝下符尾（`flag8thDown` / `flag16thDown` / `flag32ndDown` / `flag64thDown` / `flag128thDown`）：
      - `flagX = (stemCenterX - stemThickness / 2) - anchor.stemDownSW[0]`
      - `flagY = nominalEndY - anchor.stemDownSW[1]`
      - 符干向下截断不超出字形轮廓底缘 `flagY + flagBBoxSW[1]`。

---

## 3. 符干长度（Stem Length）

### `STEM-03` 单音与和弦独立符干长度规则 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 22–24、Ross *The Art of Music Engraving* p. 82–85。
- **定义**：
  - 设和弦外缘符头为：朝上时取最高音 `yTop = sMax * 0.5`（起点在最低音 `yBot = sMin * 0.5`）；朝下时取最低音 `yBot = sMin * 0.5`（起点在最高音 `yTop = sMax * 0.5`）。
  - **标准长度**：`baseLength = 3.5 sp`（即 7 个 `staffStep`，一个八度差的距离）。
  - **多符尾延长**：
    - 8 分音符 / 16 分音符带独立符尾：基础 `3.5 sp`（待核对 16 分是否需微延 `[VERIFY-BOOK]`）；
    - 32 分音符带独立符尾（`flag32ndUp`/`Down`）：`baseLength = 4.25 sp`（`+0.75 sp` 以容纳第三道符尾不撞符头 `[VERIFY-BOOK]`）。
    - 64 分与 128 分音符沿用每增加一道符尾延长 `0.75 sp` 的规则，独立符干分别为 `5.0 sp` 与 `5.75 sp`。
  - **极端音高向中线拉伸（Reach-to-Centerline Rule）**：
    - 朝上音符（`sMax < 0`）若 `yTop + baseLength < 0`（即 `sMax <= -8`，下加二线及更低）：**符干末端必须至少拉长到中线 `stemEndY = 0.0`**！
    - 朝下音符（`sMin > 0`）若 `yBot - baseLength > 0`（即 `sMin >= +8`，上加二线及更高）：**符干末端必须至少拉长到中线 `stemEndY = 0.0`**！
  - **非极端加线微缩（可选传统规则）**：紧贴谱表边缘（如 `|staffStep| == 5` 或 `6`）时标准长度保持 `3.5 sp` 或略缩至 `3.25 sp` `[VERIFY-BOOK]`（MVP 先统一 `3.5 sp`，避免过多特例）。
- **可测不变量（Invariants）**：
  - 任何独立音符/和弦（无论单音还是和弦）：朝上时 `stemEndY >= 0` 对所有 `sMax <= -7` 恒成立，且 `stemEndY - yTop >= 3.5`（无符尾缩减）恒成立。
  - `stemEndY - stemStartY` 符号与朝向一致，且绝对值 `>= 3.5 - 0.168`（含和弦内部跨度）。

- **黄金测试乐句**：`\clef treble c64 g\'\'128` 检查两个方向的符尾锚点与加长符干。

---

## 4. 和弦二度音程避让（Chord Second-Interval Displacement）

### `CHORD-01` 相邻二度（`ΔstaffStep == 1`）符头错位算法 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 47–49。
- **定义**：将和弦内所有音符按 `staffStep` **从低到高排序** `n[0], n[1], ..., n[k-1]`。主列位置为 `dx = 0`。
  - **全音符和弦（无符干）**：无绝对符干侧，**独立处理而不借用 `stemThickness`**：设偏移量 `wholeOffset = noteheadWhole.width`（`1.688 sp`，保证错位符头左缘与主列符头右缘零重叠贴合；若希望紧密略碰边可微调但 MVP 严格保证 BBox 零重叠 `[VERIFY-BOOK]`）。从最底音 `i = 0` 开始向上遍历：若 `n[i].staffStep - n[i-1].staffStep <= 1` 且 `!displaced[i-1]`，将 `n[i]` 向右错位 `dx = +wholeOffset`。
  - **带符干和弦**：设 `offsetMag = noteheadWidth - stemThickness`（Bravura 中为 `1.18 - 0.12 = 1.06 sp`）：
    - **若符干朝上（`up`）**：符干在主列右侧。
      - 从**最底音 `i = 0` 开始向上遍历**：`n[0]` 恒在主列（`displaced[0] = false`）。
      - 对 `i = 1..k-1`：如果 `n[i].staffStep - n[i-1].staffStep <= 1` **且** `!displaced[i-1]`，则将 `n[i]` **向右侧错位** `displaced[i] = true, dx = +offsetMag`；否则 `displaced[i] = false, dx = 0`。
    - **若符干朝下（`down`）**：符干在主列左侧。
      - 从**最高音 `i = k-1` 开始向下遍历**：`n[k-1]` 恒在主列（`displaced[k-1] = false`）。
      - 对 `i = k-2..0`：如果 `n[i+1].staffStep - n[i].staffStep <= 1` **且** `!displaced[i+1]`，则将 `n[i]` **向左侧错位** `displaced[i] = true, dx = -offsetMag`；否则 `displaced[i] = false, dx = 0`。
  - **特殊情况（同音二度/同度 `ΔstaffStep == 0`，如 `<c' cis'>`）**：在单声部同一和弦内若出现同 `staffStep` 不同升降号，按 `ΔstaffStep <= 1` 触发错位以防止两个符头完全重叠。
- **可测不变量（Invariants）**：
  - 对 `<c' d'>4`（高音谱号朝上）：`c'` `dx = 0`，`d'` `dx = +(noteheadWidth - stemThickness) = +1.06`。
  - 对 `<a' b'>4`（高音谱号朝下）：`b'` `dx = 0`，`a'` `dx = -(noteheadWidth - stemThickness) = -1.06`。
  - 对连续四音簇 `<c' d' e' f'>4`（朝上）：`c'=0, d'=+1.06, e'=0, f'=+1.06`（交替错列，无碰撞）。

---

## 5. 附点（Augmentation Dots）

### `DOT-01` 附点垂直定位与和弦避让算法 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 33–35。
- **定义**：
  - **单音（或休止符）**：
    - 若音符在**线间**（`staffStep` 为奇数）：附点 `staffStep` 与音符相同。
    - 若音符在**谱线或加线**（`staffStep` 为偶数）：附点**向上偏移半间** `dotStep = staffStep + 1`（即使符干朝下也通常向上移，除非和弦向下让位）。
  - **和弦多附点冲突消解（无界最近空闲奇数步搜索）**：
    - 将各音按 `staffStep` 从高到低排序处理，维护已占用的 `occupiedDotSteps: Set<number>`（必须全部为奇数线间步长）。
    - 对每个音符 `s`：
      - 首选基准奇数步 `pref = (s % 2 === 0) ? (s + 1) : s`。
      - 若 `pref` 空闲，则占用 `pref`；
      - 若已被占用，则从偏移序列 `[ -2, +2, -4, +4, -6, +6, ... ]`（即以 `pref` 为中心，按 `1, 2, 3...` 个线间距离向内/外交替扩展，优先向内/向下退让以贴近和弦重心）寻找第一个不在 `occupiedDotSteps` 中的奇数步长并占用，确保对任意音数和弦（如 `<b' c'' d'' e''>4.`）永不耗尽候选！
  - **水平位置**：
    - `dotStartX = maxRightInkEdge + 0.45 sp` `[VERIFY-BOOK]`（其中 `maxRightInkEdge` 取该列实际已定位的符头、可能重叠的独立朝上符尾以及 `PAR-01` 右括弧 `parenRightMaxX` 的 BBox 最右缘）。
    - 双附点（`..`）：第二个附点与第一个同行，`dot2X = dot1X + augmentationDot.width + 0.35 sp` `[VERIFY-BOOK]`（`0.4 + 0.35 = 0.75 sp` 步进）。

---

## 6. 休止符（Rests）

### `REST-01` 休止符垂直基准位置 `[VERIFIED-SMUFL]`
- **出处**：SMuFL Specification (`restWhole` / `restHalf` glyph origins) + Gould *Behind Bars* p. 160。
- **定义**：

| 时值 | SMuFL 字形 | `y` 坐标 (`sp`) | 视觉语义验证 |
| :--- | :--- | :--- | :--- |
| `1`（全休止） | `restWhole` (`U+E4E3`) | `+1.0`（第 4 线） | `bBoxSW.y = -0.54, bBoxNE.y = 0.036` -> 从第 4 线下垂悬挂 |
| `2`（二分休止） | `restHalf` (`U+E4E4`) | `0.0`（第 3 线） | `bBoxSW.y = -0.008, bBoxNE.y = 0.568` -> 坐于第 3 线上方 |
| `4`（四分休止） | `restQuarter` (`U+E4E5`) | `0.0` | 垂直居中于第 3 线 |
| `8`（八分休止） | `rest8th` (`U+E4E6`) | `0.0` | 垂直居中于第 3 线 |
| `16`（十六分休止） | `rest16th` (`U+E4E7`) | `0.0` | 原点在第 3 线，向下延伸至 `-2.0` |
| `32`（三十二分休止） | `rest32nd` (`U+E4E8`) | `0.0` | 原点在第 3 线，上下跨度 `[-2.0, +1.704]` |
| `64`（六十四分休止） | `rest64th` | `0.0` | 原点在第 3 线 |
| `128`（一百二十八分休止） | `rest128th` | `0.0` | 原点在第 3 线 |

- **黄金测试乐句**：`r64 r128` 按 `spec/smufl-mvp-metrics.json` 放置两种休止符。

- **休止符附点**：附点放置于固定高度 `y = +0.5 sp`（第 3 间，`staffStep = +1`），双附点复用同一行，水平起点为该休止符实际字形 `BBox.maxX + 0.4 sp` `[VERIFY-BOOK]`。

### `REST-02` 居中整小节休止符（`\measureRest`） `[STANDARD]` / `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* pp. 160–163；SMuFL `restWhole` (`U+E4E3`, `bBoxSW: [0, -0.54]`, `bBoxNE: [1.128, 0.036]`, `width: 1.128`)。
- **DSL 与 IR 规则（上下文隔离与复调冲突）**：
  - 语法：`\measureRest` 不接受显式时值或附点（若后跟整数或附点，解析器报 `PARSE_INVALID_MEASUREREST` 并跳过非法后缀）；支持合法休止符后置修饰（`^"..."`、`_"..."`、`\fermata`、稳态力度 `\ppp`–`\fff`（与常规休止符一致，拒绝起音力度 `\sfz` / `\fp`）与渐强渐弱 `\<` / `\>` / `\!`），拒绝音符专用后缀（跳音、指法、圆滑线、延音线）。
  - **上下文合法性**：`\measureRest` 仅允许出现于**有拍号、非弱起（`pendingPartial === null && activePartialCap === null`）、非自由拍（`!cadenzaActive`）、非连音符（`activeTuplets.length === 0`）的空小节第 0 拍**（`cmp(barPos, ZERO) === 0 && events.length === 0`）；否则发出警告 `IR_MEASUREREST_INVALID_CONTEXT` 并忽略。若有未配对延音线 `~` 连入 `\measureRest`，发出 `IR_UNMATCHED_TIE` 并清除 `pendingTie`。
  - **时值继承隔离**：`\measureRest` 仅填充本小节 `duration = measureTime.measureCapacity`（`RestEventIR.fullMeasure = true`、`baseDen = 1`、`dots = 0`、`beatStart = ZERO`、`pendingAutoClose = true`），**不修改**声部当前的持久默认时值 `currentDurationDen`。
  - **双声部冲突（`IR_MEASUREREST_VOICE_CONFLICT`）**：在同谱表双声部 `<< ... \\ ... >>` 的同一小节内，若某声部含 `\measureRest` 且对向声部含任何非 `spacer` 事件（`ev.kind !== 'spacer'`），发出警告 `IR_MEASUREREST_VOICE_CONFLICT` 并省略冲突的 `\measureRest`（同时清除其上挂接的 hairpin）；允许与纯 `spacer`（如 `s4\mf`）共存。
- **几何居中与宽度规划（`LayoutTree`）**：
  - **字形与垂直基线**：无论单声部或双声部（覆写 `POLY-06` `stemRole` 偏移），`fullMeasure` 休止符恒使用 `restWhole` 悬挂于第 4 线 `y = +1.0 sp` `[VERIFIED-SMUFL]`。
  - **水平刚性杆与宽度预留**：`fullMeasure` 休止符不参与第 0 拍常规音柱 `slice 0` 的左/右 Rod 挤压（仅保留 `beatStart = 0` 于 `measureSlicesX` 供速度记号对齐）；在 `solveSystemMeasures`（同时服务 DP 断行与最终排版）中，为含 `\measureRest` 的小节预留最小内跨度，覆盖居中 `restWhole` 墨迹宽度、附加 `belowLabelLocal` 宽度、`dynamicLocal` 宽度以及 `1.5 sp` hairpin 最小跨度（含两端净空），即使该小节 `slices.length === 0` 或大谱表另一声部正在演奏密集音符亦然 `[VERIFY-BOOK]`。
  - **精确中点对齐（误差 `< 0.001 sp`）**：当小节对齐拉伸（`targetWidth`）、自动/显式断行与小节线位置最终确定后，计算该小节有效净空边界 `[leftBoundX, rightBoundX]`：
    - `leftBoundX` = 该系统小节前导区墨迹右界（含谱号/调号/拍号）或前置反复小节线 `|:` 右界或上一小节闭合小节线右界 / `staffStartX`；
    - `rightBoundX` = 闭合小节线最左墨迹 X（**计入 `:|` / `:|:` 反复圆点**），若末小节闭合线被抑制（如 `Compact` 模式配合 `targetWidth`）则取虚拟右界 `Math.max(closeBar.leftX, staffRightX)`。
    - 调整 `fullMeasure` 休止符列横坐标，使其 `restWhole.bbox` 水平中点 `(minX + maxX) / 2` 严格等于 `(leftBoundX + rightBoundX) / 2`，并同步更新 `placedColumns`、`placedDynamics`、`sliceXByEventId` 与 `anchorXByEventId`，使 `\fermata`、分析标注、力度与 hairpin 均以居中后的休止符为基准。
- **试听时钟（`AUD-01` / `AUD-03`）**：`\measureRest` 按 `measureTime.measureCapacity` 推进共用试听时钟（如 `3/4` 拍 120 BPM 下占 `1.5 s`，附加 `\fermata` 后按 `+0.5x` 占 `2.25 s`），保持视觉中性而不生成 `visualSpans`。
- **可测不变量（Invariants）**：
  - 在 `3/4`、`6/8`、`C|`、`targetWidth` 拉伸、显式/自动断行、`|:` / `:|` 反复小节线及大谱表静默低音声部下，`|(restWhole.bbox.minX + restWhole.bbox.maxX) / 2 - (leftBoundX + rightBoundX) / 2| <= 0.001 sp`。
  - `\measureRest` 后的音符/休止符仍沿用 `\measureRest` 之前的持久时值（如 `c'4` 接下小节 `\measureRest` 再接 `d'`，则 `d'` 仍为四分音符）。

---

## 7. 括弧音符与编辑/暗示音（Parenthesized Noteheads）

### `PAR-01` 括弧音符与编辑/暗示音（Parenthesized Noteheads: `\parenthesize`） `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 82–83, 128；SMuFL Specification + `spec/smufl-mvp-metrics.json`（Bravura 1.482 官方实测真值，`glyphCount = 123`）。
- **Bravura 1.482 字形度量（`[VERIFIED-SMUFL]`）**：
  - `noteheadParenthesisLeft`（`U+E0F5`）：`bBoxSW = [0, -0.724]`，`bBoxNE = [0.436, 0.724]`，`width = 0.436`，`height = 1.448`，`advanceWidth = 0.292`
  - `noteheadParenthesisRight`（`U+E0F6`）：`bBoxSW = [-0.144, -0.724]`，`bBoxNE = [0.292, 0.724]`，`width = 0.436`，`height = 1.448`，`advanceWidth = 0.292`
- **布局计算顺序与单调外推算法（`layoutNoteheadParentheses`）**：
  1. **裸符头优先**：先以裸物理符头完成全部符头定位（含 `CHORD-01` 二度错位）、符干（`STEM-01`–`03`）、独立符尾 / 成杠符干方向净空段与加线（`STAFF-06`）。`PositionedHead.glyph` 始终保持物理符头不变，仅当 `parenthesized === true` 时挂载 `PositionedHead.parentheses?: readonly [GlyphBox, GlyphBox]`。
  2. **低音到高音、左先右后单调外推**：由共享辅助函数 `layoutNoteheadParentheses`（`stems-chords.ts` 主音列与 `grace.ts` 倚音列共用）按 `staffStep` 从低到高依次处理受标记符头，每颗音符先放左括弧（`noteheadParenthesisLeft`）再放右括弧（`noteheadParenthesisRight`），垂直原点 `gy = staffStep * 0.5`，缩放 `scale` 取宿主音 `1.0` 或倚音 `graceScale = 0.65`，并继承对应符头的 `color`、`highlightTag` 与 `sourceId`（或同度合并时的 `sourceIds`）：
     - 光学间隙常量：`opticalGap = 0.12 * scale`（`PAREN_CONSTANTS.opticalGapSp = 0.12 sp` `[VERIFY-BOOK]`）；
     - 左括弧首选原点：`originX_L = H.minX - opticalGap - scale * L.bBoxNE[0]`；
     - 右括弧首选原点：`originX_R = H.maxX + opticalGap - scale * R.bBoxSW[0]`；
     - 若候选括弧在垂直方向上与任意已有障碍物（裸符头、加线、符干、符尾 / 成杠符干清障段、以及已放置的其他 `parentheses`）重叠，则仅沿外侧单调推移直至水平间距 `>= opticalGap`（迭代至不动点，每轮只向外推不回缩）。
     - **孤立黑符头精确参考区间**（`noteheadBlack` 置于 `x = 0`，`scale = 1`，`H = [0, 1.18]`）：
       - 左括弧：`originX_L = 0 - 0.12 - 0.436 = -0.556`，X 墨迹区间严格为 `[-0.556, -0.120] sp`；
       - 右括弧：`originX_R = 1.18 + 0.12 - (-0.144) = 1.444`，X 墨迹区间严格为 `[1.300, 1.736] sp`。
  3. **下游障碍传递、列边界与跨声部联动**：
     - **变音记号、琶音与附点**：将已放置的 `parentheses` BBox 传入和弦变音记号避让列表（`ACC-01`–`ACC-04`，保持 `?` 提示变音自有小括号与变音符号成组）及琶音（`ARP-02`）清障列表；附点水平起点遵循 `dotStartX = max(rightHeadMaxX, flagRightMaxX, parenRightMaxX) + 0.45 sp` `[VERIFY-BOOK]`，并保留 `DOT-01` 行分配规则。
     - **跨声部复调（`POLY-03`、`POLY-04`）**：单音同度合并要求双方 `Boolean(v1.parenthesized) === Boolean(v2.parenthesized)` 一致——全标记同度合并后共享 1 颗符头与 1 对括弧（携带合并 `sourceIds: [v1.id, v2.id]` 并避让双侧符干），混用标记同度保持不合并（`non-merge`）；`resolveVoicePairCollision` 在发生垂直重叠括弧碰撞时继续将右侧声部向外移开，将 `parentheses` 纳入休止符避让障碍，并以含括弧的障碍集重算跨声部变音、琶音与附点。
     - **宽度规划与延音/圆滑线**：括弧墨迹计入 `leftExtent`、`rightExtent`、间距 Rod、DP 断行宽度、调试边界与最终 `LayoutTree` 包围盒；延音线（`resolveTieHeadEdgeX`）与圆滑线/短倚音连线避让规范见 [spec/07-ties-slurs.md](file:///Users/catoarcus/Scores/spec/07-ties-slurs.md)。
     - **SVG 溯源与音频完全中立**：`GlyphBox.role` 新增 `'noteheadParenthesis'` 并加入 `PLAYBACK_OWNED_GLYPH_ROLES`，使 `data-event-id`（及同度合并 `sourceIds`）在 Font 模式与 Standalone `<defs><path>`/`<use>` 模式下均可同步跟随播放高亮；`buildPlaybackTimeline` 对 `\parenthesize` 保持 100% 音频中立（零事件、零起止时间与零力度变化）。
- **可测不变量（Invariants）**：
  - `\clef treble \parenthesize c'4 |.`（孤立四分黑符头，`x = 0`）：左、右括弧相对符头原点的 X 区间分别严格落于 `[-0.556, -0.120] sp` 与 `[1.300, 1.736] sp`（误差 `<= 0.001 sp`）。
  - 同一乐句增删 `\parenthesize` 前后，`buildPlaybackTimeline(ir)` 产出的全部 `events`、`visualSpans`、`totalDurationSec` 与 `bpm` 逐字段深度相等。
  - 双声部 `<< { \parenthesize c''4 } \\ { \parenthesize c''4 } >>` 合并为单一共享符头与单一括弧对且 `sourceIds.length === 2`；`<< { \parenthesize c''4 } \\ { c''4 } >>` 不合并而维持分列。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 二度错位、四音簇与和弦附点
\clef treble \time 4/4
<c' d'>4 <a' b'>4 <c' d' e' f'>4 <c' d' e'>4. |

% 2. 极端低音/高音拉伸至中线与全休止
\clef treble a4 c''''4 r2 r8. r16 |

% 3. 居中整小节休止符（REST-02：含延长记号、分析标注与反复/换行兼容）
\clef treble \time 3/4 \measureRest\fermata | \measureRest_"Tacet" | \measureRest :|

% 4. 括弧音符与编辑/暗示音（PAR-01：跨行延音、和弦内单音琶音、附点与提示变音避让）
\clef treble \key c \major \time 4/4
\parenthesize c''4( \parenthesize des''?4. <e'' \parenthesize f''@primary>8\arpeggioUp) g''4~ |
\parenthesize g''4 a''8 gis''!8 <cis'' \parenthesize c'''>4. r8 |.
```
