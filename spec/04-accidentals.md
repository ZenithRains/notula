# 04. 临时升降记号碰撞与阶梯堆叠规范

本文档定义和弦或单音列中多个临时升降号（`#`, `b`, `n`, `x`, `bb`）同时出现时的**右向左（Right-to-Left）防碰撞错列排布算法**。

---

## 1. 核心排布原则（Gould / Ross 经典 6 步法则）

### `ACC-01` 单临时记号水平间距与障碍物全包避让 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 79–80、Ross *The Art of Music Engraving* p. 131。
- **定义**：
  - **执行顺序铁律**：必须在完成 `CHORD-01`（二度错位）和 `STAFF-06`（加线生成）**之后**再排布临时记号；若待排布记号列表为空，直接返回空结果。
  - 临时记号垂直中心 `y = note.staffStep * 0.5`（直接按 SMuFL 字形原点放置）。
  - **障碍物左界判定（防侵入加线与错位符头）**：
    - 对每一个待排布的临时记号 `item`（纵向占 `[itemMinY, itemMaxY]`），收集本列所有**已定位的符头**与**加线矩形** `[obs.minX, obs.maxX, obs.minY, obs.maxY]`；
    - 凡与 `item` 在纵向存在交集（含垂直裕量：`obs.minY <= itemMaxY + accVerticalPad && obs.maxY >= itemMinY - accVerticalPad`）的障碍物，取其 `obs.minX` 的最小值作为该记号的局部右退让边界 `localTargetLeftX`（例如高音谱号 `cis'4` 的下加一线向左多伸出 `0.40 sp`，其 `minY = -3.08, maxY = -2.92` 与升号 `[-4.392, -1.6]` 纵向相交，故升号自动以加线左缘 `-0.40 sp` 再左退 `0.28 sp` 起算，绝不侵入加线！）。
    - **全列统一定位基准**（保持右侧第一列与相邻符头/加线的整齐边界）：对整列所有记号或逐记号取 `itemTargetLeftX = localTargetLeftX`（列内右缘 `colRightX[c]` 取列中各记号各自满足不侵入 `localTargetLeftX - accidentalToNoteGap` 且不侵入上一列 `colLeftX[c-1] - accColumnGap` 的最右合法值）。
  - 标准安全间距：`accidentalToNoteGap = 0.28 sp` `[VERIFY-BOOK]`（重降号 `bb` 或特殊宽字形保持同一右缘间隙）。

### `ACC-02` 竖直安全跨度判定（含混合记号阈值）`[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 80–81、Gardner Read *Music Notation* p. 135。
- **定义**：两个临时记号 A 与 B 能否放入**同一垂直列（Column）**而不发生垂直碰撞：
  1. **精确绝对 Y 区间碰撞判定（唯一准绳）**：设外加垂直安全裕量 `accVerticalPad = 0.15 sp` `[VERIFY-BOOK]`。两个已放置记号 A、B（垂直区间 `[minY_A, maxY_A]` 与 `[minY_B, maxY_B]`）垂直安全当且仅当：
     `(maxY_A + accVerticalPad) <= minY_B` 或 `(maxY_B + accVerticalPad) <= minY_A`。
     该条件天然覆盖同 Y（`ΔstaffStep == 0`）与不同字形组合。
  2. **对应 `staffStep` 校验值**（Bravura 实测 BBox + `0.15 sp` 裕量）：
     - `accidentalSharp`（`[-1.392, +1.4]`）同升号需 `ΔstaffStep >= 6`（七度音程）；
     - `accidentalDoubleSharp`（`[-0.5, +0.508]`，计入裕量高度 `1.158`）在混合碰撞中，**下升上降**至少需 **5 步**、**下降上升**（降号高尾上翘 `+1.756` 与上方升号下脚 `-1.392`）至少需 **7 步**、两个常规升号至少需 **6 步**。
     - **Spec 铁律**：垂直碰撞检测**必须统一使用真实 `bBoxSW[1]` 与 `bBoxNE[1]` 加 `accVerticalPad = 0.15 sp`** 计算绝对 Y 区间分离。

