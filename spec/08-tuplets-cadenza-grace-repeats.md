# 08. 连音符、自由拍华彩、倚音、反复线与 `\relative` 规范

本文档定义教育谱例与华彩（Cadenza）片段的核心表达力规则：任意连音符、`\cadenzaOn` 自由拍、倚音与短倚音、反复小节线、`\relative` 语法糖以及强制/提示临时记号 `!` / `?`。

---

## 1. 任意连音符（Tuplets）

### `TUP-01` `\tuplet N/M { ... }` 语法与有理数时值缩放 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 195–210、本仓库 `IR-01` 精确有理数模型。
- **DSL 定义**：
  - `TupletStmt := "\tuplet" PositiveInt "/" PositiveInt "{" Statement* "}"`
  - 语义：`N` 个记谱音符占用原本 `M` 个同级音符的时值（如 `\tuplet 3/2 { c'8 d' e' }` 表示 3 个八分音符占 2 个八分音符的时间 = `1/4`；`\tuplet 5/4 { c'16 d' e' f' g' }` 表示 5 个十六分音符占 4 个十六分音符 = `1/4`）。
  - 校验：`N >= 2`、`M >= 1`，且满足安全整数与比例上限 `Number.isSafeInteger(N) && Number.isSafeInteger(M) && N <= 1024 && M <= 1024`（否则报 `PARSE_INVALID_TUPLET_RATIO`）；禁止空花括号 `{}`（报 `IR_EMPTY_TUPLET`）。
- **IR 缩放规则（含 `SAFE-01` 有理数可表示性约束）**：
  - 定义比例因子 `tupletRatio = tryRational(M, N)`；在嵌套连音符中通过 `tryMul(scale, tryRational(M, N))` 累乘，并在事件时值乘法与小节 `barPos` 累加（`tryAdd`）中全程校验未超出 `Number.MAX_SAFE_INTEGER`。
  - 若分母或中间乘积溢出安全整数范围，发出诊断 `IR_RATIONAL_OVERFLOW`（附带 `stmt.span`）并安全跳过/回退，绝不抛出 `RangeError`。
  - 若允许嵌套连音符，内层事件累乘外层 `tupletRatio`；但在 MVP 几何层仅绘制最外层或非重叠括号（若发现嵌套连音符发出告警 `IR_NESTED_TUPLET`）。
  - 对连音符内部每个音符/和弦/休止符事件：`effectiveDuration = baseEventDuration * tupletRatio`，`baseDen` 保持不变以决定符头/符杠层数（如 `\tuplet 3/2 { c'8 d' e' }` 三音均因 `baseDen === 8` 成杠，而 `\tuplet 3/2 { c'4 d'8 }` 仅一音可成杠），**`effectiveDuration` 用于累加 `barPos` 与 Gourlay 水平间距计算**！
  - **连音符符杠边界隔离**：自动符杠绝不跨越 `\tuplet` 进出边界合并相邻普通音符；单一 `\tuplet` 内部的连续可成杠音符（包含五连音/七连音等华彩连音群）在未跨拍/自由拍下保持为一个完整符杠组。
  - 组尾 `}` 恰好满拍时保留 `pendingAutoClose = true`，交由紧随的小节线消费或下一事件触发隐式闭合；若连音符跨小节，保留同一连音组 ID 并在小节线处断杠且强制显示括号。
  - **上下文与多声部/多谱表拍号校验**：
    - 连音符 `\tuplet { ... }` 内部禁止嵌套同谱表复调块 `<< ... >>`：遇到时发出警告 `IR_POLYPHONY_IN_TUPLET`；
    - 同谱表复调 `<< ... >>` 内若 Voice 1 与 Voice 2 显式或当前生效拍号不一致（包括仅含指令的 `<< { \time 3/4 } \\ { \time 3/4 } >>` 与分歧情况），发出警告 `IR_POLYPHONY_TIME_MISMATCH` 并保留 Voice 1 拍号，同时纯指令复调块将 Voice 1（或唯一权威分支）的 `\time` 状态向后传播；
    - 多谱表（如 `\grandStaff`）同索引小节的拍号若与第 1 谱表不一致，发出警告 `IR_STAFF_TIME_MISMATCH`。
  - **可测不变量**：`\tuplet 3/2 { c'8 d' e' }` 三音总时值精确等于 `1/4`（分母 `4`，分子 `1`，零浮点误差）；`\tuplet 5/4 { c'16 d' e' f' g' }` 五音总时值精确等于 `1/4`；深层嵌套连音符导致分母超出 `Number.MAX_SAFE_INTEGER` 时稳定发出 `IR_RATIONAL_OVERFLOW` 且零未捕获异常。

