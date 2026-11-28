# 01. 极简 DSL 语法与 Music IR 语义规范

本文档定义 MVP 阶段的类 LilyPond 声明式 DSL 词法、EBNF 语法，以及从 AST 转换为精确有理数时间 Music IR 的语义规则。

---

## 1. DSL 语法设计（类 LilyPond 风格，从零定义）

### `DSL-01` 词法单元（Lexer Tokens）`[STANDARD]`
- **出处**：类 LilyPond 标记语言风格（净室原创文法）。
- **定义**：
  - **空白与注释**：空白字符（空格、`\t`、`\r`、`\n`）分隔 token；`%` 至行尾为单行注释（跳过，不进入 AST）。
  - **命令关键字**：以反斜杠开头 `\clef`、`\key`、`\major`、`\minor`、`\time`、`\bar`、`\partial`、`\parenthesize`。
  - **括弧音符前缀（`PAR-01`）**：`\parenthesize` 严格作为音高前置修饰（不属于后缀表），适用于单音（`Note ::= Paren? Pitch ...`）与和弦内单音（`ChordPitch ::= Paren? Pitch ...`），亦支持 `\grace` / `\acciaccatura` 内部音高；在 `AstPitch` 与 `PitchIR` 上记录 `parenthesized?: true`，且受标记单音语句与音高节点的 `span.start` 均起自首个 `\parenthesize` 前缀。同一音高前连续出现多个 `\parenthesize` 时，对每个多余前缀发出告警 `PARSE_DUPLICATE_PARENTHESIZE` 并保留 `parenthesized: true`；若一个或多个 `\parenthesize` 前缀后未紧跟音高（如遇到 `r`、`s`、`<`、`>`、`}`、`\\`、其他命令或 `EOF`），发出单一错误 `PARSE_EXPECTED_PARENTHESIZED_PITCH`（覆盖前缀序列 span），并在不消费恢复 token 的前提下继续解析。
  - **音高核心 token**：由音名字母 `[a-g]` + 可选荷兰语风格升降后缀 `(isis|eses|is|es)?` + 可选八度修饰符 `('+ | ,+)` 组成。
    - 词法层面严格不允许内部空格或混写八度（如 `c',` 报词法错误，`fis'4` 合法，`f is ' 4` 非法）。
  - **数字与时值 token**：词法器对连续数字 `[0-9]+` 执行**最长匹配**为一个整数 token（如 `164` 整体切为整数 `164` 而非 `16` + `4`），再由语法/语义层按上下文校验：事件时值仅接受 `{1, 2, 4, 8, 16, 32}`（后可紧跟 `.` 或 `..`，不得出现 `...`）；`\time` 支持数字拍号 `PositiveInt "/" PowerOfTwo`（分子 `1..64`、分母 `{1, 2, 4, 8, 16, 32, 64}`），以及传统记号 `\time C`（`4/4`, `symbol: 'common'`）与 `\time C|`（`2/2`, `symbol: 'cut'`，要求 `|` 紧贴 `C` 无空白：`barTok.span.start.offset === cTok.span.end.offset`；故 `\time C|:` 词法最长匹配切分为 `ident("C")` + `barline("|:")`，无歧义解析为 `\time C` 后接开反复线 `|:`，而 `\time C| |:` 解析为切分拍 `C|` 后接 `|:`）。
  - **休止符与空白占位符**：`r`（`RestEvent`）与 `s`（`SpacerEvent`）后接可选时值（严格要求关键字后边界，故 `r4` / `s4` 合法，但 `re` 视为非法标识符）。`r` 可附着 `\fermata` 与稳态力度（`\ppp`..`\fff`）；`s` 仅可附着稳态力度（用于多声部隐藏拍位同步驱动力度），拒绝奏法、文本标签、指法、延音线、圆滑线、符杠及瞬态力度 `\sfz`/`\fp`。
  - **奏法与力度后缀**：支持简写后缀 `-.`（`staccato`）、`--`（`tenuto`）、`->`（`accent`）、`-^`（`marcato`）、`\fermata`，显式方向 `^`/`_` 前缀形式（`^.`/`_.`、`^-`/`_-`、`^>`/`_>`、`^^`/`_^`、`^\fermata`/`_\fermata`），以及 10 种力度命令 `\ppp`、`\pp`、`\p`、`\mp`、`\mf`、`\f`、`\ff`、`\fff`、`\sfz`、`\fp`（含 `^\<dyn>` / `_\<dyn>`），详细语法与宿主约束见 [spec/14-articulations-dynamics.md](file:///Users/catoarcus/Scores/spec/14-articulations-dynamics.md)（`ART-01`、`DYN-01`）。
  - **实用和弦标记后缀（`CHORD-SYM-01`）**：`NoteEvent` 与 `ChordEvent` 支持等价上方后缀 `\ch "<chord>"` 与 `^\ch "<chord>"`（拒绝下方放置 `_\ch` / `-\ch`，触发 `PARSE_INVALID_CHORD_PLACEMENT`；缺失/非字符串/未闭合或非法和弦文本触发 `PARSE_INVALID_CHORD`；置于 `rest` / `spacer` 触发 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；孤立 `\ch` 触发 `PARSE_ORPHAN_POSTFIX`；同事件重复 `\ch` 发出 `PARSE_DUPLICATE_CHORD` 告警并保留首个）。
  - **水平分析方括号后缀（`BRK-01`）**：`NoteEvent` 与 `ChordEvent` 支持后置 `[ "^" | "_" ] "\bracket" QuotedLabel`（默认 `"above"`，`_\bracket` 置于下方；`-\bracket` 或在 `\bracketEnd` 前加 `^`/`_`/`-` 触发 `PARSE_INVALID_BRACKET_PLACEMENT`；缺失/非字符串/未闭合字面量、空串、超出 `24` 个 Unicode 码点或含控制字符的标签触发 `PARSE_INVALID_BRACKET`；置于 `rest` / `spacer` 触发 `PARSE_REST_POSTFIX` / `PARSE_SPACER_POSTFIX`；孤立 `\bracket` / `\bracketEnd` 触发 `PARSE_ORPHAN_POSTFIX`）以及闭合后缀 `"\bracketEnd"`。
  - **特殊分隔符与小节线**：`<`、`>`、`[`、`]`、`/`、字符串字面量 `"..."`（`\bar` 支持 `"|"`, `"||"`, `"|."`, `"|:"`, `":|"`, `":|:"`）。裸小节线 token 按**最长匹配**依次识别 `|:` / `|.` / `||` / `|` 与 `:|:` / `:|`。
  - **事件标注上限**：每个事件按输入顺序至多保留 64 个文本标签、指法、音级或分析方括号起点。首次超出上限时报告 `PARSE_ANNOTATION_LIMIT` 并继续解析后续记号。

### `DSL-02` MVP EBNF 完整文法 `[STANDARD]`
- **出处**：净室设计，兼容行内（`$...$`）与块级（`$$...$$`）单声部乐句。
- **定义**：

```ebnf
Document      := Statement* EOF ;

Statement     := ClefCmd
               | KeyCmd
               | TimeCmd
               | PartialCmd
               | BarCmd
               | BarCheck
               | ChordEvent
               | NoteEvent
               | RestEvent
               | BeamOpen
               | BeamClose ;

ClefCmd       := "\clef" ( ClefIdent | StringLit ) ;
ClefIdent     := "treble" ( ( "_" | "^" ) "8" )?
               | "bass"   ( ( "_" | "^" ) "8" )?
               | "alto"
               | "tenor" ;
KeyCmd        := "\key" PitchName ( "\major" | "\minor" ) ;
TimeCmd       := "\time" ( PositiveInt "/" PowerOfTwo | "C" "|" | "C" ) ;
PartialCmd    := "\partial" Duration ;
BarCmd        := "\bar" StringLit ;     (* "|" | "||" | "|." | "|:" | ":|" | ":|:" *)
BarCheck      := "|." | "||" | "|:" | ":|:" | ":|" | "|" ;

NoteEvent     := Paren? Pitch Duration? Postfix* ;
RestEvent     := "r" Duration? RestPostfix* ;
SpacerEvent   := "s" Duration? DynamicPostfix* ;
ChordEvent    := "<" ChordPitch+ ">" Duration? Postfix* ;
ChordPitch    := Paren? Pitch ( "!" | "?" )? ( "@" HighlightRole | "~" )* ;
Paren         := "\parenthesize" ;
ChordPostfix      := "^"? "\ch" StringLit ;  (* 仅允许 NoteEvent / ChordEvent；详见 spec/09 CHORD-SYM-01 *)
BracketPostfix    := ( "^" | "_" )? "\bracket" StringLit ; (* 仅允许 NoteEvent / ChordEvent；1..24 非控制码点；详见 spec/09 BRK-01 *)
BracketEndPostfix := "\bracketEnd" ;        (* 仅允许 NoteEvent / ChordEvent；禁止 ^/_/- 前缀 *)

Pitch         := PitchName OctaveMarks? ;
PitchName     := [a-g] ( "isis" | "eses" | "is" | "es" )? ;
OctaveMarks   := "'" + | "," + ;

Duration      := ( "1" | "2" | "4" | "8" | "16" | "32" ) Dots? ;
Dots          := "." | ".." ;

BeamOpen      := "[" ;
BeamClose     := "]" ;
```

- **默认省略语义**：
  - 省略 `\clef` 时默认为高音谱号（`treble`）。
  - 省略 `\key` 时默认为 C 大调（0 升降号）。
  - 省略 `\time` 时默认为 `4/4`（或隐式自由拍；若无 `\time` 且出现 `|`，按 4/4 处理或关闭拍数错误校验并在配置中可控）。
  - 音高省略八度符号时表示 **octave 3**（即 LilyPond 绝对音高：`c` = C3、`c'` = C4 中央 C、`c''` = C5、`c,` = C2）。
- **报错定位不变量**：每个 AST 节点携带 `{ start: { line, column, offset }, end: { line, column, offset } }`；语法错误（如无效时值 `c'3`、未闭合 `<c' e'`、未配对 `[` `]`）必须报错且不崩溃。
- **八度谱号邻接词素拼接规则（`CLEF-04`）**：`\clef` 后接未加引号的标识符 `arg`（如 `treble`、`bass`）时，**仅当**紧随其后的 token 为 `_` 或 `^` 且零空白严格邻接（`op.span.start.offset === arg.span.end.offset`）时才消费该符号；若再紧邻零空白整数 `numTok`（`numTok.span.start.offset === op.span.end.offset`）则拼接为 `arg + ('_' | '^') + numTok.raw`，否则将 `arg + ('_' | '^')` 整体送入合法谱号校验以触发 `PARSE_UNKNOWN_CLEF`（从而拒绝 `alto_8`、`treble_15`、`treble_` 等非法记法）；若 `_` 或 `^` 与谱号名之间存在空白，则保持未消费状态交由后续语法处理，且绝不干扰音符后缀（如 `c'4^3`、`c'4_3`、`c'4^\deg "3"`）。引号形式 `\clef "treble_8"` 等亦校验同一 8 种合法谱号集合 `{treble, treble_8, treble^8, bass, bass_8, bass^8, alto, tenor}`。

### `DSL-03` 手动符杠 `[` `]` 的后置括号约定 `[STANDARD]`
- **出处**：LilyPond 风格后缀附着语法。
- **定义**：
  - `[` 紧跟在符杠组**第一个音符/和弦之后**（允许中间有空格），`]` 紧跟在符杠组**最后一个音符/和弦之后**。
  - 例：`c'8[ d'8 e'8 f'8]` 或 `c'8 [ d' e' f' ]` 均表示将这 4 个八分音符手动成组。
  - **边界约束与诊断**：禁止跨小节、禁止嵌套 `[` `[`、禁止对休止符或时值 `< 8`（`1, 2, 4`）的音符使用手动符杠、单事件组 `[a']` 退化为无符杠、文件末尾未闭合 `[` 发出诊断信息并自动闭合至当前小节末。

---

## 2. Music IR 语义规则

### `IR-01` 精确有理数时间与原始拍号分离 `[STANDARD]`
- **出处**：计算机音乐排版通用准则（避免 IEEE-754 浮点漂移）。
- **定义**：
  - 所有时值与节拍位置统一采用 `Rational { num, den }`，单位为**全音符（Whole Note = `1/1`）**。
  - **构造不变量**：`Rational` 构造函数必须拒绝 `den === 0` 或非安全整数输入；始终保持 `den > 0`，通过 `gcd` 约分，并将零值规范化为 `{ num: 0, den: 1 }`；加减乘除运算均采用整数安全校验（或 `BigInt` 中间运算）。
  - **基础时值与实际时值分离**：
    - 音符自身记录基础分母 `baseDen ∈ {1, 2, 4, 8, 16, 32}` 与 `dots ∈ {0, 1, 2}`：其中 `baseDen` 决定符头字形、有无符干与符杠层数；
    - 附点倍率后有理数 `duration = (1 / baseDen) × dotMultiplier`（`0` 附点 `× 1`，`1` 附点 `× 3/2`，`2` 附点 `× 7/4`）用于累加节拍位置与水平间距计算。
  - **拍号双重表示**：`TimeSignature` 同时保留原始 `{ numerator, denominator, symbol? }`（`symbol ∈ {'numeric', 'common', 'cut'}`，供绘制数字或 `C` / `C|` 拍号与判断 `6/8` vs `3/4` 分组）和约分后的 `measureCapacity: Rational`。
  - **弱起小节覆盖容量（Pickup Capacity）**：第 0 小节若存在合法 `\partial <dur>`，记录 `isPartial: true` 与 `capacityOverride: Rational`（`0 < partialCap < measureTime.measureCapacity`），容积验证延迟至首个节奏事件、多声部块或 EOF 时按当前生效拍号执行，并在首个音符前遭遇 `\time` 变更或 `\cadenzaOn` 时重新校验/报错（亦禁止在多声部支路 `<< ... >>` 内局部声明 `\partial`）。
  - 预留字段（Phase 2 三连音）：`tupletRatio?: Rational`（如三连音为 `2/3`）。
- **可测不变量（Invariants）**：
  - 任意正常完整小节内所有事件 `duration` 之和严格等于 `timeSig.measureCapacity`（分子分母精确相等，零浮点误差）。

### `IR-02` 持久时值（Sticky Duration）`[STANDARD]`
- **出处**：LilyPond 记谱语义。
- **定义**：
  - 解析器维护当前持久时值 `currentDuration`，初始值为 `4`（四分音符 `1/4`，0 附点）。
  - 任何显式带有 `Duration` 的 `NoteEvent`、`ChordEvent` 或 `RestEvent` 会更新 `currentDuration`。
  - 省略 `Duration` 的后续事件继承当前的 `currentDuration`（**包含其附点**，例如 `c'4. d'8 e' f'` 中 `d'` 显式改为 `8` 后，`e'` 和 `f'` 均为八分音符；`c'4. d'` 中 `d'` 继承四分附点）。

### `IR-03` 绝对音高计算模型 `[STANDARD]`
- **出处**：国际科学音高记法与 LilyPond 绝对模式映射。
- **定义**：
  - 音名自然序数 `letterIndex`: `c=0, d=1, e=2, f=3, g=4, a=5, b=6`。
  - 半音偏置 `letterSemitone`: `c=0, d=2, e=4, f=5, g=7, a=9, b=11`。
  - 八度号：`octave = 3 + count("'") - count(",")`（故 `c'` 为 `octave = 4`）。
  - 变音值 `alter`: `"" -> 0`, `"is" -> +1`, `"isis" -> +2`, `"es" -> -1`, `"eses" -> -2`。
  - **自然音级序号（Diatonic Step，以 C0 = 0 计）**：`diatonicPitch = octave * 7 + letterIndex`。
    - 例：中央 C (`c'`) = `4 * 7 + 0 = 28`。
  - **MIDI 音高**：`midi = (octave + 1) * 12 + letterSemitone + alter`。
    - 例：中央 C (`c'`) = `(4 + 1) * 12 + 0 + 0 = 60`；`fis'` = `66`。

### `IR-04` 调号推算与小节内临时记号作用域状态机 `[STANDARD]`
- **出处**：Gould *Behind Bars* p. 78–83（现代常规记谱法）。
- **定义**：
  - **调号五度圈推算**：
    - 大调自然音基准五度数：`c=0, g=1, d=2, a=3, e=4, b=5, f=-1`。
    - 加上调性主音自带变音偏置：`fifthsMajor = baseFifths[letter] + alter * 7`（如 `fis` 为 `f(-1) + 1*7 = +6`，`des` 为 `d(2) - 1*7 = -5`）。
    - 小调修正：`fifths = mode === 'minor' ? fifthsMajor - 3 : fifthsMajor`。
    - 若计算结果超出 `[-7, +7]`（如 `\key gis \major` 得 `+8`），发出语义错误并钳位至 `[-7, +7]`。
  - 调号默认变音表 `keyMap: Record<PitchLetter, -1 | 0 | 1>`：
    - 升号顺序：`f, c, g, d, a, e, b`；
    - 降号顺序：`b, e, a, d, g, c, f`。
  - 小节状态表：`barState: Map<diatonicPitch, alter>`（**key 为绝对自然音高 `diatonicPitch`（含八度）**，因为现代记谱法中临时记号只作用于本八度且至本小节结束）。
  - **和弦内重复/冲突音高处理**：在单声部同一和弦内：
    - 若出现 `(diatonicPitch, alter)` 完全重复音，去重保留一个并发出警告（同时对 `parenthesized` 按逻辑或合并 `existing.parenthesized || p.parenthesized`）；
    - 若同一 `diatonicPitch` 出现不同 `alter`（如 `<c' cis'>4`），在 MVP 单声部阶段发出语义错误并保留首音，避免 `barState` 依赖输入顺序及同坐标重影；
    - 随后将该和弦所有合法音符统一查表决定显示记号并更新 `barState`；`PitchIR.parenthesized?: true` 原样透传至宿主音与倚音，且不改变临时记号作用域、`?` 提示记号、延音线匹配或圆滑线链接。
  - **和弦内单音延音（Per-Pitch Chord Tie，`TIE-05`）**：
    - `<...>` 内单个音高可在可选 `!`/`?` 后以任意顺序携带 `@highlight` 与局部延音 `~`（如 `<c'~ e' g'>`、`<c'~@hl e' g'>`、`<c'@hl~ e' g'>`），由解析器记录 `AstPitch.tie = true`。
    - 当和弦未附着和弦级后缀 `~`（`!stmt.tie`）而仅部分音高携带 `AstPitch.tie` 时，`analyze.ts` 以 `explicitPerPitch = true` 构建 `pendingTie`（仅纳入带 `~` 的音高）；在结算下一主音/和弦时仅对命中 `(diatonicPitch, alter)` 的音高生成 `TieLinkIR` 并标记 `tieKind`（`'sameBar' | 'crossBar'`），未命中全数标记音时发出 `IR_UNMATCHED_TIE` 告警（若同时存在和弦级 `~`，以整和弦延音优先）。
  - **进入新小节**：每次**实际提交小节边界**时清空 `barState`（临时记号失效，恢复 `keyMap`）。
  - **同谱表复调跨声部变音协调（`reconcilePolyphonyAccidentals`）**：当同一谱表复调小节内 `v1` 或 `v2` 含任意音符/和弦事件时（涵盖前置序奏音符配对向纯休止对位声部），在合并小节后按 `beatStart` 升序切片（每个切片内先按右对齐步进同步结算双方 `\grace` 倚音，再以预切片快照协调宿主音）共享维护单份谱表级 `barState` 与 `pendingCourtesyAfterTie`：跨声部后到对位音及同拍同步倚音均遵循统一变音状态（如 `fis'4 << { f'4 r2 } \\ { r1 } >>` 在 `f'4` 显式标 `♮`、`<< { \grace { fis'16 } d'4 r2. } \\ { \grace { fis'16 } e'4 r2. } >>` 两侧倚音均保留 `♯`），同拍双声部同自然音高存在异变音冲突时双方均显式标出各自记号并将该 `diatonicPitch` 置入未决冲突态以令本小节后续同音高重新标记，同时严格保留显式 `!`/`?` 与跨小节/同小节延音线抑制规则。
  - **多声部预留**：为 `IRNoteEvent` 预留 `voiceId?: string`（MVP 恒为 `"v1"`）及 `staffId?: string`（MVP 恒为 `"s1"`）。

### `IR-05` 单次提交小节边界状态机（Pending-Boundary）`[STANDARD]`
- **出处**：基础乐理与 DSL 容错准则。
- **定义**：为彻底杜绝 `c'1 |` 等满拍紧跟显式小节线被结算两次的问题，采用**挂起边界（`pendingAutoClose: boolean`）**状态机：
  - 音乐时间按生效容量 `effectiveCapacity = (m === 0 && partialCap) ? partialCap : timeSig.measureCapacity` 累计至 `barPos`（`\partial` 仅允许位于第 0 小节首个节奏事件之前且不可与 `\cadenzaOn` 混用；违反时分别报 `IR_PARTIAL_NOT_AT_START`、`IR_DUPLICATE_PARTIAL`、`IR_PARTIAL_IN_CADENZA` 或 `IR_INVALID_PARTIAL`，多谱表第 0 小节有效容量不一致报 `IR_STAFF_PARTIAL_MISMATCH`）。
  - 1. **音符/休止符事件推进时**：若上一事件已触发 `pendingAutoClose = true`，说明没有紧随显式小节线标记，**先提交一次隐式小节闭合（`barline = "|"`，清空 `barState`，置 `barPos = 0`）**，再将新事件写入新小节。
  - 2. 事件写入后，若 `barPos == measureCapacity`：置 `pendingAutoClose = true`（暂不立即闭合，等待下一个 token 决定线型）；若 `barPos > measureCapacity`（跨拍溢出）：发出 `MeasureOverflowWarning`，提交当前小节闭合（`barline = "|"`，清空 `barState`，重置 `barPos = 0`）。
  - 3. **遇到显式 `|` / `||` / `|.` 或 `\bar` 时**：
     - 若 `pendingAutoClose === true`：**消费该挂起标记**，仅用显式线型提交一次小节闭合（清空 `barState`，`barPos = 0`），绝不产生空小节；
     - 若 `pendingAutoClose === false` 且 `currentMeasure.events.length > 0`（如弱起/不完全小节 `barPos < measureCapacity`）：发出 `BarCheckWarning`（若不足拍）并按显式线型闭合一次小节；
     - 若 `currentMeasure.events.length === 0`：曲首多余 `|` 忽略并告警；若连续出现两个显式 `|` 且上一小节已关闭，则记录警告并跳过或保留空小节（MVP 默认忽略连续空 `|` 并告警，防止意外生成空小节）。
  - 4. **文件结束（EOF）或小节内变拍 `\time`**：
     - 若遇到 `\time` 处于空小节起始或 `pendingAutoClose === true`：先提交挂起小节再切换拍号；若处于非空未满小节中段：先闭合当前不完全小节（告警）再切换拍号；
     - 到达 EOF 时：若 `pendingAutoClose === true` 或当前小节非空，提交最后一个小节（默认 `barline = "|"`）。

### `IR-06` 奏法、力度、实用和弦标记与水平分析方括号 IR 语义归一与复调折叠 `[STANDARD]`
- **出处**：[spec/14-articulations-dynamics.md](file:///Users/catoarcus/Scores/spec/14-articulations-dynamics.md)（`ART-01`、`DYN-01`）、[spec/09-pedagogy-annotations.md](file:///Users/catoarcus/Scores/spec/09-pedagogy-annotations.md)（`CHORD-SYM-01`、`BRK-01`）。
- **定义**：
  - `NoteOrChordEventIR` 与 `RestEventIR` 携带经 `normalizeArticulations` 去重并按 `[staccato, tenuto, accent, marcato, fermata]` 排序的 `articulations?: readonly ArticulationIR[]`；`NoteOrChordEventIR`、`RestEventIR` 与 `SpacerEventIR` 携带经 `normalizeDynamics` 校验的 `dynamic?: DynamicIR`。
  - `AnnotationIR.chordSymbol?: LeadSheetChordIR`（由 `parseLeadSheetChordText` 解析并保留 `raw: string`），仅作用于非倚音的 `note` / `chord` 布局标注层，对音频时间轴完全零影响；出现在 `\grace` / `\acciaccatura` 内部时发出 `IR_UNSUPPORTED_GRACE_MARK` 警告并忽略。
  - `StaffIR.analysisBrackets?: readonly AnalysisBracketIR[]` 记录闭合的水平分析方括号跨度（含 `id`、`label`、`placement: 'above' | 'below'`、`voiceId`、`startMeasure`、`startEventId`、`endMeasure`、`endEventId`），按声部独立配对（支持单事件先闭后开链式衔接，且复调 `v1` / `v2` 各自保留不折叠）并对音频时间轴零影响；未配对 `\bracketEnd` 报 `IR_ORPHAN_BRACKET_END`、嵌套 `\bracket` 报 `IR_NESTED_BRACKET`、声部末未闭合报 `IR_UNCLOSED_BRACKET`、置于 `\grace`/`\acciaccatura` 内报 `IR_UNSUPPORTED_GRACE_MARK` 告警并忽略。
  - 同一事件上出现种类或显式方向冲突的奏法/力度分别触发警告 `IR_CONFLICTING_ARTICULATION` / `IR_CONFLICTING_DYNAMIC`；倚音内部奏法/力度触发 `IR_UNSUPPORTED_GRACE_MARK` 并忽略。
  - 复调 `<< v1 \\ v2 >>` 合并时：
    - 同一谱表、同一拍位若跨 `v1`/`v2` 同时存在力度记号，统一折叠至 `v1`（若种类或显式方向冲突发出警告 `IR_CONFLICTING_DYNAMIC`，若 `v1` 为 `'auto'` 则采用 `v2` 的显式方向）。
    - 同一谱表、同一有理拍位至多保留 1 个 `chordSymbol`：若 `v1` 与 `v2` 均携带且 `raw` 相同则合并保留至 `v1`；若 `raw` 不同则发出警告 `IR_CONFLICTING_CHORD_SYMBOL` 并保留 `v1`；若仅 `v2` 携带则归入谱表上方单行和弦层渲染。
- **可测不变量（Invariants）**：
  - 同一谱表同一有理拍位至多保留一个 `DynamicIR` 与至多一个 `LeadSheetChordIR`；`SpacerEventIR` 恒不含 `articulations` 或 `chordSymbol` 字段；`StaffIR.analysisBrackets` 中任意方括号均存在有效闭合并与所属 `voiceId` 一一对应。

### 黄金测试乐句（Golden Test Snippets）
```lilypond
% 1. 持久时值与跨八度临时记号作用域
\clef treble \key g \major \time 4/4
fis'4 f'4 fis''4 f''4 | f'4 g'8 a' b' c'' d''4 |

% 2. 和弦、附点、休止符与手动符杠
\clef bass \time 3/4
<c e g>4. <d f a>8[ <e g b>8 <f a c'>8] | r2. ||
```