### `ACC-03` 多记号“顶-底向内交替”右向左分列算法 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 80–81。
- **定义**：设和弦内需要显示的临时记号列表按 `staffStep` **从高到低**排序为 `items[0..m-1]`。
  - **Step 1（确定分配顺序 `order`）**：采用经典的**外缘向内（Top-Bottom Alternating Inward）**优先序：
    - 指针 `top = 0`，`bot = m - 1`。
    - 循环取：`items[top++]`（最靠近符头的最右列优先给最高音），然后若 `top <= bot` 取 `items[bot--]`（再给最低音，只要它与最高音垂直不撞就会自然共享第 1 列！）。
    - 重复直至 `top > bot`。
    - 例（4 个记号 `A > B > C > D`）：处理顺序为 `[A, D, B, C]`。
      - 若 `A` 与 `D` 跨度 `>= 6` 步（如七和弦）：`A` 和 `D` 共占最右第 1 列；`B` 与 `A` 撞，放入第 2 列（若 `B` 与 `C` 跨度小，则 `C` 放入第 3 列）。形成经典的“>”形或阶梯错列。
  - **Step 2（列分配与水平压缩 `Column Packing`）**：
    - 维护列的列表 `cols = []`，列索引 `c = 0` 为最靠近符头的最右列，向右向左递增 `c = 1, 2, ...`。
    - 对 `order` 中的每个临时记号 `item`：
      - 从 `c = 0` 开始扫描各列，寻找**第一个（最靠右）**满足与该列内已放置的所有记号均无垂直碰撞的列 `c`；
      - 若找不到安全列，则新建一列在最左侧。
    - 确定所有记号所属列号后，自右向左计算每列的右缘坐标 `colRightX[c]`：
      - 第 0 列中每个记号约束：`colRightX[0] = min_{item in col 0}(item.localTargetLeftX - accidentalToNoteGap)`；
      - 第 `c >= 1` 列约束：同时满足不侵入相邻右列左缘与不侵入本列障碍物，`colRightX[c] = min(colLeftX[c-1] - accColumnGap, min_{item in col c}(item.localTargetLeftX - accidentalToNoteGap))`（其中 `accColumnGap = 0.18 sp` `[VERIFY-BOOK]`，`colLeftX[c-1] = min_{item in col c-1}(colRightX[c-1] - item.width)`）。
      - 列内每个记号的放置 X 坐标（右对齐于列右缘）：`glyphX = colRightX[c] - item.bBoxNE[0]`。

### `ACC-04` Bravura `cutOut` 咬合优化与禁区扫描 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：SMuFL Specification（`cutOutNE` / `cutOutNW` / `cutOutSE` / `cutOutSW` anchors）、[spec/smufl-mvp-metrics.json](file:///Users/catoarcus/Scores/spec/smufl-mvp-metrics.json)（`Bravura 1.482`）与 Gould *Behind Bars* p. 80–82。
- **定义**：
  1. **常规记号限定与 `ACC-07` 豁免**：`cutOut` 咬合微嵌合仅作用于**无括号常规临时记号**（`!item.cautionary`）；带有括号的提示变音单元（`ACC-07` 三字形原子组）保持完整外包络，不参与 `cutOut` 镂空嵌套，避免括号与相邻变音记号交叉压迫。
  2. **逐字形实测锚点校验 `[VERIFIED-SMUFL]`**：严禁假设所有变音字形均具备四角 `cutOut` 锚点，必须按字形实时读取 `metrics.glyphs[name].anchors`（以 `BRAVURA_METRICS` 回退）：
     - `accidentalFlat`（`U+E260`）：`cutOutNE:[0.252, 0.656]`, `cutOutSE:[0.504, -0.476]`；
     - `accidentalDoubleFlat`（`U+E264`）：`cutOutNE:[0.988, 0.644]`, `cutOutSE:[1.336, -0.396]`；
     - `accidentalNatural`（`U+E261`）：仅含 `cutOutNE:[0.192, 0.776]`, `cutOutSW:[0.476, -0.828]`（缺失 `cutOutSE`/`cutOutNW`）；
     - `accidentalSharp`（`U+E262`）：四角均含 `cutOutNE:[0.84, 0.896]`, `cutOutNW:[0.144, 0.568]`, `cutOutSE:[0.84, -0.596]`, `cutOutSW:[0.144, -0.896]`；
     - `accidentalDoubleSharp`（`U+E263`）：`anchors: null`（回退矩形 BBox 间隙）。
  3. **Column 0 对齐基线与禁区水平扫描（Forbidden-Interval Sweep）`[VERIFY-BOOK]`**：
     - 最右侧第 `0` 列仍严格保持对齐符头与加线左侧 `accidentalToNoteGap = 0.28 sp` 基准边界，绝不向符头或加线侧内缩；
     - 对第 `c >= 1` 列向右侧已放置列 `0..c-1`（以及本列局部障碍）推进时，取 `ACCIDENTAL_CONSTANTS.cutOutMargin = 0.03 sp` 作为垂直/水平安全裕量：沿纵轴分段扫描两相邻记号各自非镂空实心切片与对应 `cutOut` 切口矩形的纵向重叠禁区，求取不侵犯任何实心切片外缘（`+ cutOutMargin`）且不跨越本列 `localTargetLeftX - accidentalToNoteGap` 的最大合法右移量 `colRightX[c]`（或在严格禁止侵入的前提下仅压缩有效 `accColumnGap` 的凹口空余）。
     - 若相邻字形缺少对应象限 `cutOut` 锚点（如 `accidentalNatural` 下右角或 `accidentalDoubleSharp`），对应象限自动视为满宽实心矩形并退化至 `accColumnGap = 0.18 sp` 安全间距。