### `TUP-02` 连音符括号与 SMuFL 数字几何 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`tuplet0`..`tuplet9`、`tupletColon`、`tupletBracketThickness = 0.16`）、Gould *Behind Bars* p. 196–200。
- **Bravura 度量注意（极关键）**：
  - 实测 Bravura 1.482 的 `tuplet0`..`tuplet9` 实际高度为 `1.488..1.532 sp`，`tupletColon` BBox 为 `[0.04, 0.232]` 至 `[0.484, 1.072]`——**数字与冒号共用基线，不在垂直中心**！
  - 多位数字及冒号串先按各自 `advanceWidth` 水平步进排版，计算整串**合并墨迹包围盒** `[inkMinX, inkMaxX, inkMinY, inkMaxY]`，将整串在水平与垂直方向分别以各自墨迹中心对齐括号缺口中点 `(midX, lineY)`：`glyphY = lineY - (inkMinY + inkMaxY) / 2`。
- **括号省略判定（先定成杠，再判括号）**：
  - 必须在 `BEAM-01` 完成最终符杠分组之后判定：当且仅当连音符事件 ID 集合**严格等于（exact match）**某一最终主符杠组的全部事件 ID 集合（含顺序，绝不可为真子集）且数字置于符杠侧时，**省略连音括号**，仅在符杠中点外侧放置数字（间距 `tupletNumToBeamGap = 0.45 sp` `[VERIFY-BOOK]`）。
  - 其余情况（如 `\tuplet 3/2 { c'4 d'8 }`、含休止符、或被更长符杠覆盖的局部子集）必须绘制**断口斜括号**。
- **断口括号几何**：
  - 放置侧：若组内主符干全朝上，通常放符杠/符干侧（或按一致朝向：符杠侧优先，无符杠全朝上时放符头侧还是符干侧？Gould p. 198：无符杠时放符头侧或统一放上方 `above`；有统一符杠时放符杠侧。为清晰且避免穿越音符，MVP 规定：**若全组符干一致，放符干侧；混合朝向或含全音符/休止符放上方 `+1`**）。
  - 括号起止 X：`x0 = firstCol.stemOrHeadLeftX`，`x1 = lastCol.stemOrHeadRightX`；若起止端点跨度极短或因跨系统折行在本系统内仅余 **1 个单音分段**（`tup.eventIds.length >= 2 && entries.length >= 1`），仍须渲染延续数字与短臂斜括号，并保证最小跨度 `x1 - x0 >= max(1.5, inkW + numeralPadding + 0.6)`、斜率安全（单列 `slope = 0`）与断口半宽 `min(xSpan / 2 - 0.15, inkW / 2 + numeralPadding / 2)`，确保两位数字或 `N:M` 冒号记号绝不与括号折钩重叠。
  - 斜率匹配组内两端外包斜率并限幅 `|slope| <= 0.35`，在距离组内所有音符/符干/符杠外轮廓至少 `tupletClearance = 0.55 sp` `[VERIFY-BOOK]` 处拉出主线，两端向内折出垂直钩 `hookLength = 0.65 sp` `[VERIFY-BOOK]`。
  - 中段断开留出 `numeralWidth + 0.60 sp` 空白居中放置数字（默认显示 `N`，若 `M` 不是常见幂次基准时可选显示 `N:M`）。

---

## 2. 自由拍华彩（Cadenza Mode）

### `CAD-01` `\cadenzaOn` / `\cadenzaOff` 自由拍模式 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 566（无拍号自由华彩段）、本仓库战略边界。
- **定义**：
  - 遇到 `\cadenzaOn` 时：
    1. 关闭自动满拍闭合（不再因 `barPos >= measureCapacity` 自动插小节线或报 `IR_MEASURE_OVERFLOW`）；若在曲首首音之前且未显式书写 `\time`，自动隐藏隐式默认 `4/4` 拍号；
    2. 禁止自动将超长华彩音群跨拍拆分；在 `\cadenzaOn` 期间，优先尊重手动 `[` `]` 与 `\tuplet` 边界（连音符内部可成杠音符保持完整一组），未加标记的普通连续可成杠音符按每 4 音或遇到四分/休止符自然成组 `[VERIFY-BOOK]`；
    3. 遇到显式 `|` / `||` / `|.` / `|:` / `:|` 时，正常闭合当前段落并清空 `barState`（不报 `IR_INCOMPLETE_MEASURE`）；
  - 遇到 `\cadenzaOff` 时：若当前华彩段有未闭合音符，按隐式小节线闭合（不报不足拍警告）或等待下一个 `|`，然后恢复常规 `\time` 拍号容量校验。
  - 支持渲染选项 `hideTimeSig?: boolean`（配合无拍号华彩谱例隐藏前导区拍号）。

