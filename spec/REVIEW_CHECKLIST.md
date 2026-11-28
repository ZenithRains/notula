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
| `STAFF-07` | `spec/02-staff-clefs-key-time.md` | 转调取消还原组间空隙 `keyCancelGroupGap = 0.35 sp`（组内 `0.25 sp`） | 多降/升号跨家族或同向减号时，还原组与新调号组之间视觉分离度 | Gould p. 79–81 |
| `OTT-03` | `spec/02-staff-clefs-key-time.md` | `glyphScale = 0.85`, `minClearance = 0.75 sp`, `parenGap = 0.04 sp`, `labelToLineGap = 0.35 sp`, `endRightPad = 0.25 sp`, `hookLength = 0.85 sp`, `dashArray = [0.55, 0.45] sp`, `minDashSpan = 0.45 sp` | 八度字形缩放比、括号紧密度、虚线步长与断行 `(8va)`/`(8vb)` 视觉平衡 | Gould p. 30–33 |
| `PEDAL-02` | `spec/14-articulations-dynamics.md` | `glyphScale = 0.80`, `verticalGap = 0.65 sp`, `floorMaxY = -2.6 sp`, `sameOnsetGap = 0.30 sp`, `minHorizontalGap = 0.35 sp` | `Ped.`/`*` 缩放比、同拍换踏板紧密度、相邻水平间隙与统一下方基线距 | Gould p. 332–335 |
| `AUD-09` | `spec/13-standalone-audio-ecosystem.md` | Grand Staff 全谱表共享制音踏板作用域、同 MIDI 重击截断至次音起音、`visualSpans` 保持记谱门控不变 | 钢琴半踏板衰减曲线与高频连续同音重击释音过渡自然度 | 试听主观与声学校验 |
| `ARP-02` | `spec/14-articulations-dynamics.md` | `scale = 1.0`, `toObstacleGap = 0.35 sp`, `verticalOverhang = 0.45 sp`；`-90°` 旋转 BBox 拼贴、箭头余量右对齐与复调跨声部二次清障 | 波浪段垂直超伸量、与变音记号间隙及带箭头宽度留白平衡 | Gould p. 129–130 |
| `AUD-10` | `spec/13-standalone-audio-ecosystem.md` | 滚奏最大步长 `0.045 s`、总偏移上限 `0.45 * baseDurSec`、短和弦回退 `< 0.08 s`、最小残余时长 `0.04 s` | 不同速度与声部数下的琶音手速自然度与短音符齐奏临界值 | 试听主观与声学校验 |
| `STEM-03` | `spec/03-stems-chords-dots.md` | 8/16 分基础符干 `3.5 sp`，32/64/128 分依次为 `4.25/5.0/5.75 sp`；边缘音高暂不缩短 | 16 分符干是否需微延至 `3.75 sp`；五线谱内侧边音高习惯微缩 vs 统一 `3.5 sp` 的美感取舍 | Gould p. 22–24 / Ross p. 82–85 |
| `CHORD-01` | `spec/03-stems-chords-dots.md` | 全音符二度错位间距 `noteheadWhole.width - 0.12` | 全音符无符干，错位贴紧程度对椭圆形边弧视觉敏感 | Gould p. 48–49 |
| `DOT-01` | `spec/03-stems-chords-dots.md` | `dotStartX = rightEdge + 0.45 sp`；双附点步进 `+0.35 sp` 间隙 | 独立朝上 8 分符尾是否让附点避开符尾或收进符尾下方 | Gould p. 33–35 |
| `REST-01` | `spec/03-stems-chords-dots.md` | 休止符附点固定 `y = +0.5 sp`，水平 `+0.4 sp` | 四分/八分/十六分休止符右轮廓不同，固定 `+0.4 sp` 是否会碰 32 分休止符顶部 | Gould p. 160 |
| `REST-02` | `spec/03-stems-chords-dots.md` | `\measureRest` 居中 `restWhole`（`y = +1.0`），DP 预留最小小节内跨度并按最终边界中点对齐（含 `:|` 圆点与 `Compact` 虚拟右界） | 极窄小节带长标注或渐强线时最小撑宽余量 | Gould p. 160–163 |
| `PAR-01` | `spec/03-stems-chords-dots.md` | `opticalGap = 0.12 * scale`（`noteheadParenthesisLeft`/`Right`），低到高左先右后单调外推、附点 `+0.45 sp`、延音线外缘锚定、跨声部避让与同度双标合并 | 密集二度簇、全音符或倚音（`0.65`）旁与强升号/附点并列时的括弧贴紧度 | Gould p. 82–83, 128 |
| `ACC-01` | `spec/04-accidentals.md` | `accidentalToNoteGap = 0.28 sp` | 单升号/双升号/重降号视觉中心不同，统一外框间距与传统光学微调差异 | Gould p. 79–80 / Ross p. 131 |
| `ACC-02` | `spec/04-accidentals.md` | `accVerticalPad = 0.15 sp` + BBox 判定 | 升号或还原号垂直过紧时可能引发视觉错觉 | Gould p. 80–81 |
| `ACC-03` | `spec/04-accidentals.md` | `accColumnGap = 0.18 sp`，外缘向内交替列分配 | 3 个以上复杂音程（如减七和弦、四音密集簇）列顺序的传统习惯特例 | Gould p. 80–82 / Read p. 135 |
| `ACC-04` | `spec/04-accidentals.md` | `cutOutMargin = 0.03 sp`，仅对无括号常规变音记号执行 Column 0 对齐与逐字形可用 `cutOut` 锚点禁区扫描微嵌合（`ACC-07` 括号单元豁免） | 嵌合过紧导致相邻升降号视觉粘连或特定字体缺少某象限 `cutOut` 锚点 | Gould p. 80–82 / SMuFL Anchors |
| `PHR-02` | `spec/14-articulations-dynamics.md` | `BREATH_CONSTANTS`：第 5 线上方 `breathMarkComma` 与跨上沿 `caesura` 垂直定位、符杠/高加线净空、右缘与小节线/后继列预留、双声部拍位去重 | 密集符尾/小节线处呼吸逗号与小节线或下一小节首音升号视觉压迫 | Gould p. 166–168 |
| `AUD-11` | `spec/13-standalone-audio-ecosystem.md` | `\breathe` 截断 `[0.06..0.16] s`（`0.22 * terminalDur`）、`\caesura` 截断 `[0.14..0.32] s`（`0.40 * terminalDur`），取 `min(gateDur, breathCap)` 不改变拍点与 `visualSpans` | 不同速度下长音/短音分句呼吸空隙感与 `\caesura` 实际可辨停顿感 | 试听主观与声学校验 |
| `SLUR-05` | `spec/07-ties-slurs.md` | 全列障碍扩展（变音/附点/符尾/休止/呼吸/未豁免对位符干）、按 `voiceId` 过滤的混合朝向圆滑线极性、跨系统半弧注入 `beamPolygons` 与 `tupletBoxes` | 极窄多系统折行下双声部反向圆滑线同时穿越连音数字与密排变音记号时的端头拱度 | Gould p. 113–118 |
| `TREM-02` | `spec/14-articulations-dynamics.md` | `TREMOLO_CONSTANTS`（`stemTipPad = 0.45`, `headPad = 0.45`, `flagStemExtra = 1.0`, `wholeNoteGap = 0.55`），成杠组 `minStemSpan = max(minStemSpan, 3.0 + maxTrem * 0.55)` | 带符尾短音与全音符高加线处震音斜杠间距及多杠成组符干拉长视觉平衡 | Gould p. 224–227 |
| `AUD-12` | `spec/13-standalone-audio-ecosystem.md` | `subSec = beatSec * (4 / div)`、`MAX_TREMOLO_SLICES = 64`、反弹力度 `velocity * 0.88`（hairpin 区间实时采样）、`sliceDur = stepSec * 0.88`、`visualSpans` 不变 | 极慢乐章震音 64 分片上限阈值与无踏板颗粒感 (`0.88`) 听觉自然度 | 试听主观与声学校验 |
| `ACC-06` | `spec/04-accidentals.md` | 跨小节延音线经同小节任意延续抑制，首个同音名不同变音的独立音符自动赋予 `(♮)`/`(♯)`/`(♭)` 提示变音 | 跨乐句长延音后同小节内是否仅对首个独立音提示 | Gould p. 80–82 / Read p. 136–138 |
| `ACC-07` | `spec/04-accidentals.md` | 括号提示单元 `parenGap = 0.04 sp`（倚音缩放 `0.65`），三字形原子右向左排布与跨声部整组平移 | 左右括号与重降/升号侧翼贴合松紧度 | Gould p. 82–83 |
| `BEAM-01` | `spec/05-beaming.md` | `4/4` 拍连续 4 个 8 分音符合并成一组（不跨第 2–3 拍中线） | 古典声乐（分音节）vs 器乐（合并成半小节）流派差异 | Gould p. 153–157 |
| `BEAM-02` | `spec/05-beaming.md` | `beamletLength = 1.1 sp` 与中间音断杠朝向法则 | 复杂切分节奏（如 `16-8-16`）断杠应指内侧还是固定左/右 | Gould p. 155–159 |
| `BEAM-04` | `spec/05-beaming.md` | `maxSlope = 0.40`，短组 `maxDeltaY = min(1.5, 0.40 * xSpan)`，压缩系数 `damp = 0.65` | 2 音八度大跳或 4 音折返音型的精确斜率梯度表（Ross 音程斜率表） | Ross p. 95–102 / Gould p. 26–29 |
| `BEAM-05` | `spec/05-beaming.md` | 谱表内 **Sit / Straddle / Hang** 贴线量化与斜率阶跃 `0.5 / 1.0 sp` | 量化后可能破坏原本斜率单调性或导致某一端符干过短（需与 `BEAM-06` 协同迭代） | Ross p. 97–110 |
| `BEAM-06` | `spec/05-beaming.md` | 最小符干总长：1 杠 `2.5 sp`、2 杠 `3.0 sp`、3 杠 `3.75 sp` | 3 道符杠总厚度已占 `2.0 sp`，`3.75 sp` 是否需视谱表内外调至 `4.0 sp` | Gould p. 25 |
| `BEAM-07` | `spec/05-beaming.md` | 跨谱中置主杠，斜率上限 `0.15 sp/sp`、端点高差上限 `0.5 sp`，副杠取多数侧或首音侧，横向重叠或相距至多 `0.3 sp` 的杠组保留至少 `0.45 sp` 的杠带净空，按杠层与最短符干扩张谱距 | 钢琴极端加线、断杠、震音和谱间力度并存时的间距与曲线走向 | Gould，钢琴跨谱表排版 |
| `SPC-01` | `spec/06-horizontal-spacing.md` | `s_min` 曲线与 Gourlay `a = 0.55` | `a` 取 `0.5` vs `0.6` 在纯 4 分/8 分混合乐曲中的松紧感差异 | Gourlay (1987) / Gould p. 39–41 |
| `SPC-02` | `spec/06-horizontal-spacing.md` | `minInterColumnGap = 0.55 sp` | 极端连续和弦带临时记号时，最小间隙 `0.55 sp` 是否显得拥挤 | Gourlay (1987) |
| `SPC-03` | `spec/06-horizontal-spacing.md` | 光学补偿：上干接下干 `+0.20 sp`，下干接上干 `-0.15 sp` | 仅限相近音高或全局生效？对带符杠组内相邻音符是否施加减半系数 | Gould p. 40–41 / Ross p. 62–64 |
| `SPC-04` | `spec/06-horizontal-spacing.md` | `preBarlineGap = 0.90 sp`, `postBarlineGap = 1.00 sp` | 小节首音带升号时 `postBarlineGap` 与 `accidental` 左缘叠加的视觉留白校验 | Gould p. 42 |
| `TIE-03` | `spec/07-ties-slurs.md` | `tieHorizontalGap = 0.25 sp`，垂直起点 `±0.35 sp`，弧高 `0.55..1.35 sp` | 跨小节极短延音线及谱线中峰避让 `+0.22 sp` 的视觉微调 | Gould p. 65–67 |
| `TIE-05` | `spec/07-ties-slurs.md` | 和弦单音延音极性（顶音 `+1`、底音 `-1`、内音 `fromRank >= hc / 2 ? +1 : -1`）；`resolveTieHeadEdgeX` 扫掠 `|ΔstaffStep| <= 1` 邻音符头外缘避让 | 密集四音内声部单音延音拱向与二度簇紧邻短跨度端点留白 | Gould p. 64–67 |
| `SLUR-03` | `spec/07-ties-slurs.md` | 端点偏置 `0.45 / 0.70 sp`，基础拱高 `0.85..2.8 sp`，碰撞裕量 `0.28 sp` | 大跨度跳进（跨 2 八度）连线端头抬升与防“蘑菇头”曲线权重 | Gould p. 112–118 |
| `TUP-02` | `spec/08-tuplets-cadenza-grace-repeats.md` | `tupletNumToBeamGap = 0.45 sp`，`tupletClearance = 0.55 sp`，钩长 `0.65 sp` | 连音括号何时省略（如含断杠或跨越休止符）及多位数字缺口宽度 | Gould p. 196–200 |
| `REP-03` | `spec/08-tuplets-cadenza-grace-repeats.md` | 顶谱表一二房括号线宽 `0.16 sp`（SMuFL），清障 `>= 1.0 sp`，折钩高 `~1.5 sp`，跨系统续行重复标签 | 极窄多系统折行下二房跨行括号标签重复位置与高加线/标签避让 | Gould p. 235–240 |
| `CAD-01` | `spec/08-tuplets-cadenza-grace-repeats.md` | `\cadenzaOn` 下未加 `[` `]` 的连续音符默认按每 4 音分组 | 华彩长音阶按 4 音、6 音或节拍习惯分组的排版审美 | Gould p. 566 |
| `GRC-02` | `spec/08-tuplets-cadenza-grace-repeats.md` | `graceScale = 0.65`，符干宽 `metrics.engravingDefaults.stemThickness * 0.75`（Bravura 默认 `0.09 sp`），内部/宿主间距 `0.45 sp` | 倚音在双拍子拥挤小节内与小节线/前音符的间隙压缩极限 | Gould p. 127–131 |
| `GRC-03` | `spec/08-tuplets-cadenza-grace-repeats.md` | 多音成杠短倚音对角斜线（长度 `1.4 sp`，斜率 `+0.8`） | 单音（使用 SMuFL 锚点）vs 多音成杠倚音的斜线角度与穿透位置 | Gould p. 129–130 |
| `PED-03` | `spec/09-pedagogy-annotations.md` | `fingeringGap = 0.55 sp`，和弦指法堆叠间隙 `fingeringStackGap = 0.25 sp` | 密集和弦多指法与高音加线/圆滑线并存时的紧凑度 | Gould p. 308–312 |
| `PED-04` | `spec/09-pedagogy-annotations.md` | 上方标签 `1.35 sp`（间隙 `0.65` / 错层 `0.25`），下方和声 `1.45 sp`（基线低于 `-2.2` 再降 `0.65 sp`，横距 `0.45 sp`）；`figStackMinGap = 0.18 sp`、`rootToFigGap = 0.08 sp`、1 层 `0.35` / 2+ 层 `-0.05 sp` 锚定；罗马光学宽表（`I=0.36, i=0.30, V=0.72, v=0.52, X=0.70, x=0.52, ♭=0.44, ♯=0.50, °=0.40, ø=0.56, /=0.38, +=0.56`，`safetyBoost = 1.04`） | 数字栈垂直净空过紧或罗马字母与系统默认衬线字体实宽偏差 | 教学排版视觉校验 |
| `CHORD-SYM-01` | `spec/09-pedagogy-annotations.md` | 共享 `buildLeadSheetChordLocalItems` 无衬线粗体（`role: 'chordSymbol'`）+ Bravura `accidental*`；横距 `textColumnGap = 0.45 sp` 跨列/跨小节 Rod 及末尾超伸预留；纵距 `aboveGap = 0.65 sp` / `aboveStaggerGap = 0.25 sp` 居于 `tempo`/`volta` 之下 | 连续密集变化和弦（如 `Bbmaj7/D` 接 `G7#11`）撑宽拍距与高加线/圆滑线处抬升及 `\tempo` 叠加间距 | Gould p. 360–368 |
| `BRK-01` | `spec/09-pedagogy-annotations.md` | 线宽 `thinBarlineThickness = 0.16 sp`，端钩 `0.65 sp`，障碍净空 `0.40 sp`，横轨至标签间距 `0.25 sp`，标签字号 `1.0 sp`，最小跨度 `max(1.2, labelW + 0.60) sp`（起始）/ `1.2 sp`（续行），接缝内缩 `0.20 + t/2 sp` | 极窄小节中长动机标签撑宽跨度、跨系统无钩续行可辨度及与大谱表踏板/和声多层叠放紧凑度 | Gould / 曲式分析排版惯例 |
| `TEMPO-02` | `spec/09-pedagogy-annotations.md` | 粗体 `fontSizeSp = 1.45 sp`（`safetyBoost = 1.06`），节拍器音符 `metNote*` + `metAugmentationDot` 缩放 `0.55`，系统首拍号左缘 `timeSigMinX` 对齐 | 粗体衬线实宽偏差及不同出版流派对节拍器音符高度比（`0.50`–`0.65`）的偏好 | Gould p. 180–183 |
| `TEMPO-03` | `spec/09-pedagogy-annotations.md` | `tempoGap = 0.85 sp`，下缘最低地板 `3.2 sp`，同系统水平重叠垂向错层、DP 横向预留，仅 `Display` 模式绘制 | 高加线/高圆滑线/上方标注叠加时速度记号抬升高度与极短小节撑宽感 | Gould p. 180–184 |
| `EMB-02` | `spec/10-embedding-modes.md` | `Compact-Inline` 紧凑留白：`clefLeftPad = 0.40`, `preambleToFirstNoteGap = 0.70`, `preBarlineGap = 0.45`, `emPerSp = 0.22 em` | 压缩前导后首音带低音升降号时的贴紧感 | 正文混排视觉校验 |
| `EMB-03` | `spec/10-embedding-modes.md` | `Micro-Inline` 高度 `1.45 em`（夹紧 `[1.2, 1.6]`），音名配变音 `scale = 0.65`，共享 `figStackMinGap = 0.18 sp` | 不同中文字号/英文字号混排时基线垂直对齐（`vertical-align: -0.25em`） | 网页正文混排实拍 |
| `POLY-03` | `spec/11-polyphony-grandstaff.md` | 同度合并条件；二度 `v2` 右移 `headW - stemThickness`；交叉/逆向二度 `v1` 右移 `v2HeadMaxX + 0.15`；未合并同度右移 `v1HeadMaxX + 0.10` | 全/二分/四分混用与附点兼容时二度或同度位移视觉平衡 | Gould p. 46–52 / Ross p. 142–147 |
| `POLY-04` | `spec/11-polyphony-grandstaff.md` | 跨声部变音记号共用全障碍集，外缘避让净空 `accColumnGap = 0.18 sp` | 两声部皆含多重变化音时水平总宽度溢出控制 | Gould p. 80–82 |
| `POLY-06` | `spec/11-polyphony-grandstaff.md` | `v1` 休止符 `y = +2.0 / +1.5 sp`，`v2` 休止符 `y = -1.0 / -2.0 / -1.5 sp`，冲突步进 `1.0 sp` | 大跨度旋律下休止符外推高度及辅助线清晰度 | Gould p. 161–164 |
| `GRAND-02` | `spec/11-polyphony-grandstaff.md` | 最小谱表中心距 `10.0 sp`，冲突时按 `-staffMinY[s-1] + staffMaxY[s] + 1.4 sp` 撑开 | 加线密集区、中央行分析标注与圆滑线间距 | Gould p. 499 |
| `GRAND-03` | `spec/11-polyphony-grandstaff.md` | 参数化双 S 贝塞尔花括弧：`staffStartX = 1.50 sp`, `braceWidth = 1.05 sp`, `braceGap = 0.40 sp` | 弧肚极值饱满度与细尖收尾美观度实拍校验 | Ross p. 166–169 / Gould p. 498 |
| `SYS-02` | `spec/12-system-breaking.md` | DP 断行行代价（单小节惩罚 `12`，末行 `0.65 * maxWidth` ragged-last-line 阈值） | 稀疏末行视觉美感与极窄容器回退策略 | Gourlay (1987) |
| `SYS-04` | `spec/12-system-breaking.md` | 跨系统弧线间距：`incomingEdgePad = 0.45 sp`、`minIncomingTieSpan = 1.15 sp`、`minIncomingSlurSpan = 1.10 sp`、`outgoingBarlinePad = 0.20 sp` | 续行系统前导区带 `|:` 或重升调号时传入弧过短，或传出弧贴近 `:|` 圆点 | Gould p. 67–68, 117–118 |
| `SYS-05` | `spec/12-system-breaking.md` | 系统垂直净空 `systemGap = 3.5 sp`（夹紧 `[1.0, 20.0]`），相邻系统邻谱中心距地板 `10.0 sp` | 多行大谱表之间呼吸感与页面纵长平衡 | Gould p. 488–490 |
| `ART-02` | `spec/14-articulations-dynamics.md` | 两阶段划分（Stage A `staccato/tenuto` 先于连音/圆滑线；Stage B `accent/marcato/fermata` 后置）；`marcato`/`fermata` 单声部恒 `'above'` | 古典 vs 现代总谱对复调高声部 `marcato` 与密集休止符 `fermata` 侧向取舍 | Gould p. 113–122, 189 |
| `ART-03` | `spec/14-articulations-dynamics.md` | `staccatoGap = 0.40`, `tenutoGap = 0.40`, `stackGap = 0.30`, `staffLineClearance = 0.12`；谱表内吸附 `{-1.5,-0.5,0.5,1.5}`；圆滑线非豁免避让 | 五线谱内跳音点贴线视觉对比与端头圆滑线高拱感 | Gould p. 113–117 |
| `ART-04` | `spec/14-articulations-dynamics.md` | `accentGap = 0.45`, `marcatoGap = 0.50`, `fermataGap = 0.55`；`marcato`/`fermata` 强制出谱表（`>= 2.565 sp`） | 极高加线音上 `fermata` 与上方分析文本的紧密度 | Gould p. 117–122 |
| `DYN-02` | `spec/14-articulations-dynamics.md` | `dynamicHorizontalGap = 0.45 sp`，音符列与 `spacer` 切片共同参与 Rod 扩列 | 连续极端宽力度（`\fff` 接 `\sfz`）是否撑大局部拍距 | Gould p. 101–104 |
| `DYN-03` | `spec/14-articulations-dynamics.md` | `dynamicGap = 0.65 sp`，同 `(staff, side, system)` 统一直线基线（地板 `±2.2 sp`），位于指法外、罗马数字内 | 单系统内远处低音旋律下统一下压基线是否留白过大 | Gould p. 102–106 |
| `HAIRPIN-02` | `spec/14-articulations-dynamics.md` | `aperture = 1.0 sp`, `computeHairpinOpticalCenterOffset(metrics)`（Bravura `0.424 sp`）, `dynGap = 0.45 sp`, `minSpan = 1.5 sp`, `minFragSpan = 0.6 sp`, `sharedOnsetGap = 0.4 sp` | 短音符配全开渐变连线与同基线力度文字的视觉对称中心及最小可辨跨度 | Gould p. 103–106 |
| `HAIRPIN-03` | `spec/14-articulations-dynamics.md` | DP 前刚性 `minSpan = 1.5 sp` 与共拍 `sharedOnsetGap = 0.4 sp`、`DYN-03` 统一基线（`dynamicGap = 0.65 sp`、`±2.2 sp` 地板）、`\sfz` 裁剪避让及有效边缘接缝迁移（`minFragSpan = 0.6 sp`） | 拥挤拍位渐强线防缩成点状、同侧力度基线压低幅度及边缘 `\sfz` 裁剪后开口衔接自然度 | Gould p. 103–107 / Gourlay 1987 |
| `HAIRPIN-04` | `spec/14-articulations-dynamics.md` | 跨 `k` 处系统断行接缝处按 `clamp(i/(k+1), 0.35, 0.65)` 插值开口比例 | 3 系统以上极长渐变线在接缝处的渐进开口比例自然度 | Gould p. 106–107 |
| `AUD-03` | `spec/13-standalone-audio-ecosystem.md` | 门控倍率（`staccato: 0.50`, `portato: 0.75`, `marcato: 0.70`, `tenuto: 1.00`）、加力倍率（`accent: 1.20`, `marcato: 1.30`）、`fermata +0.5x` 保持、力度表 `0.24..1.00` | 浪漫派 vs 巴洛克时期断奏时值比例及 `sfz`/`fp` 听感冲击幅度 | 试听主观与声学校验 |
| `AUD-05` | `spec/13-standalone-audio-ecosystem.md` | 裸 `\!` 默认步进 `±0.18`（夹紧 `[0.24, 1.00]`）与持续态保持 | 无目标力度记号终止时 `cresc`/`dim` 响度对比度 | 试听主观与声学校验 |
| `ORN-02` | `spec/14-articulations-dynamics.md` | `ornamentGap = 0.50 sp`；单声部/`v1` 默认置上、`v2` 自动置下；垂直堆叠位次 `3.5`（`accent/marcato` 之外、`fermata` 之内） | 密集装饰音与加线/圆滑线/延音符号并列时的紧凑度 | Gould p. 122–127 |
| `AUD-08` | `spec/13-standalone-audio-ecosystem.md` | `trill` 步长 `clamp(beatSec/8, 0.055, 0.085)` 与短音回退门限（`0.12 / 0.14 / 0.16 s`）；`prall`/`mordent` `q = min(0.065, 0.22*dur)`；`turn` `q = min(0.10, dur/4)` | 古典/巴洛克不同速度下颤音颗粒度与短音符不可分辨回退阈值 | 试听主观与声学校验 |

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