### `ACC-06` 跨小节延音线变音抑制与后续独立提示记号策略 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* pp. 80–82、Gardner Read *Music Notation* pp. 136–138。
- **定义**：在 Music IR 声部流（`analyzeVoiceStream`）中按小节维护两个以 `diatonicPitch` 为键的状态表：`suppressedTieChainAlters`（跨小节延音线延续抑制中的变音）与 `pendingCourtesyAfterTie`（跨小节延音线离开后待消费的提示变音），每次小节提交复位时清空：
  1. **跨小节传入延音（`tieKind === 'crossBar'`）**：
     - 若音符带有显式强制/提示后缀 `!` 或 `?`，按显式规则绘制 `displayedAccidental = p.alter`（`?` 标记 `cautionary: true`）、写回 `barState` 并清除该音高在 `suppressedTieChainAlters` 与 `pendingCourtesyAfterTie` 的记录；
     - 否则抑制 `displayedAccidental = null`、**不写回 `barState`**（保留本小节调号/默认期待变音），并在 `suppressedTieChainAlters` 与 `pendingCourtesyAfterTie` 中同时记录 `diatonicPitch -> p.alter`。
  2. **同小节延音延续（`tieKind === 'sameBar'`）**：
     - 只要 `suppressedTieChainAlters.has(diatonicPitch)`（且无显式 `!`/`?`），无论同小节内后续再经多少次 `~` 延续（如 `fis'2~ | fis'8~ fis'8 f'4` 中的第二个 `fis'8`），均继续抑制 `displayedAccidental = null`。
  3. **首个独立（未受延音传入的）同音名音符（`tieKind === 'none'`）**：
     - 清除 `suppressedTieChainAlters` 中的该 `diatonicPitch`，并消费 `carriedAlter = pendingCourtesyAfterTie.get(diatonicPitch)`（同时从 `pendingCourtesyAfterTie` 删除）。
     - 若带显式 `!` 或 `?`：按显式语义渲染并更新 `barState`；
     - 否则若 `p.alter !== expectedAlter`：绘制常规临时记号（`cautionary: undefined`）并更新 `barState`（如 C 大调 `fis'2~ | fis'8 fis'4` 中独立 `fis'4` 仍显示常规升号 `#`）；
     - 否则若 `carriedAlter !== undefined && p.alter !== carriedAlter`：自动赋予括号提示变音（`displayedAccidental = p.alter`, `cautionary = true`）并更新 `barState`（如 C 大调 `fis'2~ | fis'8~ fis'8 f'4` 中 `f'4` 自动显示 `(♮)`；G 大调 `f'2~ | f'8 fis'4.` 中 `fis'4.` 自动显示 `(♯)`）。
  4. **局部和弦延音、倚音顺序与音频不变性**：
     - 多音和弦按各自 `diatonicPitch` 独立判定，未连延音线的和弦音照常受 `barState`/调号约束；
     - 倚音（`GRC-01`）在宿主音符之前分析且始终以 `tieKind = 'none'` 处理：跨小节传入延音宿主之前的同音名倚音不消费宿主的跨小节抑制，而后续独立音符之前的倚音可正常消费 `pendingCourtesyAfterTie`；
     - 调号取消/延迟 `\key` 与反复遍历均遵循小节边界复位；试听音高 `midi`/`alter` 与时间轴不受提示记号策略影响。

