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
| **Phase 1A** | `v0.1.0` 浏览器真机视觉体检 + `[VERIFY-BOOK]` 常量校准 | 已完成 (`v0.1.0`) |
| **Phase 1B/C** | 华彩与完整单声部表达力：`spec/07` + `spec/08` + Codex 审计 + 引擎与不变量单测 | 已完成 (`v0.2.0`) |
| **Phase 2** | 教学局部着色高亮、和声/指法/分析标注层、`Micro-Inline` / `Compact-Inline` / `Display Block` 三级嵌入 | 已完成 (`v0.3.0`) |
| **Phase 3** | 同行双声部（SATB）、钢琴大谱表（参数化花括弧/动态谱距）、单页容器响应式折行（DP 均衡换行） | 已完成 (`v0.4.0`) |
| **Phase 4** | 零字体独立 SVG `<path>` 导出、轻量 Web Audio 试听、npm 打包与 `markdown-it`/`rehype`/Obsidian 插件 | 已完成 (`v0.5.0`) |
| **Cycles 1–8** | 夜间双 AI 打磨收敛：数值/XML/HAST 加固、`\partial`/`C`/`C\|`、奏法/力度/渐强、实时跟随高亮、调号取消、倚音群与 `\tempo` 时钟、`\measureRest`、98 字形括号提示变音、跨声部同音协调与跨行单音连音延续 | 已完成 (`Cycle 8`) |
| **Cycles 9–24** | Sprint 2 表达力、乐理排版与微嵌入终章收敛：一二房 Volta 反复括号与两遍隔离、巴洛克装饰音（`\trill`/`\prall`/`\mordent`/`\turn`）及调性试听、`8va`/`8vb` 八度线（106 字形）、钢琴延音踏板 `Ped.`/`*`（108 字形）与物理延音、和弦琶音滚奏（112 字形）、`ACC-04` `cutOut` 变音咬合与 `\breathe`/`\caesura` 呼吸顿音（114 字形）及分句缩尾试听、跨系统复调混合朝向圆滑线精细避让、杆上震音 `\tremolo 8\|16\|32`（117 字形）与快速分拍试听、`MICRO-02` 行内和弦/谱号/拍号/力度/装饰音微嵌入与零参数词法隔离、`TIE-05` 和弦内部单音延音（DSL/IR 选择性匹配、Gould 单音弧向与二度簇避让、分音试听合并与四小节大谱表留音示例）、`EXT-01` 零依赖预打包 Obsidian 社区发行插件（`src/integrations/obsidian.ts` + `scripts/build-obsidian.mjs` -> `dist-obsidian/{main.js,manifest.json,styles.css}`）、`DEG-01` 音级标号上尖括号（`^\deg "#4"` / `_\deg "b6"` 与行内 `\deg{...}` 纯 `sp` 向量山形记号）与 `GRC-04` `\acciaccatura` 短倚音自动双贝塞尔圆滑线、`CLEF-04` 八度移调谱号（`treble_8`/`treble^8`/`bass_8`/`bass^8`，121 字形）、四层 DRY 体积收敛与 `esbuild` -> `terser` 三遍压缩管线（`passes: 3`, `mangle: true`）、Playground 紧凑视口横向滚动预设栏、`CHORD-SYM-01` Display/Compact 实用 Lead-Sheet 和弦标记（`\ch` / `^\ch` 与 `MICRO-02` 共享构造、跨列/跨小节水平 Rod 与 Preset 28 双行和声分析示例）、`BRK-01` 带标签水平曲式与动机分析方括号（`\bracket` / `_\bracket` ... `\bracketEnd`、`1..24` 码点标签、单声部及复调独立配对、DP 最小跨度预留、跨系统无钩续行、大谱表全障碍清障与 Preset 29 示例）、`PAR-01` 括弧音符与编辑/暗示音（`\parenthesize` 前置语法、Bravura 123 字形 `noteheadParenthesisLeft`/`Right`、低到高单调外推放置、变音/琶音/附点/延音线/圆滑线/复调同度合并避让、音频中立与 Preset 30 示例）、以及 Cycle 24 终章加固（Volta 一二房踏板状态隔离与双重释放、`Micro-Inline` 非正 `heightEm` 回退 `1.45 em`、小节线与分析方括号 DRY 合并、Sprint 2 全特性 Grand Staff 集成验收与 Preset 31） | 已完成 (`Cycle 24`) |
| **Phase 2 跨谱表扩展** | `BEAM-07` 跨谱折膝成杠、按目标谱号和调号排版、动态谱间净空、Playground Preset 32、无损字形字典压缩 | 已实现 |

### v1.x 后续演进候选池（严格遵循 `AGENTS.md` 边界）
- [x] Pre-bundled Obsidian community release (`main.js`) 构建脚本与独立发版工作流（已于 `Cycle 18` / `EXT-01` 交付）

---

## 4. Phase 1B 已核实 Bravura 1.482 度量参考（SMuFL Ground Truth）

以下数值已直接从 Steinberg 官方 `Bravura 1.482` 元数据核实（单位：`sp`），供 `spec/07` 与 `spec/08` 引用：
- `engravingDefaults`: `tieEndpointThickness: 0.1`, `tieMidpointThickness: 0.22`, `slurEndpointThickness: 0.1`, `slurMidpointThickness: 0.22`, `tupletBracketThickness: 0.16`, `repeatBarlineDotSeparation: 0.16`, `thinBarlineThickness: 0.16`, `thickBarlineThickness: 0.5`, `thinThickBarlineSeparation: 0.4`
- 连音符字形：`tuplet0`..`tuplet9`（`bBoxSW.y ≈ -0.032..0`, `bBoxNE.y ≈ 1.488..1.5`）、`tupletColon`（`[0.04, 0.232]` 至 `[0.484, 1.072]`）
- 反复与倚音参考字形：`repeatDot`、`repeatDots`、`graceNoteSlashStemUp`、`graceNoteSlashStemDown`
- 常用奏法预留：`articStaccatoAbove`、`articAccentAbove`、`articTenutoAbove`
