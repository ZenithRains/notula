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
