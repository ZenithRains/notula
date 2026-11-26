# Notula 夜间双 AI 自主共创日志（Overnight Evolution Journal）

本文档按轮次（Cycle）追踪 **Antigravity (Coordinator + Swarm)** 与 **Codex CLI (`gpt-6.2-sol`)** 围绕 `AGENTS.md` 宪章的夜间无人值守闭环演进：独立体检 → 双 AI 辩论定案 → Swarm 分工落地 → 硬门禁 + Codex 对抗审查 + 真机实拍验收 → 本地原子提交。

---

## Cycle 1 — 安全与数值地基加固、跨系统连线几何精修、数字低音 BBox 排布与试听延音链修复

- **时间**：`2026-11-26 22:38 – 23:20 CST`
- **基线版本**：`notula@0.5.0`（`ad6805c`，15 文件 / 63 tests 全绿）
- **本地提交**：`feat(cycle-1): harden input/numeric safety, cross-system curves, figured bass, and audio ties`

### 1. Phase A 实证体检 & Phase B 双 AI 辩论要点
- **Codex 独立挖出的关键问题**：
  1. `markdown.ts` 的 `fence` / `code_inline` 默认 fallback 未转义 HTML，存在 XSS 风险；`annotations.ts` `resolveHighlightColor` 未检查 `Object.hasOwn` 存在原型链碰撞；超大 `\time` / 深嵌套 `\tuplet` 触发 `Rational` `RangeError`；`NaN` / `Infinity` / `Number.MIN_VALUE` 渲染与试听参数可污染 `viewBox` 或时长。
  2. `V^6_5/V` 上下数字实测墨迹净距仅 `0.017 sp`，且 `V^7` 与上标间距偏散。
  3. 跨系统断行中，Preset 11 第二行入行曲线距调号 `#` 仅 `0.250 sp`，跨行二音和弦四段延音线全朝下，`computeSlurDirection` 仅看首尾未看全弧。
  4. 同小节三音延音链在 `timeline.ts` 因 `guard < order.length` 导致第 3 音被重新触发；`package.json` `metrics:extract` 先生成路径后提取度量，顺序倒置。
- **双 AI 辩论采纳与否决**：
  - **否决**「将罗马数字根符（`I/V`）转为静态外挂字体路径」：保持 `PATH-02` 契约，根符与自由教学文本统一走 `<text>` 系统衬线字体以保证行内字重一致，转而通过 Bravura `figbass*` BBox 精密堆叠（`>= 0.18 sp`）与光学字宽定标解决排版美感。
  - **暂缓并入 Cycle 2**「Rehype 结构化 HAST + 解循环依赖瘦身 + ResizeObserver 去重」，同时否决「强制外部传入 `glyphPaths`」，坚持对标 KaTeX 零配置 `standalone: true`。
  - **采纳 Codex 4 项修正条款**：有理数预算改用 `tryRational/tryAdd/tryMul/trySub` 与输入/深度/谱表/加线/Micro 资源封顶；补齐 `systemGap` / `heightEm` / `volume` / `bpm` 有限性夹逼；将入行/出行延音线与 `:|` 反复点净距纳入 DP 求解并保留 `ceil(k/2)` 和弦分弧；Display/Compact/Micro 共用 `buildFiguredBassStack`（`figStackMinGap = 0.18 sp`）。

### 2. Phase C Swarm 落地清单（3 个互斥所有权 Worker）
- `guard-audio`：`src/core/rational.ts`、`src/dsl/lexer.ts`、`src/dsl/parser.ts`、`src/ir/analyze.ts`、`src/svg/emitter.ts`、`src/integrations/markdown.ts`、`src/audio/timeline.ts`、`src/audio/player.ts`、`package.json`、`tests/security-robustness.test.ts`、`tests/audio-timeline.test.ts`。
- `engraving-geo`：`src/layout/annotations.ts`、`src/layout/ties-slurs.ts`、`src/layout/systems.ts`、`src/micro/micro.ts`、`tests/system-breaking.test.ts`、`tests/pedagogy-annotations.test.ts`、`tests/embedding-modes.test.ts`。
- `spec-scribe`：`spec/08`、`spec/09`、`spec/10`、`spec/12`、`spec/13` 与 `spec/REVIEW_CHECKLIST.md`（含 Codex Audit Pass #4 记录）。

### 3. Phase D 对抗审查与真机验收闭环
- **Codex Diff Review #1**：`0 P0 / 8 P1 / 5 P2`（挖出 `\relative` 累计八度逃逸、`measureEndFromEvents` 与 `spacing.ts` `div` 溢出、极窄 `maxWidth` 破坏 `\break`、Micro/谱表规模漏网、Compact 传出弧越过 `:|` 圆点、跨系统圆滑线换向、多条同宿主下标签垂直碰撞、反复内延音时间连续性、以及自定义字形转义等）。
- **Codex Re-Check #2 & Coordinator 精修**：逐项修复全部 8 个 P1（含将 `MAX_LEDGER_STEPS` 精确锁定 `36` 即每侧 16 线、`spacing.ts` 改为安全浮点比值、`analyze.ts` `measureStopped` 按声部隔离、遍历全切片预留传出空间、`timeline.ts` 有理拍位连续性及溢出回退）与全部 P2（仅将 `ties-slurs` 跨系统桥接障碍扩展留待高价值几何增强或确认需求）。Codex 最终复核确认 **`0 P0 / 0 P1`**。
- **硬门禁结果**：`npm run typecheck && npm test && npm run build && npm run build:lib` 全通过；单测从 **15 文件 63 tests** 增长至 **16 文件 100 tests（100/100 passing）**。
- **真机浏览器实拍（`http://localhost:5179`，1280×960，0 console errors）**：
  - Preset 9（`step_4_shot_1.png`）：`V^6_5/V` 与行内正文 `6/5` 上下分明无粘连，行高稳定；
  - Preset 10 Standalone Paths（`step_8_shot_1.png`）：65 个字形全部无字体 `<path>` 渲染，`ii^6_5` 清晰均衡；
  - Preset 11 响应式折行（`step_10_shot_1.png`、`final_step_12.png`）：System 2 m.5 入行延音线与圆滑线起点稳健让出 `#` 调号 `>= 0.45 sp`，System 1 m.4 传出曲线整齐收尾于小节线前。