---

## 3. 倚音与短倚音（Grace Notes & Acciaccatura）

### `GRC-01` `\grace { ... }` / `\acciaccatura { ... }` 语法与零拍语义 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 126–133。
- **DSL 与 IR 定义**：
  - `GraceStmt := ( "\grace" | "\acciaccatura" ) "{" Statement* "}"`
  - 花括号内仅允许 `NoteEvent`、`ChordEvent`、临时升降与 `[` `]` 手动符杠（禁止嵌套 `\grace`、休止符或 `\time`，遇到则报语义错误忽略）。
  - **零逻辑时值与归属铁律**：
    - 倚音消耗 `0/1` 主拍时间（不推进 `barPos`），**组内维护独立于主声部的局部持久时值**；
    - 倚音**绝不参与 Gourlay 基准 `d_min` 统计**与弹簧分配（否则 32 分倚音会把全曲常规音符撑得过宽！）；
    - 倚音群挂接在紧随其后的宿主音符/和弦事件的 `gracePrefix` 字段上，**归属宿主所在小节的 `barState`**（故小节首倚音先使用复位后的 `barState` 并更新之，如 `cis'1 \grace { cis'32 } cis'2` 中倚音出升号而宿主省略升号）；若后面紧跟休止符、小节线或 EOF 而无宿主音，报 `IR_ORPHAN_GRACE` 警告并直接跳过（不污染后续 `barState`）。

### `GRC-02` 倚音缩放几何、手动分杠与紧凑间距 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 127–131、本仓库 `DOT-01` / `BEAM-01` 规范。
- **定义**：
  - 缩放系数 `graceScale = 0.65` `[VERIFY-BOOK]`：
    - 符头、临时记号、附点（`augmentationDot`）、符尾、加线伸出量均按 `0.65` 等比缩放（`GlyphBox.scale = 0.65`，`bbox` 同步缩放）；
    - **缩放附点排布（`DOT-01`）**：完整支持 `GraceEventIR.dots`（`0 | 1 | 2`），沿用 `DOT-01` 避线规则（谱线偶数 `staffStep` 上移 `+1` 且和弦附点去重递增步位），置于最右符头 `maxX` 右侧（若为未成杠带符尾单音且符尾水平/垂直覆盖附点步位，须追加避让 `flag.bbox.maxX`），并将全部附点 `bbox` 纳入列 `rightExt`；
    - 符干默认**统一朝上**（`up`），未成杠二分/四分/8/16/32 分倚音符干长度 `3.5 * 0.65 = 2.275 sp`（最低达到 `y >= 0`），符干粗细动态按 `metrics.engravingDefaults.stemThickness * 0.75` 计算（Bravura 默认 `0.12 * 0.75 = 0.09 sp`）`[VERIFY-BOOK]`；全音符倚音（`baseDen === 1`）无符干但保留缩放附点。
  - **手动 `[` `]` 分杠与成杠资格隔离**：
    - 仅 `baseDen ∈ {8, 16, 32}`（`beamCount >= 1`）具备成杠资格；IR 层优先划定手动 `[` `]` 边界，再将剩余相邻且同块内的连续可成杠音符（长度 `>= 2`）赋予同一 `graceBeamGroup`；
    - 全音符（`baseDen = 1`）、二分/四分（`baseDen ∈ {2, 4}`）及孤立单音 8/16/32 分倚音（`graceBeamGroup === undefined`）**绝不自动连杠**，分别按无干全音符、光杆二分/四分音符与带缩放 SMuFL 独立符尾（`flag8thUp`/`flag16thUp`/`flag32ndUp`）单独渲染（若未提供新分组字段的既有手写 IR，自动按连续 `beamCount >= 1` 回退成杠）；
    - 每个连续 `len >= 2` 且共享同一 `graceBeamGroup` 的成杠段独立构建倾斜符杠（`|slope| <= 0.35`，`minSpan = (2.5 + max(0, maxBeams - 1) * 0.5) * 0.65 sp`，符干裁切至主符杠中线 `topY - bThick / 2`），并调用 `beaming.ts` 共享函数 `buildBeamSegmentsFromCounts(runBeamCounts, runStemXs, BEAM_CONSTANTS.idealBeamletLength * 0.65)` 绘制主杠、次级符杠与断杠小符杠（`beamlet`，`role: 'beam'` 平行四边形）。
  - **全墨迹水平紧凑排布（并入宿主刚性 Rod）**：倚音组自身采用紧凑间距（内部净空 `graceColGap = 0.45 sp` `[VERIFY-BOOK]`），在平推对齐宿主之前，必须将 `stemThickness / 2`、`slashThickness / 2`、全部附点、符尾、断杠小符杠及成杠斜线的真实左右墨迹边界计入 `groupLeft` / `groupRight`；随后整体以 `shiftToHost = hostLeftInkX - 0.45 - groupRight` 锚定于宿主最左墨迹（**包含宿主临时记号与加线**）左侧，严格保证 `graceToHostGap = 0.45 sp` `[VERIFY-BOOK]` 净空，并返回覆盖全部平移后图元的真实 `leftExtent`。

