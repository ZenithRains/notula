# 08. 连音符、自由拍华彩、倚音、反复线与 `\relative` 规范

本文档定义教育谱例与华彩（Cadenza）片段的核心表达力规则：任意连音符、`\cadenzaOn` 自由拍、倚音与短倚音、反复小节线、`\relative` 语法糖以及强制/提示临时记号 `!` / `?`。

---

## 1. 任意连音符（Tuplets）

### `TUP-01` `\tuplet N/M { ... }` 语法与有理数时值缩放 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 195–210、本仓库 `IR-01` 精确有理数模型。
- **DSL 定义**：
  - `TupletStmt := "\tuplet" PositiveInt "/" PositiveInt "{" Statement* "}"`
  - 语义：`N` 个记谱音符占用原本 `M` 个同级音符的时值（如 `\tuplet 3/2 { c'8 d' e' }` 表示 3 个八分音符占 2 个八分音符的时间 = `1/4`；`\tuplet 5/4 { c'16 d' e' f' g' }` 表示 5 个十六分音符占 4 个十六分音符 = `1/4`）。
  - 校验：`N >= 2` 且 `M >= 1`（否则报 `PARSE_INVALID_TUPLET_RATIO`）；禁止空花括号 `{}`（报 `IR_EMPTY_TUPLET`）。
- **IR 缩放规则**：
  - 定义比例因子 `tupletRatio = rational(M, N)`。
  - 若允许嵌套连音符，内层事件累乘外层 `tupletRatio`；但在 MVP 几何层仅绘制最外层或非重叠括号（若发现嵌套连音符发出告警 `IR_NESTED_TUPLET` 或按单层处理内层括号，建议 MVP 先允许 IR 正确算拍并禁止嵌套括号重叠）。
  - 对连音符内部每个音符/和弦/休止符事件：`effectiveDuration = baseEventDuration * tupletRatio`，`baseDen` 保持不变以决定符头/符杠层数，**`effectiveDuration` 用于累加 `barPos` 与 Gourlay 水平间距计算**！
  - **可测不变量**：`\tuplet 3/2 { c'8 d' e' }` 三音总时值精确等于 `1/4`（分母 `4`，分子 `1`，零浮点误差）；`\tuplet 5/4 { c'16 d' e' f' g' }` 五音总时值精确等于 `1/4`。

### `TUP-02` 连音符括号与 SMuFL 数字几何 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`tuplet0`..`tuplet9`、`tupletColon`、`tupletBracketThickness = 0.16`）、Gould *Behind Bars* p. 196–200。
- **Bravura 度量注意（极关键）**：
  - 实测 Bravura 1.482 的 `tuplet0`..`tuplet9` 高度约为 `1.50..1.53 sp`，`bBoxSW.y ≈ -0.032..0`，`bBoxNE.y ≈ 1.488..1.50`——**SMuFL 连音数字原点在底端基线，不在垂直中心**！
  - 因此若要将数字串垂直居中于括号缺口中心 `lineY`，字形放置 Y 坐标必须补偿 BBox 半高：
    `glyphY = lineY - (bBoxSW.y + bBoxNE.y) / 2`（约 `lineY - 0.73 sp`）。
- **括号省略判定（Gould 经典规则）**：
  - 若连音符组内全部事件均为非休止符，且恰好全部属于**同一个符杠组**（或该连音符跨度起止分别与一个完整符杠组首尾完全重合），则**省略连音括号**，仅在符杠中点外侧放置数字（间距 `tupletNumToBeamGap = 0.45 sp` `[VERIFY-BOOK]`）。
  - 其余情况（含休止符、非成杠音符如四分三连音、或跨多个不完整符杠组）必须绘制**断口斜括号**。
- **断口括号几何**：
  - 放置侧：若组内主符干全朝上，通常放符杠/符干侧（或按一致朝向：符杠侧优先，无符杠全朝上时放符头侧还是符干侧？Gould p. 198：无符杠时放符头侧或统一放上方 `above`；有统一符杠时放符杠侧。为清晰且避免穿越音符，MVP 规定：**若全组符干一致，放符干侧；混合朝向或含全音符/休止符放上方 `+1`**）。
  - 括号起止 X：`x0 = firstCol.stemOrHeadLeftX`，`x1 = lastCol.stemOrHeadRightX`；若起止端点跨度极短，保证 `x1 - x0 >= 1.5 sp`。
  - 斜率匹配组内两端外包斜率并限幅 `|slope| <= 0.35`，在距离组内所有音符/符干/符杠外轮廓至少 `tupletClearance = 0.55 sp` `[VERIFY-BOOK]` 处拉出主线，两端向内折出垂直钩 `hookLength = 0.65 sp` `[VERIFY-BOOK]`。
  - 中段断开留出 `numeralWidth + 0.60 sp` 空白居中放置数字（默认显示 `N`，若 `M` 不是常见幂次基准时可选显示 `N:M`）。

