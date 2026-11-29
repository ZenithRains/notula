import { sanitizeXmlChars } from '../core/text.js';
import {
  hasOwn,
  parseLeadSheetChordText,
  type ArpeggioAst,
  type ArpeggioKind,
  type ArticulationAst,
  type ArticulationKind,
  type AstDocument,
  type AstDuration,
  type AstPitch,
  type AstStatement,
  type BarlineKind,
  type BaseDurationDen,
  type BracketMarkAst,
  type BreathMarkAst,
  type BreathMarkKind,
  type ClefName,
  type Diagnostic,
  type DynamicAst,
  type DynamicKind,
  type FingeringAst,
  type FingeringDigit,
  type HairpinKind,
  type HairpinMarkAst,
  type LeadSheetChordAst,
  type MarkPlacement,
  type OrnamentAst,
  type OrnamentKind,
  type OttavaShift,
  type PedalKind,
  type PedalMarkAst,
  type ScaleDegreeAst,
  type Span,
  type TremoloAst,
  type TremoloDiv,
} from './ast.js';
import { MAX_INPUT_LENGTH, tokenize, type Token } from './lexer.js';

export { MAX_INPUT_LENGTH };
export const MAX_NESTING_DEPTH = 32;
export const MAX_TIME_NUMERATOR = 64;
export const MAX_OCTAVE_MARKS = 6;
const MAX_EVENT_ANNOTATIONS = 64;

const VALID_BASE_DENS = new Set([1, 2, 4, 8, 16, 32, 64, 128]);
const VALID_CLEFS = new Set<ClefName>([
  'treble',
  'treble_8',
  'treble^8',
  'bass',
  'bass_8',
  'bass^8',
  'alto',
  'tenor',
]);
const VALID_BARLINES = new Set<BarlineKind>(['|', '||', '|.', '|:', ':|', ':|:']);
const STEADY_DYNAMICS = new Set<DynamicKind>(['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff']);
const ALL_DYNAMICS = new Set<DynamicKind>([...STEADY_DYNAMICS, 'sf', 'sfz', 'sffff', 'fp']);
const ALL_ORNAMENTS = new Set<OrnamentKind>(['trill', 'prall', 'mordent', 'turn']);
const PEDAL_MAP: Readonly<Record<string, PedalKind>> = { sustainOn: 'on', sustainOff: 'off' };
const ARPEGGIO_MAP: Readonly<Record<string, ArpeggioKind>> = { arpeggio: 'normal', arpeggioUp: 'up', arpeggioDown: 'down' };
const BREATH_MAP: Readonly<Record<string, BreathMarkKind>> = { breathe: 'comma', caesura: 'caesura' };
const VALID_TREMOLO_DIVS = new Set<TremoloDiv>([8, 16, 32]);
const TOKEN_HOST_LABELS: Readonly<Record<string, string>> = {
  tilde: '~',
  lparen: '(',
  rparen: ')',
  lbracket: '[',
  rbracket: ']',
};
const ORPHAN_ARG_TYPE: Readonly<Record<string, Token['type']>> = {
  tremolo: 'int',
  deg: 'string',
  ch: 'string',
  bracket: 'string',
};
const SIMPLE_STMT_MAP: Readonly<
  Record<
    string,
    | { readonly kind: 'cadenza'; readonly on: boolean }
    | { readonly kind: 'break' }
    | { readonly kind: 'staffSwitch'; readonly visualStaffIndex: 0 | 1 }
    | { readonly kind: 'voiceDir'; readonly dir: 'up' | 'down' | 'neutral' }
  >
> = {
  cadenzaOn: { kind: 'cadenza', on: true },
  cadenzaOff: { kind: 'cadenza', on: false },
  break: { kind: 'break' },
  staffUp: { kind: 'staffSwitch', visualStaffIndex: 0 },
  staffDown: { kind: 'staffSwitch', visualStaffIndex: 1 },
  voiceOne: { kind: 'voiceDir', dir: 'up' },
  voiceTwo: { kind: 'voiceDir', dir: 'down' },
  oneVoice: { kind: 'voiceDir', dir: 'neutral' },
};
const TEMPO_STOP_TOKENS = new Set<Token['type']>([
  'eof',
  'pitch',
  'rest',
  'spacer',
  'command',
  'barline',
  'lbrace',
  'rbrace',
  'ldangle',
  'rdangle',
  'langle',
  'lbracket',
  'rbracket',
  'doubleBackslash',
  'hairpin',
]);

function isPostfixCmd(name: string): boolean {
  return (
    name === 'deg' ||
    name === 'ch' ||
    name === 'bracket' ||
    name === 'bracketEnd' ||
    name === 'tremolo' ||
    name === 'fermata' ||
    ALL_DYNAMICS.has(name as DynamicKind) ||
    ALL_ORNAMENTS.has(name as OrnamentKind) ||
    hasOwn(PEDAL_MAP, name) ||
    hasOwn(ARPEGGIO_MAP, name) ||
    hasOwn(BREATH_MAP, name)
  );
}