### `GRC-03` 短倚音（Acciaccatura）斜线几何 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`flag8thUp.graceNoteSlashSW = [-0.644, -2.456]`, `graceNoteSlashNE = [1.284, -0.796]`）。
- **定义**：
  - **单块单斜线原则**：按 `graceBlockId` 分组，每个 `acciaccatura === true` 的 `\acciaccatura { ... }` 块仅输出**一条**线宽 `slashThickness = 0.10 sp` 的 `graceSlash`，挂接在该块内**第一个带符干（`baseDen !== 1`）的单音或成杠段**上：
    1. **单音未成杠 8 分短倚音（`baseDen === 8`）**：放置缩放后的 `flag8thUp` 后，直接读取 `flag8thUp` 的 `graceNoteSlashSW` 与 `graceNoteSlashNE` 锚点（乘以 `graceScale` 叠加至 `flagGlyph` 原点），输出携带 `sourceId: ev.id` 的 `graceSlash`。
    2. **单音未成杠二分/四分/16/32 分短倚音**：由于二分/四分无符尾且 `flag16thUp`/`flag32ndUp` 无 `graceNoteSlash` 锚点，以该音符符干中上部 `(stemX, stemEndY - 0.55 * graceScale)` 为中心，绘制从 `(-0.65, -0.55)` 到 `(+0.75, +0.55)`（单位 `sp`，乘以 `graceScale`）穿过符干的固定对角斜线（携带 `sourceId: ev.id`）。
    3. **成杠短倚音段（`len >= 2`）**：在首音符干与主符杠交点处绘制固定对角斜线（从 `(x0 - 0.5 * sc, topY0 - 1.1 * sc)` 至 `(x0 + 0.9 * sc, topY0 + 0.35 * sc)`，`[VERIFY-BOOK]`），不附带单一 `sourceId`。

