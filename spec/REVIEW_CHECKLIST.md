# Spec 复核清单与双 Agent 审查指南（REVIEW_CHECKLIST）

本文档汇总 `spec/00`–`spec/06` 中所有标记为 **`[VERIFY-BOOK]`** 的经验数值与排版边界决策，供后续：
1. 对照 Elaine Gould *Behind Bars* / Ted Ross *The Art of Music Engraving* 原书图例抽查定标；
2. 由 **Codex (GPT)** 对数学公式、除零风险、几何自洽性进行对抗式审查。

---

## 1. `[VERIFY-BOOK]` 高风险 / 需核验规则汇总表

| Rule ID | 所属文件 | 当前初稿取值 / 启发式规则 | 潜在风险与流派差异 | 原书对照章节建议 |
| :--- | :--- | :--- | :--- | :--- |
| `STAFF-03` | `spec/02-staff-clefs-key-time.md` | `keyAccidentalGap = 0.25 sp` | 过宽会占满行首空间，过窄会让升号横杠粘连或降号肚碰撞 | Gould p. 78–79 |
| `STAFF-04` | `spec/02-staff-clefs-key-time.md` | 多位拍号字距 `digitGap = 0.08 sp` | 如 `12/8` 的 `1` 和 `2` 视字宽差可能需要光学微调 | Gould p. 151 |
| `STAFF-05` | `spec/02-staff-clefs-key-time.md` | `clefLeftPad = 0.75`, `clefToKeyGap = 0.75`, `toTimeSigGap = 0.85`, `preambleToFirstNoteGap = 1.25`；行内变调/变拍号 `0.6 / 1.0 sp` | 首音带低音降号或高音加线时，前导区间隙是否足够避免视觉压迫 | Gould p. 41–43 |
| `STAFF-06` | `spec/02-staff-clefs-key-time.md` | 相邻音符加线水平最小净空 `minLedgerGap = 0.4 sp` | 密集 16 分音符都在加线区时，加线极易粘连成一条长横线 | Gould p. 25–27 |
| `STEM-03` | `spec/03-stems-chords-dots.md` | 8/16 分基础符干 `3.5 sp`，32 分 `4.25 sp`；边缘音高暂不缩短 | 16 分符干是否需微延至 `3.75 sp`；五线谱内侧边音高习惯微缩 vs 统一 `3.5 sp` 的美感取舍 | Gould p. 22–24 / Ross p. 82–85 |
| `CHORD-01` | `spec/03-stems-chords-dots.md` | 全音符二度错位间距 `noteheadWhole.width - 0.12` | 全音符无符干，错位贴紧程度对椭圆形边弧视觉敏感 | Gould p. 48–49 |
| `DOT-01` | `spec/03-stems-chords-dots.md` | `dotStartX = rightEdge + 0.45 sp`；双附点步进 `+0.35 sp` 间隙 | 独立朝上 8 分符尾是否让附点避开符尾或收进符尾下方 | Gould p. 33–35 |
| `REST-01` | `spec/03-stems-chords-dots.md` | 休止符附点固定 `y = +0.5 sp`，水平 `+0.4 sp` | 四分/八分/十六分休止符右轮廓不同，固定 `+0.4 sp` 是否会碰 32 分休止符顶部 | Gould p. 160 |
| `ACC-01` | `spec/04-accidentals.md` | `accidentalToNoteGap = 0.28 sp` | 单升号/双升号/重降号视觉中心不同，统一外框间距与传统光学微调差异 | Gould p. 79–80 / Ross p. 131 |
| `ACC-02` | `spec/04-accidentals.md` | `accVerticalPad = 0.15 sp` + BBox 判定 | 升号或还原号垂直过紧时可能引发视觉错觉 | Gould p. 80–81 |
| `ACC-03` | `spec/04-accidentals.md` | `accColumnGap = 0.18 sp`，外缘向内交替列分配 | 3 个以上复杂音程（如减七和弦、四音密集簇）列顺序的传统习惯特例 | Gould p. 80–82 / Read p. 135 |
| `ACC-04` | `spec/04-accidentals.md` | Phase 2 Bravura `cutOut` 咬合优化 | 咬合后可能影响可读性，需限制最大缩进量 | SMuFL Anchors |
| `BEAM-01` | `spec/05-beaming.md` | `4/4` 拍连续 4 个 8 分音符合并成一组（不跨第 2–3 拍中线） | 古典声乐（分音节）vs 器乐（合并成半小节）流派差异 | Gould p. 153–157 |
| `BEAM-02` | `spec/05-beaming.md` | `beamletLength = 1.1 sp` 与中间音断杠朝向法则 | 复杂切分节奏（如 `16-8-16`）断杠应指内侧还是固定左/右 | Gould p. 155–159 |
| `BEAM-04` | `spec/05-beaming.md` | `maxSlope = 0.40`，短组 `maxDeltaY = min(1.5, 0.40 * xSpan)`，压缩系数 `damp = 0.65` | 2 音八度大跳或 4 音折返音型的精确斜率梯度表（Ross 音程斜率表） | Ross p. 95–102 / Gould p. 26–29 |
| `BEAM-05` | `spec/05-beaming.md` | 谱表内 **Sit / Straddle / Hang** 贴线量化与斜率阶跃 `0.5 / 1.0 sp` | 量化后可能破坏原本斜率单调性或导致某一端符干过短（需与 `BEAM-06` 协同迭代） | Ross p. 97–110 |
| `BEAM-06` | `spec/05-beaming.md` | 最小符干总长：1 杠 `2.5 sp`、2 杠 `3.0 sp`、3 杠 `3.75 sp` | 3 道符杠总厚度已占 `2.0 sp`，`3.75 sp` 是否需视谱表内外调至 `4.0 sp` | Gould p. 25 |
| `SPC-01` | `spec/06-horizontal-spacing.md` | `s_min` 曲线与 Gourlay `a = 0.55` | `a` 取 `0.5` vs `0.6` 在纯 4 分/8 分混合乐曲中的松紧感差异 | Gourlay (1987) / Gould p. 39–41 |
| `SPC-02` | `spec/06-horizontal-spacing.md` | `minInterColumnGap = 0.55 sp` | 极端连续和弦带临时记号时，最小间隙 `0.55 sp` 是否显得拥挤 | Gourlay (1987) |
| `SPC-03` | `spec/06-horizontal-spacing.md` | 光学补偿：上干接下干 `+0.20 sp`，下干接上干 `-0.15 sp` | 仅限相近音高或全局生效？对带符杠组内相邻音符是否施加减半系数 | Gould p. 40–41 / Ross p. 62–64 |
| `SPC-04` | `spec/06-horizontal-spacing.md` | `preBarlineGap = 0.90 sp`, `postBarlineGap = 1.00 sp` | 小节首音带升号时 `postBarlineGap` 与 `accidental` 左缘叠加的视觉留白校验 | Gould p. 42 |