function nonEmpty<T>(arr: T[]): T[] | undefined {
  return arr.length > 0 ? arr : undefined;
}

function mergeSpan(a: Span, b: Span): Span {
  return { start: a.start, end: b.end };
}

const MAX_TEXT_LEN = 256;
const MAX_HIGHLIGHT_TAG_LEN = 64;
const clampText = (text: string): string => text.slice(0, MAX_TEXT_LEN).replace(/[\ud800-\udbff]$/u, '');

export function parse(source: string): AstDocument {
  const { tokens, diagnostics: lexDiags } = tokenize(source);
  const diagnostics: Diagnostic[] = [...lexDiags];
  const diag = (severity: 'error' | 'warning', code: string, message: string, span: Span): void => {
    diagnostics.push({ severity, code, message: sanitizeXmlChars(message), span });
  };
  const err = (c: string, m: string, s: Span): void => diag('error', c, m, s);
  const warn = (c: string, m: string, s: Span): void => diag('warning', c, m, s);

  let idx = 0;
  let tempoLexDiagIndex = 0;
  let nestingDepth = 0;
  const exceedsNestingLimit = (span: Span): boolean => {
    if (nestingDepth <= MAX_NESTING_DEPTH) return false;
    err('PARSE_MAX_NESTING_DEPTH', `Nesting > ${MAX_NESTING_DEPTH}`, span);
    return true;
  };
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
  const parsePolyBlock = (
    open: Token,
    unclosedMsg: string,
    bodyFn: () => void
  ): { endSpan: Span; depthExceeded: boolean } => {
    nestingDepth += 1;
    try {
      if (exceedsNestingLimit(open.span)) {
        return { endSpan: skipBalanced('ldangle', 'rdangle', open.span), depthExceeded: true };
      }
      bodyFn();
      if (peek().type === 'rdangle') return { endSpan: next().span, depthExceeded: false };
      err('PARSE_UNCLOSED_POLYPHONY', unclosedMsg, open.span);
      return { endSpan: peek().span, depthExceeded: false };
    } finally {
      nestingDepth -= 1;
    }
  };
  const preview = (raw: string): string => (raw.length > 24 ? `${raw.slice(0, 24)}...` : raw);

  const parseRoleOrColor = (ctxSpan: Span): { value: string; span: Span } | null => {
    const t = peek();
    let value: string | undefined;
    if (t.type === 'ident' || t.type === 'string') value = t.value;
    else if (t.type === 'pitch' && !t.hasOctaveMarks) value = t.raw;
    else if (t.type === 'rest' || t.type === 'spacer') value = t.type === 'rest' ? 'r' : 's';
    if (value !== undefined) {
      next();
      if (value.length > MAX_HIGHLIGHT_TAG_LEN) {
        err('PARSE_HIGHLIGHT_TAG_TOO_LONG', `Highlight tag exceeds ${MAX_HIGHLIGHT_TAG_LEN} UTF-16 code units`, t.span);
        return null;
      }
      return { value, span: t.span };
    }
    err('PARSE_EXPECTED_HIGHLIGHT_ROLE', 'Expected role/color', ctxSpan);
    return null;
  };

  const parsePitchFromToken = (
    pt: Extract<Token, { type: 'pitch' }>,
    allowForced = true,
    allowPitchHighlight = false,
    allowChordTie = false,
    parenStartSpan?: Span
  ): AstPitch => {
    let forcedAccidental: '!' | '?' | undefined;
    let highlight: string | undefined;
    let tie: boolean | undefined;
    let endSpan = pt.span;

    if (allowForced && (peek().type === 'bang' || peek().type === 'question')) {
      const fTok = next();
      forcedAccidental = fTok.type === 'bang' ? '!' : '?';
      endSpan = fTok.span;

      while (peek().type === 'bang' || peek().type === 'question') {
        const extra = next();
        err('PARSE_MULTIPLE_FORCED_ACCIDENTAL', 'Multiple "!"/"?"', extra.span);
      }
    }

    while (
      (allowPitchHighlight && peek().type === 'at') ||
      (allowChordTie && peek().type === 'tilde')
    ) {
      if (peek().type === 'at') {
        const atTok = next();
        const role = parseRoleOrColor(atTok.span);
        if (role) {
          highlight = role.value;
          endSpan = role.span;
        }
      } else {
        const tildeTok = next();
        tie = true;
        endSpan = tildeTok.span;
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
      ...(parenStartSpan ? { parenthesized: true as const } : {}),
      highlight,
      ...(tie ? { tie } : {}),
      span: mergeSpan(parenStartSpan ?? pt.span, endSpan),
    };
  };

  const tryConsumeParenRun = (): Span | null => {
    const first = next();
    let lastSpan = first.span;
    const extras: Span[] = [];
    while (peek().type === 'command' && (peek() as Extract<Token, { type: 'command' }>).name === 'parenthesize') {
      const extra = next();
      lastSpan = extra.span;
      extras.push(extra.span);
    }
    if (peek().type === 'pitch') {
      for (const es of extras) warn('PARSE_DUPLICATE_PARENTHESIZE', 'Duplicate \\parenthesize', es);
      return first.span;
    }
    err('PARSE_EXPECTED_PARENTHESIZED_PITCH', 'Expected pitch after \\parenthesize', mergeSpan(first.span, lastSpan));
    return null;
  };

  const parseOptionalDuration = (): AstDuration | null => {
    const t = peek();
    if (t.type !== 'int') {
      if (t.type === 'dots') {
        const dt = next();
        err('PARSE_STRAY_DOTS', 'Stray dots', dt.span);
      }
      return null;
    }

    const intTok = next() as Extract<Token, { type: 'int' }>;
    let baseDen: BaseDurationDen = 4;
    if (!VALID_BASE_DENS.has(intTok.value)) {
      err('PARSE_INVALID_DURATION', `Invalid duration "${intTok.raw}"`, intTok.span);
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
    scaleDegrees: ScaleDegreeAst[];
    chordSymbol?: LeadSheetChordAst;
    articulations: ArticulationAst[];
    ornaments: OrnamentAst[];
    dynamics: DynamicAst[];
    hairpins: HairpinMarkAst[];
    pedals: PedalMarkAst[];
    arpeggios: ArpeggioAst[];
    breathMarks: BreathMarkAst[];
    tremolos: TremoloAst[];
    bracketMarks: BracketMarkAst[];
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
    const scaleDegrees: ScaleDegreeAst[] = [];
    let chordSymbol: LeadSheetChordAst | undefined;
    const articulations: ArticulationAst[] = [];
    const ornaments: OrnamentAst[] = [];
    const dynamics: DynamicAst[] = [];
    const hairpins: HairpinMarkAst[] = [];
    const pedals: PedalMarkAst[] = [];
    const arpeggios: ArpeggioAst[] = [];
    const breathMarks: BreathMarkAst[] = [];
    const tremolos: TremoloAst[] = [];
    const bracketMarks: BracketMarkAst[] = [];
    const extraBeams: AstStatement[] = [];
    let endSpan: Span | null = null;

    const isRestOrSpacer = hostKind === 'rest' || hostKind === 'spacer';
    let annotations = 0;
    const takeAnnotation = (span: Span): boolean => {
      annotations += 1;
      if (annotations === MAX_EVENT_ANNOTATIONS + 1) {
        warn('PARSE_ANNOTATION_LIMIT', `Max ${MAX_EVENT_ANNOTATIONS} annotations per event`, span);
      }
      return annotations <= MAX_EVENT_ANNOTATIONS;
    };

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

    const parseArgPostfix = <K extends 'int' | 'string'>(
      tokType: K,
      label: string,
      errCode: string,
      missingMsg: string,
      commandSpan: Span,
      onToken: (tok: Extract<Token, { type: K }>, sp: Span) => void
    ): void => {
      if (peek().type !== tokType) {
        if (isRestOrSpacer) pushHostError(`${label} invalid on ${hostKind}`, commandSpan);
        else err(errCode, missingMsg, commandSpan);
        return;
      }
      const tok = next() as Extract<Token, { type: 'int' | 'string' }>;
      endSpan = tok.span;
      const sp = mergeSpan(commandSpan, tok.span);
      if (isRestOrSpacer) pushHostError(`${label} invalid on ${hostKind}`, sp);
      else onToken(tok as Extract<Token, { type: K }>, sp);
    };

    const applyPostfixCommand = (
      name: string,
      cmdSpan: Span,
      placement: MarkPlacement,
      placementOpSpan?: Span
    ): void => {
      const sp = placementOpSpan ? mergeSpan(placementOpSpan, cmdSpan) : cmdSpan;
      const warnPlacement = (code: string, s: Span): void => {
        if (placementOpSpan) warn(code, 'Placement ignored', s);
      };
      if (name === 'fermata') {
        pushArticulation('fermata', placement, sp);
      } else if (name === 'tremolo') {
        parseArgPostfix(
          'int',
          'Tremolo',
          'PARSE_INVALID_TREMOLO',
          'Expected 8/16/32 after \\tremolo',
          sp,
          (intTok, tokSp) => {
            if (!VALID_TREMOLO_DIVS.has(intTok.value as TremoloDiv)) {
              err('PARSE_INVALID_TREMOLO', `Invalid tremolo "${intTok.raw}"`, tokSp);
              return;
            }
            warnPlacement('PARSE_INVALID_TREMOLO_PLACEMENT', tokSp);
            tremolos.push({ kind: intTok.value as TremoloDiv, span: tokSp });
          }
        );
      } else if (name === 'deg') {
        parseArgPostfix(
          'string',
          '\\deg',
          'PARSE_INVALID_DEGREE',
          'Expected string after \\deg',
          sp,
          (strTok, tokSp) => {
            const m = !strTok.unclosed ? /^([#bn])?([1-7])$/.exec(strTok.value.trim()) : null;
            if (!m) {
              err('PARSE_INVALID_DEGREE', `Invalid \\deg "${strTok.value}"`, tokSp);
              return;
            }
            if (!takeAnnotation(tokSp)) return;
            const accidental = m[1] as ('#' | 'b' | 'n') | undefined;
            scaleDegrees.push({
              degree: Number(m[2]) as 1 | 2 | 3 | 4 | 5 | 6 | 7,
              ...(accidental ? { accidental } : {}),
              placement: placement === 'below' ? 'below' : 'above',
              span: tokSp,
            });
          }
        );
      } else if (name === 'ch') {
        parseArgPostfix(
          'string',
          '\\ch',
          'PARSE_INVALID_CHORD',
          'Expected string after \\ch',
          sp,
          (strTok, tokSp) => {
            if (placement === 'below') {
              err('PARSE_INVALID_CHORD_PLACEMENT', 'Chord symbol \\ch cannot be placed below staff', tokSp);
              return;
            }
            const trimmed = strTok.value.trim();
            if (strTok.unclosed || !trimmed || parseLeadSheetChordText(trimmed) === null) {
              err('PARSE_INVALID_CHORD', `Invalid \\ch "${strTok.value}"`, tokSp);
              return;
            }
            if (chordSymbol !== undefined) {
              warn('PARSE_DUPLICATE_CHORD', 'Duplicate \\ch ignored', tokSp);
              return;
            }
            chordSymbol = { text: trimmed, span: tokSp };
          }
        );
      } else if (name === 'bracket') {
        parseArgPostfix(
          'string',
          '\\bracket',
          'PARSE_INVALID_BRACKET',
          'Expected string after \\bracket',
          sp,
          (strTok, tokSp) => {
            const hasControl = /[\u0000-\u001F\u007F-\u009F]/.test(strTok.value);
            const trimmed = sanitizeXmlChars(strTok.value).trim();
            const cpLen = [...trimmed].length;
            if (strTok.unclosed || hasControl || cpLen < 1 || cpLen > 24) {
              err('PARSE_INVALID_BRACKET', `Invalid \\bracket "${strTok.value}"`, tokSp);
              return;
            }
            if (!takeAnnotation(tokSp)) return;
            bracketMarks.push({
              kind: 'start',
              placement: placement === 'below' ? 'below' : 'above',
              label: trimmed,
              span: tokSp,
            });
          }
        );
      } else if (name === 'bracketEnd') {
        if (isRestOrSpacer) {
          pushHostError(`\\bracketEnd invalid on ${hostKind}`, sp);
        } else if (placementOpSpan || placement !== 'auto') {
          err(
            'PARSE_INVALID_BRACKET_PLACEMENT',
            '\\bracketEnd cannot have ^ or _ placement prefix',
            sp
          );
        } else {
          bracketMarks.push({ kind: 'end', span: sp });
        }
      } else if (ALL_ORNAMENTS.has(name as OrnamentKind)) {
        if (isRestOrSpacer) pushHostError(`Ornament "${name}" invalid on ${hostKind}`, sp);
        else ornaments.push({ kind: name as OrnamentKind, placement, span: sp });
      } else if (hasOwn(PEDAL_MAP, name)) {
        warnPlacement('PARSE_INVALID_PEDAL_PLACEMENT', sp);
        pedals.push({ kind: PEDAL_MAP[name]!, span: sp });
      } else if (hasOwn(ARPEGGIO_MAP, name)) {
        if (isRestOrSpacer) pushHostError(`Arpeggio invalid on ${hostKind}`, sp);
        else {
          arpeggios.push({ kind: ARPEGGIO_MAP[name]!, span: sp });
          warnPlacement('PARSE_INVALID_ARPEGGIO_PLACEMENT', sp);
        }
      } else if (hasOwn(BREATH_MAP, name)) {
        if (hostKind === 'spacer') warn('PARSE_INVALID_BREATH_PLACEMENT', 'Breath invalid on spacer', sp);
        else {
          breathMarks.push({ kind: BREATH_MAP[name]!, span: sp });
          warnPlacement('PARSE_INVALID_BREATH_PLACEMENT', sp);
        }
      } else if (isRestOrSpacer && !STEADY_DYNAMICS.has(name as DynamicKind)) {
        pushHostError(`Dynamic "\\${name}" invalid on ${hostKind}`, sp);
      } else {
        dynamics.push({ kind: name as DynamicKind, placement, span: sp });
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

    const pushFingering = (opSpan: Span, placement: 'above' | 'below', prefix = ''): void => {
      const intTok = next() as Extract<Token, { type: 'int' }>;
      endSpan = intTok.span;
      if (isRestOrSpacer) pushHostError(`Fingering invalid on ${hostKind}`, intTok.span);
      else if (intTok.value < 0 || intTok.value > 5) err('PARSE_INVALID_FINGERING', `Invalid fingering "${prefix}${intTok.raw}"`, intTok.span);
      else if (takeAnnotation(intTok.span)) fingerings.push({ digit: intTok.value as FingeringDigit, placement, span: mergeSpan(opSpan, intTok.span) });
    };

    const runCmdPostfix = (placement: MarkPlacement, opSpan?: Span): void => {
      const cmdTok = next() as Extract<Token, { type: 'command' }>;
      endSpan = cmdTok.span;
      applyPostfixCommand(cmdTok.name, cmdTok.span, placement, opSpan);
    };

    while (true) {
      const t = peek();
      if (hasOwn(TOKEN_HOST_LABELS, t.type)) {
        const tok = next();
        endSpan = tok.span;
        if (isRestOrSpacer) {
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
        if (isRestOrSpacer) {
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
          else if (takeAnnotation(strTok.span)) {
            (placement === 'above' ? aboveLabels : belowLabels).push(clampText(sanitizeXmlChars(strTok.value)));
          }
        } else if (arg.type === 'int') {
          pushFingering(opTok.span, placement);
        } else if (parseArticPostfix(opTok.span, placement)) {
          // handled above
        } else if (arg.type === 'command' && isPostfixCmd(arg.name)) {
          runCmdPostfix(placement, opTok.span);
        } else if (arg.type === 'hairpin') {
          const hpTok = next() as Extract<Token, { type: 'hairpin' }>;
          const combinedSpan = mergeSpan(opTok.span, hpTok.span);
          endSpan = hpTok.span;
          if (hpTok.value === 'stop') {
            warn('PARSE_INVALID_HAIRPIN_PLACEMENT', 'Placement ignored', combinedSpan);
            hairpins.push({ kind: 'stop', placement: 'auto', span: combinedSpan });
          } else {
            hairpins.push({ kind: hpTok.value, placement, span: combinedSpan });
          }
        } else {
          err('PARSE_EXPECTED_ANNOTATION', `Expected postfix after "${placement === 'above' ? '^' : '_'}"`, opTok.span);
        }
        continue;
      }
      if (t.type === 'minus') {
        const opTok = next();
        const arg = peek();
        if (parseArticPostfix(opTok.span, 'auto')) {
          // handled above
        } else if (arg.type === 'int') {
          pushFingering(opTok.span, 'above', '-');
        } else if (arg.type === 'command' && (arg.name === 'bracket' || arg.name === 'bracketEnd')) {
          const cmdTok = next();
          endSpan = cmdTok.span;
          if (arg.name === 'bracket' && peek().type === 'string') {
            endSpan = next().span;
          }
          err(
            'PARSE_INVALID_BRACKET_PLACEMENT',
            `\\${arg.name} cannot use "-" placement prefix`,
            mergeSpan(opTok.span, endSpan)
          );
        } else if (arg.type === 'command' && (hasOwn(BREATH_MAP, arg.name) || arg.name === 'tremolo' || arg.name === 'ch')) {
          runCmdPostfix(arg.name === 'ch' ? 'below' : 'auto', opTok.span);
        } else {
          err('PARSE_INVALID_POSTFIX', 'Invalid "-" postfix', opTok.span);
        }
        continue;
      }
      if (t.type === 'hairpin') {
        const hpTok = next() as Extract<Token, { type: 'hairpin' }>;
        endSpan = hpTok.span;
        hairpins.push({ kind: hpTok.value as HairpinKind, placement: 'auto', span: hpTok.span });
        continue;
      }
      if (t.type === 'command' && isPostfixCmd(t.name)) {
        runCmdPostfix('auto');
        continue;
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
      scaleDegrees,
      ...(chordSymbol ? { chordSymbol } : {}),
      articulations,
      ornaments,
      dynamics,
      hairpins,
      pedals,
      arpeggios,
      breathMarks,
      tremolos,
      bracketMarks,
      extraBeams,
      endSpan,
    };
  };

  const parseBlock = (
    openContextSpan: Span
  ): { body: AstStatement[]; endSpan: Span; depthExceeded?: boolean } => {
    const openBrace = peek();
    if (openBrace.type !== 'lbrace') {
      err('PARSE_EXPECTED_LBRACE', 'Expected "{"', openContextSpan);
      return { body: [], endSpan: openContextSpan };
    }
    next();
    nestingDepth += 1;
    try {
      if (exceedsNestingLimit(openBrace.span)) {
        const endSpan = skipBalancedBraces(openBrace.span);
        return { body: [], endSpan, depthExceeded: true };
      }
      const body = parseStatementList(true, false);
      const closeBrace = peek();
      if (closeBrace.type === 'rbrace') {
        const rb = next();
        return { body, endSpan: rb.span };
      }
      err('PARSE_UNCLOSED_BLOCK', 'Unclosed "{"', openBrace.span);
      return { body, endSpan: closeBrace.span };
    } finally {
      nestingDepth -= 1;
    }
  };

  const consumeTrailingFloatTokens = (afterSpan: Span): Span | null => {
    if (peek().type !== 'dots' || peek().span.start.offset !== afterSpan.end.offset) return null;
    let end = next().span;
    while (peek().type === 'int' && peek().span.start.offset === end.end.offset) {
      end = next().span;
    }
    return end;
  };

  let graceDepth = 0;
  const parseCommand = (out: AstStatement[]): void => {
    const cmd = next() as Extract<Token, { type: 'command' }>;
    const simple = hasOwn(SIMPLE_STMT_MAP, cmd.name) ? SIMPLE_STMT_MAP[cmd.name] : undefined;
    if (simple) {
      if (simple.kind === 'staffSwitch' && graceDepth > 0) {
        err('PARSE_STAFF_SWITCH_IN_GRACE', 'Staff switch inside grace block', cmd.span);
        return;
      }
      out.push({ ...simple, span: cmd.span } as AstStatement);
      return;
    }
    switch (cmd.name) {
      case 'clef': {
        const arg = peek();
        if (arg.type === 'ident' || arg.type === 'string') {
          next();
          let val = arg.value;
          let endSpan = arg.span;
          if (arg.type === 'ident') {
            const op = peek();
            if ((op.type === 'underscore' || op.type === 'caret') && op.span.start.offset === endSpan.end.offset) {
              next();
              endSpan = op.span;
              const opCh = op.type === 'underscore' ? '_' : '^';
              const numTok = peek();
              if (numTok.type === 'int' && numTok.span.start.offset === endSpan.end.offset) {
                next();
                val += opCh + numTok.raw;
                endSpan = numTok.span;
              } else {
                val += opCh;
              }
            }
          }
          if (VALID_CLEFS.has(val as ClefName)) {
            out.push({
              kind: 'clef',
              clef: val as ClefName,
              span: mergeSpan(cmd.span, endSpan),
            });
          } else {
            err('PARSE_UNKNOWN_CLEF', `Unknown clef "${val}"`, mergeSpan(arg.span, endSpan));
          }
        } else {
          err('PARSE_EXPECTED_CLEF', 'Expected clef', cmd.span);
        }
        break;
      }

      case 'key': {
        const pitchTok = peek();
        if (pitchTok.type !== 'pitch') {
          err('PARSE_EXPECTED_KEY_TONIC', 'Expected tonic', cmd.span);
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
          err('PARSE_EXPECTED_TIME_NUM', 'Expected numerator', numTok.span);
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
        if (denTok.type !== 'int' || denTok.value > 64 || !VALID_BASE_DENS.has(denTok.value)) {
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
          err('PARSE_INVALID_PARTIAL_DURATION', 'Expected duration', durTok.type === 'eof' ? cmd.span : durTok.span);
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
        if (intTok.value > 32 || !VALID_BASE_DENS.has(intTok.value) || dotsInvalid) {
          err('PARSE_INVALID_PARTIAL_DURATION', `Invalid \\partial "${intTok.raw}"`, mergeSpan(intTok.span, endSpan));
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
          err('PARSE_EXPECTED_BAR_STRING', 'Expected barline', cmd.span);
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
        graceDepth++;
        const { body, endSpan } = parseBlock(cmd.span);
        graceDepth--;
        out.push({
          kind: 'grace',
          acciaccatura: cmd.name === 'acciaccatura',
          body,
          span: mergeSpan(cmd.span, endSpan),
        });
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

      case 'volta': {
        if (peek().type !== 'int') {
          err('PARSE_INVALID_VOLTA', '\\volta requires 0, 1, or 2', cmd.span);
          break;
        }
        const intTok = next() as Extract<Token, { type: 'int' }>;
        const floatEnd = consumeTrailingFloatTokens(intTok.span);
        if (floatEnd) {
          err('PARSE_INVALID_VOLTA', '\\volta requires integer 0, 1, or 2', mergeSpan(intTok.span, floatEnd));
        } else if (intTok.value === 0 || intTok.value === 1 || intTok.value === 2) {
          out.push({ kind: 'volta', ending: intTok.value, span: mergeSpan(cmd.span, intTok.span) });
        } else {
          err('PARSE_INVALID_VOLTA', `\\volta expects 0, 1, or 2; got ${intTok.value}`, intTok.span);
        }
        break;
      }

      case 'ottava': {
        let endSpan = cmd.span;
        const neg = peek().type === 'minus';
        if (neg) endSpan = next().span;
        if (peek().type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          const floatEnd = consumeTrailingFloatTokens(intTok.span);
          endSpan = floatEnd ?? intTok.span;
          if (!floatEnd && (neg ? intTok.value === 1 : intTok.value === 0 || intTok.value === 1)) {
            out.push({
              kind: 'ottava',
              shift: (neg ? -intTok.value : intTok.value) as OttavaShift,
              span: mergeSpan(cmd.span, endSpan),
            });
            break;
          }
        }
        err('PARSE_INVALID_OTTAVA', 'Expected \\ottava 1, -1, or 0', mergeSpan(cmd.span, endSpan));
        break;
      }

        case 'measureRest': {
        let durErrEnd: Span | undefined;
        while (peek().type === 'int' || peek().type === 'dots') {
          const badTok = next();
          if (!durErrEnd) {
            err('PARSE_INVALID_MEASUREREST', 'No duration on \\measureRest', badTok.span);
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
        const failTempo = (errSpan: Span, msg: string): void => {
          err('PARSE_INVALID_TEMPO', msg, errSpan);
          while (!TEMPO_STOP_TOKENS.has(peek().type)) next();
        };

        if (peek().type === 'string') {
          const strTok = next() as Extract<Token, { type: 'string' }>;
          endSpan = strTok.span;
          if (strTok.unclosed) {
            failTempo(endSpan, 'Unclosed \\tempo string');
            break;
          }
          const trimmed = clampText(sanitizeXmlChars(strTok.value).trim());
          if (!trimmed) {
            failTempo(endSpan, 'Empty \\tempo string');
            break;
          }
          text = trimmed;
        }

        let beatUnit: BaseDurationDen | undefined;
        let beatDots: 0 | 1 | undefined;
        let bpm: number | undefined;
        const parseTempoBody = (): boolean => {
          if (text !== undefined && TEMPO_STOP_TOKENS.has(peek().type)) return true;
          const unitTok = peek();
          if (unitTok.type !== 'int' || unitTok.value > 32 || !VALID_BASE_DENS.has(unitTok.value)) {
            failTempo(unitTok.type === 'eof' ? cmd.span : unitTok.span, 'Expected beat & BPM');
            return false;
          }
          next();
          endSpan = unitTok.span;
          beatUnit = unitTok.value as BaseDurationDen;
          beatDots = 0;
          if (peek().type === 'dots') {
            const dotsTok = next() as Extract<Token, { type: 'dots' }>;
            endSpan = dotsTok.span;
            if (dotsTok.count !== 1) {
              failTempo(dotsTok.span, 'Max 1 dot in \\tempo');
              return false;
            }
            beatDots = 1;
          }
          const eqTok = peek();
          if (eqTok.type !== 'equals') {
            failTempo(eqTok.type === 'eof' ? endSpan : eqTok.span, 'Expected "=" in \\tempo');
            return false;
          }
          next();
          endSpan = eqTok.span;
          const bpmTok = peek();
          if (bpmTok.type !== 'int' || bpmTok.value < 1 || bpmTok.value > 999) {
            failTempo(bpmTok.type === 'eof' ? eqTok.span : bpmTok.span, 'Expected BPM 1..999');
            return false;
          }
          next();
          endSpan = bpmTok.span;
          bpm = bpmTok.value;
          if (!TEMPO_STOP_TOKENS.has(peek().type)) {
            failTempo(peek().span, 'Trailing token in \\tempo');
            return false;
          }
          return true;
        };

        if (!parseTempoBody()) break;

        // Lexer diagnostics and tempo commands both arrive in source order.
        while (tempoLexDiagIndex < lexDiags.length) {
          const diagnostic = lexDiags[tempoLexDiagIndex]!;
          if (diagnostic.severity === 'error' && diagnostic.span.start.offset >= cmd.span.end.offset) break;
          tempoLexDiagIndex++;
        }
        const nextOff = peek().type === 'eof' ? Infinity : peek().span.start.offset;
        const tempoLexErr = lexDiags[tempoLexDiagIndex];
        if (tempoLexErr && tempoLexErr.span.start.offset < nextOff) {
          failTempo(tempoLexErr.span, 'Invalid char in \\tempo');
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
          const res = parsePolyBlock(next(), 'Unclosed "<<" in \\grandStaff', () => {
            while (peek().type !== 'eof' && peek().type !== 'rdangle') {
              if (peek().type === 'doubleBackslash') {
                next();
                continue;
              }
              rawBody.push(...parseStatementList(true, true));
              if (peek().type === 'doubleBackslash') next();
              else break;
            }
          });
          endSpan = res.endSpan;
          depthExceeded = res.depthExceeded;
        } else {
          err('PARSE_EXPECTED_LBRACE', 'Expected "{" or "<<"', cmd.span);
        }

        const staves: Extract<AstStatement, { kind: 'staff' }>[] = [];
        for (const st of rawBody) {
          if (st.kind === 'staff') {
            staves.push(st);
          } else {
            err('PARSE_EXPECTED_STAFF_IN_GRANDSTAFF', 'Only \\staff in \\grandStaff', st.span);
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
        if (isPostfixCmd(cmd.name)) {
          const argType = hasOwn(ORPHAN_ARG_TYPE, cmd.name) ? ORPHAN_ARG_TYPE[cmd.name] : undefined;
          const sp = argType && peek().type === argType ? mergeSpan(cmd.span, next().span) : cmd.span;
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
        pitches.push(parsePitchFromToken(pt, true, true, true));
        continue;
      }
      if (t.type === 'command' && t.name === 'parenthesize') {
        const parenStartSpan = tryConsumeParenRun();
        if (parenStartSpan) {
          const pt = next() as Extract<Token, { type: 'pitch' }>;
          pitches.push(parsePitchFromToken(pt, true, true, true, parenStartSpan));
        }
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
      err('PARSE_INVALID_CHORD_TOKEN', 'Invalid token in <>', bad.span);
    }

    if (!closed) {
      err('PARSE_UNCLOSED_CHORD', 'Unclosed "<"', open.span);
    }

    const duration = parseOptionalDuration();
    if (duration) endSpan = duration.span;

    const post = parsePostfixes('chord');
    if (post.endSpan) endSpan = post.endSpan;

    if (pitches.length === 0) {
      err('PARSE_EMPTY_CHORD', 'Empty <>', mergeSpan(open.span, endSpan));
      return;
    }

    out.push({
      kind: 'chord',
      pitches,
      duration,
      ...pickNoteMarks(post),
      span: mergeSpan(open.span, endSpan),
    });
    for (const beam of post.extraBeams) out.push(beam);
  };

  type ParsedPost = ReturnType<typeof parsePostfixes>;
  const pickRestMarks = (post: ParsedPost) => ({
    aboveLabels: nonEmpty(post.aboveLabels),
    belowLabels: nonEmpty(post.belowLabels),
    articulations: nonEmpty(post.articulations),
    dynamics: nonEmpty(post.dynamics),
    hairpins: nonEmpty(post.hairpins),
    pedals: nonEmpty(post.pedals),
    breathMarks: nonEmpty(post.breathMarks),
  });
  const pickNoteMarks = (post: ParsedPost) => ({
    tie: post.tie || undefined,
    slurStart: post.slurStart || undefined,
    slurEnd: post.slurEnd || undefined,
    highlight: post.highlight,
    ...pickRestMarks(post),
    ornaments: nonEmpty(post.ornaments),
    arpeggios: nonEmpty(post.arpeggios),
    tremolos: nonEmpty(post.tremolos),
    bracketMarks: nonEmpty(post.bracketMarks),
    fingerings: nonEmpty(post.fingerings),
    scaleDegrees: nonEmpty(post.scaleDegrees),
    ...(post.chordSymbol ? { chordSymbol: post.chordSymbol } : {}),
  });

  const parseSingleNote = (out: AstStatement[], parenStartSpan?: Span): void => {
    const pt = next() as Extract<Token, { type: 'pitch' }>;
    const pitch = parsePitchFromToken(pt, true, false, false, parenStartSpan);
    const duration = parseOptionalDuration();
    const post = parsePostfixes('note');
    const endSpan = post.endSpan ?? duration?.span ?? pitch.span;
    out.push({
      kind: 'note',
      pitch,
      duration,
      ...pickNoteMarks(post),
      span: mergeSpan(parenStartSpan ?? pt.span, endSpan),
    });
    for (const beam of post.extraBeams) out.push(beam);
  };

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
          if (t.name === 'parenthesize') {
            const parenStartSpan = tryConsumeParenRun();
            if (parenStartSpan) parseSingleNote(out, parenStartSpan);
          } else {
            parseCommand(out);
          }
          break;
        case 'barline': {
          const bt = next() as Extract<Token, { type: 'barline' }>;
          out.push({ kind: 'bar', barline: bt.value, explicit: true, span: bt.span });
          break;
        }
        case 'pitch':
          parseSingleNote(out);
          break;
        case 'rest':
        case 'spacer': {
          const rt = next();
          const duration = parseOptionalDuration();
          const post = parsePostfixes(t.type);
          const endSpan = post.endSpan ?? duration?.span ?? rt.span;
          out.push(
            t.type === 'rest'
              ? { kind: 'rest', duration, ...pickRestMarks(post), span: mergeSpan(rt.span, endSpan) }
              : {
                  kind: 'spacer',
                  duration,
                  dynamics: nonEmpty(post.dynamics),
                  hairpins: nonEmpty(post.hairpins),
                  pedals: nonEmpty(post.pedals),
                  span: mergeSpan(rt.span, endSpan),
                }
          );
          break;
        }
        case 'ldangle': {
          const open = next();
          const voices: AstStatement[][] = [];
          const { endSpan, depthExceeded } = parsePolyBlock(open, 'Unclosed "<<"', () => {
            while (peek().type !== 'eof' && peek().type !== 'rdangle') {
              if (peek().type === 'lbrace') {
                voices.push(parseBlock(open.span).body);
              } else {
                voices.push(parseStatementList(stopAtRBrace, true));
                if (peek().type !== 'doubleBackslash' && peek().type !== 'rdangle') break;
              }
              if (peek().type === 'doubleBackslash') next();
              else if (peek().type !== 'rdangle') break;
            }
          });
          if (!depthExceeded) {
            out.push({ kind: 'polyphony', voices, span: mergeSpan(open.span, endSpan) });
          }
          break;
        }
        case 'langle':
          parseChord(out);
          break;
        case 'lbracket':
        case 'rbracket': {
          const bt = next();
          out.push({ kind: bt.type === 'lbracket' ? 'beamOpen' : 'beamClose', span: bt.span });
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
