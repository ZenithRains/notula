# 02. 谱表、谱号、调号、拍号与加线规范

本文档定义五线谱前导区（Preamble）、`diatonicPitch` 到 `staffStep` 的映射规则、调号升降号模板、拍号对齐以及谱外加线（Ledger Lines）的精确几何计算。

---

## 1. 谱表与谱号（Staff & Clefs）

### `STAFF-01` 五线谱线几何 `[VERIFIED-SMUFL]`
- **出处**：SMuFL `engravingDefaults.staffLineThickness = 0.13`。
- **定义**：
  - 5 条水平谱线，中心 Y 坐标分别为 `y ∈ {-2, -1, 0, +1, +2}`（单位：`sp`）。
  - 每条谱线水平跨度 `[0, totalWidth]`，垂直厚度 `0.13 sp`（即半线厚 `0.065 sp`）。

### `STAFF-02` 谱号定位基准与 `staffStep` 转换公式 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 7–9、SMuFL Clef Origins（谱号字体原点即为基准线位置）。
- **定义**：SMuFL 规范中，谱号的字形原点 `(0, 0)` 即为其音乐参考线。各谱号的放置坐标及参考音高如下：

| DSL 命令 | SMuFL 字形 | 放置中心 `staffStep` | 放置 `y` (`sp`) | 参考基准音高 (`diatonicPitch`) | 参考音名 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `\clef treble` | `gClef` (`U+E050`) | `-2`（第 2 线） | `-1.0` | `32` | G4 (`g'`) |
| `\clef bass` | `fClef` (`U+E062`) | `+2`（第 4 线） | `+1.0` | `24` | F3 (`f`) |
| `\clef alto` | `cClef` (`U+E05C`) | `0`（第 3 线） | `0.0` | `28` | C4 (`c'`) |
| `\clef tenor` | `cClef` (`U+E05C`) | `+2`（第 4 线） | `+1.0` | `28` | C4 (`c'`) |

- **通用换算公式**：
  - `staffStep = refStaffStep + (diatonicPitch - refDiatonicPitch)`
  - 例（高音谱号 `refStaffStep = -2, refDiatonic = 32`）：
    - 中央 C (`c'`, `diatonic = 28`): `staffStep = -2 + (28 - 32) = -6`（`y = -3.0 sp`，下加一线！）。
    - B4 (`b'`, `diatonic = 34`): `staffStep = -2 + (34 - 32) = 0`（`y = 0.0 sp`，第 3 线）。
- **可测不变量（Invariants）**：
  - 高音谱号下 `c'` 恒为 `staffStep = -6`；低音谱号下 `c'` 恒为 `staffStep = +6`；中音谱号下 `c'` 恒为 `staffStep = 0`。

### `CLEF-04` 八度移调谱号（Octave-Transposing Clefs: `treble_8` / `treble^8` / `bass_8` / `bass^8`）`[VERIFIED-SMUFL]` / `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 7–9、`spec/smufl-mvp-metrics.json`（`Bravura 1.482`）、`src/layout/staff.ts`、`src/dsl/parser.ts`、`src/micro/micro.ts`。
- **Verified SMuFL 度量真值表 `[VERIFIED-SMUFL]`**：

| DSL 命令 | SMuFL 字形 | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) | `advanceWidth` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `\clef treble_8` | `gClef8vb` | `U+E052` | `[0, -3.512]` | `[2.684, 4.392]` | `2.684` | `7.904` | `2.656` |
| `\clef treble^8` | `gClef8va` | `U+E053` | `[0, -2.632]` | `[2.684, 5.28]` | `2.684` | `7.912` | `2.684` |
| `\clef bass_8` | `fClef8vb` | `U+E064` | `[-0.02, -2.976]` | `[2.736, 1.048]` | `2.756` | `4.024` | `2.736` |
| `\clef bass^8` | `fClef8va` | `U+E065` | `[-0.02, -2.54]` | `[2.736, 1.98]` | `2.756` | `4.52` | `2.736` |

