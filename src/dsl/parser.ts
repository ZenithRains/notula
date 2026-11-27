import type {
  ArpeggioAst,
  ArpeggioKind,
  ArticulationAst,
  ArticulationKind,
  AstDocument,
  AstDuration,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  BreathMarkAst,
  BreathMarkKind,
  ClefName,
  Diagnostic,
  DynamicAst,
  DynamicKind,
  FingeringAst,
  FingeringDigit,
  HairpinKind,
  HairpinMarkAst,
  MarkPlacement,
  OrnamentAst,
  OrnamentKind,
  OttavaShift,
  PedalKind,
  PedalMarkAst,
  Span,
  TremoloAst,
  TremoloDiv,
} from './ast.js';
import { MAX_INPUT_LENGTH, tokenize, type Token } from './lexer.js';

export { MAX_INPUT_LENGTH };
export const MAX_NESTING_DEPTH = 32;
export const MAX_TIME_NUMERATOR = 64;
export const MAX_OCTAVE_MARKS = 6;

const VALID_BASE_DENS = new Set([1, 2, 4, 8, 16, 32]);
const VALID_TIME_DENS = new Set([1, 2, 4, 8, 16, 32, 64]);
const VALID_CLEFS = new Set<ClefName>(['treble', 'bass', 'alto', 'tenor']);
const VALID_BARLINES = new Set<BarlineKind>(['|', '||', '|.', '|:', ':|', ':|:']);
const STEADY_DYNAMICS = new Set<DynamicKind>(['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff']);
const ALL_DYNAMICS = new Set<DynamicKind>([...STEADY_DYNAMICS, 'sfz', 'fp']);
const ALL_ORNAMENTS = new Set<OrnamentKind>(['trill', 'prall', 'mordent', 'turn']);
const PEDAL_MAP: Readonly<Record<string, PedalKind>> = { sustainOn: 'on', sustainOff: 'off' };
const ARPEGGIO_MAP: Readonly<Record<string, ArpeggioKind>> = { arpeggio: 'normal', arpeggioUp: 'up', arpeggioDown: 'down' };
const BREATH_MAP: Readonly<Record<string, BreathMarkKind>> = { breathe: 'comma', caesura: 'caesura' };
const VALID_TREMOLO_DIVS = new Set<TremoloDiv>([8, 16, 32]);

function mergeSpan(a: Span, b: Span): Span {
  return { start: a.start, end: b.end };
}

