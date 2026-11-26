# Notula Roadmap — 乐谱界 KaTeX 战略路线图

**Notula** 是面向网页、Markdown、乐理教育者、音乐理论家与 AI 文档的**轻量乐谱片段引擎（Music Snippet Engine）**。

---

## 1. 边界声明（Anti-Goals vs 必须保留）

### 坚决不做（Anti-Goals）
- 多页分页引擎、翻页优化
- 标题、页眉、页脚与出版级版心管理
- 管弦乐多行总谱隐藏空谱表、分谱提取
- 整本曲谱出版工作流

### 聚焦与必须保留
- 聚焦 **1 个符号 ～ 16 小节** 单页自适应谱例，长期保持纯函数同步渲染与轻量体积。
- 保留教育与理论刚需：**华彩表达力**（Tie/Slur/Tuplets/Grace/`\cadenzaOn`/反复线/`\relative`）、**双声部与钢琴大谱表**、**单页容器响应式折行**、**三级嵌入模式**、**教学语义高亮与标注**、**零字体独立 SVG Path 导出**、**轻量 Web Audio 试听**。

---

## 2. 三级嵌入模式（3-Tier Embedding）

1. **`Micro-Inline`（真·行内音乐符号）**：升降号、节奏型、单音时值、和弦/数字低音微标（高度 `1.2–1.6 em`，不撑破正文行高）。
2. **`Compact-Inline`（紧凑行内微谱例）**：单个和弦或 `2–4` 音极短动机（自动隐藏拍号、压缩留白）。
3. **`Display Block`（行间块级谱例，主力）**：`1–16` 小节乐句、和声例题与华彩片段，支持容器宽度自适应单页折行。

---

## 3. 五阶段演进里程碑

| 阶段 | 核心交付 | 状态 |
| :--- | :--- | :--- |
| **Phase 1A** | `v0.1.0` 浏览器真机视觉体检 + `[VERIFY-BOOK]` 常量校准 | 进行中 |
| **Phase 1B/C** | 华彩与完整单声部表达力：`spec/07-ties-slurs.md` + `spec/08-tuplets-cadenza-grace-repeats.md` + Codex 审计 + 引擎与不变量单测 | 待启动 |
| **Phase 2** | 教学局部着色高亮、和声/指法/分析标注层、`Micro-Inline` / `Compact-Inline` / `Display Block` 三级嵌入 | 规划中 |
| **Phase 3** | 双声部（SATB）、钢琴大谱表（全局有理数对齐 + Skyline 间距）、单页容器响应式折行（Knuth-Plass） | 规划中 |
| **Phase 4** | 零字体独立 SVG `PathEmitter`、轻量 Web Audio 试听、npm 打包与 `markdown-it`/`rehype`/Obsidian 插件 | 规划中 |

---

## 4. Phase 1B 已核实 Bravura 1.482 度量参考（SMuFL Ground Truth）

以下数值已直接从 Steinberg 官方 `Bravura 1.482` 元数据核实（单位：`sp`），供 `spec/07` 与 `spec/08` 引用：
- `engravingDefaults`: `tieEndpointThickness: 0.1`, `tieMidpointThickness: 0.22`, `slurEndpointThickness: 0.1`, `slurMidpointThickness: 0.22`, `tupletBracketThickness: 0.16`, `repeatBarlineDotSeparation: 0.16`, `thinBarlineThickness: 0.16`, `thickBarlineThickness: 0.5`, `thinThickBarlineSeparation: 0.4`
- 连音符字形：`tuplet0`..`tuplet9`（`bBoxSW.y ≈ -0.032..0`, `bBoxNE.y ≈ 1.488..1.5`）、`tupletColon`（`[0.04, 0.232]` 至 `[0.484, 1.072]`）
- 反复与倚音参考字形：`repeatDot`、`repeatDots`、`graceNoteSlashStemUp`、`graceNoteSlashStemDown`
- 常用奏法预留：`articStaccatoAbove`、`articAccentAbove`、`articTenutoAbove`