---

## 4. Codex Audit Pass #2 对抗式审查提示词（针对 `spec/07` & `spec/08`）

```text
请严格遵循 AGENTS.md 中的净室红线（禁止查阅或引用 LilyPond/MuseScore/Verovio 源码），
逐一审查 spec/07-ties-slurs.md、spec/08-tuplets-cadenza-grace-repeats.md 以及更新后的 spec/smufl-mvp-metrics.json（53 个字形）：

1. 数值一致性检查：核对 tieEndpointThickness / tieMidpointThickness / slurEndpointThickness / slurMidpointThickness / tupletBracketThickness / repeatBarlineDotSeparation 与 tuplet0..9 / tupletColon / repeatDot / graceNoteSlash 锚点是否与 spec/smufl-mvp-metrics.json 完全一致。
2. 双贝塞尔几何证明检查：验证 TIE-04 / SLUR-04 沿常值单位法向量 N 偏移（endpoints ±0.05 sp, controls ±0.13 sp）在 t=0, 0.5, 1 处的厚度与零自交性；检查端点水平/垂直几乎重合或极短跨度退化情况。
3. IR 交互与状态机边界：
   - 检查 TIE-01 跨小节延音线 + IR-05 pendingAutoClose + IR-04 barState 的交互，以及 cis'1 ~ cis'2 cis'2 的变音行为。
   - 检查 GRC-01 倚音在 \cadenzaOn、小节首音、带有临时记号宿主音及 d_min 剔除逻辑的边界。
   - 检查 REL-01 \relative 在和弦 <p0 p1 p2>、休止符、连音符与反复记号嵌套下的八度还原逻辑。
4. DSL 与词法歧义：检查 ~、(、)、!、?、|:、:|、:|:、\tuplet N/M { ... }、\relative c' { ... }、\grace { ... } 与现有词法（PitchName、Duration、Barline）是否产生切分冲突。

请按 [严重 / 中等 / 建议] 分级输出修改建议及对应 Rule ID，不要修改源码。
```