---

## 2. Codex 对抗式审查提示词（Ready-to-Run Audit Prompt）

在你确认本仓库配置并授权运行后，可直接让 `codex` CLI 读取 `AGENTS.md`、`spec/smufl-mvp-metrics.json` 和 `spec/00`–`spec/06` 执行数学与边界审计。建议提示词如下：

```text
请严格遵循 AGENTS.md 中的净室红线（禁止查阅或引用 LilyPond/MuseScore/Verovio 源码），
逐一审查 spec/00-architecture-and-smufl.md 到 spec/06-horizontal-spacing.md 以及 spec/smufl-mvp-metrics.json：

1. 数值一致性检查：核对所有文档中引用的 Bravura engravingDefaults、glyphBBoxes 与 glyphsWithAnchors 数值是否与 spec/smufl-mvp-metrics.json 完全一致。
2. 几何自洽性检查：
   - 验证 STEM-02 的 stemUpSE / stemDownNW 中心偏移与 CHORD-01 二度错位公式 dx = ±(noteheadWidth - stemThickness) 是否严格严丝合缝。
   - 验证 BEAM-05（Sit/Straddle/Hang 贴线量化）与 BEAM-06（最小符干抬升）按顺序执行后，是否可能重新落入谱线产生楔形（wedge），给出迭代收敛修正方案。
3. 边界与除零检查：检查所有分母（如 Rational 约分、BEAM-04 的 xSpan、SPC-01 的 log2(d/d_min)、SPC-05 的弹簧拉伸）是否存在除零、负对数或空集合边界漏洞。
4. DSL 与 Music IR 歧义检查：检查 EBNF 中 PitchName、Duration、BeamOpen/Close 是否存在词法/语法二义性。

请按 [严重 / 中等 / 建议] 分级输出修改建议及对应 Rule ID，不要修改源码。
```

---

## 3. Codex Audit Pass #1 已修复闭环记录

以下高/中风险几何与边界问题已在 **Codex 对抗式只读审查**后完成 Spec 修订并锁定：

1. **`BEAM-05` + `BEAM-06` 协同求解防楔形**：放弃先贴线后抬升（抬升会重新切入中线产生楔形），改为先定满足 `minStemSpan` 与中线到达要求的下界，再在有限 `Sit / Straddle / Hang` 候选中按实测谱线厚度检查全段边缘淘汰楔形，并设谱外水平兜底与斜杠符干内缩裁切。
2. **`IR-05` 挂起边界状态机**：解决 `c'1 |` 自动满拍后又遇到显式 `|` 的双次结算问题，保证每次边界只提交一次、清空一次 `barState`。
3. **`CHORD-01` + `IR-04` 和弦重音/冲突防歧义**：同高同变音去重告警，同 `diatonicPitch` 冲突变音明确报错，全音符和弦采用 `noteheadWhole.width` 独立零重叠错位。
4. **`ACC-01` 障碍物全包避让**：规定“先二度错位与加线、后排布临时记号”，临时记号与纵向相交的加线及错位符头保持 `accidentalToNoteGap`，消除 `cis'4` 升号撞下加一线漏洞。
5. **`SPC-01` + `SPC-02` + `SPC-05` 休止符与拉伸防除零**：`d_min` 统计覆盖休止符解决 `c'4 r32` 负间距问题；列左右包围盒改从已定位字形与加线实际墨迹取极值；块级拉伸增加空弹簧与非法 `targetWidth` 守卫。
6. **`DOT-01` & `DSL-01`**：附点改用无界最近空闲奇数步搜索避免四音以上密集和弦耗尽候选；词法器采用整数与小节线最长匹配消除二义性。