---

## 2. 自由拍华彩（Cadenza Mode）

### `CAD-01` `\cadenzaOn` / `\cadenzaOff` 自由拍模式 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 566（无拍号自由华彩段）、本仓库战略边界。
- **定义**：
  - 遇到 `\cadenzaOn` 时：
    1. 关闭自动满拍闭合（不再因 `barPos >= measureCapacity` 自动插小节线或报 `IR_MEASURE_OVERFLOW`）；
    2. 禁止自动将超长华彩音群跨拍拆分，但在无拍号自由拍下，连续的 8/16/32 分音符仍按每 4 音一组或显式 `[` `]` 手动成杠（**推荐默认：在 `\cadenzaOn` 期间，优先尊重手动 `[` `]`；未加 `[` `]` 的连续可成杠音符按每 4 个八分/十六分音符或遇到四分/休止符自然成组** `[VERIFY-BOOK]`）；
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
  - **零逻辑时值铁律**：
    - 倚音消耗 `0/1` 主拍时间（不推进 `barPos`）；
    - 倚音**绝不参与 Gourlay 基准 `d_min` 统计**（否则 32 分倚音会把全曲常规音符撑得过宽！）；
    - 倚音群挂接在紧随其后的宿主音符/和弦事件的 `gracePrefix` 字段上（若后面紧跟休止符、小节线或 EOF 而无宿主音，报 `IR_ORPHAN_GRACE` 警告并独立渲染或忽略）；
    - **作用域规则**：倚音自带的临时升降号遵守并更新所在小节的 `barState`。

### `GRC-02` 倚音缩放几何与紧凑间距 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 127–131。
- **定义**：
  - 缩放系数 `graceScale = 0.65` `[VERIFY-BOOK]`：
    - 符头、临时记号、符尾、加线伸出量均按 `0.65` 等比缩放（`GlyphBox.scale = 0.65`，`bbox` 同步缩放）；
    - 符干默认**统一朝上**（`up`），缩放后符干长度 `3.5 * 0.65 = 2.275 sp`（极端低音拉向中线缩减比例同步适配），符干粗细 `stemThickness * 0.75 = 0.09 sp` `[VERIFY-BOOK]`；
    - 多音倚音自动全部连成一个符杠组（`beamThickness * 0.65 = 0.325 sp`, `beamSpacing * 0.65 = 0.1625 sp`, 最小干长 `minStemSpan * 0.65`）。
  - **水平紧凑排布**：倚音组自身采用紧凑间距（内部步进 `graceColGap = 0.45 sp` `[VERIFY-BOOK]`），整体作为宿主列前缀置放在宿主音符（及其所有临时记号/加线）左侧，与宿主列最左墨迹留出 `graceToHostGap = 0.45 sp` `[VERIFY-BOOK]`。

### `GRC-03` 短倚音（Acciaccatura）斜线几何 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`flag8thUp.graceNoteSlashSW = [-0.644, -2.456]`, `graceNoteSlashNE = [1.284, -0.796]`；或参考 `graceNoteSlashStemUp`）。
- **定义**：
  - 单音短倚音（`baseDen === 8` 最常见）：在放置缩放后的 `flag8thUp` 字形后，直接读取 `flag8thUp` 的 `graceNoteSlashSW` 与 `graceNoteSlashNE` 锚点（乘以 `graceScale` 叠加至 `flagGlyph` 原点），绘制线宽 `0.10 sp` 的斜线，精确穿过符干与符尾颈部！
  - 若短倚音为多音成杠组（或无符尾的四分音符）：自首音符干中上部向左下至右上穿过主杠与第一根符干绘制对角斜线（长度约 `1.4 sp`、斜率约 `+0.8` `[VERIFY-BOOK]`）。

---

## 4. 反复小节线（Repeat Barlines）