---

## 5. Codex Audit Pass #2 已修复闭环记录

1. **`TIE-04` 零自交前提补全**：要求 `P3.x - P0.x > 0.2 sp` 且四点沿弦投影严格单调有序 `0 <= s1 <= s2 <= L`，并在 `SLUR-03` 每次抬升迭代中按新弦重建控制点，杜绝任意斜率下的自交或反转。
2. **`SLUR-03` 密集采样与全局障碍收集**：由 9 点采样升级为 `max(24, ceil(span * 8))` 密集采样并计入 `0.11 sp` 半厚度，在控制多边形完整 X 范围内收集障碍（豁免端头附着对象）。
3. **`TIE-01 / IR-04 / IR-05 / GRC-01 / ACC-05` 确定性四步结算顺序**：锁定跨小节被延音线连接的音符跳过 `barState` 写回、`c'4 ~ \grace { d'8 } c'4` 延音保留、`cis'1 \grace { cis'32 } cis'2` 倚音先行写入小节 `barState`。
4. **`TUP-01 / TUP-02` 括号省略精确条件**：先由 `BEAM-01` 完成主符杠分组，仅当连音符事件 ID 严格等于完整主符杠组时省略括号。
5. **`REP-01 / REL-01 / GRC-03` 边界补全**：保存曲首 `|:` 为 `openingBarline`；明确 `repeatDot` 左中原点与整串 `tuplet` 数字墨迹居中；补全 16/32 分短倚音斜线回退与跨块 `\relative` 作用域。

---

## 6. Codex Audit Pass #3 对抗式审查提示词（针对 `spec/09` & `spec/10`）

```text
请严格遵循 AGENTS.md 中的净室红线（禁止查阅或引用 LilyPond/MuseScore/Verovio 源码），
逐一审查 spec/09-pedagogy-annotations.md、spec/10-embedding-modes.md 以及更新后的 spec/smufl-mvp-metrics.json（79 个字形）：

1. 数值与字形一致性检查：核对 metNote*、fingering0..5、figbass0..9 / Sharp / Flat / Natural 的名称、BBox 与高度是否与 spec/smufl-mvp-metrics.json 完全一致。
2. DSL 词法/语法二义性检查：
   - 检查 @tag、\hl <role> { ... }、^"..."、_"..."、-1..-5 / ^1..^5 / _1.._5 与现有 ~ ( ) [ ] ! ? 和数字时值（1,2,4,8,16,32）及绝对八度记法（' / ,）在后缀顺序与词法切分上是否存在冲突。
   - 检查 Micro-Inline 的 F# / Bb / # / b / \note / \rest / \rn / \fig 表达式切分歧义。
3. 几何与防碰撞边界检查：
   - 检查 PED-04 全行统一下方和声基线 y_below 与 Rod 扩展（belowBox_i.maxX - belowBox_{i+1}.minX + 0.45）在既有和声标签又有延音线/圆滑线/倚音列时的冲突处理顺序。
   - 检查纯函数文本宽度估算在罗马数字上下标（V^6_5/V）与汉字/ASCII 混排下的安全边界。
   - 检查 Micro-Inline 在不同字高组合（如 \note 32ndUp 跨 [-0.564, 3.692] vs \rn "V^6_5/V"）下是否超出 1.2–1.6 em 行高或发生基线错位。

请按 [严重 / 中等 / 建议] 分级输出精炼具体的修改建议及对应 Rule ID，不要修改任何文件。
```

---

## 7. Codex Audit Pass #3 已修复闭环记录

1. **`PED-04` 跨列/跨小节和声 Rod 与六步结算顺序**：改为按前驱带标签列追踪跨列、跨小节 Rod 冲突；固定先算柱位置、再建符杠/连线（含 `graceItems` 入圆滑线障碍）、再放指法、最后定全行统一和声基线 `y_below` 及全面重叠检查的上方标签。
2. **`PED-01` / `PED-02` 统一后缀文法**：锁定音高内部 `@tag`（仅和弦内）与音符/和弦后置交错后缀，角色名在 `_`/`-`/`>` 等处截断，指法先取完整整数再校验 `0..5`。
3. **`EMB-03` 基线锚定 `em` 预算与大小写切分**：以正文基线为 `y = 0`，采用 `ascentBudgetEm = 1.15` / `descentBudgetEm = 0.30` 约束 `\note 32` 等高字形不超 `1.45 em` 预算，严格区分 `Bb` 与 `b`/`bb` 并修正 `metNote*` / `fingering*` / `figbass*` 精确 BBox 数值。

---

## 8. Codex Audit Pass #4 (Cycle 1 Debate) 已收敛设计不变量

Cycle 1 针对安全边界、跨系统排版几何、教学数字低音与生态导出进行了系统性对抗审查与收敛，核心闭环不变量如下：

1. **有理数安全表示与词法/语法/IR 资源预算（`SAFE-01` / `TUP-01`）**：
   - 新增先约分再乘加的 `tryRational` / `tryAdd` / `tryMul`，在任意非有限安全整数输入、零分母或溢出 `Number.MAX_SAFE_INTEGER` 时返回 `null`，由 IR 捕获并发出 `IR_RATIONAL_OVERFLOW`（附带 `stmt.span`）安全恢复。
   - 锁定硬性资源上限：`MAX_INPUT_LENGTH = 65536`（`LEX_INPUT_TOO_LONG`）、`MAX_NESTING_DEPTH = 32`（`PARSE_MAX_NESTING_DEPTH`）、`MAX_TIME_NUMERATOR = 64`（`PARSE_INVALID_TIME_NUM`）、`MAX_OCTAVE_MARKS = 6`（`PARSE_EXTREME_OCTAVE`）、`\tuplet N/M` 上限 `<= 1024`、`MAX_MEASURES = 256`、`MAX_EVENTS_PER_STAFF = 4096`、`MAX_NOTES_PER_CHORD = 16`、`MAX_GRACE_PER_HOST = 16`（`IR_BUDGET_EXCEEDED`）及 `getBeatBoundaries <= 128` 迭代上限。
2. **原型链安全高亮与 BBox 驱动数字低音堆叠（`PED-01`、`PED-04`、`EMB-03`）**：
   - `resolveHighlightColor` 强制使用 `Object.hasOwn` 且校验非空字符串，阻断 `toString` / `constructor` / `__proto__` 原型链污染。
   - `PED-04` 与 `EMB-03` 共享 `buildFiguredBassStack`：按真实 SMuFL `bBoxSW/bBoxNE` 左对齐并强制层间净空 `figStackMinGap = 0.18 sp`，单层采用 `bottomMinY = 0.35 sp` 上标、2+ 层采用 `bottomMinY = -0.05 sp` 贴底锚定，按栈真实最大右墨迹 `stackMaxX + 0.08 sp` 推进后续 `/V`，并应用校准后的罗马数字光学宽表（`safetyBoost = 1.04`）与 `rootToFigGap = 0.08 sp`；`Micro-Inline` 的 `heightEm` 夹紧于 `[1.2, 1.6]`（默认 `<= 1.45 em`）。
3. **跨系统断行曲线方向统一与前导/尾小节线精确避让（`SYS-02`、`SYS-04`、`SYS-05`）**：
   - 延音线（含 `ceil(k/2)` 上 / `floor(k/2)` 下和弦拆分与单音符干优先级）与圆滑线均在拆分前通过全局 `computeTieGroupDirections` 与 `computeSlurDirection` 统一极性。
   - `solveSystemMeasures` 在 DP 与最终排版中统一以 `preambleInkRightByStaff[s]`（含 `|:` 反复小节线）为左界，为续行传入延音线/圆滑线预留 `incomingEdgePad = 0.45 sp` 与 `minIncomingTieSpan = 1.15 sp` / `minIncomingSlurSpan = 1.10 sp`；传出段与桥接段以 `closingBarlineLeftInkX - 0.20 sp` 收尾，避开 `:|` 圆点；`maxWidth`、`targetWidth`、`systemGap`（夹紧 `[1.0, 20.0] sp`）均做有限正数守卫。
4. **试听防死循环与 Markdown / SVG / 构建管线加固（`AUD-01`、`AUD-02`、`ECO-01`、`PATH-01`、`PATH-02`）**：
   - `buildPlaybackTimeline` 使用以 `(occIdx, eventId, diatonicPitch, alter)` 为键的 `visited` 集合与 `orderedNotes.length + 1` 步数守卫彻底修复同小节多音延音链重复累加/循环问题，`bpm` 夹紧 `[10, 600]`、`volume` 夹紧 `[0.02, 1]`、反复展开上限 `512` 次。
   - Markdown 插件在 `fence` 与 `code_inline` 两条回退分支均应用 `escapeHtml` 并夹紧集成参数；SVG Emitter 夹紧渲染参数、转义 `'` 为 `&apos;` 且以 `fmt(n)` 防非有限值；`package.json` 的 `metrics:extract` 锁定先提取度量后提取矢量路径的正确顺序。

---

## 9. Codex Audit Pass #5 (Cycle 2 Debate) 已收敛设计不变量

Cycle 2 聚焦传统记谱符号 `\time C` / `\time C|`、弱起小节 `\partial` 与反复时间轴闭环修复，核心收敛不变量如下：

1. **传统拍号记法（`DSL-01`、`STAFF-04`、`IR-01`）**：
   - `TimeSignatureSymbol = 'numeric' | 'common' | 'cut'`；`\time C` 解析为 `4/4`（`symbol: 'common'`），仅当 `|` 紧邻 `C`（`barTok.span.start.offset === cTok.span.end.offset`）时解析为 `2/2`（`symbol: 'cut'`）。`\time C |:`、`\time C| |:` 与 `\time C|:` 词法最长匹配切分零歧义。
   - `buildPreamble` 与 `buildSynchronizedPreamble` 统一使用 `BRAVURA_METRICS` 的 `timeSigCommon`（`width = 1.676 sp`）与 `timeSigCutCommon`（`width = 1.672 sp`），垂直居中于 `y = 0`、水平墨迹居中于 `slotCenter` 并计入同步前导总宽。