### `GRC-04` 短倚音自动附着圆滑线（Acciaccatura Slurs）`[STANDARD]`
- **出处**：Gould *Behind Bars* p. 127–131（短倚音至宿主音的规范弧线连接）、本仓库 `TIE-04` 变宽双贝塞尔模型。
- **定义**：
  - **触发条件与归属**：仅由 `\acciaccatura { ... }`（`acciaccatura === true`）自动触发；普通 `\grace { ... }`（`acciaccatura === false`）**绝不**生成自动短倚音圆滑线。当宿主音符前挂载多组连续倚音时，取**最后一个** `acciaccatura === true` 块（按 `graceBlockId` / `graceBeamGroup` 分组）的**首列**最低符头作为起点锚定源（`ColumnLayout.acciaccaturaSlurSource`）。
  - **端点与朝向（`dir = -1`）**：
    - 起点 `p0`：`p0.x = colX + src.x`（首短倚音最低符头水平中心），`p0.y = src.minY - 0.22`（位于符头下方，与统一朝上的倚音符干相反）；
    - 终点 `p3`：`hostHead = col.heads[0]`（宿主最低符头）；当宿主符干朝下（`stemDir === 'down'`）时 `p3.x = colX + hostHead.glyph.bbox.minX + 0.12`（止于下行符干左侧），否则 `p3.x = colX + (hostHead.glyph.bbox.minX + hostHead.glyph.bbox.maxX) / 2 - 0.10`；`p3.y = hostHead.glyph.bbox.minY - 0.25`（要求 `p3.x - p0.x >= 0.25 sp`）。
  - **双贝塞尔与中间避障**：
    - 弦向量 `(vx, vy) = p3 - p0`、跨度 `span = hypot(vx, vy)`，`dir = -1` 外法线 `(nx, ny) = (vy / span, -vx / span)`。初始控制点 `p1`、`p2` 沿弦 `t = 0.28` 与 `t = 0.72` 处向外法线偏移 `lift = (4/3) * clamp(0.35 + 0.14 * span, 0.45, 1.15)`，天然满足单调投影 `0 <= s1 < s2 <= span`。
    - 收集同系统内已有图元障碍物（忽略 `staffLine` 与 `barline`，保留音符头、倚音头、临时记号、加线、符干、符杠、斜线、连音符、延音线与短语圆滑线细分段），豁免起止锚定符头及宿主符干；若 `[p0.x + 0.08, p3.x - 0.08]` 区间内存在中间障碍穿透曲线（含半线宽 + `0.15 sp` 净空），沿 `dir = -1` 法向递增 `lift`（最多 4 轮）以绕行避让，同时保持单调弦投影。
    - 线宽按 `metrics.engravingDefaults.slurEndpointThickness * 0.85` 与 `slurMidpointThickness * 0.85` 生成 `BezierCurveShape`（`role: 'slur'`，继承首短倚音的 `color` / `highlightTag`），在 `Stage B` 外置奏法与系统垂直包络计算前并入 `slurShapes`。
  - **多声部与试听零侵入**：复调同音合并或列局部水平平移（`shiftColumnLocalX`）同步平移 `acciaccaturaSlurSource.x`；`GRC-04` 绝不改变既有倚音 `toHostGap = 0.45 sp`、`leftExtent`、`GRC-03` 斜线数量或 `buildPlaybackTimeline` 音频时值。
- **可测不变量**：单音与成杠 `\acciaccatura` 均在宿主同系统内输出 1 条 `dir = -1` 变宽圆滑线且计入系统 `minY` 包络；普通 `\grace` 输出 0 条；曲线控制点保持弦轴严格单调不自交并清障宿主升降号与中间低位倚音；Preset 8 较短语圆滑线多 `+1` 条（共 2 条）、Preset 16 增加 `+2` 条（共 2 条）。

---

## 4. 反复小节线（Repeat Barlines）

### `REP-01` `|:`、`:|`、`:|:` 反复小节线与 `repeatDot` 排布 `[VERIFIED-SMUFL]`
- **出处**：`spec/smufl-mvp-metrics.json`（`thickBarlineThickness = 0.5`, `thinThickBarlineSeparation = 0.4`, `thinBarlineThickness = 0.16`, `repeatBarlineDotSeparation = 0.16`, `repeatDot` BBox `[0, -0.2]` 至 `[0.4, +0.2]`，圆心在 `(0.2, 0)`）。
- **DSL & 曲首 `|:` 保存**：
  - 词法最长匹配：`|:`, `|.` -> `||` -> `|`；`:|:` -> `:|`。支持 `\bar "|:" | ":|" | ":|:"`。
  - **曲首 `|:`**：当 `|:` 出现于乐曲/小节开头（`events.length === 0` 且非上一小节闭合）时，保存于当前小节 `MeasureIR.openingBarline = '|:'`（前导区之后、首音之前绘制），绝不作为 `IR_STRAY_BARLINE` 丢弃！
- **几何排布**（自左向右，竖线跨越 `[-2.065, +2.065]`，双圆点置于 `y = -0.5 sp` 与 `y = +0.5 sp`，`glyphX = dotLeftX` 使墨迹边缘精确留出 `0.16 sp` 净距）：
  - **前反复 `|:`**：粗线（`0.5`）+ `0.4` + 细线（`0.16`）+ `0.16` + 双圆点（`0.4`，总宽 `1.62 sp`）。
  - **后反复 `:|`**：双圆点（`0.4`）+ `0.16` + 细线（`0.16`）+ `0.4` + 粗线（`0.5`）（总宽 `1.62 sp`）。
  - **双反复 `:|:` 与独立 `|:` 跨系统断行拆分**：同一系统内 `:|:` 总宽 `2.74 sp`（`.. 0.5 + 0.4 + 0.16 + 0.16 + 0.4`）；若 `:|:` 或独立后置 `|:` 小节恰位于某系统最末小节，则于切出系统末尾分别降级为闭合 `:|` 或普通 `|`，并于下一续行系统前导区之后绘制前导 `|:`（DP 宽度规划与最终排版共享该 `repeatBarDotAllowance` / `measureExtraStartWidth` 增量）。

