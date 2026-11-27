# 00. 系统架构、坐标系与 SMuFL 度量基线

本文档定义整个排版引擎的基础架构契约、唯一物理度量单位、坐标变换法则及官方 SMuFL 度量真值表。

---

## 1. 四层纯函数流水线（Pipeline Architecture）

### `ARCH-01` 四层解耦流水线 `[STANDARD]`
- **出处**：KaTeX 盒模型架构哲学、`AGENTS.md` 铁律二。
- **定义**：编译与排版管线必须严格按以下四个纯函数阶段执行，禁止跨层直接操作 DOM 或硬编码像素：
  1. `parse(source: string): ParseResult<AstDocument>` — 词法分析与递归下降语法分析（DSL -> AST），附带精确源码位置 `Span`。
  2. `analyze(ast: AstDocument): MusicIRResult` — 音乐语义层（AST -> Music IR），使用有理数时间、展开持久时值、解析调号与小节内临时升降号作用域、校验小节拍数、计算默认符杠分组。
  3. `layout(ir: ScoreIR, metrics?: SmuflMetrics): LayoutTree` — 光学排版引擎（Music IR -> LayoutTree），输出纯 `sp` 单位的几何树与字形盒，不依赖浏览器 DOM 或字体加载状态。
  4. `emitSvg(tree: LayoutTree, options?: SvgEmitOptions): string` — SVG 渲染器（LayoutTree -> `<svg>`），唯一允许执行 `sp -> px` 缩放与 Y 轴翻转的模块。
- **可测不变量（Invariants）**：
  - 给定同一 `ScoreIR` 与 `metrics`，`layout(ir, metrics)` 必须完全确定性（deterministic）且无外部状态副作用。
  - `LayoutTree` 及其任何子节点不得出现 `px`、`em`、`pt` 或 SVG path 字符串（Debug 辅助信息除外）。

---

## 2. 坐标系与单位铁律（Coordinate System）

### `ARCH-02` `sp` 单位与 Y-up 内部坐标系 `[VERIFIED-SMUFL]`
- **出处**：SMuFL Specification §2 (Staff spaces & coordinate system)。
- **定义**：
  - **唯一单位**：`1 sp`（Staff Space）= 五线谱相邻两条谱线中心线之间的距离。
  - **字体缩放**：在 SMuFL 规范中，`1 em = 4 sp`；五线谱第 1 线至第 5 线中心线总高恒为 `4 sp`。
  - **垂直坐标（Y-up）**：
    - 以五线谱中线（第 3 线）为原点 `y = 0`。
    - 向上为正（`+y`），向下为负（`-y`）。
    - 五条谱线的标准 Y 坐标分别为：`line1 = -2`、`line2 = -1`、`line3 = 0`、`line4 = +1`、`line5 = +2`。
  - **谱表半间步长（`staffStep`）**：使用整数表示音高在谱表上的垂直离散位置，定义 `y(staffStep) = staffStep * 0.5`（单位：`sp`）。
    - `staffStep = 0` 表示第 3 线（`y = 0`）；
    - 偶数 `staffStep ∈ {-4, -2, 0, +2, +4}` 对应五条谱线；
    - 奇数 `staffStep ∈ {-3, -1, +1, +3}` 对应四个线间；
    - `|staffStep| >= 6` 为谱外加线区。
  - **水平坐标（X-right）**：从谱表最左端起始线 `x = 0` 向右递增。
- **SVG Emitter 坐标映射**：
  - 设缩放因子为 `pxPerSp`（如默认 `10` 或 `12`），谱表第 3 线在 SVG 中的垂直原点为 `originY`（**单位：`sp`**，与 `paddingLeft` 同量纲），则：
    - `svgX = (x + paddingLeft) * pxPerSp`
    - `svgY = (originY - y) * pxPerSp`
    - 字号 `font-size = 4 * glyph.scale * pxPerSp`（即标准 `scale = 1` 时为 `4 sp`；同时 `GlyphBox.bbox` 在布局阶段即按 `scale` 等比缩放：`[x + bBoxSW[0] * scale, y + bBoxSW[1] * scale]` 至 `[x + bBoxNE[0] * scale, y + bBoxNE[1] * scale]`）。