### `ACC-07` 括号提示临时记号原子单元（Parenthesized Cautionary Unit）`[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`accidentalParensLeft` `U+E26A` `[0, -0.992]..[0.564, 0.988]`、`accidentalParensRight` `U+E26B` `[0, -0.992]..[0.564, 0.988]`）、Gould *Behind Bars* pp. 82–83。
- **定义**：
  - **参数与回退**：`ACCIDENTAL_CONSTANTS.parenGap = 0.04 sp` `[VERIFY-BOOK]`；倚音中沿用 `scale = 0.65`。读取 `metrics.glyphs.accidentalParensLeft` / `accidentalParensRight` 时，若自定义部分度量表缺省则回退至 `BRAVURA_METRICS.glyphs`。
  - **三字形原子打包（Right-to-Left Atomic Packing）**：当 `pitch.cautionary === true && pitch.displayedAccidental !== null` 时，将 `[accidentalParensLeft, signGlyph, accidentalParensRight]` 作为单个不可拆分变音单元排版：
    - 垂直碰撞与障碍相交探测（`ACC-01`、`ACC-02`）统一取三枚字形的**合并垂直包络** `[minY, maxY]`；
    - 在列右缘 `colRightX` 内自右向左按实际缩放墨迹区间（`bBoxSW[0] * scale .. bBoxNE[0] * scale`）紧凑排布：`rightParen` 右墨迹对齐 `colRightX`，`sign` 右墨迹位于 `rightParen` 左墨迹左侧 `parenGap * scale`，`leftParen` 右墨迹位于 `sign` 左墨迹左侧 `parenGap * scale`；
    - 依次输出三枚 `GlyphBox`（顺序 `[leftParen, sign, rightParen]`），共享相同 `role: 'accidental'`、`scale`、`sourceId`、`color` 与 `highlightTag`；跨声部退让（`POLY-04`）以三元组整体移动同一水平位移 `dx`。

---

## 2. 可测不变量（Invariants）与黄金测试乐句

- **不变量**：
  1. 同一和弦内任意两个临时记号 `A, B` 的 BBox 在扩展 `accVerticalPad` / `accColumnGap` 后交集面积严格为 `0`（零重叠），且任何临时记号与本列所有加线、符头 BBox 交集严格为 `0`。
  2. 所有临时记号的 `maxX <= item.localTargetLeftX - accidentalToNoteGap`。
  3. 对高音谱号 `<c' e' g' b'>` 全升号（`<cis' eis' gis' bis'>4`，跨度 6 步 = 七度音程）：`bis'`（最高）和 `cis'`（最低）处于**同一最右列**（`maxX` 相同），`eis'` 和 `gis'` 向左错开。
  4. 对 `<ais' b'>4`（朝下符干，`ais'` 向左错位 `dx = -1.06`）：两个临时记号都必须位于 `ais'` 左缘之外（`maxX <= ais'.minX - 0.28`）。
  5. **跨小节同音高延音链（`ACC-06`）**：跨小节延音目标及其同小节延续链的 `displayedAccidental === null`（除非带显式 `!`/`?`），首个未连延音还原恢复音满足 `displayedAccidental !== null && cautionary === true`；各事件 `midi` 与试听音高严格保持不变。
  6. **括号提示变音单元（`ACC-07`）**：`accidentalParensLeft` + 变音符 + `accidentalParensRight` 以 `0.04 sp * scale` 间距自右向左打包，垂直碰撞与跨声部避让均作用于三字形整体，且不参与 `ACC-04` `cutOut` 嵌套。
  7. **`cutOut` 咬合安全边界（`ACC-04`）**：启用 `cutOut` 咬合的密集和弦（如 `<beses fes'>`、`<ees' bes' g''>`、`<ces' ees' ges' bes'>` 及相隔五/六度双还原和弦）中，第 `0` 列保持 `maxX <= localTargetLeftX - 0.28`，左邻列相对右邻列仅在可用 `cutOut` 切口空区缩进并保证全纵轴实心轮廓间净空 `>= cutOutMargin (0.03 sp)`，绝不触碰符头、加线或实心字形笔画。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 经典 2/3/4 临时记号密集和弦与六度同列测试
\clef treble \time 4/4
<cis' dis'>4 <cis' eis' gis' bis'>4 <des' f' aes' ces''>4 <ais' b'>4 |

% 2. 含重升/重降与还原号混合和弦及 ACC-04 cutOut 咬合测试
\clef treble <cisis' ees' feses' g'>4 <beses fes'>4 <ees' bes' g''>4 <ces' ees' ges' bes'>4 |

% 3. 跨小节延音抑制与恢复括号提示记号（ACC-06 / ACC-07）
\clef treble \time 4/4 r2 fis'2~ | fis'8~ fis'8 f'4 r2 |
\clef treble \key g \major \time 3/4 \grace { bes'?8 } fis'?4 r2 |.
```