### `REP-02` `\volta 0 | 1 | 2` 一二房反复语法、IR 归约与嵌套反复守卫 `[STANDARD]`
- **出处**：Gould *Behind Bars* pp. 235–240（一二房记谱结构与合法边界约束）。
- **DSL 与 AST 定义**：
  - `VoltaStmt := "\volta" ("0" | "1" | "2")`（仅接受整数 `0`、`1`、`2`，其余或缺失参数报 `PARSE_INVALID_VOLTA`）。
- **Music IR 语义与校验（`resolveScoreRepeats` -> `ScoreIR.voltas` / `ScoreIR.hasInvalidRepeats`）**：
  - 仅允许书写于顶层谱表（`staffIndex === 0`）的小节边界处，且禁止置于 `<< >>` 复调或 `\tuplet` 内部（对应警告 `IR_VOLTA_NON_TOP_STAFF`、`IR_VOLTA_INVALID_CONTEXT`、`IR_VOLTA_MID_MEASURE`）。
  - 每个有效 `VoltaRegionIR`（`repeatStartMeasure`, `ending1Start`, `ending1End`, `ending2Start`, `ending2End`, `ending2Closed`）须满足：
    1. `\volta 1` 前存在明确 `|:` / `:|:` 起点且中间至少包含 1 个公共小节（否则报 `IR_VOLTA_MISSING_REPEAT_START` / `IR_VOLTA_NO_COMMON_BAR`）；
    2. 一房与二房均至少包含 1 个小节（`IR_VOLTA_EMPTY_ENDING`），`\volta 1` 须以 `:|` 闭合（`IR_VOLTA_MISSING_REPEAT_END`）并紧接配对 `\volta 2`（`IR_VOLTA_MISSING_ENDING2` / `IR_VOLTA_MISSING_ENDING1` / `IR_VOLTA_DUPLICATE_ENDING2`）；
    3. 二房以 `||`、`\.`（`|.`）、`:|:` 或显式 `\volta 0` 闭合时置 `ending2Closed = true`，若自然延至乐曲末尾则置 `ending2Closed = false`（若随后开启新 `\volta 1` 前未闭合报 `IR_VOLTA_UNCLOSED_ENDING2`，孤立 `\volta 0` 报 `IR_VOLTA_UNEXPECTED_END`）；
    4. 区域内禁止嵌套反复小节线（`IR_VOLTA_NESTED_IN_ENDING`）、禁止 `\volta 1` 内部变更调号或拍号（`IR_VOLTA_SIG_CHANGE_IN_ENDING1`）、禁止延音线/圆滑线/渐强渐弱线从 `\volta 1` 跨越至 `\volta 2`（`IR_VOLTA_CURVE_CROSSING`）。
  - **嵌套或重叠反复守卫**：扫描全谱反复起止深度，一旦检测到嵌套或重叠反复小节线，发出 `IR_NESTED_REPEAT` 并置 `ScoreIR.hasInvalidRepeats = true`，供试听引擎回退至线性顺序播放（`AUD-07`）。
- **黄金测试乐句（`REP-02`）**：`\clef treble \time 4/4 |: c'1 | \volta 1 d'1 :| \volta 2 e'1 ||`（解析为 `repeatStartMeasure = 0`、`ending1 = [1..1]`、`ending2 = [2..2]`、`ending2Closed = true`）。

### `REP-03` 一二房（Volta）括号几何、防碰撞与跨系统拆分 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`repeatEndingLineThickness = 0.16 sp`）、Gould *Behind Bars* pp. 235–240。
- **LayoutTree 语义角色与几何规范**：
  - 使用 `LineShape.role = 'voltaBracket'`（线宽 `metrics.engravingDefaults.repeatEndingLineThickness = 0.16 sp` `[VERIFIED-SMUFL]`）与 `TextBox.role = 'voltaLabel'`（文本 `'1.'` 与 `'2.'`），仅渲染于顶层谱表（`staffIndex === 0`）上方。
  - **同系统齐平与最小清障**：同一系统内的 `\volta 1` 与 `\volta 2` 括号共享对齐的水平顶线 `y`，确保顶线及内部标签与顶层谱表内所有音符、符干、符杠、连音括号、圆滑线、奏法/力度记号及上方分析文本保持 `>= 1.0 sp` `[VERIFY-BOOK]` 垂直净空（并计入系统包络用于 `SYS-05` 行距计算）。
  - **折钩与开关规则（`hookLength ≈ 1.5 sp` `[VERIFY-BOOK]`）**：
    - `\volta 1`：左端（`ending1Start` 左界）及右端（`ending1End` 闭合 `:|` 处）均向下绘制 `~1.5 sp` 垂直折钩；
    - `\volta 2`：左端（`ending2Start` 左界）向下绘制 `~1.5 sp` 垂直折钩；**仅当 `ending2Closed === true` 时**于右端绘制闭合折钩，`ending2Closed === false` 时右侧保持开放无折钩；
    - 标签 `'1.'` / `'2.'` 贴靠各自起始钩内侧左上方对齐放置。
  - **跨系统折行拆分**：若 `\volta 1` 或 `\volta 2` 横跨系统断行边界，首行切片仅绘起始钩与水平横线，末尾切片仅按闭合规则绘制终止钩（开放二房末尾仍保持开放），并在续行切片内侧左上方重复提示标签（`'1.'` / `'2.'`）。