2. **弱起小节与末尾对齐符杠（`DSL-02`、`IR-05`、`BEAM-01`）**：
   - `\partial <dur>` 严格校验显式 `baseDen ∈ {1,2,4,8,16,32}` 与最多 2 附点（非法/缺失报 `PARSE_INVALID_PARTIAL_DURATION` 且不生成 AST 节点）；IR 层限制仅位于第 0 小节首音符前且不在 `\cadenzaOn` 内（`IR_PARTIAL_NOT_AT_START`、`IR_DUPLICATE_PARTIAL`、`IR_PARTIAL_IN_CADENZA`），并将 `0 < partialCap < measureTime.measureCapacity` 延迟至首个事件/小节线/EOF 时按当前拍号校验（`IR_INVALID_PARTIAL`），支持 `\partial 4 \time 3/4` 顺序；跨谱表第 0 小节有效容量不一致报 `IR_STAFF_PARTIAL_MISMATCH`。
   - 第 0 弱起小节记录 `isPartial: true` 与 `capacityOverride: partialCap`；`computeMeasureBeams` 对非华彩音符应用 `beatOffset = measureCapacity - partialCapacity` 末尾对齐分拍而不改写 `ev.beatStart`（如 `\time 4/4 \partial 4. d'8 e'8 f'8 |` 成组为 `d'8` + `[e'8 f'8]`）；空弱起小节回退（`systems.ts` / `timeline.ts`）统一采用 `capacityOverride ?? time.measureCapacity`。
3. **反复时间轴精确跳转（`AUD-01`）**：
   - `buildMeasureOrder` 区分曲首开反复（`m.openingBarline === '|:'` -> `repeatStart = i`）与小节末尾开反复（`m.barline === '|:'` -> 入列后设 `repeatStart = i + 1`），且 `:|:` 仅在第二遍（`repeated.has(i)`）更新 `repeatStart = i + 1`，正确输出 `[0, 1, 1]`、`[0, 1, 0, 1]` 与 `[0, 0, 1, 1]`。

---

## 10. Codex Audit Pass #6 (Cycle 3 Debate) 已收敛设计不变量

Cycle 3 聚焦奏法记号（`staccato`、`tenuto`、`accent`、`marcato`、`fermata`）、力度记号（`ppp`..`fff`、`sfz`、`fp`）、共用延长音试听时钟与比例包络，核心闭环不变量如下：

1. **两阶段奏法排布与非豁免圆滑线避让（`ART-01`–`ART-04`）**：
   - 严格区分 **Stage A 内层**（`staccato`、`tenuto`，先于 `tuplets` 与 `slurs` 定位）与 **Stage B 外层**（`accent`、`marcato`、`fermata`，后于 `slurs` 定位）；`layoutSlurs` 与 `layoutCrossSystemSlurHalf` 均将 Stage A `innerArticulationBoxes` 纳入非豁免障碍物并在端头同侧抬升 `y0`/`y3`，彻底消除端头及跨系统圆滑线穿过跳音点的问题。
   - 严格锁定单谱表内→外垂直堆叠序：上方 `staccato -> tenuto -> slur -> accent/marcato -> fermata -> fingering -> above-dynamic -> above-label`，下方 `staccato -> tenuto -> slur -> accent/marcato -> fermata -> fingering -> below-dynamic -> below-Roman-numerals`；`fingerings` 使用真实字形水平墨迹区间探测，`articulation` 与 `dynamic` 字形全部入 `staffItems` 驱动 `GRAND-02` 自动撑开大谱表间距。
2. **SMuFL `opticalCenter` 力度定位与 Spacer Rod 约束（`DYN-01`–`DYN-03`）**：
   - 依据 Bravura 1.482 (`glyphCount = 96`) `anchors.opticalCenter[0]` 计算 `leftInkRel` / `rightInkRel`；音符列与 `spacer` 切片在 `solveMeasureWidths` / `solveSystemMeasures` 之前共同注入 `dynamicHorizontalGap = 0.45 sp` 刚性间距与边界净空；同 `(staff, side, system)` 力度统一落在一条全局清障水平基线（`dynamicGap = 0.65 sp`、地板 `±2.2 sp`）。
3. **共用延长音时钟、起首倚音前置、反复力度恢复与比例 ADSR（`AUD-02`、`AUD-03`）**：
   - **全谱共用延长音时钟**：按展开出现 `occIdx` 收集全谱表全声部（含休止符）的 `fermata`，在事件有理释放时刻正前方插入 `+0.5 * eventWrittenDurSec`（同点取 `max`、异点累加），同步映射全部小节与音符起止时刻；`fermata` 覆盖本段缩短门控。
   - **起首倚音前置**：不将 `gStart` 硬夹紧于 `0`，若有倚音 `< 0 s` 则整体前移 `-minRawStart`，确保多音开首倚音顺序正确且大谱表首拍对齐。
   - **时序切片与反复恢复**：遍历 `rest` 与 `spacer` 更新分谱表 `steadyVel`（`ppp: 0.24..fff: 1.00`、`sfz` 不改稳态、`fp` 输出 `sustainVelocity = 0.46` 并更新后续稳态为 `p`），反复回跳恢复入口保存的力度状态；延音线链首段决定加力、末段决定门控，时长地板降为 `0.004 s` 并由 `NotulaPlayer` 按实际 `durationSec` 自适应比例包络与 `fp` 二段衰减。

---

## 11. Codex Audit Pass #7 (Cycle 4 Debate) 已收敛设计不变量

Cycle 4 聚焦试听实时跟随高亮（`AUD-04`）、跨声部同度合并溯源、`AudioContext` 时钟同步与双宿主（Playground / Obsidian）隔离：

1. **发声元素溯源与同度合并双归属（`AUD-04` / `POLY-03`）**：
   - `emitter.ts` 为 `notehead`、`flag`、`dot`、`accidental`、`stem`、`ledgerLine` 及单音 `graceSlash` 输出 `data-event-id`（HAST 映射为 `dataEventId`），严格豁免共享 `beam`、`tie`、`slur`、`tupletBracket`、`tupletDigit` 与多音成杠 `graceSlash`；
   - 同度合并符头（`POLY-03`）通过 `sourceIds` 输出空格分隔双 ID（`data-event-id="ev-1 ev-4"`），同时保持各声部 `stem` 与 `flag` 独立单归属，防止联动误亮对位声部的休息符干。
2. **`AudioContext` 时钟驱动与 Class-Only 无损高亮（`AUD-04`）**：
   - `buildPlaybackTimeline` 产出 `visualSpans`，`NotulaPlayer` 基于 `ctx.currentTime` 驱动去重 `onActiveEvents(activeIds, elapsedSec)`，替代易漂移的 `setTimeout`；
   - `attachPlaybackHighlight`（导出自 `notula` 与 `notula/audio`）仅切换 `.notula-playing` 类名而不覆写 `@hl` 内联 `fill`/`stroke`，Playground 复制/下载读取 `lastCompiledRes.svg` 防止瞬态类泄漏，Obsidian 插件通过 `activeBlock` 与 `stopActiveBlock()` 确保多块互斥播放及重排/卸载资源释放。
3. **产物压缩与入口闭包隔离**：
   - `vite.lib.config.ts` 保持多入口压缩构建与 `dist-lib/audio.js`（含 `highlight.ts`）零排版/字形路径闭包隔离。

---

## 12. Codex Audit Pass #8 (Cycle 5 Debate) 已收敛设计不变量

Cycle 5 聚焦调号转调取消还原（`STAFF-07`）、渐强/渐弱连线排版与跨系统拆分（`HAIRPIN-01`–`HAIRPIN-04`）及连续渐变试听包络（`AUD-05`），核心闭环不变量如下：

1. **调号转调、小节内延迟与零墨迹前导守卫（`STAFF-07`）**：
   - 小节中段 `\key` 发出 `IR_MID_MEASURE_KEY` 并经 `pendingNextKey` 延迟至下一小节起效，记录 `MeasureIR.previousKey`；`buildKeySignatureGlyphSequence` 统一使用新谱号升降表生成取消 `accidentalNatural`，组内 `0.25 sp`、双组间 `keyCancelGroupGap = 0.35 sp`。
   - `buildPreamble`、`buildSynchronizedPreamble` 与 `anyPreamble` 一律以 `seq.length > 0` 作为 `hasKeyInk` 判定依据；系统首小节在转调至 `0` 升降号时仍一次性显示取消还原号而不留幻影空白。
2. **Hairpin SMuFL 光学齐平、同侧力度避让裁剪与跨系统拆分（`HAIRPIN-01`–`HAIRPIN-04`）**：
   - 使用 Bravura `hairpinThickness = 0.16 sp`（圆帽半径 `r = 0.08 sp`、`stroke-linecap: round`）及基于 `dynamicPiano`/`dynamicForte` 垂直中点均值定标的 `opticalCenterOffset = 0.424 sp`；`layoutDynamicsAndHairpins` 按 `(staff, side, system)` 统一基线清除重叠墨迹与全四边圆帽包围盒，并对落入跨度内的中间同侧力度（如 `\sfz`）进行水平裁剪（`< 0.6 sp` 碎片安全省略）。
   - 同系统片段仅在 DP 前预索引锚点最小跨度（`1.5 sp` / `sharedOnsetGap = 0.4 sp`）以保持 DP 纯净；跨 `k` 处系统断行按 `clamp(i/(k+1), 0.35, 0.65)` 插值衔接开口并严守 `closingBarlineLeftInkX - 0.20 - r` 与 `preambleInkRight + 0.45 + r`。
3. **试听连续力度轮廓与单串联 `contourGain` 调制（`AUD-05`）**：
   - `buildPlaybackTimeline` 基于共用延长音时钟为每张谱表维护分段线性动态轮廓（兼顾 `expandRepeats: true/false`、反复入口恢复、裸 `\!` `±0.18` 夹紧 `[0.24, 1.00]` 与持久化、`rest`/`spacer`/`fermata` 连续推进、`\sfz` 瞬态保持与 `\fp` 独立性、及实际时间倚音采样）。
   - 延音线合并与末段门控后生成以 `steadyAtAttack` 归一化的 `gainContour`，由 `NotulaPlayer` 在共享 `env` 后串联单个 `contourGain`（`setValueAtTime` + `linearRampToValueAtTime`，下限 `0.01`）实现单起音多段渐强/渐弱调制；`dist-lib/audio.js` 保持零排版/路径/集成静态闭包隔离。

---

## 13. Codex Audit Pass #9 (Cycle 6 Debate) 已收敛设计不变量

Cycle 6 聚焦倚音群精确排版（`GRC-02`/`GRC-03`）、速度与节拍器记号排版（`TEMPO-01`–`TEMPO-03`）及试听分段常值速度时钟（`AUD-06`），核心闭环不变量如下：

1. **倚音群附点、手动分杠与全墨迹偏移（`GRC-02` / `GRC-03`）**：
   - 依据 `GraceEventIR.dots`（`0 | 1 | 2`）按 `0.65` 缩放绘制 `augmentationDot` 并沿用 `DOT-01` 避线与未成杠符尾避让；二分/四分/全音符与孤立 8/16/32 分倚音不再误连符杠，仅 `baseDen ∈ {8, 16, 32}` 且经 `[` `]` 与同块连续运行判定后 `len >= 2` 的 `graceBeamGroup` 成杠，并复用 `beaming.ts` 共享 `buildBeamSegmentsFromCounts` 绘制次级符杠与断杠小符杠。
   - 每个 `acciaccatura === true` 块仅在首带干音或首成杠段输出单条 `graceSlash`；平推计算前纳入 `stemT/2`、`slashThickness/2`、附点、符尾、断杠与斜线全墨迹边界，确保与宿主最左墨迹严格留足 `0.45 sp`。
2. **速度记号排版与 DP 横向预留（`TEMPO-01`–`TEMPO-03`）**：
   - 支持文字+节拍器、纯节拍器与纯文字 `\tempo`（限定顶行、禁止嵌入复调/连音/倚音），采用粗体 `1.45 sp` 文本与缩放 `0.55` 的 Bravura `metNote*` / `metAugmentationDot` 字形；系统首拍有拍号时对齐 `timeSigMinX`；`beatStart` 严格晚于小节全部节奏切片时（如自由拍末尾）锚定闭合小节线 `closeBar.leftX`；其余对齐断行后 `sliceX`。
   - 仅在 `Display Block` 模式渲染（`Compact`/`Micro` 完全省略）；DP 前预留连续速度间距与行尾伸出（尾随小节线锚定速度的 `closeBar.leftX + width` 纳入 `naturalWidth`、DP 断行宽度、对齐拉伸上限、`finalWidth` 与 `overflowed`，同时谱表横线仍止于闭合小节线），放置后确保下缘 `>= max(3.2, overlapMaxY + 0.85) sp` 并入顶行及全局包围盒参与 `SYS-05` 净空。
3. **分段常值速度试听时钟与自动速度默认（`AUD-06`）**：
   - 无显式 `options.bpm` 覆盖时，由 `ScoreIR.tempos` 驱动每播放出现 `occIdx` 的分段常值 `TempoSegment[]`（反复前先 `restoreOnEntry`/`saveOnEntry` 再应用拍位 `0` 记号，纯文字记号保持原速，`fermata` 时长按所在速度段积分）；`PlaybackTimeline.bpm` 报告 `overrideBpm ?? initialOcc0Beat0QuarterBpm ?? 100`。
   - Playground 与 Obsidian 插件默认走谱面自动速度（`bpm: undefined`），同时保持 `dist-lib/audio.js` 零排版/路径/集成静态闭包隔离与压缩体积上限（`<= 120 KiB` / `<= 35 KiB gz`）。