export function parse(source: string): AstDocument {
  const { tokens, diagnostics: lexDiags } = tokenize(source);
  const diagnostics: Diagnostic[] = [...lexDiags];
  const diag = (severity: 'error' | 'warning', code: string, message: string, span: Span): void => {
    diagnostics.push({ severity, code, message, span });
  };
  const err = (c: string, m: string, s: Span): void => diag('error', c, m, s);
  const warn = (c: string, m: string, s: Span): void => diag('warning', c, m, s);

  let idx = 0;
  let nestingDepth = 0;
  const peek = (): Token => tokens[idx] ?? tokens[tokens.length - 1]!;
  const next = (): Token => {
    const t = peek();
    if (t.type !== 'eof') idx += 1;
    return t;
  };

  const skipBalanced = (openType: Token['type'], closeType: Token['type'], openSpan: Span): Span => {
    let balance = 1;
    let endSpan = openSpan;
    while (peek().type !== 'eof' && balance > 0) {
      const t = next();
      endSpan = t.span;
      if (t.type === openType) balance += 1;
      else if (t.type === closeType) balance -= 1;
    }
    return endSpan;
  };
  const skipBalancedBraces = (openSpan: Span): Span => skipBalanced('lbrace', 'rbrace', openSpan);
  const skipBalancedPolyphony = (openSpan: Span): Span => skipBalanced('ldangle', 'rdangle', openSpan);
  const preview = (raw: string): string => (raw.length > 24 ? `${raw.slice(0, 24)}...` : raw);

  const parseRoleOrColor = (ctxSpan: Span): { value: string; span: Span } | null => {
    const t = peek();
    if (t.type === 'ident' || t.type === 'string') {
      next();
      return { value: t.value, span: t.span };
    }
    if (t.type === 'pitch' && !t.hasOctaveMarks) {
      next();
      return { value: t.raw, span: t.span };
    }
    if (t.type === 'rest') {
      next();
      return { value: 'r', span: t.span };
    }
    if (t.type === 'spacer') {
      next();
      return { value: 's', span: t.span };
    }
    err('PARSE_EXPECTED_HIGHLIGHT_ROLE', 'Expected highlight role/color', ctxSpan);
    return null;
  };

  const parsePitchFromToken = (
    pt: Extract<Token, { type: 'pitch' }>,
    allowForced = true,
    allowPitchHighlight = false
  ): AstPitch => {
    let forcedAccidental: '!' | '?' | undefined;
    let highlight: string | undefined;
    let endSpan = pt.span;

    if (allowForced && (peek().type === 'bang' || peek().type === 'question')) {
      const fTok = next();
      forcedAccidental = fTok.type === 'bang' ? '!' : '?';
      endSpan = fTok.span;

      while (peek().type === 'bang' || peek().type === 'question') {
        const extra = next();
        err('PARSE_MULTIPLE_FORCED_ACCIDENTAL', 'Single "!"/"?" per pitch', extra.span);
      }
    }

    if (allowPitchHighlight && peek().type === 'at') {
      const atTok = next();
      const role = parseRoleOrColor(atTok.span);
      if (role) {
        highlight = role.value;
        endSpan = role.span;
      }
    }

    let octave = pt.octave;
    const octaveDelta = octave - 3;
    if (octaveDelta > MAX_OCTAVE_MARKS || octaveDelta < -MAX_OCTAVE_MARKS) {
      octave = 3 + Math.sign(octaveDelta) * MAX_OCTAVE_MARKS;
      warn('PARSE_EXTREME_OCTAVE', `Octave shift (${octaveDelta > 0 ? '+' : ''}${octaveDelta}) clamped`, pt.span);
    }

    return {
      letter: pt.letter,
      alter: pt.alter,
      octave,
      forcedAccidental,
      highlight,
      span: mergeSpan(pt.span, endSpan),
    };
  };

  const parseOptionalDuration = (): AstDuration | null => {
    const t = peek();
    if (t.type !== 'int') {
      if (t.type === 'dots') {
        const dt = next();
        err('PARSE_STRAY_DOTS', 'Dots must follow duration', dt.span);
      }
      return null;
    }

    const intTok = next() as Extract<Token, { type: 'int' }>;
    let baseDen: BaseDurationDen = 4;
    if (!VALID_BASE_DENS.has(intTok.value)) {
      err('PARSE_INVALID_DURATION', `Unsupported duration "${intTok.raw}"`, intTok.span);
    } else {
      baseDen = intTok.value as BaseDurationDen;
    }

    let dots: 0 | 1 | 2 = 0;
    let endSpan = intTok.span;
    const maybeDots = peek();
    if (maybeDots.type === 'dots') {
      const dotsTok = next() as Extract<Token, { type: 'dots' }>;
      endSpan = dotsTok.span;
      if (dotsTok.count > 2) {
        err('PARSE_TOO_MANY_DOTS', `Max 2 dots (got ${dotsTok.count})`, dotsTok.span);
        dots = 2;
      } else {
        dots = dotsTok.count as 1 | 2;
      }
    }

    return {
      baseDen,
      dots,
      span: mergeSpan(intTok.span, endSpan),
    };
  };

  const parsePostfixes = (
    hostKind: 'note' | 'chord' | 'rest' | 'spacer'
  ): {
    tie: boolean;
    slurStart: boolean;
    slurEnd: boolean;
    highlight?: string;
    aboveLabels: string[];
    belowLabels: string[];
    fingerings: FingeringAst[];
    articulations: ArticulationAst[];
    ornaments: OrnamentAst[];
    dynamics: DynamicAst[];
    hairpins: HairpinMarkAst[];
    pedals: PedalMarkAst[];
    arpeggios: ArpeggioAst[];
    breathMarks: BreathMarkAst[];
    tremolos: TremoloAst[];
    extraBeams: AstStatement[];
    endSpan: Span | null;
  } => {
    let tie = false;
    let slurStart = false;
    let slurEnd = false;
    let highlight: string | undefined;
    const aboveLabels: string[] = [];
    const belowLabels: string[] = [];
    const fingerings: FingeringAst[] = [];
    const articulations: ArticulationAst[] = [];
    const ornaments: OrnamentAst[] = [];
    const dynamics: DynamicAst[] = [];
    const hairpins: HairpinMarkAst[] = [];
    const pedals: PedalMarkAst[] = [];
    const arpeggios: ArpeggioAst[] = [];
    const breathMarks: BreathMarkAst[] = [];
    const tremolos: TremoloAst[] = [];
    const extraBeams: AstStatement[] = [];
    let endSpan: Span | null = null;

    const pushHostError = (message: string, span: Span): void => {
      if (hostKind === 'spacer') {
        err('PARSE_SPACER_POSTFIX', message, span);
      } else if (hostKind === 'rest') {
        err('PARSE_REST_POSTFIX', message, span);
      }
    };

    const pushArticulation = (kind: ArticulationKind, placement: MarkPlacement, span: Span): void => {
      if (hostKind === 'spacer' || (hostKind === 'rest' && kind !== 'fermata')) {
        pushHostError(`"${kind}" invalid on ${hostKind}`, span);
        return;
      }
      articulations.push({ kind, placement, span });
    };

    const pushOrnament = (kind: OrnamentKind, placement: MarkPlacement, span: Span): void => {
      if (hostKind === 'rest' || hostKind === 'spacer') {
        pushHostError(`Ornament "${kind}" invalid on ${hostKind}`, span);
        return;
      }
      ornaments.push({ kind, placement, span });
    };

    const pushDynamic = (kind: DynamicKind, placement: MarkPlacement, span: Span): void => {
      if ((hostKind === 'rest' || hostKind === 'spacer') && !STEADY_DYNAMICS.has(kind)) {
        pushHostError(`Dynamic "\\${kind}" invalid on ${hostKind}`, span);
        return;
      }
      dynamics.push({ kind, placement, span });
    };

    const pushArpeggio = (kind: ArpeggioKind, span: Span): boolean => {
      if (hostKind === 'rest' || hostKind === 'spacer') {
        pushHostError(`Arpeggio invalid on ${hostKind}`, span);
        return false;
      }
      arpeggios.push({ kind, span });
      return true;
    };

    const pushBreath = (kind: BreathMarkKind, span: Span): boolean => {
      if (hostKind === 'spacer') {
        warn('PARSE_INVALID_BREATH_PLACEMENT', 'Breath mark invalid on spacer', span);
        return false;
      }
      breathMarks.push({ kind, span });
      return true;
    };

    const parseTremoloPostfix = (cmdSpan: Span, placementOpSpan?: Span): void => {
      const arg = peek();
      if (arg.type === 'int') {
        const intTok = next() as Extract<Token, { type: 'int' }>;
        endSpan = intTok.span;
        const sp = mergeSpan(placementOpSpan ?? cmdSpan, intTok.span);
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Tremolo invalid on ${hostKind}`, sp);
          return;
        }
        if (!VALID_TREMOLO_DIVS.has(intTok.value as TremoloDiv)) {
          err('PARSE_INVALID_TREMOLO', `Invalid tremolo "${intTok.raw}"`, sp);
          return;
        }
        if (placementOpSpan) {
          warn('PARSE_INVALID_TREMOLO_PLACEMENT', 'Placement ignored on tremolo', sp);
        }
        tremolos.push({ kind: intTok.value as TremoloDiv, span: sp });
        return;
      }
      const sp = placementOpSpan ? mergeSpan(placementOpSpan, cmdSpan) : cmdSpan;
      if (hostKind === 'rest' || hostKind === 'spacer') {
        pushHostError(`Tremolo invalid on ${hostKind}`, sp);
      } else {
        err('PARSE_INVALID_TREMOLO', 'Expected 8, 16, or 32 after \\tremolo', sp);
      }
    };

    const parseArticPostfix = (opSpan: Span, placement: MarkPlacement): boolean => {
      const arg = peek();
      if (arg.type === 'dots') {
        const dotsTok = next() as Extract<Token, { type: 'dots' }>;
        endSpan = dotsTok.span;
        const sp = mergeSpan(opSpan, dotsTok.span);
        if (dotsTok.count === 1) pushArticulation('staccato', placement, sp);
        else err('PARSE_INVALID_ARTICULATION', `Invalid staccato "${'.'.repeat(dotsTok.count)}"`, sp);
        return true;
      }
      const mapKind: ArticulationKind | undefined =
        arg.type === 'rangle' ? 'accent' : arg.type === 'minus' ? 'tenuto' : arg.type === 'caret' ? 'marcato' : undefined;
      if (!mapKind) return false;
      const tok = next();
      endSpan = tok.span;
      pushArticulation(mapKind, placement, mergeSpan(opSpan, tok.span));
      return true;
    };

    const TOKEN_HOST_LABELS: Record<string, string> = {
      tilde: '~',
      lparen: '(',
      rparen: ')',
      lbracket: '[',
      rbracket: ']',
    };

    while (true) {
      const t = peek();
      if (t.type === 'tilde' || t.type === 'lparen' || t.type === 'rparen' || t.type === 'lbracket' || t.type === 'rbracket') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`"${TOKEN_HOST_LABELS[t.type]}" invalid on ${hostKind}`, tok.span);
        } else if (t.type === 'tilde') tie = true;
        else if (t.type === 'lparen') slurStart = true;
        else if (t.type === 'rparen') slurEnd = true;
        else extraBeams.push({ kind: t.type === 'lbracket' ? 'beamOpen' : 'beamClose', span: tok.span });
        continue;
      }
      if (t.type === 'at') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`"@tag" invalid on ${hostKind}`, tok.span);
          if (peek().type === 'ident' || peek().type === 'string') next();
        } else {
          const role = parseRoleOrColor(tok.span);
          if (role) {
            if (highlight !== undefined) warn('PARSE_DUPLICATE_HIGHLIGHT', 'Duplicate @highlight', role.span);
            highlight = role.value;
            endSpan = role.span;
          }
        }
        continue;
      }
      if (t.type === 'caret' || t.type === 'underscore') {
        const opTok = next();
        const placement: 'above' | 'below' = opTok.type === 'caret' ? 'above' : 'below';
        const arg = peek();
        if (arg.type === 'string') {
          const strTok = next() as Extract<Token, { type: 'string' }>;
          endSpan = strTok.span;
          if (hostKind === 'spacer') pushHostError('Label invalid on spacer', strTok.span);
          else if (placement === 'above') aboveLabels.push(strTok.value);
          else belowLabels.push(strTok.value);
        } else if (arg.type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          endSpan = intTok.span;
          if (hostKind === 'rest' || hostKind === 'spacer') pushHostError(`Fingering invalid on ${hostKind}`, intTok.span);
          else if (intTok.value < 0 || intTok.value > 5) err('PARSE_INVALID_FINGERING', `Invalid fingering "${intTok.raw}"`, intTok.span);
          else fingerings.push({ digit: intTok.value as FingeringDigit, placement, span: mergeSpan(opTok.span, intTok.span) });
        } else if (parseArticPostfix(opTok.span, placement)) {
          // handled above
        } else if (
          arg.type === 'command' &&
          (arg.name === 'fermata' || arg.name === 'tremolo' || ALL_DYNAMICS.has(arg.name as DynamicKind) || ALL_ORNAMENTS.has(arg.name as OrnamentKind) || arg.name in PEDAL_MAP || arg.name in ARPEGGIO_MAP || arg.name in BREATH_MAP)
        ) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          const sp = mergeSpan(opTok.span, cmdTok.span);
          if (cmdTok.name === 'fermata') pushArticulation('fermata', placement, sp);
          else if (cmdTok.name === 'tremolo') parseTremoloPostfix(cmdTok.span, opTok.span);
          else if (ALL_ORNAMENTS.has(cmdTok.name as OrnamentKind)) pushOrnament(cmdTok.name as OrnamentKind, placement, sp);
          else if (cmdTok.name in PEDAL_MAP) {
            warn('PARSE_INVALID_PEDAL_PLACEMENT', 'Placement ignored on sustain pedal', sp);
            pedals.push({ kind: PEDAL_MAP[cmdTok.name]!, span: sp });
          } else if (cmdTok.name in ARPEGGIO_MAP) {
            if (pushArpeggio(ARPEGGIO_MAP[cmdTok.name]!, sp)) {
              warn('PARSE_INVALID_ARPEGGIO_PLACEMENT', 'Placement ignored on arpeggio', sp);
            }
          } else if (cmdTok.name in BREATH_MAP) {
            if (pushBreath(BREATH_MAP[cmdTok.name]!, sp)) {
              warn('PARSE_INVALID_BREATH_PLACEMENT', 'Placement ignored on breath mark', sp);
            }
          } else pushDynamic(cmdTok.name as DynamicKind, placement, sp);
        } else if (arg.type === 'hairpin') {
          const hpTok = next() as Extract<Token, { type: 'hairpin' }>;
          const combinedSpan = mergeSpan(opTok.span, hpTok.span);
          endSpan = hpTok.span;
          if (hpTok.value === 'stop') {
            warn('PARSE_INVALID_HAIRPIN_PLACEMENT', 'Placement ignored on "\\!"', combinedSpan);
            hairpins.push({ kind: 'stop', placement: 'auto', span: combinedSpan });
          } else {
            hairpins.push({ kind: hpTok.value, placement, span: combinedSpan });
          }
        } else {
          err('PARSE_EXPECTED_ANNOTATION', `Expected annotation after "${placement === 'above' ? '^' : '_'}"`, opTok.span);
        }
        continue;
      }
      if (t.type === 'minus') {
        const opTok = next();
        const arg = peek();
        if (parseArticPostfix(opTok.span, 'auto')) {
          // handled above
        } else if (arg.type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          endSpan = intTok.span;
          if (hostKind === 'rest' || hostKind === 'spacer') pushHostError(`Fingering invalid on ${hostKind}`, intTok.span);
          else if (intTok.value < 0 || intTok.value > 5) err('PARSE_INVALID_FINGERING', `Invalid fingering "-${intTok.raw}"`, intTok.span);
          else fingerings.push({ digit: intTok.value as FingeringDigit, placement: 'above', span: mergeSpan(opTok.span, intTok.span) });
        } else if (arg.type === 'command' && arg.name in BREATH_MAP) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          const sp = mergeSpan(opTok.span, cmdTok.span);
          if (pushBreath(BREATH_MAP[cmdTok.name]!, sp)) {
            warn('PARSE_INVALID_BREATH_PLACEMENT', 'Placement ignored on breath mark', sp);
          }
        } else if (arg.type === 'command' && arg.name === 'tremolo') {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          parseTremoloPostfix(cmdTok.span, opTok.span);
        } else {
          err('PARSE_INVALID_POSTFIX', 'Expected articulation or fingering after "-"', opTok.span);
        }
        continue;
      }
      if (t.type === 'hairpin') {
        const hpTok = next() as Extract<Token, { type: 'hairpin' }>;
        endSpan = hpTok.span;
        hairpins.push({ kind: hpTok.value as HairpinKind, placement: 'auto', span: hpTok.span });
        continue;
      }
      if (t.type === 'command') {
        if (t.name === 'fermata') {
          const cmdTok = next();
          endSpan = cmdTok.span;
          pushArticulation('fermata', 'auto', cmdTok.span);
          continue;
        }
        if (ALL_ORNAMENTS.has(t.name as OrnamentKind)) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          pushOrnament(cmdTok.name as OrnamentKind, 'auto', cmdTok.span);
          continue;
        }
        if (ALL_DYNAMICS.has(t.name as DynamicKind)) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          pushDynamic(cmdTok.name as DynamicKind, 'auto', cmdTok.span);
          continue;
        }
        if (t.name in PEDAL_MAP) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          pedals.push({ kind: PEDAL_MAP[t.name]!, span: cmdTok.span });
          continue;
        }
        if (t.name in ARPEGGIO_MAP) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          pushArpeggio(ARPEGGIO_MAP[t.name]!, cmdTok.span);
          continue;
        }
        if (t.name in BREATH_MAP) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          pushBreath(BREATH_MAP[t.name]!, cmdTok.span);
          continue;
        }
        if (t.name === 'tremolo') {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          parseTremoloPostfix(cmdTok.span);
          continue;
        }
      }
      break;
    }

    return {
      tie,
      slurStart,
      slurEnd,
      highlight,
      aboveLabels,
      belowLabels,
      fingerings,
      articulations,
      ornaments,
      dynamics,
      hairpins,
      pedals,
      arpeggios,
      breathMarks,
      tremolos,
      extraBeams,
      endSpan,
    };
  };

  const parseBlock = (
    openContextSpan: Span
  ): { body: AstStatement[]; endSpan: Span; depthExceeded?: boolean } => {
    const openBrace = peek();
    if (openBrace.type !== 'lbrace') {
      err('PARSE_EXPECTED_LBRACE', 'Expected "{" to open block', openContextSpan);
      return { body: [], endSpan: openContextSpan };
    }
    next();
    nestingDepth += 1;
    try {
      if (nestingDepth > MAX_NESTING_DEPTH) {
        err('PARSE_MAX_NESTING_DEPTH', `Block nesting depth exceeds maximum (${MAX_NESTING_DEPTH})`, openBrace.span);
        const endSpan = skipBalancedBraces(openBrace.span);
        return { body: [], endSpan, depthExceeded: true };
      }
      const body = parseStatementList(true, false);
      const closeBrace = peek();
      if (closeBrace.type === 'rbrace') {
        const rb = next();
        return { body, endSpan: rb.span };
      }
      err('PARSE_UNCLOSED_BLOCK', 'Unclosed block "{" missing "}"', openBrace.span);
      return { body, endSpan: closeBrace.span };
    } finally {
      nestingDepth -= 1;
    }
  };

  const parseCommand = (out: AstStatement[]): void => {
    const cmd = next() as Extract<Token, { type: 'command' }>;
    switch (cmd.name) {
      case 'clef': {
        const arg = peek();
        if (arg.type === 'ident' || arg.type === 'string') {
          const val = (next() as Extract<Token, { type: 'ident' | 'string' }>).value;
          if (VALID_CLEFS.has(val as ClefName)) {
            out.push({
              kind: 'clef',
              clef: val as ClefName,
              span: mergeSpan(cmd.span, arg.span),
            });
          } else {
            err('PARSE_UNKNOWN_CLEF', `Unknown clef "${val}"`, arg.span);
          }
        } else {
          err('PARSE_EXPECTED_CLEF', 'Expected clef after \\clef', cmd.span);
        }
        break;
      }

      case 'key': {
        const pitchTok = peek();
        if (pitchTok.type !== 'pitch') {
          err('PARSE_EXPECTED_KEY_TONIC', 'Expected tonic after \\key', cmd.span);
          break;
        }
        next();
        if (pitchTok.hasOctaveMarks) {
          warn('PARSE_KEY_OCTAVE_IGNORED', 'Key octave marks ignored', pitchTok.span);
        }

        const modeTok = peek();
        if (modeTok.type === 'command' && (modeTok.name === 'major' || modeTok.name === 'minor')) {
          next();
          out.push({
            kind: 'key',
            tonicLetter: pitchTok.letter,
            tonicAlter: pitchTok.alter,
            mode: modeTok.name,
            span: mergeSpan(cmd.span, modeTok.span),
          });
        } else {
          err('PARSE_EXPECTED_KEY_MODE', 'Expected \\major or \\minor', modeTok.span);
        }
        break;
      }

      case 'time': {
        const firstTok = peek();
        if (firstTok.type === 'ident' && firstTok.value === 'C') {
          const cTok = next() as Extract<Token, { type: 'ident' }>;
          const maybeBar = peek();
          if (
            maybeBar.type === 'barline' &&
            maybeBar.value === '|' &&
            maybeBar.span.start.offset === cTok.span.end.offset
          ) {
            const barTok = next() as Extract<Token, { type: 'barline' }>;
            out.push({
              kind: 'time',
              numerator: 2,
              denominator: 2,
              symbol: 'cut',
              span: mergeSpan(cmd.span, barTok.span),
            });
          } else {
            out.push({
              kind: 'time',
              numerator: 4,
              denominator: 4,
              symbol: 'common',
              span: mergeSpan(cmd.span, cTok.span),
            });
          }
          break;
        }

        const numTok = firstTok;
        if (numTok.type !== 'int') {
          err('PARSE_EXPECTED_TIME_NUM', 'Expected numerator after \\time', numTok.span);
          break;
        }
        next();

        const numValid =
          Number.isSafeInteger(numTok.value) &&
          numTok.value >= 1 &&
          numTok.value <= MAX_TIME_NUMERATOR;
        if (!numValid) {
          err('PARSE_INVALID_TIME_NUM', `Invalid \\time numerator (${preview(numTok.raw)})`, numTok.span);
        }

        const slashTok = peek();
        if (slashTok.type !== 'slash') {
          if (numValid) err('PARSE_EXPECTED_TIME_SLASH', 'Expected "/" in \\time', slashTok.span);
          break;
        }
        next();

        const denTok = peek();
        if (denTok.type !== 'int' || !VALID_TIME_DENS.has(denTok.value)) {
          err('PARSE_INVALID_TIME_DEN', 'Time denominator must be power of 2 (1, 2, 4, 8, 16, 32, 64)', denTok.span);
          if (denTok.type === 'int') next();
          break;
        }
        next();

        if (!numValid) break;

        out.push({
          kind: 'time',
          numerator: numTok.value,
          denominator: denTok.value,
          symbol: 'numeric',
          span: mergeSpan(cmd.span, denTok.span),
        });
        break;
      }

      case 'partial': {
        const durTok = peek();
        if (durTok.type !== 'int') {
          if (durTok.type === 'dots') next();
          err('PARSE_INVALID_PARTIAL_DURATION', 'Expected duration after \\partial', durTok.type === 'eof' ? cmd.span : durTok.span);
          break;
        }
        const intTok = next() as Extract<Token, { type: 'int' }>;
        let dots: 0 | 1 | 2 = 0;
        let endSpan = intTok.span;
        let dotsInvalid = false;
        if (peek().type === 'dots') {
          const dotsTok = next() as Extract<Token, { type: 'dots' }>;
          endSpan = dotsTok.span;
          if (dotsTok.count > 2) dotsInvalid = true;
          else dots = dotsTok.count as 1 | 2;
        }
        if (!VALID_BASE_DENS.has(intTok.value) || dotsInvalid) {
          err('PARSE_INVALID_PARTIAL_DURATION', `Invalid \\partial duration "${intTok.raw}"`, mergeSpan(intTok.span, endSpan));
          break;
        }
        out.push({
          kind: 'partial',
          duration: { baseDen: intTok.value as BaseDurationDen, dots, span: mergeSpan(intTok.span, endSpan) },
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }

      case 'bar': {
        const arg = peek();
        if (arg.type !== 'string') {
          err('PARSE_EXPECTED_BAR_STRING', 'Expected barline string after \\bar', cmd.span);
          break;
        }
        next();
        if (!VALID_BARLINES.has(arg.value as BarlineKind)) {
          err('PARSE_UNSUPPORTED_BARLINE', `Unsupported barline "${arg.value}"`, arg.span);
          break;
        }
        out.push({ kind: 'bar', barline: arg.value as BarlineKind, explicit: true, span: mergeSpan(cmd.span, arg.span) });
        break;
      }

      case 'tuplet': {
        const numTok = peek();
        if (numTok.type !== 'int') {
          err('PARSE_INVALID_TUPLET_RATIO', 'Expected N/M after \\tuplet', cmd.span);
          break;
        }
        next();
        const slashTok = peek();
        if (slashTok.type !== 'slash') {
          err('PARSE_INVALID_TUPLET_RATIO', 'Expected "/" in \\tuplet', slashTok.span);
          break;
        }
        next();
        const denTok = peek();
        if (denTok.type !== 'int') {
          err('PARSE_INVALID_TUPLET_RATIO', 'Expected M in \\tuplet', denTok.span);
          break;
        }
        next();

        const { body, endSpan } = parseBlock(cmd.span);
        if (
          !Number.isSafeInteger(numTok.value) ||
          !Number.isSafeInteger(denTok.value) ||
          numTok.value < 2 ||
          denTok.value < 1 ||
          numTok.value > 1024 ||
          denTok.value > 1024
        ) {
          err('PARSE_INVALID_TUPLET_RATIO', `Invalid tuplet ratio ${preview(numTok.raw)}/${preview(denTok.raw)}`, mergeSpan(numTok.span, denTok.span));
        } else {
          out.push({
            kind: 'tuplet',
            num: numTok.value,
            den: denTok.value,
            body,
            span: mergeSpan(cmd.span, endSpan),
          });
        }
        break;
      }

      case 'relative': {
        let refPitch: AstPitch | null = null;
        if (peek().type === 'pitch') {
          const pt = next() as Extract<Token, { type: 'pitch' }>;
          refPitch = parsePitchFromToken(pt, false, false);
        }
        const { body, endSpan } = parseBlock(cmd.span);
        out.push({
          kind: 'relative',
          refPitch,
          body,
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }

      case 'grace':
      case 'acciaccatura': {
        const { body, endSpan } = parseBlock(cmd.span);
        out.push({
          kind: 'grace',
          acciaccatura: cmd.name === 'acciaccatura',
          body,
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }

      case 'cadenzaOn': {
        out.push({ kind: 'cadenza', on: true, span: cmd.span });
        break;
      }

      case 'cadenzaOff': {
        out.push({ kind: 'cadenza', on: false, span: cmd.span });
        break;
      }

      case 'hl': {
        const role = parseRoleOrColor(cmd.span);
        const { body, endSpan } = parseBlock(cmd.span);
        if (role) {
          out.push({
            kind: 'highlight',
            colorOrRole: role.value,
            body,
            span: mergeSpan(cmd.span, endSpan),
          });
        } else {
          out.push(...body);
        }
        break;
      }

      case 'break': {
        out.push({ kind: 'break', span: cmd.span });
        break;
      }

      case 'volta': {
        let endSpan = cmd.span;
        let ending: 0 | 1 | 2 | null = null;
        if (peek().type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          endSpan = intTok.span;
          if (peek().type === 'dots' && peek().span.start.offset === intTok.span.end.offset) {
            endSpan = next().span;
            while (peek().type === 'int' && peek().span.start.offset === endSpan.end.offset) {
              endSpan = next().span;
            }
            err('PARSE_INVALID_VOLTA', '\\volta requires integer 0, 1, or 2', mergeSpan(intTok.span, endSpan));
          } else if (intTok.value === 0 || intTok.value === 1 || intTok.value === 2) {
            ending = intTok.value;
          } else {
            err('PARSE_INVALID_VOLTA', `\\volta expects 0, 1, or 2; got ${intTok.value}`, intTok.span);
          }
        } else {
          err('PARSE_INVALID_VOLTA', '\\volta requires 0, 1, or 2', cmd.span);
        }
        if (ending !== null) {
          out.push({ kind: 'volta', ending, span: mergeSpan(cmd.span, endSpan) });
        }
        break;
      }

      case 'ottava': {
        let endSpan = cmd.span;
        let shift: OttavaShift | null = null;
        if (peek().type === 'minus') {
          const minusTok = next();
          endSpan = minusTok.span;
          if (peek().type === 'int') {
            const intTok = next() as Extract<Token, { type: 'int' }>;
            endSpan = intTok.span;
            if (peek().type === 'dots' && peek().span.start.offset === intTok.span.end.offset) {
              endSpan = next().span;
              while (peek().type === 'int' && peek().span.start.offset === endSpan.end.offset) {
                endSpan = next().span;
              }
              err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', mergeSpan(cmd.span, endSpan));
            } else if (intTok.value === 1) {
              shift = -1;
            } else {
              err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', mergeSpan(cmd.span, endSpan));
            }
          } else {
            err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', mergeSpan(cmd.span, endSpan));
          }
        } else if (peek().type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          endSpan = intTok.span;
          if (peek().type === 'dots' && peek().span.start.offset === intTok.span.end.offset) {
            endSpan = next().span;
            while (peek().type === 'int' && peek().span.start.offset === endSpan.end.offset) {
              endSpan = next().span;
            }
            err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', mergeSpan(cmd.span, endSpan));
          } else if (intTok.value === 0 || intTok.value === 1) {
            shift = intTok.value;
          } else {
            err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', mergeSpan(cmd.span, endSpan));
          }
        } else {
          err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', cmd.span);
        }
        if (shift !== null) {
          out.push({ kind: 'ottava', shift, span: mergeSpan(cmd.span, endSpan) });
        }
        break;
      }

        case 'measureRest': {
        let durErrEnd: Span | undefined;
        while (peek().type === 'int' || peek().type === 'dots') {
          const badTok = next();
          if (!durErrEnd) {
            err('PARSE_INVALID_MEASUREREST', '\\measureRest takes no duration', badTok.span);
          }
          durErrEnd = badTok.span;
        }
        const post = parsePostfixes('rest');
        const endSpan = post.endSpan ?? durErrEnd ?? cmd.span;
        out.push({
          kind: 'measureRest',
          ...pickRestMarks(post),
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }

      case 'tempo': {
        let endSpan = cmd.span;
        let text: string | undefined;
        let hasTextTok = false;
        let emptyText = false;
        let unclosedStr = false;
        if (peek().type === 'string') {
          const strTok = next() as Extract<Token, { type: 'string' }>;
          endSpan = strTok.span;
          hasTextTok = true;
          if (strTok.unclosed) {
            unclosedStr = true;
          } else {
            const trimmed = strTok.value.trim();
            if (trimmed.length === 0) {
              emptyText = true;
            } else {
              text = trimmed;
            }
          }
        }

        const isTempoRecoveryStop = (t: Token['type']): boolean =>
          t === 'eof' ||
          t === 'pitch' ||
          t === 'rest' ||
          t === 'spacer' ||
          t === 'command' ||
          t === 'barline' ||
          t === 'lbrace' ||
          t === 'rbrace' ||
          t === 'ldangle' ||
          t === 'rdangle' ||
          t === 'langle' ||
          t === 'lbracket' ||
          t === 'rbracket' ||
          t === 'doubleBackslash' ||
          t === 'hairpin';
        const recoverMalformedTempo = (errSpan: Span, msg: string): void => {
          err('PARSE_INVALID_TEMPO', msg, errSpan);
          while (!isTempoRecoveryStop(peek().type)) {
            next();
          }
        };

        if (unclosedStr || emptyText) {
          recoverMalformedTempo(
            endSpan,
            unclosedStr ? 'Unclosed \\tempo string' : 'Empty \\tempo string'
          );
          break;
        }

        const wantMetronome = !hasTextTok || !isTempoRecoveryStop(peek().type);
        let beatUnit: BaseDurationDen | undefined;
        let beatDots: 0 | 1 | undefined;
        let bpm: number | undefined;

        if (wantMetronome) {
          const unitTok = peek();
          if (unitTok.type !== 'int' || !VALID_BASE_DENS.has(unitTok.value)) {
            recoverMalformedTempo(
              unitTok.type === 'eof' ? cmd.span : unitTok.span,
              'Expected beat unit & BPM in \\tempo'
            );
            break;
          }
          next();
          endSpan = unitTok.span;
          beatUnit = unitTok.value as BaseDurationDen;
          beatDots = 0;

          if (peek().type === 'dots') {
            const dotsTok = next() as Extract<Token, { type: 'dots' }>;
            endSpan = dotsTok.span;
            if (dotsTok.count !== 1) {
              recoverMalformedTempo(
                dotsTok.span,
                '\\tempo beat supports <= 1 dot'
              );
              break;
            }
            beatDots = 1;
          }

          const eqTok = peek();
          if (eqTok.type !== 'equals') {
            recoverMalformedTempo(
              eqTok.type === 'eof' ? endSpan : eqTok.span,
              'Expected "=" in \\tempo'
            );
            break;
          }
          next();
          endSpan = eqTok.span;

          const bpmTok = peek();
          if (bpmTok.type !== 'int' || bpmTok.value < 1 || bpmTok.value > 999) {
            recoverMalformedTempo(
              bpmTok.type === 'eof' ? eqTok.span : bpmTok.span,
              'Expected BPM 1..999 in \\tempo'
            );
            break;
          }
          next();
          endSpan = bpmTok.span;
          bpm = bpmTok.value;

          if (!isTempoRecoveryStop(peek().type)) {
            recoverMalformedTempo(peek().span, 'Unexpected trailing token after BPM in \\tempo');
            break;
          }
        }

        const nextOff = peek().type === 'eof' ? Infinity : peek().span.start.offset;
        const tempoLexErr = lexDiags.find(
          (d) =>
            d.severity === 'error' &&
            d.span.start.offset >= cmd.span.end.offset &&
            d.span.start.offset < nextOff
        );
        if (tempoLexErr) {
          recoverMalformedTempo(tempoLexErr.span, 'Unexpected character inside \\tempo');
          break;
        }

        out.push({
          kind: 'tempo',
          ...(text !== undefined ? { text } : {}),
          ...(beatUnit !== undefined ? { beatUnit, beatDots, bpm } : {}),
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }


      case 'voiceOne': {
        out.push({ kind: 'voiceDir', dir: 'up', span: cmd.span });
        break;
      }

      case 'voiceTwo': {
        out.push({ kind: 'voiceDir', dir: 'down', span: cmd.span });
        break;
      }

      case 'oneVoice': {
        out.push({ kind: 'voiceDir', dir: 'neutral', span: cmd.span });
        break;
      }

      case 'staff': {
        let staffId: string | undefined;
        if (peek().type === 'string') {
          staffId = (next() as Extract<Token, { type: 'string' }>).value;
        }
        const { body, endSpan } = parseBlock(cmd.span);
        out.push({
          kind: 'staff',
          id: staffId,
          body,
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }

      case 'grandStaff': {
        let rawBody: AstStatement[] = [];
        let endSpan = cmd.span;
        let depthExceeded = false;
        if (peek().type === 'lbrace') {
          const res = parseBlock(cmd.span);
          rawBody = res.body;
          endSpan = res.endSpan;
          depthExceeded = Boolean(res.depthExceeded);
        } else if (peek().type === 'ldangle') {
          const open = next();
          nestingDepth += 1;
          try {
            if (nestingDepth > MAX_NESTING_DEPTH) {
              err('PARSE_MAX_NESTING_DEPTH', `Nesting > ${MAX_NESTING_DEPTH}`, open.span);
              endSpan = skipBalancedPolyphony(open.span);
              depthExceeded = true;
            } else {
              rawBody = [];
              while (peek().type !== 'eof' && peek().type !== 'rdangle') {
                if (peek().type === 'doubleBackslash') {
                  next();
                  continue;
                }
                const chunk = parseStatementList(true, true);
                rawBody.push(...chunk);
                if (peek().type === 'doubleBackslash') next();
                else break;
              }
              if (peek().type === 'rdangle') {
                endSpan = next().span;
              } else {
                err('PARSE_UNCLOSED_POLYPHONY', 'Unclosed "<<" in \\grandStaff', open.span);
                endSpan = peek().span;
              }
            }
          } finally {
            nestingDepth -= 1;
          }
        } else {
          err('PARSE_EXPECTED_LBRACE', 'Expected "{" or "<<"', cmd.span);
        }

        const staves: Extract<AstStatement, { kind: 'staff' }>[] = [];
        for (const st of rawBody) {
          if (st.kind === 'staff') {
            staves.push(st);
          } else {
            err('PARSE_EXPECTED_STAFF_IN_GRANDSTAFF', 'Only \\staff allowed in \\grandStaff', st.span);
          }
        }
        if (staves.length === 0) {
          if (!depthExceeded) {
            err('PARSE_EMPTY_GRANDSTAFF', '\\grandStaff needs >= 1 \\staff', mergeSpan(cmd.span, endSpan));
          }
        } else {
          out.push({
            kind: 'grandStaff',
            staves,
            span: mergeSpan(cmd.span, endSpan),
          });
        }
        break;
      }

      default: {
        if (cmd.name === 'fermata' || ALL_DYNAMICS.has(cmd.name as DynamicKind) || ALL_ORNAMENTS.has(cmd.name as OrnamentKind) || cmd.name in PEDAL_MAP || cmd.name in ARPEGGIO_MAP || cmd.name in BREATH_MAP) {
          err('PARSE_ORPHAN_POSTFIX', `Orphan \\${cmd.name}`, cmd.span);
        } else if (cmd.name === 'tremolo') {
          const sp = peek().type === 'int' ? mergeSpan(cmd.span, next().span) : cmd.span;
          err('PARSE_ORPHAN_POSTFIX', `Orphan \\${cmd.name}`, sp);
        } else {
          err('PARSE_UNKNOWN_COMMAND', `Unknown "\\${cmd.name}"`, cmd.span);
        }
      }
    }
  };

  const parseChord = (out: AstStatement[]): void => {
    const open = next() as Extract<Token, { type: 'langle' }>;
    const pitches: AstPitch[] = [];
    let closed = false;
    let endSpan = open.span;

    while (peek().type !== 'eof') {
      const t = peek();
      if (t.type === 'rangle') {
        endSpan = next().span;
        closed = true;
        break;
      }
      if (t.type === 'pitch') {
        const pt = next() as Extract<Token, { type: 'pitch' }>;
        pitches.push(parsePitchFromToken(pt, true, true));
        continue;
      }
      if (
        t.type === 'barline' ||
        t.type === 'command' ||
        t.type === 'rbrace' ||
        t.type === 'rdangle' ||
        t.type === 'doubleBackslash'
      ) {
        break;
      }
      const bad = next();
      err('PARSE_INVALID_CHORD_TOKEN', 'Only pitches allowed in <...>', bad.span);
    }

    if (!closed) {
      err('PARSE_UNCLOSED_CHORD', 'Unclosed "<"', open.span);
    }

    const duration = parseOptionalDuration();
    if (duration) endSpan = duration.span;

    const post = parsePostfixes('chord');
    if (post.endSpan) endSpan = post.endSpan;

    if (pitches.length === 0) {
      err('PARSE_EMPTY_CHORD', 'Chord <> must contain at least one pitch', mergeSpan(open.span, endSpan));
      return;
    }

    out.push({
      kind: 'chord',
      pitches,
      duration,
      ...pickNoteMarks(post),
      span: mergeSpan(open.span, endSpan),
    });
    out.push(...post.extraBeams);
  };

  type ParsedPost = ReturnType<typeof parsePostfixes>;
  const pickRestMarks = (post: ParsedPost) => ({
    aboveLabels: post.aboveLabels.length > 0 ? post.aboveLabels : undefined,
    belowLabels: post.belowLabels.length > 0 ? post.belowLabels : undefined,
    articulations: post.articulations.length > 0 ? post.articulations : undefined,
    dynamics: post.dynamics.length > 0 ? post.dynamics : undefined,
    hairpins: post.hairpins.length > 0 ? post.hairpins : undefined,
    pedals: post.pedals.length > 0 ? post.pedals : undefined,
    breathMarks: post.breathMarks.length > 0 ? post.breathMarks : undefined,
  });
  const pickNoteMarks = (post: ParsedPost) => ({
    tie: post.tie || undefined,
    slurStart: post.slurStart || undefined,
    slurEnd: post.slurEnd || undefined,
    highlight: post.highlight,
    ...pickRestMarks(post),
    ornaments: post.ornaments.length > 0 ? post.ornaments : undefined,
    arpeggios: post.arpeggios.length > 0 ? post.arpeggios : undefined,
    tremolos: post.tremolos.length > 0 ? post.tremolos : undefined,
    fingerings: post.fingerings.length > 0 ? post.fingerings : undefined,
  });

  const parseStatementList = (stopAtRBrace: boolean, stopAtPolyDelim = false): AstStatement[] => {
    const out: AstStatement[] = [];
    while (peek().type !== 'eof') {
      const t = peek();
      if (stopAtRBrace && t.type === 'rbrace') {
        break;
      }
      if (stopAtPolyDelim && (t.type === 'doubleBackslash' || t.type === 'rdangle')) {
        break;
      }
      switch (t.type) {
        case 'command':
          parseCommand(out);
          break;
        case 'barline': {
          const bt = next() as Extract<Token, { type: 'barline' }>;
          out.push({ kind: 'bar', barline: bt.value, explicit: true, span: bt.span });
          break;
        }
        case 'pitch': {
          const pt = next() as Extract<Token, { type: 'pitch' }>;
          const pitch = parsePitchFromToken(pt, true, false);
          const duration = parseOptionalDuration();
          const post = parsePostfixes('note');
          const endSpan = post.endSpan ?? duration?.span ?? pitch.span;
          out.push({
            kind: 'note',
            pitch,
            duration,
            ...pickNoteMarks(post),
            span: mergeSpan(pt.span, endSpan),
          });
          out.push(...post.extraBeams);
          break;
        }
        case 'rest': {
          const rt = next() as Extract<Token, { type: 'rest' }>;
          const duration = parseOptionalDuration();
          const post = parsePostfixes('rest');
          const endSpan = post.endSpan ?? duration?.span ?? rt.span;
          out.push({
            kind: 'rest',
            duration,
            ...pickRestMarks(post),
            span: mergeSpan(rt.span, endSpan),
          });
          break;
        }
        case 'spacer': {
          const st = next();
          const duration = parseOptionalDuration();
          const post = parsePostfixes('spacer');
          const endSpan = post.endSpan ?? duration?.span ?? st.span;
          out.push({
            kind: 'spacer',
            duration,
            dynamics: post.dynamics.length > 0 ? post.dynamics : undefined,
            hairpins: post.hairpins.length > 0 ? post.hairpins : undefined,
            pedals: post.pedals.length > 0 ? post.pedals : undefined,
            span: mergeSpan(st.span, endSpan),
          });
          break;
        }
        case 'ldangle': {
          const open = next();
          nestingDepth += 1;
          try {
            if (nestingDepth > MAX_NESTING_DEPTH) {
              err('PARSE_MAX_NESTING_DEPTH', `Nesting > ${MAX_NESTING_DEPTH}`, open.span);
              skipBalancedPolyphony(open.span);
              break;
            }
            const voices: AstStatement[][] = [];
            while (peek().type !== 'eof' && peek().type !== 'rdangle') {
              if (peek().type === 'lbrace') {
                voices.push(parseBlock(open.span).body);
              } else {
                const branch = parseStatementList(stopAtRBrace, true);
                voices.push(branch);
                if (peek().type !== 'doubleBackslash' && peek().type !== 'rdangle') {
                  break;
                }
              }
              if (peek().type === 'doubleBackslash') {
                next();
              } else if (peek().type !== 'rdangle') {
                break;
              }
            }
            let endSpan = open.span;
            if (peek().type === 'rdangle') {
              endSpan = next().span;
            } else {
              err('PARSE_UNCLOSED_POLYPHONY', 'Unclosed "<<"', open.span);
              endSpan = peek().span;
            }
            out.push({
              kind: 'polyphony',
              voices,
              span: mergeSpan(open.span, endSpan),
            });
          } finally {
            nestingDepth -= 1;
          }
          break;
        }
        case 'langle':
          parseChord(out);
          break;
        case 'lbracket': {
          const lb = next();
          out.push({ kind: 'beamOpen', span: lb.span });
          break;
        }
        case 'rbracket': {
          const rb = next();
          out.push({ kind: 'beamClose', span: rb.span });
          break;
        }
        case 'rbrace': {
          const stray = next();
          err('PARSE_UNEXPECTED_RBRACE', 'Unexpected "}"', stray.span);
          break;
        }
        case 'hairpin': {
          const strayHp = next() as Extract<Token, { type: 'hairpin' }>;
          const sym = strayHp.value === 'cresc' ? '\\<' : strayHp.value === 'dim' ? '\\>' : '\\!';
          err('PARSE_ORPHAN_POSTFIX', `Orphan ${sym}`, strayHp.span);
          break;
        }
        default: {
          const bad = next();
          err('PARSE_UNEXPECTED_TOKEN', `Unexpected "${bad.type}"`, bad.span);
        }
      }
    }
    return out;
  };

  const statements = parseStatementList(false);
  return { statements, diagnostics };
}