### `REP-01` `|:`、`:|`、`:|:` 反复小节线与 `repeatDot` 排布 `[VERIFIED-SMUFL]`
- **出处**：`spec/smufl-mvp-metrics.json`（`thickBarlineThickness = 0.5`, `thinThickBarlineSeparation = 0.4`, `thinBarlineThickness = 0.16`, `repeatBarlineDotSeparation = 0.16`, `repeatDot` BBox `[-0.2, +0.2]`）。
- **DSL**：词法最长匹配新增 `:|:`、`|:`, `:|`（需注意在现有 `|.` -> `||` -> `|` 之前优先匹配 `|:`；`:` 开头匹配 `:|:` -> `:|`），并扩展 `\bar "|:" | ":|" | ":|:"`。
- **几何排布**（自左向右，竖线跨越 `[-2.065, +2.065]`，双圆点垂直置于第 2 间 `y = -0.5 sp` 与第 3 间 `y = +0.5 sp`，`repeatDot` 原点即圆心）：
  - **前反复 `|:`**：粗线（`0.5`）+ 间隙（`0.4`）+ 细线（`0.16`）+ 间隙（`0.16`）+ 双圆点（宽 `0.4`，原点 `x = dotLeftX`，总宽 `1.62 sp`）。
  - **后反复 `:|`**：双圆点（`0.4`）+ 间隙（`0.16`）+ 细线（`0.16`）+ 间隙（`0.4`）+ 粗线（`0.5`）（总宽 `1.62 sp`）。
  - **双反复 `:|:`**：双圆点（`0.4`）+ `0.16` + 细线（`0.16`）+ `0.4` + 粗线（`0.5`）+ `0.4` + 细线（`0.16`）+ `0.16` + 双圆点（`0.4`）（总宽 `2.74 sp`）。

---

## 5. `\relative` 语法糖与 `!` / `?` 强制/提示临时记号

### `REL-01` `\relative <refPitch> { ... }` 纯 IR 八度展开规则 `[STANDARD]`
- **出处**：LilyPond 经典相对八度距离模型（净室原创实现，严格在 Music IR 层展开，零侵入 LayoutTree）。
- **定义**：
  - `RelativeStmt := "\relative" Pitch "{" Statement* "}"`（若省略 `<refPitch>` 直接 `\relative { ... }`，默认基准参考音高为 `f'` 即 octave 4 吗？为消除歧义，规定默认参考音高为 **`c'`（中央 C，octave 4，C4）** `[STANDARD]`，并在有明确 `<refPitch>` 时以 `<refPitch>` 为初始 `prevPitch`）。
  - **单音展开**：设上一个已解析参考音的自然音级序数为 `prevDiatonic = prevOct * 7 + prevLetterIdx`，当前音符音名为 `letterIdx`（`0..6`），带有显式八度偏移修饰 `explicitDelta = count("'") - count(",")`：
    1. 先在基础八度中选择唯一整数 `octBase`，使 `diff = (octBase * 7 + letterIdx) - prevDiatonic` 满足 **`-3 <= diff <= +3`**（由于模 7 剩余类长度为 7，区间 `[-3, +3]` 内**有且仅有唯一一个整数解**，对应上/下行不超过四度跳进！）；
    2. 再叠加显式八度修饰：`finalOctave = octBase + explicitDelta`（如 `c'` 后写 `g'` 表示上跳五度而非下跳四度，`g` 表示下跳四度）；
    3. 更新 `prevDiatonic = finalOctave * 7 + letterIdx`。
  - **和弦展开**：对 `<p_0 p_1 ... p_{k-1}>`：
    - `p_0` 相对进入和弦前的 `prevDiatonic` 展开；
    - `p_i`（`i >= 1`）相对和弦内前一个已展开音 `p_{i-1}` 展开；
    - **离开和弦后**，`prevDiatonic` 恢复为和弦的**第一音 `p_0`**（不是最后一音 `p_{k-1}`！这是标准作曲输入直觉：`c'4 <c' e' g'>4 d'4` 中的 `d'` 紧贴 `c'`）。
  - **休止符**：`r` 不改变 `prevDiatonic`。

### `ACC-05` 强制记号 `!` 与提示记号 `?` `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 82–83、LilyPond 风格后置音高修饰。
- **定义**：
  - 词法/语法扩展：`Pitch` 后允许紧跟可选单一后缀 `!` 或 `?`（如 `fis'!4`、`f'?4`，置于八度号之后、时值之前）。
  - `!`（Forced Accidental）：无论 `barState` 或 `keyMap` 当前期望变音是否已等于 `alter`，强制令 `displayedAccidental = alter`（并刷新 `barState`）。
  - `?`（Cautionary Accidental）：强制令 `displayedAccidental = alter` 且标记 `cautionary: true`（Phase 1C 可直接绘制常规记号或两侧加小圆括号，在 Spec 中标注括号字体为后续微件增强）。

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
```