---

## 14. Codex Audit Pass #10 (Cycle 7 Debate) 已收敛设计不变量

Cycle 7 针对高危 P0 缺陷修复（同度合并几何归属、复调/连音/多谱表拍号诊断）、P2 XML/HAST 健壮性加固、居中整小节休止符（`\measureRest` / `REST-02`）与跨小节延音线提示变音及括号原子排版（`ACC-06` / `ACC-07`）完成收敛，核心闭环不变量如下：

1. **同度合并几何保留、独有变音转交与 `v1`/`v2` `!` vs `?` 合并边界（`POLY-03`）**：
   - 同度合并（`canMerge`）时将 `v2` 标记 `unisonMergedIntoV1: true` 并仅清空 `v2.accidentals`/`ledgerLines`/`dots`，完整保留 `v2.heads` 与 `v2.anchors` 供 `beaming.ts`、`ties-slurs.ts`、`articulations.ts` 正常工作（仅在 `systems.ts` 汇总图元时跳过 `unisonMergedIntoV1` 的 `heads`），同时在 `resolveCrossVoiceDots` 中检视 `v2.unBeamedFlag`；
   - 若仅 `v2` 存在变音记号，将其连同 `sourceIds: [v1.id, v2.id]` 转交 `v1` 并左移 `v1.graceItems` 保证 `>= GRACE_CONSTANTS.toHostGap = 0.45 sp` 净空；若两声部均有显示变音记号且 `Boolean(p1.cautionary) !== Boolean(p2.cautionary)`（如 `!` 对 `?`），拒绝合并而并置错位。
2. **复调/连音/多谱表校验与纯指令透传（`TUP-01`、`IR-05`）**：
   - `\tuplet { ... }` 内嵌 `<< ... >>` 发出 `IR_POLYPHONY_IN_TUPLET`；双声部拍号冲突发出 `IR_POLYPHONY_TIME_MISMATCH`；多谱表小节拍号不一致发出 `IR_STAFF_TIME_MISMATCH`；纯指令块 `<< { \time 3/4 } \\ { \time 3/4 } >>` 正确将权威分支拍号向后传播。
3. **XML 控制字符过滤与迭代式 HAST 插件遍历（`ECO-01`、`PATH-02`）**：
   - `sanitizeXmlChars` 在 SVG 文本/属性与 `svgNodeToHast` 中同步剥离非法 XML 控制字符（`\u0000`、`\u0001`、孤立代理项 `\uD800`、`0xFFFE`/`0xFFFF`）而完整保留合法代理对与 `\t`/`\n`/`\r`；
   - Markdown Rehype 插件中的 `getTextContent` 与 `transformHastNode` 改为显式栈迭代实现，在 10,000 层深嵌套 HAST 树上零栈溢出。
4. **居中整小节休止符（`REST-02`）**：
   - 新增 `\measureRest`（禁止显式时值/附点 -> `PARSE_INVALID_MEASUREREST`，非法上下文 -> `IR_MEASUREREST_INVALID_CONTEXT`，双声部非 `spacer` 冲突 -> `IR_MEASUREREST_VOICE_CONFLICT`），不扰动后续时值继承且保持试听时值与 `fermata` 同步；
   - `restWhole` 居中对齐于最终前导区/小节线墨迹边界（含 `:|` 圆点与 `Compact` 模式 `targetWidth` 虚拟右界）中点（精度 `<= 0.001 sp`），同步更新 `placedColumns`、`placedDynamics`、`sliceXByEventId` 与 `anchorXByEventId`。
5. **跨小节延音线抑制与 Bravura 98 字形括号提示单元（`ACC-06`、`ACC-07`）**：
   - SMuFL 资产扩展至 `glyphCount = 98`（新增 Bravura `accidentalParensLeft` `U+E26A` 与 `accidentalParensRight` `U+E26B`），并支持缺省自定义度量回退 `BRAVURA_METRICS`；
   - `suppressedTieChainAlters` / `pendingCourtesyAfterTie` 沿同小节任意 `~` 延续抑制重复升降号，并对首个不同变音的独立音符自动赋予 `(♮)`/`(♯)`/`(♭)`（倚音按先导独立音符规则有序消费）；`ACC-07` 以 `parenGap = 0.04 sp`（倚音缩放 `0.65`）构建三字形原子单元，并在 `POLY-04` 跨声部碰撞中整组同移。

---

## 15. Cycle 8 收敛不变量

1. **同谱表双声部共享节拍线变音状态（`IR-04`）**：`reconcilePolyphonyAccidentals` 按 `beatStart` 切片协调合并后的 `v1`/`v2`（及前置 `gracePrefix`）变音记号、跨声部消除（`fis'4` 后 `f'4` 显式标 `♮`）、同拍异变音冲突双显并重置状态、及延音抑制/提示继承。
2. **跨系统单音连音符延续分段（`TUP-02`）**：`layoutTuplets` 允许 `tup.eventIds.length >= 2 && entries.length >= 1` 的跨行单音分段按 `max(1.5, inkW + numeralPadding + 0.6)` 渲染清晰延续括号与 `N` / `N:M` 数字，断口绝不侵占两侧折钩。
3. **严格 TypeScript 生态契约（`ECO-01`）**：`MarkdownItLike` / `notulaMarkdownItPlugin` 泛型兼容上游 `markdown-it` 的 `Token` 子集与多参数 `RenderRule`，同时 `examples/obsidian-plugin/main.ts` `onload(plugin = this)` 诚实定位为零依赖参考适配器（外部 `main.js` 打包纳入后续版本候选）。

---

## 16. Cycle 9 收敛不变量

Cycle 9 聚焦一二房反复括号（`\volta 1` / `\volta 2` / `\volta 0`）、两遍回放状态隔离、嵌套反复守卫、跨系统 `:|:` 拆分、左侧边界标注夹紧与深色模式嵌入默认色，核心闭环不变量如下：

1. **Volta 语法、验证与嵌套反复守卫（`REP-02`、`AUD-07`）**：
   - `\volta 0 | 1 | 2` 严格限定顶层谱表小节边界（禁止嵌入 `<< >>` / `\tuplet`）；`resolveScoreRepeats` 产出 `ScoreIR.voltas` 并校验起止配对、闭合、禁止 `\volta 1` 变调/变拍与跨房弧线（`IR_VOLTA_*`），检测到嵌套或重叠反复时发出 `IR_NESTED_REPEAT` 并置 `ScoreIR.hasInvalidRepeats = true`。
   - `buildMeasureOrder` 在 `hasInvalidRepeats === true` 或 `expandRepeats === false` 时统一回退线性 `[0 .. N-1]`（受 `MAX_PLAYBACK_OCCURRENCES` 上限保护）；合法 Volta 精确展开两遍顺序并跳过一房，依赖 `restoreOnEntry` 与防回跳延音守卫保证一房的力度、hairpin、速度与延音线绝不泄漏至第 2 遍或二房，且正确处理二房末尾 `:|:` 开启后续新反复段。
2. **Volta 括号排版与跨系统 `:|:` 拆分（`REP-03`、`REP-01`）**：
   - 新增 `LineShape.role: 'voltaBracket'`（线宽 `0.16 sp`）与 `TextBox.role: 'voltaLabel'`，仅在顶层谱表上方按同系统齐平 `y` 清障 `>= 1.0 sp` 绘制 `~1.5 sp` 折钩（二房右钩受 `ending2Closed` 控制）与 `'1.'`/`'2.'` 标签，并支持跨系统折行切片与续行重复标签；系统末尾 `:|:` 自动拆分为切出末尾 `:|` 与续行前导后 `|:` 并保持 DP 宽度一致。
3. **左侧标注边界夹紧与嵌入 `currentColor`（`SYS-05`、`ECO-01`）**：
   - 最左侧音符上的长上方/下方标注与罗马数字强制夹紧至 `bbox.minX >= staffStartX`（系统左界 `>= 0`）并同步更新 `overflowed` 与 `LayoutTree.width`；Markdown / Rehype / Obsidian 嵌入适配器新增 `NotulaPluginOptions.color` 默认 `'currentColor'`，同时保留独立 `emitSvg` / `compileMicro` 默认 `#18181b`。

---

## 17. Cycle 10 收敛不变量

Cycle 10 聚焦巴洛克装饰音（`\trill`、`\prall`、`\mordent`、`\turn`）的 DSL/IR 归一（`ORN-01`）、SMuFL 精确排版堆叠（`ORN-02`）与调性感知确定性试听展开（`AUD-08`），核心闭环不变量如下：

1. **装饰音 DSL 后缀、宿主约束与 IR 归一（`ORN-01`）**：
   - 支持 `\trill`、`\prall`、`\mordent`、`\turn` 及其显式方向 `^`/`_`，限制仅附着于音符与和弦（`r` / `\measureRest` 报 `PARSE_REST_POSTFIX`，`s` 报 `PARSE_SPACER_POSTFIX`，孤立命令报 `PARSE_ORPHAN_POSTFIX`，倚音内报警告 `IR_UNSUPPORTED_GRACE_MARK`）；同事件多装饰音或冲突方向经 `normalizeOrnament` 报警告 `IR_CONFLICTING_ORNAMENT` 并稳定保留首选。
2. **Bravura 1.482 装饰音度量、堆叠序 `3.5` 与跨声部置向（`ORN-02`）**：
   - `spec/smufl-mvp-metrics.json` 锁定 `ornamentTrill`（`U+E566`）、`ornamentShortTrill`（`U+E56C`）、`ornamentMordent`（`U+E56D`）与 `ornamentTurn`（`U+E567`）实测包围盒；排版使用 `ornamentGap = 0.50 sp`、堆叠位次 `3.5`（介于 `accent/marcato` 与 `fermata` 之间）、`v2` 自动置下、`GlyphRole = 'ornament'` 且无 `data-event-id`。
3. **调性感知试听展开、和弦顶音与渐变包络贯穿（`AUD-08`）**：
   - 仅展开和弦最高音（同 MIDI 按最高 `PitchIR` 稳定决断），其余低音保持正常持续；延音线链首音装饰音仅触发一次并覆盖完整合并时长；基于小节 `key.fifths` 查表计算自然上下邻音，按 `beatSec = 60 / segQuarterBpm` 实现 `trill`/`prall`/`mordent`/`turn` 时值序列及 `0.12 / 0.14 / 0.16 s` 短音回退，保持 `eventId` 与 `visualSpans` 跟随高亮不变并在每个子音区间独立采样 `gainContour`；`dist-lib/audio.js` 维持零排版/路径/集成静态闭包隔离。

---

## 18. Cycle 11 收敛不变量

Cycle 11 聚焦八度移调记号（`\ottava 1` / `\ottava -1` / `\ottava 0`）的 DSL/IR 真实音高不变性（`OTT-01`）、视觉谱表位置平移（`OTT-02`）与 SMuFL 106 字形虚线折钩跨系统排版（`OTT-03`），核心闭环不变量如下：

1. **真实音高不变性、跨度归约与试听免疫（`OTT-01`）**：
   - `\ottava 1 | -1 | 0` 严格校验整数字面量（`2`/`-2`/`-0`/小数/缺失报 `PARSE_INVALID_OTTAVA`），复调内报警告 `IR_OTTAVA_IN_POLYPHONY`，倚音内报警告 `IR_UNSUPPORTED_GRACE_MARK`；`\ottava` 不改写 `PitchIR.diatonicPitch`/`octave`/`alter` 或 `\relative` 推演，复调 `<< ... >>` 通过 `startOttavaShift` 自动继承当前谱表位移并合入所属 `StaffIR.ottavas`。
   - 切换或文件末尾自动闭合跨度并自动丢弃无已提交音符的空跨度；`buildPlaybackTimeline` 严格依据真实 `PitchIR` 发声（`8va`/`8vb` 单音、调性感知装饰音、跨 `\ottava` 边界延音线与大谱表双谱表独立 `\ottava` 均与无 `\ottava` 时音高逐位一致）。
2. **视觉 `staffStep` 平移（`OTT-02`）**：
   - `layoutNoteColumn` 与 `layoutGraceGroup` 统一采用 `diatonicToStaffStep(pitch.diatonicPitch - 7 * (ottavaShift ?? 0), clef)`，使符干、二度错位、加线、变音记号、附点、符杠、弧线、奏法、装饰音与倚音全链路透明复用现有几何引擎。
