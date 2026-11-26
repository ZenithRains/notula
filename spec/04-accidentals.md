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

### `ACC-04` Bravura `cutOut` 咬合优化（Phase 2 可选增强）`[VERIFY-BOOK]`
- **出处**：SMuFL Specification (`cutOutNE` / `cutOutSW` anchors) + `Bravura.json`。
- **定义**：MVP 默认采用严谨的矩形 BBox 错列（`ACC-02` / `ACC-03`），零碰撞风险。Phase 2 可利用 Bravura 已提取的 `cutOut` 锚点将相邻列适度水平嵌合，但必须按字形逐个校验存在哪些锚点（例如 `accidentalNatural` 仅含 `cutOutNE`/`cutOutSW` 而缺失 `cutOutSE`）。

---

## 2. 可测不变量（Invariants）与黄金测试乐句

- **不变量**：
  1. 同一和弦内任意两个临时记号 `A, B` 的 BBox 在扩展 `accVerticalPad` / `accColumnGap` 后交集面积严格为 `0`（零重叠），且任何临时记号与本列所有加线、符头 BBox 交集严格为 `0`。
  2. 所有临时记号的 `maxX <= item.localTargetLeftX - accidentalToNoteGap`。
  3. 对高音谱号 `<c' e' g' b'>` 全升号（`<cis' eis' gis' bis'>4`，跨度 6 步 = 七度音程）：`bis'`（最高）和 `cis'`（最低）处于**同一最右列**（`maxX` 相同），`eis'` 和 `gis'` 向左错开。
  4. 对 `<ais' b'>4`（朝下符干，`ais'` 向左错位 `dx = -1.06`）：两个临时记号都必须位于 `ais'` 左缘之外（`maxX <= ais'.minX - 0.28`）。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 经典 2/3/4 临时记号密集和弦与六度同列测试
\clef treble \time 4/4
<cis' dis'>4 <cis' eis' gis' bis'>4 <des' f' aes' ces''>4 <ais' b'>4 |

% 2. 含重升/重降与还原号混合和弦
\clef treble <cisis' ees' feses' g'>4 |
```