- **可测不变量（Invariants）**：
  - 所有谱线 `y` 坐标严格满足 `y ∈ {-2, -1, 0, 1, 2}`。
  - 任意 `staffStep` 的几何中心满足 `Math.abs(y - staffStep * 0.5) < 1e-9`。

---

## 3. Bravura 1.482 官方度量真值表（SMuFL Ground Truth）

### `ARCH-03` `engravingDefaults` 线宽与默认几何常数 `[VERIFIED-SMUFL]`
- **出处**：`spec/smufl-mvp-metrics.json`（提取自 `Bravura 1.482` 官方 `Bravura.json`）。
- **定义**：MVP 必须直接使用以下未经修改的官方常量（单位：`sp`）：

| 字段名 | Bravura 1.482 真值 (`sp`) | 用途 |
| :--- | :--- | :--- |
| `staffLineThickness` | `0.13` | 五线谱五条谱线线宽 |
| `stemThickness` | `0.12` | 音符符干线宽 |
| `beamThickness` | `0.5` | 主/次符杠垂直厚度 |
| `beamSpacing` | `0.25` | 相邻两条符杠内边缘之间的垂直空隙（故多杠步距 = `0.75`） |
| `legerLineThickness` | `0.16` | 加线线宽 |
| `legerLineExtension` | `0.4` | 加线超出符头左/右外缘的伸出量 |
| `thinBarlineThickness` | `0.16` | 普通单小节线及双小节线细线宽 |
| `thickBarlineThickness` | `0.5` | 终止线/反复线粗线宽 |
| `barlineSeparation` | `0.4` | 双细小节线内缘间距 |
| `thinThickBarlineSeparation` | `0.4` | 细粗小节线内缘间距 |
| `repeatBarlineDotSeparation` | `0.16` | 反复小节线圆点与细线的间距 |
| `octaveLineThickness` | `0.16` | 八度记号（`8va` / `8vb`）虚线及终止折钩线宽 |
| `pedalLineThickness` | `0.16` | 钢琴延音踏板线条线宽（SMuFL 默认线宽基线） |

### `ARCH-04` 核心字形 BBox 与锚点真值摘要 `[VERIFIED-SMUFL]`
- **出处**：`spec/smufl-mvp-metrics.json`（完整 **117 个** SMuFL 字形以该 JSON 文件为唯一真值源，`glyphCount = 117`）。
- **定义**：字形定位原点 `(glyph.x, glyph.y)` 对应字形字体坐标系的 `(0, 0)`；字形实际包围盒在 LayoutTree 中为 `[x + bBoxSW[0], y + bBoxSW[1]]` 至 `[x + bBoxNE[0], y + bBoxNE[1]]`。关键真值如下：