3. **Bravura 1.482 106 字形、虚线折钩、跨系统 `(8va)`/`(8vb)` 与 HAST `strokeDashArray`（`OTT-03`）**：
   - `spec/smufl-mvp-metrics.json`（`glyphCount = 106`）锁定 `ottavaAlta`（`U+E511`）、`ottavaBassaVb`（`U+E51C`）、`octaveParensLeft`（`U+E51A`）、`octaveParensRight`（`U+E51B`）与 `octaveLineThickness = 0.16 sp`；`layoutSystemOttavas` 严格运行于 `layoutFingerings` 之后、`layoutDynamicsAndHairpins` / `layoutTextAnnotations` / `layoutSystemVoltas` / `layoutTempoMarks` 之前并驱动 `GRAND-02` 与 `SYS-05`。
   - 单音跨度仅输出居中缩放 `0.85` 的字形（无虚线无钩）；多音跨度按 `OTTAVA_CONSTANTS` 清障放置并绘制 `[0.55, 0.45] sp` 虚线，仅在最终系统发射终止垂直折钩，续行系统于前导后输出三字形 `(8va)` / `(8vb)`；`src/svg/emitter.ts` 对带 `dashArray` 的 `LineShape` 强制发射 `<line stroke-dasharray>`（HAST `strokeDashArray`）而不折叠为 `<rect>`。

---

## 19. Cycle 12 收敛不变量

Cycle 12 聚焦钢琴延音踏板记号（`\sustainOn` / `\sustainOff`）的 DSL/IR 归约（`PEDAL-01`）、Bravura 1.482 `108` 字形度量防碰撞排版（`PEDAL-02`）与物理延音试听映射（`AUD-09`），核心闭环不变量如下：

1. **踏板后缀语法、切片排序与 IR 状态机（`PEDAL-01`）**：
   - 支持音符/和弦/休止符/空白占位符附着 `\sustainOn` 与 `\sustainOff`（`^`/`_` 方向前缀触发警告 `PARSE_INVALID_PEDAL_PLACEMENT` 并忽略；孤立命令报 `PARSE_ORPHAN_POSTFIX`；倚音内报警告 `IR_UNSUPPORTED_GRACE_MARK`）。
   - `resolveStaffPedals` 按 `buildOnsetSlots` 顺序处理各声部，检出并报告 `IR_PEDAL_DUPLICATE`、`IR_PEDAL_ZERO_DURATION` 与 `IR_PEDAL_UNMATCHED_OFF`，同时合法保留同拍位切分换踏板 `\sustainOff\sustainOn`、隐式重踩 `\sustainOn -> \sustainOn` 与曲末开踏板。
2. **Bravura 1.482 `108` 字形、统一下方基线与大谱表联动（`PEDAL-02`）**：
   - `spec/smufl-mvp-metrics.json`（`glyphCount = 108`）锁定 `keyboardPedalPed`（`U+E650`）、`keyboardPedalUp`（`U+E655`）与 `pedalLineThickness = 0.16 sp`；`layoutSystemPedals` 运行于 `layoutTextAnnotations` 之后、`layoutSystemVoltas` / `GRAND-02` / `computeItemsFullBBox` 之前。
   - 保持 `glyphScale = 0.80`、`sameOnsetGap >= 0.30 sp`、`minHorizontalGap >= 0.35 sp`、左界 `minX >= staffStartX` 与同 `(staff, system)` 统一基线（`verticalGap >= 0.65 sp`、`maxY <= -2.6 sp`），产出的 `role: 'pedal'` 字形不输出 `data-event-id` 并完整支持 Font 与 Standalone `<path>` 渲染。
3. **物理延音试听、同音重击截断、Grand Staff 联动与 Volta 隔离（`AUD-09`）**：
   - `buildPlaybackTimeline` 基于共用速度+延长音时钟收集各谱表 `[downSec, upSec]`（`step.restoreOnEntry` 立即闭合未关闭踏板防止 Ending 1 泄漏至第 2 遍/Ending 2，隐式重踩与切分换踏板精确切分区间，曲末开踏板延至 `tCursor`）。
   - `ir.groupKind === 'grandStaff'` 时跨全部谱表共享踏板区间与同 MIDI 重击截断，在 `shiftSec` 前仅扩展 `rawAudioEvents.durationSec` 而保持 `visualSpans` 100% 不变；`dist-lib/audio.js` 维持零排版/路径/集成静态闭包隔离与体积上限。

---

## 20. Cycle 13 收敛不变量

Cycle 13 聚焦和弦琶音记号（`\arpeggio` / `\arpeggioUp` / `\arpeggioDown`）的 DSL/IR 归一（`ARP-01`）、Bravura 1.482 `112` 字形 `-90°` 旋转拼贴排版（`ARP-02`）与错峰滚动发声（`AUD-10`），核心闭环不变量如下：

1. **琶音后缀语法、去重后单音校验与 IR 归一（`ARP-01`）**：
   - 支持音符/和弦附着 `\arpeggio`（`'normal'`）、`\arpeggioUp`（`'up'`）、`\arpeggioDown`（`'down'`），拒绝休止符/空白占位符/孤立命令，对 `^`/`_` 方向前缀与倚音内记号分别报 `PARSE_INVALID_ARPEGGIO_PLACEMENT` 与 `IR_UNSUPPORTED_GRACE_MARK`。
   - `normalizeArpeggio` 检出同事件冲突种类报 `IR_CONFLICTING_ARPEGGIO` 并保留首选；在 `IR_DUPLICATE_PITCH` 去重后校验 `notes.length >= 2`（否则报 `IR_ARPEGGIO_SINGLE_NOTE` 并忽略），合规和弦写入 `NoteOrChordEventIR.arpeggio`。
2. **Bravura 1.482 `112` 字形、`-90°` 旋转几何与复调清障（`ARP-02`）**：
   - `spec/smufl-mvp-metrics.json`（`glyphCount = 112`）锁定 `wiggleArpeggiatoUp`（`U+EAA9`）、`wiggleArpeggiatoDown`（`U+EAAA`）、`wiggleArpeggiatoUpArrow`（`U+EAAD`）、`wiggleArpeggiatoDownArrow`（`U+EAAE`）及其 `repeatOffset` 锚点；`makeGlyphBox` 与 SVG Emitter 精确支持 `rotateDeg?: -90 | 90` 的 Y-up 包围盒与 `rotate(-90)` 变换。
   - 依 `ARPEGGIO_CONSTANTS`（`scale = 1.0`、`toObstacleGap = 0.35 sp`、`verticalOverhang = 0.45 sp`）沿垂直跨度居中拼贴，按箭头翼最大右探量反推 `originX` 并计入 `ColumnLayout.leftExtent`，在 `resolveCrossVoiceAccidentals` 中对双声部碰撞列二次左移保距；产出 `role: 'arpeggio'`（无 `data-event-id`、保留 `@hl` 着色与 `<path>` 矢量输出）。
3. **有界错峰滚奏试听、装饰音/踏板联动与 `visualSpans` 不变性（`AUD-10`）**：
   - 对 `ev.notes.length >= 2` 的琶音和弦按 `midi`（同音高按 `diatonicPitch`）升序/降序滚奏，`stepSec = baseDurSec >= 0.08 ? min(0.045, 0.45 * baseDurSec / (n - 1)) : 0`，使错峰音高同止于 `hostStartSec + durationSec`（`< 0.08 s` 回退齐奏），顶音装饰音与 `gainContour` 跟随 `pitchStartSec`/`pitchDurSec`、`AUD-09` 踏板自然延留全组错峰音、而 `visualSpans` 严格保持拍点原始区间不变；`dist-lib/audio.js` 维持零排版/路径/集成静态闭包隔离与压缩体积上限。

---

## 21. Cycle 14 收敛不变量

Cycle 14 聚焦 Bravura `cutOut` 密集变音咬合优化（`ACC-04`）、呼吸记号与顿音（`\breathe` / `\caesura`）的 DSL/IR 归一（`PHR-01`）、Bravura `114` 字形纯 `sp` 排版（`PHR-02`）与分句缩尾试听（`AUD-11`），核心闭环不变量如下：

1. **Bravura `cutOut` 密集变音咬合与 `ACC-07` 括号豁免（`ACC-04`）**：
   - 第 `0` 列保持 `accidentalToNoteGap = 0.28 sp` 对齐基准，左邻常规无括号变音记号按各字形实测可用的 `cutOutNE/NW/SE/SW` 锚点与 `cutOutMargin = 0.03 sp` 执行禁区水平扫描嵌合，缺乏对应象限锚点或 `ACC-07` 括号提示三字形单元自动豁免并保持完整矩形间距。
2. **呼吸记号/顿音 DSL/IR、Bravura 114 字形与纯 `sp` 排版（`PHR-01`、`PHR-02`）**：
   - 支持音符/和弦/休止符/`\measureRest` 附着 `\breathe`（`'comma'`）与 `\caesura`（`'caesura'`），拒绝 `s` 占位符、方向前缀及倚音内标注（`PARSE_INVALID_BREATH_PLACEMENT`、`IR_UNSUPPORTED_GRACE_MARK`、`IR_CONFLICTING_BREATH_MARK`）。
   - `spec/smufl-mvp-metrics.json`（`glyphCount = 114`）锁定 `breathMarkComma`（`U+E4CE`）与 `caesura`（`U+E4D1`）；依据 `BREATH_CONSTANTS` 清障符杠/加线、预留右缘与小节线净空、在复调同拍位去重并产出 `role: 'breathMark'`（无 `data-event-id`、保留 `@hl` 与 `<path>` 导出）。
3. **分句缩尾试听、延音链末段判断与节奏对齐不变性（`AUD-11`）**：
   - `buildPlaybackTimeline` 仅在延音链终点 `curEntry.ev.breathMark` 处按 `cutSec`（`\breathe` `[0.06..0.16] s`、`\caesura` `[0.14..0.32] s`）计算 `breathCap` 并取 `Math.min(durationSec, breathCap)`，避免与 `\staccato` 双重削减且覆盖滚奏琶音与顶音装饰音，同时严格保持 `visualSpans` 与多谱表节拍时钟不变。

---

## 22. Cycle 15 收敛不变量

Cycle 15 聚焦跨系统复调混合朝向圆滑线精细避让（`SLUR-05`）、杆上震音（`\tremolo 8 | 16 | 32`）从 DSL/IR 减算规则（`TREM-01`）、Bravura `117` 字形纯 `sp` 排版（`TREM-02`）到快速分拍试听实现（`AUD-12`），核心闭环不变量如下：

1. **跨系统全障碍避让与复调声部隔离方向锁定（`SLUR-05`）**：
   - `collectColumnSlurObstacles` 补全 `accidentals`、`dots`、`unBeamedFlag`、`restGlyph`、`breathGlyph` 及带 `eventId: s.sourceId` 的 `beamedStems`，确保对位声部符干与全部附着记号在跨度清障中永不被误豁免；
   - `computeSlurDirection`、`layoutSlurs` 与 `systems.ts` 跨系统路径严格按起/止柱 `event.voiceId` 过滤跨度柱列后再解析 `stemRole` / `noteDirs`，杜绝交错拍位下 `v2`（`dir = -1`）与 `v1`（`dir = +1`）圆滑线互相翻转；`layoutCrossSystemSlurHalf` 在边缘抬升与采样迭代前将 `beamPolygons` 与 `tupletRes.boxes` 注入 `obsList`。
2. **杆上震音 DSL/IR 减算与 Bravura 117 字形纯 `sp` 排版（`TREM-01`、`TREM-02`）**：
   - 支持音符/和弦附着 `\tremolo 8 | 16 | 32`（拒绝无效数字、休止符/空白占位符、孤立命令，对方向前缀、倚音内标注、重复冲突与 `tremoloStrokeCount(baseDen, div) <= 0` 分别报 `PARSE_INVALID_TREMOLO_PLACEMENT`、`IR_UNSUPPORTED_GRACE_MARK`、`IR_CONFLICTING_TREMOLO` 与 `IR_TREMOLO_TOO_COARSE`）。
   - `spec/smufl-mvp-metrics.json`（`glyphCount = 117`）锁定居于 `(0, 0)` 原点的 `tremolo1`（`U+E220`）、`tremolo2`（`U+E221`）与 `tremolo3`（`U+E222`）；独立音符按需延长 `unBeamedStem` 并同步平移 `unBeamedFlag`，全音符越过外侧加线 `wholeNoteGap = 0.55 sp`，成杠组提升 `minStemSpan >= 3.0 + maxTrem * 0.55` 并于 `headOuterY` 与 `beamInnerY` 间居中；产出 `.notula-tremolo`（带 `data-event-id`、`@hl` 着色与 Standalone `<path>` 矢量导出）。
3. **快速分拍试听、渐强包络追踪与 `MAX_TREMOLO_SLICES = 64` 上限（`AUD-12`）**：
   - `buildPlaybackTimeline` 对携带 `entry.ev.tremolo ?? curEntry.ev.tremolo` 的非装饰音发声音高按 `subSec = entry.beatSec * (4 / tremDiv)` 切分为 `sliceCount ∈ [2, 64]` 枚等距击弦切片（`sliceDur = max(MIN_NOTE_DURATION_SEC, stepSec * 0.88)`），非 hairpin 段施以 `0.88` 轻柔反弹、hairpin 段按真实 `sliceStart` 采样力度与 `gainContour` 切片，并严格维持 `visualSpans` 与 `dist-lib/audio.js` 静默闭包隔离不变。

