# AGENTS.md — 工程宪章与净室开发规范

本文档为所有参与本仓库设计与开发的人类开发者及 AI Agent（Antigravity、Codex 等）的最高约束准则。

---

## 1. 知识产权与净室边界（Clean-Room Policy）

本项目以 **MIT License** 开源发布，必须保持绝对的许可证纯洁性与零传染风险。

### 严禁行为（红线）
- **禁止**阅读、下载、克隆、反编译、移植或逐行翻译任何 **GPL / AGPL / LGPL** 授权的乐谱排版软件源码，包括但不限于：
  - **LilyPond**（GPLv3）
  - **MuseScore**（GPLv3）
  - **Verovio**（LGPLv3）
- **禁止**从上述项目复制算法实现代码、常量表注释或内部数据结构命名体系。

### 允许参考的公共知识与合规资源
- **经典排版专著**：Elaine Gould *Behind Bars*、Ted Ross *The Art of Music Engraving and Processing*、Gardner Read *Music Notation*。
- **公开发表的学术论文**：John S. Gourlay (1987) *Spacing a Line of Music* (OSU-CISRC-10/87-TR35) 等排版数学模型。
- **W3C SMuFL 规范与开放度量**：`w3c/smufl` 的 `glyphnames.json`、规范文档。
- **SIL OFL 1.1 字体与配套元数据**：Steinberg `Bravura`（`Bravura.json` / `Bravura.woff2`，保留 `assets/fonts/OFL.txt` 与 `THIRD_PARTY_NOTICES.md`）。
- **宽松协议项目的架构思路**（如 MIT 授权的 VexFlow / ABCJS）：可参考工程分层思路，但本仓库核心代码与规范必须从零原创编写。

---

## 2. 三条架构防崩铁律

### 铁律一：唯一度量单位为 `sp`（Staff Space），统一 Y-up 坐标系
- 整个排版计算层（`LayoutTree`）**严禁出现 `px`、`pt`、`rem` 等渲染像素单位**，唯一坐标与尺寸单位是 `sp`（五线谱相邻两条谱线中心间距）。
- 垂直坐标系约定：**中线（第 3 线）为 `y = 0`，向上为正（Y-up）**，半间步长 `staffStep` 为整数，满足 `y = staffStep * 0.5`。
- 只有最后一层 `SVG Emitter` 在输出时统一执行 `svgY = originY - y * pxPerSp` 翻转。

### 铁律二：严格四层纯函数流水线（排版计算与 SVG 渲染彻底解耦）
```
DSL 文本 -> AST -> Music IR -> LayoutTree（纯 sp 几何树） -> SVG Emitter
```
- 每一层均为无副作用纯函数，不允许排版层直接操作 DOM 或拼接 `<svg>` 字符串。
- **所有核心几何与防碰撞单元测试必须直接断言 `LayoutTree`**（如精确到 `0.001 sp` 的坐标与偏移量），禁止只靠肉眼或盲测 SVG 字符串验证数学正确性。
- 数据结构中须为 Phase 2/3 预留可选扩展字段（如 `voiceId`、`staffId`、`spring` / `rod`）。

### 铁律三：禁止盲猜 SMuFL 码位、边界框与锚点
- 任何 Agent **禁止凭记忆硬编码** Bravura 的 Unicode 码位、`glyphBBoxes`、`glyphAdvanceWidths` 或 `glyphsWithAnchors`。
- 所有字体度量与默认线宽（`engravingDefaults`）必须直接读取 `scripts/extract-smufl-metrics.mjs` 从官方数据源生成的 `spec/smufl-mvp-metrics.json`。

---

## 3. 规范标注与测试约束

`spec/` 目录下的每条规则必须包含：
1. **唯一 Rule ID**（如 `ARCH-01`、`BEAM-04`）。
2. **置信度标签**：
   - `[VERIFIED-SMUFL]`：已从 `spec/smufl-mvp-metrics.json` 或 W3C SMuFL 规范直接核实真值。
   - `[STANDARD]`：通用乐理/标准数学或行业无争议排版通则。
   - `[VERIFY-BOOK]`：依赖出版细节或流派取舍的经验数值/启发式规则，需列入 `spec/REVIEW_CHECKLIST.md` 并在对照原书或 Codex 审查后锁定。
3. **规则出处**、**数学定义 / 决策表**、**可测不变量（Invariants）** 与 **黄金测试乐句（Golden Test Snippets）**。