- **定义与谱表定位（`CLEF_SPECS` `[STANDARD]`）**：

| `ClefName` | `glyphName` | `baseClef` | `refStaffStep` | 放置 `y` (`sp`) | `refDiatonicPitch` | 参考真实音高 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `treble_8` | `gClef8vb` | `treble` | `-2`（第 2 线） | `-1.0` | `25` | G3 (`g`) |
| `treble^8` | `gClef8va` | `treble` | `-2`（第 2 线） | `-1.0` | `39` | G5 (`g''`) |
| `bass_8` | `fClef8vb` | `bass` | `+2`（第 4 线） | `+1.0` | `17` | F2 (`f,`) |
| `bass^8` | `fClef8va` | `bass` | `+2`（第 4 线） | `+1.0` | `31` | F4 (`f'`) |

  1. **视觉谱表步长与 `\ottava` 叠加**：`diatonicToStaffStep(diatonicPitch - 7 * (ottavaShift ?? 0), clef)` 统一按 `refStaffStep + (visualDiatonic - refDiatonicPitch)` 计算；`treble_8` 记高八度（`c'` 位于第 3 间 `staffStep = +1`），`treble^8` 记低八度（`c'''` 位于第 3 间 `staffStep = +1`），`bass_8` 记高八度（`c,` 位于第 2 间 `staffStep = -1`），`bass^8` 记低八度（`c'` 位于第 2 间 `staffStep = -1`）。单音、和弦、倚音、符杠斜率、行内换谱号、折行系统首部提示谱号及 `\grandStaff` 同步前导区均直接复用 `CLEF_SPECS[clef]`。
  2. **调号模板继承**：`buildKeySignatureGlyphSequence` 通过 `CLEF_SPECS[clef].baseClef` 索引 `KEY_SHARP_STEPS` / `KEY_FLAT_STEPS`，保证 `treble_8`/`treble^8` 调号及取消还原记号与 `treble` 完全一致，`bass_8`/`bass^8` 与 `bass` 完全一致。
  3. **真实发声不变性**：谱号仅决定记谱视觉位置；`buildPlaybackTimeline` 严格按 `PitchIR` 的真实绝对音高计算 MIDI 与频率（如 `\clef treble_8 c'4` 与 `\clef treble c'4` 均发 `MIDI 60` / `261.63 Hz`），跨谱号变换的延音线与和弦部分延音正常合并。
- **可测不变量（Invariants）**：
  - `treble_8` 下 `c'` 恒为 `staffStep = +1`（`y = +0.5 sp`）、`treble^8` 下 `c'''` 恒为 `staffStep = +1`、`bass_8` 下 `c,` 恒为 `staffStep = -1`（`y = -0.5 sp`）、`bass^8` 下 `c'` 恒为 `staffStep = -1`。
  - `\clef treble_8 \ottava 1 c''4` 的视觉 `staffStep = +1`（等效视觉升 8vb + ottava 降 8va = 原高音谱号书写位置）。
  - 8 种谱号下 7 升/7 降及取消调号序列的 `staffStep` 严格等于各自 `baseClef` 的 `KEY_SHARP_STEPS` / `KEY_FLAT_STEPS`。

---

## 2. 调号（Key Signatures）

### `STAFF-03` 调号升降号在四大谱号上的标准 `staffStep` 序列 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 78–79（常规传统八度折返排列）。
- **定义**：调号中第 `i` 个记号（`i = 0..|fifths|-1`）的 `staffStep` 严格查下表：

**升号调（Sharps: `F, C, G, D, A, E, B`）`staffStep` 表**：