---

## 23. Cycle 16 收敛不变量

Cycle 16 聚焦 `Micro-Inline` 乐理符号与和弦扩展（`MICRO-02` / `EMB-04`），核心闭环不变量如下：

1. **零参数词法隔离与有界化（`EMB-04`）**：
   - `tokenizeMicro` 仅对 `ARG_COMMANDS = {'note', 'rest', 'rn', 'fig', 'clef', 'time'}` 消费紧随参数；`\fermata`、`\trill`、`\prall`、`\mordent`、`\turn`、`\breathe`、`\caesura` 与 `\ppp`..`\fff`/`\sfz`/`\fp` 不吞并后续 token，并维持 `MAX_MICRO_TOKENS = 64` 上限。
2. **流行和弦 / 斜线低音与散文防误触（`EMB-04`）**：
   - 严格区分有效和弦/斜线低音（`F#m7`、`Bbmaj7/D`、`Abm7b5`、`C#dim7`、`G7#11`、`Eb7/G`）与英文散文单词（`And`、`Be`、`For`、`Go`、`Flat` 等绝不产生误拆字形）；变化延伸音标记 `/(##|x|#|bb|b)(?=\d)/g` 统一渲染为上标 SMuFL 变音字形。
3. **行内谱号、不重叠拍号、表达式记号与 `.notula-breath-mark` 对齐（`EMB-04`）**：
   - 行内 `\clef`、`\time C|C|N/M`（`scale = 0.55`, `y_num = 1.66 sp`, `y_den = 0.34 sp` 保证全数字组合 `numBottom - denTop > 0.08 sp`）、力度、装饰音、延长音与呼吸/顿音均通过 `Object.hasOwn` 映射并同时支持 Font 与 Standalone `<path>` 导出，输出 CSS 类名（含 `.notula-breath-mark`）与 `src/svg/emitter.ts` 完全一致且默认 `heightEm ∈ [1.2, 1.45]`。

---

## 24. Cycle 17 收敛不变量

Cycle 17 聚焦和弦内部单音延音（`TIE-05`）从 DSL/IR 选择性匹配、Gould 单音弧向与二度簇符头避让、试听分音合并到四小节大谱表留音教学示例及 `articulations.ts` DRY 重构收敛，核心闭环不变量如下：

1. **和弦内单音延音 DSL/IR 选择性匹配（`DSL-02`、`IR-04`、`TIE-05`）**：
   - `<...>` 内各音支持在可选 `!`/`?` 后以任意顺序组合 `@highlight` 与局部延音 `~`（`AstPitch.tie = true`）；当 `!stmt.tie` 时 `analyze.ts` 以 `explicitPerPitch = true` 构建 `pendingTie` 并仅对选中音高生成 `TieLinkIR`，若 `matchedTargets < pendingTie.pitches.length` 则保留已匹配音同时发出 `IR_UNMATCHED_TIE`。
2. **Gould 单音弧向规则与二度簇符头外缘避让（`TIE-05`、`SYS-04`）**：
   - `computeTieGroupDirections` 在 `k === 1` 且起始和弦 `fromCol.heads.length >= 2`（无复调 `stemRole` 覆盖）时严格执行顶音 `+1`、底音 `-1`、内声部 `fromRank >= hc / 2 ? +1 : -1`；
   - `layoutTies` 与跨系统半弧 `layoutCrossSystemTieHalf` 共用 `resolveTieHeadEdgeX(entry, head, side)`，按 `Math.abs(h.staffStep - head.staffStep) <= 1` 扫掠邻近二度簇错位符头外缘及同高度行附点，彻底杜绝局部延音线穿过相邻错位符头。
3. **试听分音合并、DRY 收敛与大谱表教学示例（`AUD-01`、`TIE-05`）**：
   - `buildPlaybackTimeline` 仅合并具备 `TieLinkIR` 的和弦内音高，同和弦未延音各音保留独立起音与时值，且 `visualSpans` 严格保持各拍高亮区间不变；
   - `src/layout/articulations.ts` 通过模块内共享辅助函数 `placeGlyphOutward` 统一 `layoutInnerArticulations` 与 `layoutOuterArticulations` 上/下方清障放置（零数值漂移），`playground/main.ts` 新增 Preset 25（4 小节大谱表 `4-3` / `7-6` 留音与跨系统局部延音，52 sp 下折为 2 行且 `0` 诊断）。

---

## 25. Cycle 18 收敛不变量

Cycle 18 聚焦零依赖预打包 Obsidian 社区发布插件（`EXT-01`），核心闭环不变量如下：

1. **零运行期依赖结构化插件工厂（`src/integrations/obsidian.ts`）**：
   - 不直接 `import` `'obsidian'` 且**不**从 `src/integrations/index.ts` 重导出（零侵入 `dist-lib/integrations.js` 体积上限）；通过 `ObsidianPluginLike` / `ObsidianPluginCtor<T>` 结构化接口与模块级 `WeakMap` 状态管理导出 `createNotulaObsidianPluginClass`，完整满足 `strict: true`、`noImplicitOverride: true` 与 `noUncheckedIndexedAccess: true`。
   - 围栏 `notula` 块输出 `.notula-obsidian-block.notula-block[data-notula-rendered="1"]`（`standalone: true`、`color: 'currentColor'`、`0.5 sp` 量化 `ResizeObserver` 重排与按需惰性创建的 `NotulaPlayer` + `attachPlaybackHighlight` 工具栏），行内后处理器跳过已渲染块并委托 `renderNotulaInElement` 渲染 `notula:` / `notula-compact:`，并在 `ctx.addChild` 与 `override onunload()` 中完成双路幂等清理。
2. **Vite 虚拟入口单文件 CJS 发行包与冒烟校验（`scripts/build-obsidian.mjs`、`tests/dist-smoke.test.ts`）**：
   - 复用既有 `devDependencies`（`vite` + `esbuild`）将 `\0virtual:notula-obsidian-entry` 编译为自包含 `dist-obsidian/main.js`（仅 `external: ['obsidian']`）及配套 `manifest.json`（`id: "notula-scores"`, `minAppVersion: "1.4.0"`）与深色模式自适应 `styles.css`，通过 `"build:obsidian"` 独立输出至 `.gitignore` 忽略目录并在 `tests/dist-smoke.test.ts` 中通过 `new Function` 运行期冒烟验证。

---

## 26. Cycle 19 收敛不变量

Cycle 19 聚焦音乐理论音级标号上尖括号（`DEG-01`）与短倚音自动附着圆滑线（`GRC-04`），复用既有 Bravura 1.482 数字低音字形与变宽双贝塞尔曲线实现零新增字体资产的高密度交付，核心闭环不变量如下：

1. **音级标号 DSL/IR、纯 `sp` 山形几何与行内无缝对齐（`DEG-01`、`EMB-04`）**：
   - `parsePostfixes` 在音符与和弦后缀支持 `^\deg "3"` / `^\deg "#4"` / `_\deg "b6"` / `_\deg "n7"` 及默认上方 `\deg "3"`，严格正则校验 `/^([#bn])?([1-7])$/`（非法发 `PARSE_INVALID_DEGREE`，置于 `rest`/`spacer` 发 `PARSE_REST_POSTFIX`/`PARSE_SPACER_POSTFIX`），同时 100% 保持既有 `^3` 指法与 `^"^1"` 普通文本兼容。
   - `buildScaleDegreeLocalItems` 复用已提取的 `figbass1`..`figbass7` 与 `figbassSharp`/`figbassFlat`/`figbassNatural` 字形并在数字正上方构造六点对称填充向上的 `PolygonShape`（`role: 'degreeCaret'`），`pushShiftedItems` 通过 `getItemBBox` 计入多边形包络，上/下方摆放分别接入 `aboveItems` 防重重叠层与 `belowLabelLocal` 全局和声基线；`src/micro/micro.ts` 同步升级 `tokenizeMicro` 有界花括号参数扫描 `\deg{...}` / `\clef{...}` 并补全多边形路径与尺寸支持（`heightEm <= 1.45`）。
2. **短倚音自动变宽圆滑线与清障隔离（`GRC-04`）**：
   - `layoutGracePrefix` 仅为每个宿主前**最后一个** `\acciaccatura` 块首列最低符头写入 `ColumnLayout.acciaccaturaSlurSource`（普通 `\grace` 不生成，且不改变 `toHostGap`、`leftExtent` 与 `GRC-03` 斜线数量）；`layoutAcciaccaturaSlurs` 在系统级 `slurShapes` 阶段输出 `dir = -1` 变宽圆滑线并循环清障中间倚音、升降号、斜线及短语连音线，同时在 `polyphony.ts` 平移列时同步保持锚点对齐、且对 `buildPlaybackTimeline` 时序零影响。

---

## 27. Cycle 20 收敛不变量

Cycle 20 聚焦八度移调谱号（`CLEF-04`，Bravura `121` 字形）、跨模块 DRY 与 Terser 压缩管线，以及 Playground 紧凑视口横向预设栏交互收敛，核心闭环不变量如下：

1. **八度移调谱号 DSL、纯 `sp` 映射与行内共享（`CLEF-04`）**：
   - `ClefName` 扩展支持 `treble_8`、`treble^8`、`bass_8`、`bass^8`，`spec/smufl-mvp-metrics.json`（`glyphCount = 121`）新增 Bravura 1.482 字形 `gClef8vb`、`gClef8va`、`fClef8vb`、`fClef8va`；`src/dsl/parser.ts` 对无引号 `ident` 仅在 `_`/`^` 及整数严格相邻无空白时拼接并校验合法谱号（拒绝含空格或非法后缀如 `alto_8`、`treble_15`）。
   - `src/layout/staff.ts` 在 `CLEF_SPECS` 中以 `baseClef` 复用基谱号调号与取消模板并将 `refDiatonicPitch` 移位 `±7` 音阶步（`treble_8: 25`、`treble^8: 39`、`bass_8: 17`、`bass^8: 31`），同时保持真实 `PitchIR` 音高与跨谱号延音试听不变；`src/micro/micro.ts` 移除冗余 `CLEF_GLYPH_MAP` 并共享 `CLEF_SPECS`（`heightEm ∈ [1.2, 1.45]`）。
2. **四层 DRY 体积收敛与开发期 Terser 压缩构建（`vite.lib.config.ts`）**：
   - 在保持 `LayoutTree` 坐标、AST/IR 结构、诊断码、报错区间与 `tests/` 零行为偏移的前提下，完成 `src/dsl/parser.ts`、`src/ir/analyze.ts`、`src/layout/*`、`src/svg/emitter.ts` 与 `src/micro/micro.ts` 重复辅助逻辑合并；
   - `vite.lib.config.ts` 引入开发期 `terser` 压缩通道（`notula-terser-compress`，`compress: { passes: 1 }`, `mangle: false`）衔接 `notula-es-minify`，同步维持多入口静态闭包隔离。
3. **Playground 紧凑视口响应式横向预设栏与 Preset 27（`playground/`）**：
   - `playground/style.css` 在保持 `1440x1200` 桌面换行展示的同时，新增 `@media (max-height: 920px), (max-width: 1360px)` 将 `.presets-bar` 收敛为单行横向滚动条（`flex-wrap: nowrap; overflow-x: auto; padding: 7px 16px; gap: 6px; scrollbar-width: thin;`）、`.preset-btn { flex-shrink: 0; white-space: nowrap; }` 并收紧 `.topbar` 内边距（`8px 16px`），避免 `1280x800` 等紧凑视口挤压编辑区与预览舞台；
   - `playground/main.ts` 将 `renderPresets()` 重构为一次性 `initPresets()` + 原地切换 `.active` 的 `syncActivePreset()`（结合 `scrollIntoView({ block: 'nearest', inline: 'nearest' })` 保留滚动位置与键盘焦点），新增 Preset 27（`treble_8`/`treble^8`/`bass_8` 大谱表合唱与低音示例）并在 `renderProseShowcase()` 中展示 `\clef{treble_8}` 与 `\clef{alto}`。

---

## 28. Cycle 21 收敛不变量（CHORD-SYM-01 与压缩 net-gain）

Cycle 21 聚焦实用 Lead-Sheet 与斜线和弦标记（`CHORD-SYM-01`）跨层全栈交付、与 `MICRO-02` 的零重复共享构造以及 `terser` 三遍压缩净体积收敛，核心闭环不变量如下：