| 字形名 (`glyphName`) | Codepoint | `bBoxSW` (`[x, y]`) | `bBoxNE` (`[x, y]`) | `width` | 关键锚点 (`glyphsWithAnchors`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `gClef` | `U+E050` | `[0, -2.632]` | `[2.684, 4.392]` | `2.684` | `null` |
| `fClef` | `U+E062` | `[-0.02, -2.54]` | `[2.736, 1.048]` | `2.756` | `null` |
| `cClef` | `U+E05C` | `[0, -2.024]` | `[2.796, 2.024]` | `2.796` | `null` |
| `noteheadWhole` | `U+E0A2` | `[0, -0.5]` | `[1.688, 0.5]` | `1.688` | `cutOutNW:[0.172,0.332]`, `cutOutSE:[1.532,-0.364]` |
| `noteheadHalf` | `U+E0A3` | `[0, -0.5]` | `[1.18, 0.5]` | `1.18` | `stemUpSE:[1.18,0.168]`, `stemDownNW:[0,-0.168]` |
| `noteheadBlack` | `U+E0A4` | `[0, -0.5]` | `[1.18, 0.5]` | `1.18` | `stemUpSE:[1.18,0.168]`, `stemDownNW:[0,-0.168]` |
| `flag8thUp` | `U+E240` | `[0, -3.24]` | `[1.056, 0.036]` | `1.056` | `stemUpNW:[0,-0.04]` |
| `flag8thDown` | `U+E241` | `[0, -0.056]` | `[1.224, 3.232]` | `1.224` | `stemDownSW:[0,0.132]` |
| `flag16thUp` | `U+E242` | `[0, -3.252]` | `[1.116, 0.008]` | `1.116` | `stemUpNW:[0,-0.088]` |
| `flag16thDown` | `U+E243` | `[0, -0.036]` | `[1.164, 3.248026]` | `1.164` | `stemDownSW:[0,0.128]` |
| `flag32ndUp` | `U+E244` | `[0, -3.248]` | `[1.044, 0.596]` | `1.044` | `stemUpNW:[0,0.376]` |
| `flag32ndDown` | `U+E245` | `[0, -0.688]` | `[1.092, 3.248]` | `1.092` | `stemDownSW:[0,-0.448]` |
| `accidentalFlat` | `U+E260` | `[0, -0.7]` | `[0.904, 1.756]` | `0.904` | `cutOutNE:[0.252,0.656]`, `cutOutSE:[0.504,-0.476]` |
| `accidentalNatural` | `U+E261` | `[0, -1.34]` | `[0.672, 1.364]` | `0.672` | `cutOutNE:[0.192,0.776]`, `cutOutSW:[0.476,-0.828]` |
| `accidentalSharp` | `U+E262` | `[0, -1.392]` | `[0.996, 1.4]` | `0.996` | `cutOutNE:[0.84,0.896]`, `cutOutNW:[0.144,0.568]`, `cutOutSE:[0.84,-0.596]`, `cutOutSW:[0.144,-0.896]` |
| `accidentalDoubleFlat` | `U+E264` | `[0, -0.7]` | `[1.644, 1.748]` | `1.644` | `cutOutNE:[0.988,0.644]`, `cutOutSE:[1.336,-0.396]` |
| `accidentalDoubleSharp` | `U+E263` | `[0, -0.5]` | `[0.988, 0.508]` | `0.988` | `null` |
| `accidentalParensLeft` | `U+E26A` | `[0, -0.992]` | `[0.564, 0.988]` | `0.564` | `null` |
| `accidentalParensRight` | `U+E26B` | `[0, -0.992]` | `[0.564, 0.988]` | `0.564` | `null` |
| `augmentationDot` | `U+E1E7` | `[0, -0.2]` | `[0.4, 0.2]` | `0.4` | `null` |
| `ottavaAlta` | `U+E511` | `[0, -0.04]` | `[3.54, 1.852]` | `3.54` | `null` |
| `ottavaBassaVb` | `U+E51C` | `[0, -0.04]` | `[3.184, 1.852]` | `3.184` | `null` |
| `octaveParensLeft` | `U+E51A` | `[0, -0.068]` | `[0.652, 1.936]` | `0.652` | `null` |
| `octaveParensRight` | `U+E51B` | `[-0.104, -0.068]` | `[0.548, 1.936]` | `0.652` | `null` |
| `keyboardPedalPed` | `U+E650` | `[0, -0.032]` | `[4.076, 2.22]` | `4.076` | `null` |
| `keyboardPedalUp` | `U+E655` | `[0, 0]` | `[1.8, 1.8]` | `1.8` | `null` |
| `wiggleArpeggiatoUp` | `U+EAA9` | `[-0.132, 0]` | `[1.168, 0.476]` | `1.3` | `repeatOffset:[1.02,0]` |
| `wiggleArpeggiatoDown` | `U+EAAA` | `[-0.132, 0]` | `[1.168, 0.476]` | `1.3` | `repeatOffset:[1.02,0]` |
| `wiggleArpeggiatoUpArrow` | `U+EAAD` | `[-0.148, -0.232]` | `[2.104, 0.708]` | `2.252` | `repeatOffset:[2.064,0]` |
| `wiggleArpeggiatoDownArrow` | `U+EAAE` | `[-0.036, -0.172]` | `[2.216, 0.768]` | `2.252` | `repeatOffset:[2.064,0]` |
| `breathMarkComma` | `U+E4CE` | `[0.004, 0.008]` | `[0.608, 1.004]` | `0.604` | `null` |
| `caesura` | `U+E4D1` | `[0, -0.004]` | `[1.536, 2.128]` | `1.536` | `null` |
| `tremolo1` | `U+E220` | `[-0.6, -0.372]` | `[0.6, 0.376]` | `1.2` | `null` |
| `tremolo2` | `U+E221` | `[-0.604, -0.748]` | `[0.596, 0.748]` | `1.2` | `null` |
| `tremolo3` | `U+E222` | `[-0.6, -1.12]` | `[0.6, 1.112]` | `1.2` | `null` |

---

## 4. 核心数据结构接口草案（TypeScript Contracts）

### `ARCH-05` `LayoutTree` 核心数据结构与 Phase 2/3 预留字段 `[STANDARD]`
- **出处**：架构设计规范。
- **定义**：

```ts
export interface Rational {
  num: number; // 分子，整数
  den: number; // 分母，正整数，始终约分为最简分数；零值规范为 0/1
}

export interface TimeSignature {
  numerator: number;       // 原始拍号分子（如 6/8 保持 6，用于绘制与分组）
  denominator: number;     // 原始拍号分母（如 6/8 保持 8）
  measureCapacity: Rational; // 约分后的小节总拍容积（如 6/8 -> 3/4）
}

export interface BBox {
  minX: number; // sp
  minY: number; // sp (Y-up)
  maxX: number; // sp
  maxY: number; // sp (Y-up)
}

export interface GlyphBox {
  kind: 'glyph';
  glyphName: string; // SMuFL canonical name
  x: number;         // sp, glyph origin X
  y: number;         // sp, glyph origin Y (Y-up)
  scale: number;     // default 1.0
  bbox: BBox;        // absolute sp bbox in LayoutTree
  role: 'clef' | 'keyAccidental' | 'timeSig' | 'notehead' | 'flag' | 'rest' | 'accidental' | 'dot';
  sourceId?: string; // trace back to MusicIR node id
}

export interface LineShape {
  kind: 'line';
  x1: number; y1: number;
  x2: number; y2: number;
  thickness: number; // sp
  role: 'staffLine' | 'stem' | 'ledgerLine' | 'barline';
}

export interface PolygonShape {
  kind: 'polygon';
  points: Array<{ x: number; y: number }>; // 4-point parallelogram for sloped beams
  role: 'beam';
}

export interface LayoutTree {
  width: number;       // total width in sp
  minY: number;        // lowest ink/extent in sp
  maxY: number;        // highest ink/extent in sp
  staffId?: string;    // reserved for Phase 3 grand staff / multi-staff
  items: Array<GlyphBox | LineShape | PolygonShape>;
  debug?: {
    anchors: Array<{ x: number; y: number; label: string }>;
    columns: Array<{ time: Rational; x: number; rodLeft: number; rodRight: number; springWidth?: number }>;
  };
}
```

---

## 5. SVG Emitter 与 Debug 覆盖层规范

### `ARCH-06` 解耦式 SVG Emitter 与 Debug Overlay `[STANDARD]`
- **出处**：架构设计规范、`AGENTS.md` 铁律二。
- **定义**：
  - **MVP 默认渲染器**：使用 Bravura WOFF2 `@font-face`，将 `GlyphBox` 映射为 `<text font-family="Bravura" font-size="..." x="..." y="...">`（SVG 文本锚点基线对应 SMuFL 原点 `y = 0`）。
  - **LineShape** 映射为水平/垂直 `<rect>` 或精确 `stroke-width` `<line stroke-linecap="butt">`（注意：矩形 `<rect>` 对直角粗细控制最稳定，建议水平/垂直线优先用 `<rect>`，保证 `staffLineThickness = 0.13 sp`、`stemThickness = 0.12 sp` 不受端点帽形干扰）。
  - **PolygonShape**（倾斜符杠）映射为 `<polygon points="...">`。
  - **Debug 覆盖层（`options.debug = true`）**：额外输出 `<g class="debug-overlay">`：
    1. `sp` 单位网格（每 `1 sp` 细灰线，中线 `y=0` 高亮）；
    2. 每个 `GlyphBox` 的 `bbox` 虚线框；
    3. `debug.anchors` 红色圆点（符干连接点 `stemUpSE`、`stemDownNW`、符尾锚点）；
    4. 水平间距列（`columns`）的 `x` 基准竖线与左/右 Rod 边界。
- **可测不变量（Invariants）**：
  - `emitSvg(tree)` 对同一 `tree` 与 `options` 产生完全一致的 SVG 字符串（支持快照回归）。
  - Phase 2 可替换发射 `<defs><path>` 轮廓而不改变任何 `LayoutTree` 测试。

### 黄金测试乐句（Golden Test Snippet）
```lilypond
\clef treble \time 4/4 c'4 d'8 e' f'2 |
```