- **黄金测试乐句（`REP-03`）**：`\clef treble \time 4/4 |: c'1 | \volta 1 d'1 | \break e'1 :| \volta 2 f'1 | \break g'1 ||`（验证三行拆分下 `Sys 0` 绘一房起钩 `'1.'`、`Sys 1` 同行齐平续行一房 `'1.'`（含闭钩）与二房起钩 `'2.'`、`Sys 2` 绘二房续行 `'2.'` 及闭钩）。

---

## 5. `\relative` 语法糖与 `!` / `?` 强制/提示临时记号

### `REL-01` `\relative Pitch? { ... }` 纯 IR 八度展开规则 `[STANDARD]`
- **出处**：LilyPond 经典相对八度距离模型（净室原创实现，严格在 Music IR 层展开，零侵入 LayoutTree）。
- **定义**：
  - `RelativeStmt := "\relative" Pitch? "{" Statement* "}"`（显式指定 `<refPitch>` 时以该参考音高为初始 `prevDiatonic`；省略 `<refPitch>` 时向参考栈推入未初始化标记 `null`，块内**第一个有音高事件**按绝对音高解析（含极值八度钳制与告警）并回填为后续音符的初始 `prevDiatonic`——与现代 LilyPond 2.18+ 无参 `\relative { ... }` 语义一致；如需以中央 C 为参考，显式书写 `\relative c' { ... }` `[STANDARD]`；嵌套 `\relative` 进块推入新栈帧、出块恢复外层参考音；复调 `<< { ... } \\ { ... } >>` 各声部浅拷贝父栈，各自独立初始化且不回写父栈）。
  - **跨块状态保持**：休止符、小节线与反复记号保持当前 `prevDiatonic` 不变；连音符 `\tuplet` 与倚音 `\grace` 共享并顺延更新外层的 `prevDiatonic`。
  - **单音与和弦展开**：在去重和排序之前按**输入顺序**逐音展开；和弦内部各音依次相对前一音就近展开（`-3 <= diff <= +3` + 显式 `'`/`,`)，离开和弦后 `prevDiatonic` 复位为和弦的**第一音**。
  - **黄金验证序列**：`\time 3/4 \relative c' { |: <c e g>4 r4 \tuplet 3/2 { b8 c d } :|: g4 r2 :| }` 展开结果必须为 `C4/E4/G4`、`B3/C4/D4`、`G4`。

### `ACC-05` 强制记号 `!` 与提示记号 `?` `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 82–83、LilyPond 风格后置音高修饰。
- **定义**：
  - 词法/语法扩展：`Pitch` 后允许紧跟可选单一后缀 `!` 或 `?`（如 `fis'!4`、`f'?4`，置于八度号之后、时值之前）。
  - `!`（Forced Accidental）：无论 `barState` 或 `keyMap` 当前期望变音是否已等于 `alter`，强制令 `displayedAccidental = alter`（并刷新 `barState`）。
  - `?`（Cautionary Accidental）：强制令 `displayedAccidental = alter` 且标记 `cautionary: true`，按 `spec/04-accidentals.md` `ACC-07` 渲染为带括号原子单元 `(♭)` / `(♯)` / `(♮)`（详见 `spec/04-accidentals.md` `ACC-06` 与 `ACC-07`）。

---

## 6. 有理数安全表示与资源预算（Resource Budgets & Rational Safety）