| 谱号 | 1 (`F#`) | 2 (`C#`) | 3 (`G#`) | 4 (`D#`) | 5 (`A#`) | 6 (`E#`) | 7 (`B#`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `treble` | `+4` (F5) | `+1` (C5) | `+5` (G5) | `+2` (D5) | `-1` (A4) | `+3` (E5) | `0` (B4) |
| `bass` | `+2` (F3) | `-1` (C3) | `+3` (G3) | `0` (D3) | `-3` (A2) | `+1` (E3) | `-2` (B2) |
| `alto` | `+3` (F4) | `0` (C4) | `+4` (G4) | `+1` (D4) | `-2` (A3) | `+2` (E4) | `-1` (B3) |
| `tenor` | `-2` (F3) | `+2` (C4) | `-1` (G3) | `+3` (D4) | `0` (A3) | `+4` (E4) | `+1` (B3) |

**降号调（Flats: `B, E, A, D, G, C, F`）`staffStep` 表**：

| 谱号 | 1 (`Bb`) | 2 (`Eb`) | 3 (`Ab`) | 4 (`Db`) | 5 (`Gb`) | 6 (`Cb`) | 7 (`Fb`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `treble` | `0` (B4) | `+3` (E5) | `-1` (A4) | `+2` (D5) | `-2` (G4) | `+1` (C5) | `-3` (F4) |
| `bass` | `-2` (B2) | `+1` (E3) | `-3` (A2) | `0` (D3) | `-4` (G2) | `-1` (C3) | `-5` (F2) |
| `alto` | `-1` (B3) | `+2` (E4) | `-2` (A3) | `+1` (D4) | `-3` (G3) | `0` (C4) | `-4` (F3) |
| `tenor` | `+1` (B3) | `+4` (E4) | `0` (A3) | `+3` (D4) | `-1` (G3) | `+2` (C4) | `-2` (F3) |

- **调号内部水平间距**：`keyAccidentalGap = 0.25 sp` `[VERIFY-BOOK]`（相邻两个调号升降记号 BBox 之间的水平空隙；各记号 X 步进 = 前一字形 `width + 0.25 sp`）。

### `STAFF-07` 调号转调、还原取消序列与小节内延迟生效 `[STANDARD]` / `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 79–81（常规取消还原记号规则）；`PREAMBLE_CONSTANTS.keyAccidentalGap = 0.25 sp`、`keyCancelGroupGap = 0.35 sp` `[VERIFY-BOOK]`。
- **定义**：
  1. **小节内 `\key` 延迟生效**：在空小节起始处出现 `\key` 时立即生效；在**非空小节中段**出现 `\key` 时，发出警告 `IR_MID_MEASURE_KEY` 并经 `pendingNextKey` 延迟至**下一小节**起效（同步记录 `MeasureIR.previousKey`）；多声部 `v2` 与 `v1` 调号或延迟调号冲突时发出 `IR_POLYPHONY_SIGNATURE_CONFLICT` 并保留 `v1`。
  2. **取消还原序列（`buildKeySignatureGlyphSequence(clef, key, previousKey, metrics)`）**：输出 `KeyGlyphSlot[]`（`{ glyphName, staffStep, gapBefore }`），组内相邻记号取 `keyAccidentalGap = 0.25 sp`，两个非空组之间取 `keyCancelGroupGap = 0.35 sp` `[VERIFY-BOOK]`，末尾无尾随间距；**所有还原记号 `accidentalNatural` 的 `staffStep` 均查新谱号 `clef` 对应的升降表**：
     - 无变更或无 `previousKey`（`!previousKey || oldF === newF`）：仅输出 `key.fifths` 对应升降号（`0` 为空）。
     - `oldF === 0 && newF !== 0`：仅输出新升降号 `0..|newF|-1`。
     - `oldF !== 0 && newF === 0`：对旧调号 `0..|oldF|-1` 位置逐个输出 `accidentalNatural`。
     - 跨家族转调（`oldF * newF < 0`）：先输出旧调号 `0..|oldF|-1` 的取消还原号，再隔 `0.35 sp` 输出新调号 `0..|newF|-1`。
     - 同家族减号（`oldF * newF > 0 && |newF| < |oldF|`）：先输出保留的新调号 `0..|newF|-1`，再隔 `0.35 sp` 输出被移除位置 `|newF|..|oldF|-1` 的取消还原号。
     - 同家族增号（`oldF * newF > 0 && |newF| > |oldF|`）：仅输出新调号 `0..|newF|-1`。
  3. **前导区与断行系统首部协调**：`buildPreamble` 与 `buildSynchronizedPreamble` 均由 `seq.length > 0` 推导 `hasKeyInk`（零墨迹调号绝不占用幻影前导空隙）；系统首小节（`isSystemStart`）按 `m.key.fifths !== 0 || (m.showKey && m.previousKey !== undefined && m.previousKey.fifths !== m.key.fifths)` 决策，确保换行首拍转向 C 大调/a 小调时仍一次性显示还原号，后续系统不再重复已取消的零升降调号。
- **可测不变量（Invariants）**：
  - G 大调（1 升）转 C 大调（0）输出 1 个 `accidentalNatural`（高音谱号 `+4`）；E 大调（4 升）转 G 大调（1 升）输出 1 个 `accidentalSharp` + `0.35 sp` + 3 个 `accidentalNatural`；D 大调（2 升）转 B♭ 大调（2 降）输出 2 个还原号 + `0.35 sp` + 2 个降号。
  - 小节中段 `\key` 仅报一次 `IR_MID_MEASURE_KEY` 并在下一小节携带 `previousKey` 渲染。

---

## 3. 拍号（Time Signatures）

### `STAFF-04` 拍号垂直与水平对齐 `[VERIFIED-SMUFL]`
- **出处**：SMuFL Time Signature Glyph Origins + `Bravura.json` BBox（`timeSig0`..`timeSig9` 实际高度为 `1.988 .. 2.072 sp`，名义垂直居中于 `[-1, +1]`）。
- **定义**：
  - 数字式拍号（如 `4/4`、`12/8`）：
    - 分子名义放置原点 `y = +1.0 sp`（覆盖第 3–5 线）；
    - 分母名义放置原点 `y = -1.0 sp`（覆盖第 1–3 线）；
    - 多位数（如 `12`）先串联拼接并保持字距 `digitGap = 0.08 sp` `[VERIFY-BOOK]`，再计算整体**实际墨迹包围盒宽度** `[inkMinX, inkMaxX]`，将分子和分母分别以各自实际墨迹中心对齐同一拍号槽位中心 `xCenter`。
  - 特殊符号（`\time C` / `\time C|`）：
    - `\time C`（`4/4`, `symbol: 'common'`）使用 `timeSigCommon`（`U+E08A`, `bBoxSW = [0.02, -0.996]`, `bBoxNE = [1.696, 1.004]`, `width = 1.676 sp`）；
    - `\time C|`（`2/2`, `symbol: 'cut'`）使用 `timeSigCutCommon`（`U+E08B`, `bBoxSW = [0, -1.436]`, `bBoxNE = [1.672, 1.444]`, `width = 1.672 sp`）；
    - 二者均垂直居中放置于 `y = 0.0 sp`，按真实墨迹宽度 `gm.width` 水平居中对齐于拍号槽位中心 `slotCenter`，并在单谱表与同步多谱表前导区（`buildPreamble` / `buildSynchronizedPreamble`）中按真实墨迹宽度 `gm.width` 贡献槽位宽。

---

## 4. 前导区排列与间隙（Preamble Ordering & Padding）

### `STAFF-05` 行首前导区元素顺序与间距 `[VERIFY-BOOK]`
- **出处**：Gould *Behind Bars* p. 41–43（行业通行初始推荐值，待原书复核）。
- **定义**：谱表起始 `x = 0` 自左向右依次排列：
  1. 左边距 `clefLeftPad = 0.75 sp` -> 放置谱号；
  2. 若存在调号：谱号右缘 + `clefToKeyGap = 0.75 sp` -> 依次放置调号；
  3. 若存在拍号：前一项右缘 + `toTimeSigGap = 0.85 sp`（若无调号则为 `clefToTimeGap = 0.85 sp`） -> 放置拍号；
  4. **第一个音符起点约束**：前导区最右缘 + `preambleToFirstNoteGap = 1.25 sp`（作为首列音乐事件的左端最小 Rod 边界）。
- **行内变调/变拍号（小节线后）**：小节线右缘 -> `0.6 sp` -> 新调号 / 新拍号 -> `1.0 sp` -> 下一小节首音符 `[VERIFY-BOOK]`。

---

## 5. 加线（Ledger Lines）

### `STAFF-06` 加线生成条件与水平宽度计算 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`Bravura.json` (`legerLineThickness = 0.16`, `legerLineExtension = 0.4`) + Gould *Behind Bars* p. 25–27。
- **定义**：
  - **激活集合**：对于同一垂直柱（和弦或单音）中所有符头的 `staffStep`：
    - 若存在 `maxStep >= 6`：生成所有偶数 `s ∈ [6, maxStep]` 的上加线；
    - 若存在 `minStep <= -6`：生成所有偶数 `s ∈ [minStep, -6]` 的下加线；
    - 每个加线 `s` 的垂直中心 `y = s * 0.5`，线宽 `legerLineThickness = 0.16 sp`。
  - **水平范围（严格依据已定位符头，先错位后加线）**：
    - 必须先完成 `CHORD-01` 的二度错位计算，确定每个符头的实际水平范围 `[head.minX, head.maxX]`。
    - 对于每一条上加线偶数高度 `s >= 6`：筛选所有满足 `head.staffStep >= s` 的符头集合 `H_s`；对于每一条下加线偶数高度 `s <= -6`：筛选所有满足 `head.staffStep <= s` 的符头集合 `H_s`。
    - 取 `headMinX = min_{h in H_s}(h.minX)`，`headMaxX = max_{h in H_s}(h.maxX)`（天然涵盖仅有错位符头到达 `s` 的情况，例如 `<c' d'>` 无上加线，但 `<a b>4` 下加二线 `-8` 仅由主列 `a` 到达，而若朝下和弦 `b` 在 `-7` 左错位时 `-6` 线自动同时包住左错位的 `b` 与主列 `a`！）。
    - 最终加线线段：`x1 = headMinX - 0.4 sp`，`x2 = headMaxX + 0.4 sp`（`legerLineExtension = 0.4`）。
    - **特殊微调**：标准符头与全音符宽度不同（`1.18 sp` vs `1.688 sp`），上述公式自动对全音符给出更宽加线（`1.688 + 0.8 = 2.488 sp`），对四分音符给出 `1.18 + 0.8 = 1.98 sp`。
  - **相邻音符加线防粘连**：相邻两列均有同高度或相邻高度加线时，两加线端点之间的水平净空不得小于 `minLedgerGap = 0.4 sp` `[VERIFY-BOOK]`（计入第 06 节水平 Rod 约束）。
- **可测不变量（Invariants）**：
  - 对高音谱号 `c'`（`staffStep = -6`）：必须恰好生成 1 条 `y = -3.0` 的加线，且 `x2 - x1 = noteheadWidth + 2 * 0.4`。
  - 对 `a'`（`staffStep = -1`，线间）至 `g''`（`staffStep = +5`）：必须生成 `0` 条加线。
  - 若和弦 `<c' d'>4` 在高音谱号下，`d'` 错位到右侧，则 `c'` 所在 `y = -3.0` 的加线必须仅包住 `c'` 或在存在跨层错位时包住对应有效范围（注：`d'` 在 `-5` 间上不需加线，故 `y = -3.0` 仅延伸过 `c'`；若是 `<a b>4` 在下加一线以下 `staffStep = -8, -7`，`-8` 加线仅需包住 `a` 还是需包住两者，由具体错位位置决定：只有同侧/更外侧有错位才扩展）。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 前导区（高音/低音 + 多升降调号 + 拍号）
\clef treble \key e \major \time 3/4 e'4 fis' gis' |
\clef bass \key des \major \time 12/8 des8 f aes des' f' aes' des'' aes' f' des' aes f |

% 2. 极高/极低加线与全音符加线
\clef treble a1 | c'4 a'''4 <a b>4 <a'' b''>4 |

% 3. 调号转调与取消还原（G 大调 -> C 大调 -> Bb 大调）
\clef treble \key g \major \time 4/4 g'4 a' b' c'' | \key c \major c''4 b' a' g' | \key bes \major bes'4 a' g' f' |.
```

---

## 6. 八度移调记号（Ottava: 8va / 8vb）

### `OTT-01` `\ottava 1 | -1 | 0` DSL/AST/IR 语义、发声不变性与诊断码 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 30–33、`src/dsl/parser.ts`、`src/ir/analyze.ts`、`src/audio/timeline.ts`。
- **定义**：
  1. **DSL 与 AST 语法**：顶层语句 `\ottava <shift>` 仅接受整数字面量 `1`（`8va`，视觉记谱降一个八度）、`-1`（`8vb`，视觉记谱升一个八度）与 `0`（`loco`，结束当前八度跨度）。任何非法参数（如 `2`、`-2`、`-0`、小数 `1.0`、非数字或缺失参数）报解析错误 `PARSE_INVALID_OTTAVA` 且不产生 AST 节点（`OttavaShift = -1 | 0 | 1`）。
  2. **真实音高不变性（Sounding-Pitch Invariant）**：`\ottava` **仅作用于记谱视觉位置（`OTT-02`）与括号绘制（`OTT-03`）**，绝不修改 `PitchIR.diatonicPitch`、`PitchIR.octave`、`PitchIR.alter` 或 `\relative` 的八度参照推演。`NoteOrChordEventIR` 与 `GraceEventIR` 仅附带只读元数据 `ottavaShift?: -1 | 1`（`0` 时省略）。
  3. **跨度归约（`StaffIR.ottavas?: OttavaSpanIR[]`）**：
     - 切换 `\ottava` 值时先闭合前一个活动跨度；若跨度内未包含任何已提交 `NoteOrChordEventIR`（仅含休止符、空白或被 `measureStopped` 截断），自动丢弃空跨度。
     - 谱表末尾未显式写 `\ottava 0` 时自动闭合至最后一个已提交音符（`endMeasure`, `endEventId`）；连续重复相同 `\ottava` 值时合并延续而不拆分为两段。
     - 复调 `<< ... >>` 入口通过 `startOttavaShift: currentOttava` 继承当前谱表的八度位移至双声部音符及倚音，并将双声部内按拍位排序的音符事件并入当前谱表的 `OttavaSpanIR`。
  4. **非法上下文诊断**：
     - `\ottava` 出现在 `<< ... >>` 复调分支内报警告 `IR_OTTAVA_IN_POLYPHONY` 并忽略；
     - `\ottava` 出现在 `\grace` / `\acciaccatura` 块内报警告 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  5. **试听不变性**：`buildPlaybackTimeline` 严格以 `PitchIR` 的真实音高计算 MIDI 与频率（`\ottava 1 c'''4` 与无八度记号的 `c'''4` 均发 `C6` / `MIDI 84`；`\ottava -1 c,4` 发 `C2` / `MIDI 36`），调性感知装饰音（`AUD-08`）、跨 `\ottava` 边界延音线（`\ottava 1 c'''2~ \ottava 0 c'''2`）以及大谱表双谱表独立 `\ottava 1` / `\ottava -1` 均保持声学音高完全不变。
- **可测不变量（Invariants）**：
  - `\ottava 1 c'''4` 的 `PitchIR.diatonicPitch` 与 `buildPlaybackTimeline` 产出的 `midi` / `frequencyHz` / `startSec` / `durationSec` 与无 `\ottava` 时完全一致。
  - 空跨度不产生 `OttavaSpanIR`；`\ottava 1 ... \ottava -1 ...` 生成两段紧接而不重叠的 `OttavaSpanIR`；`\ottava 1 c'''2~ \ottava 0 c'''2` 在试听时间线中合并为单条 2 拍 `MIDI 84` 事件。

### `OTT-02` 视觉谱表半间步长平移（`staffStep` Shift） `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 30–33、`src/layout/stems-chords.ts`、`src/layout/grace.ts`。
- **定义**：
  - 在 `layoutNoteColumn` 与 `layoutGraceGroup` 中，所有音符（含单音、和弦、复调双声部与倚音）统一按视觉等价音高计算离散谱表位置：
    $$\text{staffStep}_{\text{visual}} = \text{diatonicToStaffStep}\big(\text{pitch.diatonicPitch} - 7 \times (\text{ottavaShift} ?? 0),\; \text{clef}\big)$$
  - 下游全部布局阶段（符干朝向与长度、二度错位、加线生成、变音记号避让、附点位置、符杠斜率、延音线/圆滑线与奏法/装饰音位置）均直接基于 $\text{staffStep}_{\text{visual}}$ 计算。
- **可测不变量（Invariants）**：
  - 高音谱号 `\ottava 1 c'''4` 的视觉 `staffStep = +1`（第 2 间、`y = +0.5 sp`），加线数量 `=== 0`；
  - 低音谱号 `\ottava -1 c,4` 的视觉 `staffStep = -1`（第 2 间、`y = -0.5 sp`），加线数量 `=== 0`；
  - `\ottava 1` 下的高音倚音与复调 `v1`/`v2` 均自动继承所在谱表的 `ottavaShift`。

### `OTT-03` SMuFL 八度字形度量、虚线折钩几何与跨系统续行 `[VERIFIED-SMUFL]` / `[VERIFY-BOOK]`
- **出处**：`spec/smufl-mvp-metrics.json`（`Bravura 1.482`，`glyphCount = 106`）、Gould *Behind Bars* p. 30–33、`src/layout/types.ts`、`src/layout/systems.ts`、`src/svg/emitter.ts`。
- **Verified SMuFL 度量真值表 `[VERIFIED-SMUFL]`**：

| 字形 / 默认量 | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` (`sp`) | `height` (`sp`) | `advanceWidth` (`sp`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ottavaAlta` | `U+E511` | `[0, -0.04]` | `[3.54, 1.852]` | `3.54` | `1.892` | `3.54` |
| `ottavaBassaVb` | `U+E51C` | `[0, -0.04]` | `[3.184, 1.852]` | `3.184` | `1.892` | `3.184` |
| `octaveParensLeft` | `U+E51A` | `[0, -0.068]` | `[0.652, 1.936]` | `0.652` | `2.004` | `0.548` |
| `octaveParensRight` | `U+E51B` | `[-0.104, -0.068]` | `[0.548, 1.936]` | `0.652` | `2.004` | `0.548` |
| `engravingDefaults.octaveLineThickness` | — | — | — | `0.16` | — | — |

- **布局常量（`OTTAVA_CONSTANTS` `[VERIFY-BOOK]`）**：
  - `glyphScale = 0.85`、`minClearance = 0.75 sp`、`parenGap = 0.04 sp`、`labelToLineGap = 0.35 sp`、`endRightPad = 0.25 sp`、`hookLength = 0.85 sp`、`dashArray = [0.55, 0.45] sp`、`minDashSpan = 0.45 sp`；线宽取 `metrics.engravingDefaults.octaveLineThickness ?? 0.16 sp`。
- **数据契约与四层流水线层级序**：
  - `GlyphRole` 新增 `'ottava'`，`LineShape['role']` 新增 `'ottavaBracket'`，且 `LineShape` 新增可选字段 `dashArray?: readonly [number, number]`（单位：`sp`）。
  - `layoutSystemOttavas` 在单谱表及大谱表各分谱表内按严格层级顺序运行于 `layoutFingerings` **之后**、`layoutDynamicsAndHairpins` / `layoutTextAnnotations` / `layoutSystemVoltas` / `layoutTempoMarks` **之前**；每安置一个跨度即把生成的 `ottava` 与 `ottavaBracket` 包围盒压入 `obstacleBoxes` 并入 `staffItems` 参与 `GRAND-02` 谱表间距与 `SYS-05` 系统包络。
- **几何定位与跨系统拆分规则**：
  1. **单音跨度**（`startEventId === endEventId` 且 `sysIdx === sysA`）：将缩放 `0.85` 的 `ottavaAlta` / `ottavaBassaVb` 水平居中对齐于该列符头中心，**不绘制**虚线与折钩。
  2. **多音起始系统**（`sysIdx === sysA`）：缩放 `0.85` 的 `ottavaAlta` / `ottavaBassaVb` 左墨迹位于 `Math.max(staffStartX, startHeadMinX)`。
  3. **跨系统续行**（`sysA < sysIdx <= sysB`）：在 `preambleInkRightByStaff[sIdx] + incomingEdgePad`（`0.45 sp`）右缘起排布 `[octaveParensLeft, ottavaAlta | ottavaBassaVb, octaveParensRight]` 原子三字形 `(8va)` / `(8vb)`（字形缩放 `0.85`，相邻墨迹间隙 `parenGap * scale`）。
  4. **垂直避让与虚线/折钩定位**：扫描与 `[spanLeftMinX - 0.1, endX + 0.1]` 重叠的 `obstacleBoxes`：
     - `8va`（`shift === 1`，上方）：`floorMinY = 2.0 + staffLineThickness / 2 + minClearance`，`baseMinY = Math.max(floorMinY, maxObsY + minClearance)`，`glyphY = baseMinY - minRelY * scale`，虚线高度 `lineY = glyphY + mainGm.bBoxNE[1] * 0.78 * scale`；向下折钩自 `lineY` 延至 `lineY - hookLength`。
     - `8vb`（`shift === -1`，下方）：`floorMaxY = -2.0 - staffLineThickness / 2 - minClearance`，`baseMaxY = Math.min(floorMaxY, minObsY - minClearance)`，`glyphY = baseMaxY - maxRelY * scale`，虚线高度 `lineY = glyphY + mainGm.bBoxNE[1] * 0.12 * scale`；向上折钩自 `lineY` 延至 `lineY + hookLength`。
  5. **虚线与闭合钩条件**：右端点 `endX = sysIdx === sysB ? endHeadMaxX + endRightPad : closingBarlineLeftInkX - outgoingBarlinePad`，虚线起点 `dashStartX = labelMaxX + labelToLineGap`；仅当 `endX - dashStartX >= minDashSpan` 时输出水平虚线（`dashArray: [0.55, 0.45]`）；**仅在最终系统**（`sysIdx === sysB`）且虚线已发射时于 `x = endX - thickness / 2` 绘制垂直实线折钩。
- **SVG Emitter 与 HAST 规则**：`src/svg/emitter.ts` 对具有 `dashArray` 的 `LineShape` 必须发射 `<line>`（禁止折叠为 `<rect>`），输出 `stroke-dasharray="${fmtSvgNumber(dash * pxPerSp)} ${fmtSvgNumber(gap * pxPerSp)}"` 与 `stroke-linecap="butt"`（HAST 映射为 `strokeDashArray` 数组），并在 `standalone: true` 下自动输出 `<path>`。
- **可测不变量（Invariants）**：
  - 单音 `\ottava 1 c'''4` 仅生成 `ottavaAlta` 字形（`0` 条 `ottavaBracket`）；多音跨度同时包含水平虚线与末端闭合钩；
  - 跨系统八度在切出系统末尾无闭合折钩，在续行系统首部绘制 3 字形 `(8va)` / `(8vb)` 并在终结系统闭合折钩；大谱表上下谱表各自独立避让并驱动 `GRAND-02`。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 4. 八度记号（高音 8va 与大谱表低音 8vb 跨系统折行）
\grandStaff {
  \staff { \clef treble \key g \major \time 4/4 \ottava 1 d''4 g'' b''\trill a'' | e'''4 d''' c''' b'' | \ottava 0 d''2 g'2 |. }
  \staff { \clef bass \key g \major \time 4/4 \ottava -1 g,,4 b,, d,2 | c,4 b,, a,, g,, | \ottava 0 g,1 |. }
}
```