1. **实用和弦标记 DSL/IR 与复调单行归一（`CHORD-SYM-01`、`DSL-01`、`IR-06`）**：
   - `parsePostfixes` 接受等价上方后缀 `\ch "<chord>"` 与 `^\ch "<chord>"`（拒绝下方放置 `_\ch`/`-\ch` 报 `PARSE_INVALID_CHORD_PLACEMENT`，校验共享 `parseLeadSheetChordText` 报 `PARSE_INVALID_CHORD`，处理 `rest`/`spacer`/`orphan` 与同事件重复告警 `PARSE_DUPLICATE_CHORD`）；`parseLeadSheetChordText` 与 `ParsedLeadSheetChord` 留在零布局依赖的 DSL/AST 模块中，严格维持 `dist-smoke.test.ts` 的多入口闭包隔离。
   - `AnnotationIR.chordSymbol?: LeadSheetChordIR` 在 `\grace`/`\acciaccatura` 内发 `IR_UNSUPPORTED_GRACE_MARK` 告警忽略；复调 `<< v1 \\ v2 >>` 合并时每谱表同拍至多保留 1 个和弦标记（相同 `raw` 合并，冲突发 `IR_CONFLICTING_CHORD_SYMBOL` 并保留 `v1`），且 `buildPlaybackTimeline` 对增删 `\ch` 保持严格音频中立。
2. **共享纯 `sp` 构造、跨列 Rod、无衬线/Bravura 混排与 Preset 28（`CHORD-SYM-01`、`EMB-04`）**：
   - `src/layout/annotations.ts` 导出共享 `ACC_GLYPH_MAP` 与 `buildLeadSheetChordLocalItems` 供 `Display` / `Compact` 与 `src/micro/micro.ts` 共用（零重复）；`TextBox.role = 'chordSymbol'` 在 `src/svg/emitter.ts` 输出 `'Helvetica Neue', Arial, sans-serif` 粗体并混排真实 Bravura `accidental*` 字形（支持 Font 与 `standalone: true` `<path>` / HAST）。
   - 在 `resolveVoicePairCollision` 之后对齐最终符头中心 `headCenterX`；`solveSystemMeasures` 通过 `lastChordByStaff` 施加跨列/跨小节 `textColumnGap = 0.45 sp` 水平 Rod 并将末端超伸纳入 `measureEndInk` 与 DP 折行；`layoutTextAnnotations` 将和弦标记归入 `aboveItems`（`aboveGap = 0.65 sp` / `aboveStaggerGap = 0.25 sp`）并稳居 `\tempo` 与 `\volta` 之下；`playground/main.ts` 新增 Preset 28 展示 `Bbmaj7/D`、`G7#11` 等和弦与罗马数字双行对齐及 2 行自动折行。
3. **三遍 Terser 压缩管线与净体积收敛（`vite.lib.config.ts`）**：
   - `vite.lib.config.ts` 将 `notula-terser-compress` 升级为 `compress: { passes: 3 }` 与 `mangle: true`（衔接 `notula-es-minify`），实现构建产物体积压缩 net-gain，同时保持全部导出 API 与 `tests/` 语义不变。

---

## 29. Cycle 22 收敛不变量（BRK-01）

Cycle 22 聚焦带标签水平曲式与动机分析方括号（`BRK-01`：`\bracket` / `_\bracket` ... `\bracketEnd`）从 DSL、IR 到系统级大谱表 `sp` 排版与 Playground Preset 29 的全链路闭环，核心收敛不变量如下：

1. **后缀文法、原始控制字符校验与声部连续配对（`DSL-01`、`DSL-02`、`IR-06`、`BRK-01`）**：
   - `NoteEvent` 与 `ChordEvent` 后置支持 `[ "^" | "_" ] "\bracket" QuotedLabel`（默认 `"above"`，拒绝 `-\bracket`/`-\bracketEnd` 与方向前缀修饰 `\bracketEnd`，报 `PARSE_INVALID_BRACKET_PLACEMENT`）及 `"\bracketEnd"`；原始字符串禁止任何控制字符（先于 `.trim()` 校验），裁剪后须为 `1..24` 个 Unicode 码点（否则报 `PARSE_INVALID_BRACKET`）；置于 `rest`/`spacer` 或语句级孤立出现分别报 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX` / `PARSE_ORPHAN_POSTFIX`。
   - `StaffIR.analysisBrackets?: readonly AnalysisBracketIR[]` 按单声部单未闭合状态机结算（`v1` 跨 `<< ... >>` 延续配对与嵌套检查、`v2` 独立配对并完整保留不折叠），支持同事件先闭后开链式衔接，`buildPlaybackTimeline` 严格保持音频中立。
2. **DP 预留、符头真锚定、精确轨中点居中与系统级大谱表清障（`BRK-01`）**：
   - `solveSystemMeasures` 与 DP 断行前预留可用宽度：`max(1.2, labelWidth + 0.60) sp`（起始系统，`labelFontSizeSp = 1.0 sp`，`estimateTextWidthSp` 已针对 non-BMP Emoji `1.30` / BMP 符号 `1.10` 校准）与 `1.2 sp`（续行片段）。
   - 碰撞后锚定首尾真实符头边界（仅当片段窄于 `1.2 sp` 时微调至 `1.2 sp`，真端钩绝不因长标签偏移离开目标音符）；采用 `thinBarlineThickness = 0.16 sp` 绘制 `LineShape`（`role: 'analysisBracket'`），真实端绘制 `0.65 sp` 向内折钩，跨系统接缝内缩 `0.20 sp + t/2` 且中段续行不画端钩（`0` hooks）；系统级清障避让全部分谱及大谱表元素保持 `>= 0.40 sp` 净空。
   - 标签在首段横轨精确中点 `(railX0 + railX1) / 2` 处对齐并夹紧在首系统可用区间内（`TextBox.role = 'analysisBracketLabel'`、`fontSizeSp = 1.0 sp`、轨-标净距 `>= 0.25 sp`），更新系统/全局边界并支持 `standalone: true` SVG / HAST 与 Playground Preset 29。

---

## 30. Cycle 23 收敛不变量（PAR-01）

Cycle 23 聚焦括弧音符与编辑/暗示音（`PAR-01`：`\parenthesize`）从 DSL 前缀语法、Music IR、Bravura `123` 字形纯 `sp` 布局、弧线/附点/复调清障到 Standalone SVG 溯源与 Playground Preset 30 的全链路闭环，核心收敛不变量如下：

1. **前置语法、错误恢复、IR 透传与音频中立（`DSL-01`、`DSL-02`、`IR-04`、`PAR-01`）**：
   - `\parenthesize` 严格作为音高前置修饰（`Note ::= Paren? Pitch ...`、`ChordPitch ::= Paren? Pitch ...`），不在后缀表中，支持宿主音、和弦内单音与 `\grace` / `\acciaccatura` 内部音高；连续重复前缀触发告警 `PARSE_DUPLICATE_PARENTHESIZE` 并保持 `parenthesized: true`，未紧接音高（如 `r`/`s`/`<`/`>`/`}`/`\\`/EOF）则发出单一错误 `PARSE_EXPECTED_PARENTHESIZED_PITCH`（span 覆盖前缀序列）并在恢复 token 处无吞并继续。
   - `PitchIR.parenthesized?: true` 原样透传至宿主音与倚音，和弦内重复音去重按逻辑或合并 `parenthesized`，且严格保持变音状态机、`?` 提示变音、延音/圆滑线链接与 `buildPlaybackTimeline` 100% 音频中立。
2. **Bravura 1.482 `123` 字形、单调外推与跨模块清障（`PAR-01`、`DOT-01`、`POLY-03`）**：
   - `spec/smufl-mvp-metrics.json`（`glyphCount = 123`）锁定 `noteheadParenthesisLeft`（`U+E0F5`，SW `[0, -0.724]`，NE `[0.436, 0.724]`，`adv = 0.292`）与 `noteheadParenthesisRight`（`U+E0F6`，SW `[-0.144, -0.724]`，NE `[0.292, 0.724]`，`adv = 0.292`）。
   - 共享 `layoutNoteheadParentheses`（`stems-chords.ts` 与 `grace.ts` 共用）在裸符头、二度错位、符干、符尾/成杠清障段与加线完成后，按低到高、左先右后以 `opticalGap = 0.12 * scale` 执行单调外推不动点求解（孤立黑符头精确落于 `[-0.556, -0.120]` 与 `[1.300, 1.736] sp`）。
   - 已定位 `parentheses` 传入变音记号（保持 `?` 括号成组）、琶音（`ARP-02`）、附点（`+0.45 sp` 越过右括弧）、复调碰撞清障（`resolveVoicePairCollision` 及同 `parenthesized` 标志同度合并共享 `sourceIds`）、`leftExtent`/`rightExtent`、Spacing Rods、DP 断行与最终包围盒。
3. **弧线避让、播放高亮溯源与 Safari 14 兼容（`TIE-03`、`TIE-05`、`SLUR-03`、`SLUR-05`、`AUD-04`）**：
   - `resolveTieHeadEdgeX` 取受装饰端点外缘墨迹避开 `noteheadParenthesisRight`/`Left` 并为短/跨行受装饰延音线预留水平间距；圆滑线与 `\acciaccatura` 短倚音连线将 `noteheadParenthesis` 包围盒纳入非豁免障碍物。
   - `GlyphRole = 'noteheadParenthesis'` 加入 `PLAYBACK_OWNED_GLYPH_ROLES`，在 Font 与 Standalone `<defs><path>`/`<use>` 模式下均输出 `data-event-id`（及合并同度 `sourceIds`），保持 Safari 14 `hasOwn` 兼容与 Playground Preset 30（`52 sp` 折为 `2` 行、`0` 诊断）。

---

## 31. Cycle 24 收敛不变量（Sprint 2 终章加固、DRY 与全特性整合验收）

Cycle 24 作为 Sprint 2 终章收敛轮，完成 Volta+踏板语义隔离、`Micro-Inline` 非正高度回退、小节线与分析方括号 DRY 合并，以及覆盖全部 Sprint 2 核心特性的 Grand Staff 综合集成验证（`Preset 31`）：

1. **Volta 一二房踏板状态机隔离（`PEDAL-01`、`REP-02`、`AUD-09`）**：
   - `resolveScoreRepeats` 调整至 `resolveStaffPedals` 之前运行；当 `!repeatInfo.hasInvalidRepeats` 时，`resolveStaffPedals` 按有效 `VoltaRegionIR` 对踏板进行反复感知解析：常规小节与 `common -> ending 1` 线性推进，进入 `ending2Start` 时从抬起态（`pedalDown = false`）重放该反复区公共段 `[repeatStartMeasure .. ending1Start - 1]` 确立入口状态（与 `timeline.ts` 一致）。
   - 公共段 `\sustainOn` 在 `\volta 1` 与 `\volta 2` 均可合法执行 `\sustainOff` 双端释放（零误报、二遍试听按拍准确收尾）；`\volta 1` 内部 `\sustainOn` 严格禁止泄漏至 `\volta 2`（二房孤立 `\sustainOff` 仍报 `IR_PEDAL_UNMATCHED_OFF`）。
2. **`Micro-Inline` 非正 `heightEm` 回退（`EMB-03`）**：
   - `compileMicroCore` 对 `options.heightEm` 执行 `Number.isFinite(rawHeightEm) && rawHeightEm > 0` 校验后再夹紧 `[1.2, 1.6]`；`0`、`-1`、`NaN` 与 `±Infinity` 均回退至默认 `1.45 em` 预算，输出与未传 `heightEm` 完全一致。
3. **小节线与分析方括号 DRY 合并（`ARCH-05`、`BRK-01`）**：
   - `src/layout/spacing.ts`：单谱表 `buildBarlineShapes` 与大谱表 `buildConnectedBarlineShapes` 共用统一小节线构造逻辑，六类小节线（`|`、`||`、`|.`、`|:`、`:|`、`:|:`）的线段、圆点、`totalWidth` 与 `rightEdgeX` 保持 100% 几何等价。
   - `src/layout/annotations.ts`：`layoutSystemAnalysisBrackets` 统一 `above` / `below` 轨道、折钩与标签排放分支，保持 `>= 0.40 sp` 障碍净空与 `>= 0.25 sp` 轨-标净距不变。
4. **Sprint 2 全特性 Grand Staff 综合验收（`Preset 31` / `tests/sprint2-integration.test.ts`）**：
   - 单一 3 小节 Grand Staff 示例整合 `treble_8`、`\tempo`、`\ch`、上下双向 `\bracket`..`\bracketEnd`、`\volta 1|2`、`\parenthesize`、`\sustainOn`/`\sustainOff` 与和声级数；
   - 验收零诊断、`maxWidth: 24` 下折为 `3` 个无溢出系统（`overflowed === false`）、系统级分析方括号钩数 `[2, 0, 2]`、双标签（`Phrase A`、`Pedal`）与全障碍 `>= 0.40 - 1e-6 sp` 净空、Standalone `<path>` 与 HAST 输出，并同步收纳入 Playground Preset 31。