### `SAFE-01` 任意连音有理数溢出保护与词法/语法/IR 资源上限 `[STANDARD]`
- **出处**：JavaScript IEEE-754 安全整数界限（`Number.MAX_SAFE_INTEGER = 2^53 - 1`）、恶意输入与深度递归 DoS 防护规范。
- **数学定义与预算表**：
  1. **安全有理数原语（Pre-reduced Rational Arithmetic）**：
     - `tryRational(num, den): Rational | null`、`tryAdd(a, b): Rational | null`、`tryMul(a, b): Rational | null` 在执行乘法前先用最大公约数 `gcd` 交叉约分；
     - 若输入非有限安全整数、`den === 0`，或任意中间乘积/最终分子分母绝对值超过 `Number.MAX_SAFE_INTEGER`，返回 `null` 而不抛出 `RangeError`。
     - Music IR 在嵌套 `\tuplet` 比例累乘、事件时值计算与 `barPos` 累加中捕获 `null` 并发出诊断 `IR_RATIONAL_OVERFLOW`（附带 `stmt.span`），随后安全回退或跳过该事件。
  2. **硬性资源预算（超出即截断或告警恢复，绝不崩溃/OOM）**：

| 维度 | 常量名 | 预算上限 | 超限行为与诊断码 |
| :--- | :--- | :--- | :--- |
| 源文本长度 | `MAX_INPUT_LENGTH` | `65536` 字符 | 在 `65536` 处安全截断扫描并报 `LEX_INPUT_TOO_LONG` |
| 块级嵌套深度 | `MAX_NESTING_DEPTH` | `32` 层 | 跨 `{}`、`\tuplet`、`\relative`、`\hl`、`\grace`、`\acciaccatura`、`\staff`、`\grandStaff`、`<< >>` 计数；超限报 `PARSE_MAX_NESTING_DEPTH` 并安全恢复 |
| 拍号分子上限 | `MAX_TIME_NUMERATOR` | `64`（即 `[1, 64]`） | 超出报 `PARSE_INVALID_TIME_NUM`（分母仍须属 `VALID_TIME_DENS`） |
| 连续八度记号 | `MAX_OCTAVE_MARKS` | `6` 个 `'`/`, ` | 超出 6 个的部分截断并报告警 `PARSE_EXTREME_OCTAVE` |
| 连音比上限 | `TUP-01` 扩充 | `N >= 2, M >= 1` 且 `N, M <= 1024` | 非安全整数或超限报 `PARSE_INVALID_TUPLET_RATIO` |
| 单谱表小节数 | `MAX_MEASURES` | `256` | 超限报 `IR_BUDGET_EXCEEDED` 并停止追加 |
| 单谱表事件数 | `MAX_EVENTS_PER_STAFF` | `4096` | 超限报 `IR_BUDGET_EXCEEDED` 并停止追加 |
| 单和弦音符数 | `MAX_NOTES_PER_CHORD` | `16` | 超限报 `IR_BUDGET_EXCEEDED` 并停止追加 |
| 单宿主倚音数 | `MAX_GRACE_PER_HOST` | `16` | 超限报 `IR_BUDGET_EXCEEDED` 并停止追加 |
| 拍界划分循环 | `getBeatBoundaries` | `<= 128` 次迭代 | 防止极端拍号下拍界数组膨胀或死循环 |

- **可测不变量（Invariants）**：
  - 对连续嵌套超过 `32` 层的 `{ ... }` 或 `\tuplet 3/2 { ... }`、长度超过 `65536` 的字符串、`\time 999999/4` 或导致 `den > MAX_SAFE_INTEGER` 的嵌套连音输入，`compile()` 均不抛出未捕获异常，并在合理时间内返回含对应诊断码（`LEX_INPUT_TOO_LONG`、`PARSE_MAX_NESTING_DEPTH`、`PARSE_INVALID_TIME_NUM`、`IR_RATIONAL_OVERFLOW` 或 `IR_BUDGET_EXCEEDED`）的结果。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 相对音高、三连音、反复小节线与强制临时记号
\clef treble \key g \major \time 3/4
\relative c'' {
  |: d4 g,8( a b c) | \tuplet 3/2 { d8 e fis } g4 g!4 :|
}

% 2. 自由拍华彩（\cadenzaOn + \acciaccatura + 五连音 + 延音线）
\clef treble \cadenzaOn
\acciaccatura { fis''8 } g''4( e''8 \tuplet 5/4 { d''16 c'' b' a' g' } fis'4 ~ fis'8[ e'8] d'2) |.

% 3. 嵌套连音有理数溢出边界（期望发出 IR_RATIONAL_OVERFLOW 而非崩溃）
\tuplet 3/2 { \tuplet 5/4 { \tuplet 7/4 { ... } } }
```
