import type {
  ArticulationAst,
  ArticulationKind,
  AstDocument,
  AstDuration,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  DynamicAst,
  DynamicKind,
  FingeringAst,
  FingeringDigit,
  HairpinKind,
  HairpinMarkAst,
  MarkPlacement,
  Span,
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

function mergeSpan(a: Span, b: Span): Span {
  return { start: a.start, end: b.end };
}

export function parse(source: string): AstDocument {
  const { tokens, diagnostics: lexDiags } = tokenize(source);
  const diagnostics: Diagnostic[] = [...lexDiags];

  let idx = 0;
  let nestingDepth = 0;
  const peek = (): Token => tokens[idx] ?? tokens[tokens.length - 1]!;
  const next = (): Token => {
    const t = peek();
    if (t.type !== 'eof') idx += 1;
    return t;
  };

  const skipBalancedBraces = (openSpan: Span): Span => {
    let balance = 1;
    let endSpan = openSpan;
    while (peek().type !== 'eof' && balance > 0) {
      const t = next();
      endSpan = t.span;
      if (t.type === 'lbrace') balance += 1;
      else if (t.type === 'rbrace') balance -= 1;
    }
    return endSpan;
  };

  const skipBalancedPolyphony = (openSpan: Span): Span => {
    let balance = 1;
    let endSpan = openSpan;
    while (peek().type !== 'eof' && balance > 0) {
      const t = next();
      endSpan = t.span;
      if (t.type === 'ldangle') balance += 1;
      else if (t.type === 'rdangle') balance -= 1;
    }
    return endSpan;
  };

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
    diagnostics.push({
      severity: 'error',
      code: 'PARSE_EXPECTED_HIGHLIGHT_ROLE',
      message: 'Expected highlight role identifier or hex color string',
      span: ctxSpan,
    });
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
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_MULTIPLE_FORCED_ACCIDENTAL',
          message: 'Only a single "!" or "?" accidental modifier is allowed per pitch',
          span: extra.span,
        });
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
      diagnostics.push({
        severity: 'warning',
        code: 'PARSE_EXTREME_OCTAVE',
        message: `Octave shift (${octaveDelta > 0 ? '+' : ''}${octaveDelta}) exceeds +/-${MAX_OCTAVE_MARKS}; clamped`,
        span: pt.span,
      });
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
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_STRAY_DOTS',
          message: 'Augmentation dots must follow an explicit duration number',
          span: dt.span,
        });
      }
      return null;
    }

    const intTok = next() as Extract<Token, { type: 'int' }>;
    let baseDen: BaseDurationDen = 4;
    if (!VALID_BASE_DENS.has(intTok.value)) {
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_INVALID_DURATION',
        message: `Unsupported duration "${intTok.raw}". Expected one of 1, 2, 4, 8, 16, 32`,
        span: intTok.span,
      });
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
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_TOO_MANY_DOTS',
          message: `At most 2 augmentation dots are supported in MVP (got ${dotsTok.count})`,
          span: dotsTok.span,
        });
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
    dynamics: DynamicAst[];
    hairpins: HairpinMarkAst[];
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
    const dynamics: DynamicAst[] = [];
    const hairpins: HairpinMarkAst[] = [];
    const extraBeams: AstStatement[] = [];
    let endSpan: Span | null = null;

    const pushHostError = (message: string, span: Span): void => {
      if (hostKind === 'spacer') {
        diagnostics.push({ severity: 'error', code: 'PARSE_SPACER_POSTFIX', message, span });
      } else if (hostKind === 'rest') {
        diagnostics.push({ severity: 'error', code: 'PARSE_REST_POSTFIX', message, span });
      }
    };

    const pushArticulation = (kind: ArticulationKind, placement: MarkPlacement, span: Span): void => {
      if (hostKind === 'spacer') {
        pushHostError(`Articulation "${kind}" cannot be attached to a spacer rest`, span);
        return;
      }
      if (hostKind === 'rest' && kind !== 'fermata') {
        pushHostError(`Articulation "${kind}" cannot be attached to a rest`, span);
        return;
      }
      articulations.push({ kind, placement, span });
    };

    const pushDynamic = (kind: DynamicKind, placement: MarkPlacement, span: Span): void => {
      if ((hostKind === 'rest' || hostKind === 'spacer') && !STEADY_DYNAMICS.has(kind)) {
        pushHostError(`Dynamic "\\${kind}" cannot be attached to a ${hostKind}`, span);
        return;
      }
      dynamics.push({ kind, placement, span });
    };

    while (true) {
      const t = peek();
      if (t.type === 'tilde') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Tie "~" cannot be attached to a ${hostKind}`, tok.span);
        } else {
          tie = true;
        }
        continue;
      }
      if (t.type === 'lparen') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Slur "(" cannot be attached to a ${hostKind}`, tok.span);
        } else {
          slurStart = true;
        }
        continue;
      }
      if (t.type === 'rparen') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Slur ")" cannot be attached to a ${hostKind}`, tok.span);
        } else {
          slurEnd = true;
        }
        continue;
      }
      if (t.type === 'lbracket') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Manual beam "[" cannot be attached to a ${hostKind}`, tok.span);
        } else {
          extraBeams.push({ kind: 'beamOpen', span: tok.span });
        }
        continue;
      }
      if (t.type === 'rbracket') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Manual beam "]" cannot be attached to a ${hostKind}`, tok.span);
        } else {
          extraBeams.push({ kind: 'beamClose', span: tok.span });
        }
        continue;
      }
      if (t.type === 'at') {
        const tok = next();
        endSpan = tok.span;
        if (hostKind === 'rest' || hostKind === 'spacer') {
          pushHostError(`Highlight "@tag" cannot be attached to a ${hostKind}`, tok.span);
          if (peek().type === 'ident' || peek().type === 'string') next();
        } else {
          const role = parseRoleOrColor(tok.span);
          if (role) {
            if (highlight !== undefined) {
              diagnostics.push({
                severity: 'warning',
                code: 'PARSE_DUPLICATE_HIGHLIGHT',
                message: 'Duplicate @highlight postfix overwrote earlier tag',
                span: role.span,
              });
            }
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
          if (hostKind === 'spacer') {
            pushHostError('Text label cannot be attached to a spacer rest', strTok.span);
          } else if (placement === 'above') {
            aboveLabels.push(strTok.value);
          } else {
            belowLabels.push(strTok.value);
          }
        } else if (arg.type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          endSpan = intTok.span;
          if (hostKind === 'rest' || hostKind === 'spacer') {
            pushHostError(`Fingering cannot be attached to a ${hostKind}`, intTok.span);
          } else if (intTok.value < 0 || intTok.value > 5) {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_INVALID_FINGERING',
              message: `Invalid fingering "${intTok.raw}". Expected 0..5`,
              span: intTok.span,
            });
          } else {
            fingerings.push({
              digit: intTok.value as FingeringDigit,
              placement,
              span: mergeSpan(opTok.span, intTok.span),
            });
          }
        } else if (arg.type === 'dots') {
          const dotsTok = next() as Extract<Token, { type: 'dots' }>;
          endSpan = dotsTok.span;
          if (dotsTok.count === 1) {
            pushArticulation('staccato', placement, mergeSpan(opTok.span, dotsTok.span));
          } else {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_INVALID_ARTICULATION',
              message: `Expected single "." for staccato after "${placement === 'above' ? '^' : '_'}"`,
              span: mergeSpan(opTok.span, dotsTok.span),
            });
          }
        } else if (arg.type === 'rangle') {
          const tok = next();
          endSpan = tok.span;
          pushArticulation('accent', placement, mergeSpan(opTok.span, tok.span));
        } else if (arg.type === 'minus') {
          const tok = next();
          endSpan = tok.span;
          pushArticulation('tenuto', placement, mergeSpan(opTok.span, tok.span));
        } else if (arg.type === 'caret') {
          const tok = next();
          endSpan = tok.span;
          pushArticulation('marcato', placement, mergeSpan(opTok.span, tok.span));
        } else if (
          arg.type === 'command' &&
          (arg.name === 'fermata' || ALL_DYNAMICS.has(arg.name as DynamicKind))
        ) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          if (cmdTok.name === 'fermata') {
            pushArticulation('fermata', placement, mergeSpan(opTok.span, cmdTok.span));
          } else {
            pushDynamic(cmdTok.name as DynamicKind, placement, mergeSpan(opTok.span, cmdTok.span));
          }
        } else if (arg.type === 'hairpin') {
          const hpTok = next() as Extract<Token, { type: 'hairpin' }>;
          const combinedSpan = mergeSpan(opTok.span, hpTok.span);
          endSpan = hpTok.span;
          if (hpTok.value === 'stop') {
            diagnostics.push({
              severity: 'warning',
              code: 'PARSE_INVALID_HAIRPIN_PLACEMENT',
              message: `Placement prefix "${placement === 'above' ? '^' : '_'}" cannot be applied to hairpin terminator "\\!"; treated as staff-wide stop`,
              span: combinedSpan,
            });
            hairpins.push({ kind: 'stop', placement: 'auto', span: combinedSpan });
          } else {
            hairpins.push({ kind: hpTok.value, placement, span: combinedSpan });
          }
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_ANNOTATION',
            message: `Expected label, fingering, articulation, or dynamic after "${placement === 'above' ? '^' : '_'}"`,
            span: opTok.span,
          });
        }
        continue;
      }
      if (t.type === 'minus') {
        const opTok = next();
        const arg = peek();
        if (arg.type === 'dots') {
          const dotsTok = next() as Extract<Token, { type: 'dots' }>;
          endSpan = dotsTok.span;
          if (dotsTok.count === 1) {
            pushArticulation('staccato', 'auto', mergeSpan(opTok.span, dotsTok.span));
          } else {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_INVALID_ARTICULATION',
              message: `Malformed staccato postfix "-${'.'.repeat(dotsTok.count)}"`,
              span: mergeSpan(opTok.span, dotsTok.span),
            });
          }
        } else if (arg.type === 'rangle') {
          const tok = next();
          endSpan = tok.span;
          pushArticulation('accent', 'auto', mergeSpan(opTok.span, tok.span));
        } else if (arg.type === 'minus') {
          const tok = next();
          endSpan = tok.span;
          pushArticulation('tenuto', 'auto', mergeSpan(opTok.span, tok.span));
        } else if (arg.type === 'caret') {
          const tok = next();
          endSpan = tok.span;
          pushArticulation('marcato', 'auto', mergeSpan(opTok.span, tok.span));
        } else if (arg.type === 'int') {
          const intTok = next() as Extract<Token, { type: 'int' }>;
          endSpan = intTok.span;
          if (hostKind === 'rest' || hostKind === 'spacer') {
            pushHostError(`Fingering cannot be attached to a ${hostKind}`, intTok.span);
          } else if (intTok.value < 0 || intTok.value > 5) {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_INVALID_FINGERING',
              message: `Invalid fingering "-${intTok.raw}". Expected 0..5`,
              span: intTok.span,
            });
          } else {
            fingerings.push({
              digit: intTok.value as FingeringDigit,
              placement: 'above',
              span: mergeSpan(opTok.span, intTok.span),
            });
          }
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_POSTFIX',
            message: 'Expected articulation (., >, -, ^) or fingering 0..5 after "-"',
            span: opTok.span,
          });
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
        if (ALL_DYNAMICS.has(t.name as DynamicKind)) {
          const cmdTok = next() as Extract<Token, { type: 'command' }>;
          endSpan = cmdTok.span;
          pushDynamic(cmdTok.name as DynamicKind, 'auto', cmdTok.span);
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
      dynamics,
      hairpins,
      extraBeams,
      endSpan,
    };
  };

  const parseBlock = (
    openContextSpan: Span
  ): { body: AstStatement[]; endSpan: Span; depthExceeded?: boolean } => {
    const openBrace = peek();
    if (openBrace.type !== 'lbrace') {
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_EXPECTED_LBRACE',
        message: 'Expected "{" to open block',
        span: openContextSpan,
      });
      return { body: [], endSpan: openContextSpan };
    }
    next();
    nestingDepth += 1;
    try {
      if (nestingDepth > MAX_NESTING_DEPTH) {
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_MAX_NESTING_DEPTH',
          message: `Block nesting depth exceeds maximum (${MAX_NESTING_DEPTH})`,
          span: openBrace.span,
        });
        const endSpan = skipBalancedBraces(openBrace.span);
        return { body: [], endSpan, depthExceeded: true };
      }
      const body = parseStatementList(true, false);
      const closeBrace = peek();
      if (closeBrace.type === 'rbrace') {
        const rb = next();
        return { body, endSpan: rb.span };
      }
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_UNCLOSED_BLOCK',
        message: 'Unclosed block "{" missing "}"',
        span: openBrace.span,
      });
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
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_UNKNOWN_CLEF',
              message: `Unsupported clef "${val}". Expected treble, bass, alto, or tenor`,
              span: arg.span,
            });
          }
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_CLEF',
            message: 'Expected clef name after \\clef',
            span: cmd.span,
          });
        }
        break;
      }

      case 'key': {
        const pitchTok = peek();
        if (pitchTok.type !== 'pitch') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_KEY_TONIC',
            message: 'Expected tonic pitch name (e.g. c, g, fis, bes) after \\key',
            span: cmd.span,
          });
          break;
        }
        next();
        if (pitchTok.hasOctaveMarks) {
          diagnostics.push({
            severity: 'warning',
            code: 'PARSE_KEY_OCTAVE_IGNORED',
            message: 'Octave marks on \\key tonic are ignored',
            span: pitchTok.span,
          });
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
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_KEY_MODE',
            message: 'Expected \\major or \\minor after \\key tonic',
            span: modeTok.span,
          });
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
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_TIME_NUM',
            message: 'Expected positive integer numerator (or C / C|) after \\time',
            span: numTok.span,
          });
          break;
        }
        next();

        const numValid =
          Number.isSafeInteger(numTok.value) &&
          numTok.value >= 1 &&
          numTok.value <= MAX_TIME_NUMERATOR;
        if (!numValid) {
          const rawPreview =
            numTok.raw.length > 24 ? `${numTok.raw.slice(0, 24)}...` : numTok.raw;
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_TIME_NUM',
            message: `Time signature numerator must be an integer in [1, ${MAX_TIME_NUMERATOR}] (got ${rawPreview})`,
            span: numTok.span,
          });
        }

        const slashTok = peek();
        if (slashTok.type !== 'slash') {
          if (numValid) {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_EXPECTED_TIME_SLASH',
              message: 'Expected "/" in \\time numerator/denominator',
              span: slashTok.span,
            });
          }
          break;
        }
        next();

        const denTok = peek();
        if (denTok.type !== 'int' || !VALID_TIME_DENS.has(denTok.value)) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_TIME_DEN',
            message: 'Time signature denominator must be a power of 2 (1, 2, 4, 8, 16, 32, 64)',
            span: denTok.span,
          });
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
          if (durTok.type === 'dots') {
            next();
          }
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_PARTIAL_DURATION',
            message:
              'Expected explicit duration (1, 2, 4, 8, 16, 32 with optional . or ..) after \\partial',
            span: durTok.type === 'eof' ? cmd.span : durTok.span,
          });
          break;
        }
        const intTok = next() as Extract<Token, { type: 'int' }>;
        let dots: 0 | 1 | 2 = 0;
        let endSpan = intTok.span;
        let dotsInvalid = false;
        if (peek().type === 'dots') {
          const dotsTok = next() as Extract<Token, { type: 'dots' }>;
          endSpan = dotsTok.span;
          if (dotsTok.count > 2) {
            dotsInvalid = true;
          } else {
            dots = dotsTok.count as 1 | 2;
          }
        }
        if (!VALID_BASE_DENS.has(intTok.value) || dotsInvalid) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_PARTIAL_DURATION',
            message: `Invalid \\partial duration "${intTok.raw}". Expected 1, 2, 4, 8, 16, or 32 with up to 2 dots`,
            span: mergeSpan(intTok.span, endSpan),
          });
          break;
        }
        out.push({
          kind: 'partial',
          duration: {
            baseDen: intTok.value as BaseDurationDen,
            dots,
            span: mergeSpan(intTok.span, endSpan),
          },
          span: mergeSpan(cmd.span, endSpan),
        });
        break;
      }

      case 'bar': {
        const arg = peek();
        if (arg.type !== 'string') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_BAR_STRING',
            message: 'Expected barline string literal ("|", "||", "|.", "|:", ":|", ":|:") after \\bar',
            span: cmd.span,
          });
          break;
        }
        next();
        if (!VALID_BARLINES.has(arg.value as BarlineKind)) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_UNSUPPORTED_BARLINE',
            message: `Unsupported barline "${arg.value}". Supported: "|", "||", "|.", "|:", ":|", ":|:"`,
            span: arg.span,
          });
          break;
        }
        out.push({
          kind: 'bar',
          barline: arg.value as BarlineKind,
          explicit: true,
          span: mergeSpan(cmd.span, arg.span),
        });
        break;
      }

      case 'tuplet': {
        const numTok = peek();
        if (numTok.type !== 'int') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_TUPLET_RATIO',
            message: 'Expected N/M ratio after \\tuplet',
            span: cmd.span,
          });
          break;
        }
        next();
        const slashTok = peek();
        if (slashTok.type !== 'slash') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_TUPLET_RATIO',
            message: 'Expected "/" in \\tuplet N/M ratio',
            span: slashTok.span,
          });
          break;
        }
        next();
        const denTok = peek();
        if (denTok.type !== 'int') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_TUPLET_RATIO',
            message: 'Expected positive integer M in \\tuplet N/M',
            span: denTok.span,
          });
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
          const numPreview =
            numTok.raw.length > 24 ? `${numTok.raw.slice(0, 24)}...` : numTok.raw;
          const denPreview =
            denTok.raw.length > 24 ? `${denTok.raw.slice(0, 24)}...` : denTok.raw;
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_INVALID_TUPLET_RATIO',
            message: `Tuplet ratio ${numPreview}/${denPreview} requires integers N in [2, 1024] and M in [1, 1024]`,
            span: mergeSpan(numTok.span, denTok.span),
          });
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
              diagnostics.push({
                severity: 'error',
                code: 'PARSE_MAX_NESTING_DEPTH',
                message: `Block nesting depth exceeds maximum (${MAX_NESTING_DEPTH})`,
                span: open.span,
              });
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
                diagnostics.push({
                  severity: 'error',
                  code: 'PARSE_UNCLOSED_POLYPHONY',
                  message: 'Unclosed "<<" in \\grandStaff',
                  span: open.span,
                });
                endSpan = peek().span;
              }
            }
          } finally {
            nestingDepth -= 1;
          }
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_LBRACE',
            message: 'Expected "{" or "<<" after \\grandStaff',
            span: cmd.span,
          });
        }

        const staves: Extract<AstStatement, { kind: 'staff' }>[] = [];
        for (const st of rawBody) {
          if (st.kind === 'staff') {
            staves.push(st);
          } else {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_EXPECTED_STAFF_IN_GRANDSTAFF',
              message: 'Only \\staff { ... } blocks are allowed directly inside \\grandStaff',
              span: st.span,
            });
          }
        }
        if (staves.length === 0) {
          if (!depthExceeded) {
            diagnostics.push({
              severity: 'error',
              code: 'PARSE_EMPTY_GRANDSTAFF',
              message: '\\grandStaff must contain at least one \\staff { ... } block',
              span: mergeSpan(cmd.span, endSpan),
            });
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
        if (cmd.name === 'fermata' || ALL_DYNAMICS.has(cmd.name as DynamicKind)) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_ORPHAN_POSTFIX',
            message: `\\${cmd.name} must follow a note, chord, rest${cmd.name === 'fermata' ? '' : ', or spacer'}`,
            span: cmd.span,
          });
        } else {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_UNKNOWN_COMMAND',
            message: `Unknown command "\\${cmd.name}"`,
            span: cmd.span,
          });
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
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_INVALID_CHORD_TOKEN',
        message: 'Only pitch names (with optional !/?/@tag) are allowed inside <...>',
        span: bad.span,
      });
    }

    if (!closed) {
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_UNCLOSED_CHORD',
        message: 'Unclosed chord "<" missing ">"',
        span: open.span,
      });
    }

    const duration = parseOptionalDuration();
    if (duration) endSpan = duration.span;

    const post = parsePostfixes('chord');
    if (post.endSpan) endSpan = post.endSpan;

    if (pitches.length === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_EMPTY_CHORD',
        message: 'Chord <> must contain at least one pitch',
        span: mergeSpan(open.span, endSpan),
      });
      return;
    }

    out.push({
      kind: 'chord',
      pitches,
      duration,
      tie: post.tie || undefined,
      slurStart: post.slurStart || undefined,
      slurEnd: post.slurEnd || undefined,
      highlight: post.highlight,
      aboveLabels: post.aboveLabels.length > 0 ? post.aboveLabels : undefined,
      belowLabels: post.belowLabels.length > 0 ? post.belowLabels : undefined,
      fingerings: post.fingerings.length > 0 ? post.fingerings : undefined,
      articulations: post.articulations.length > 0 ? post.articulations : undefined,
      dynamics: post.dynamics.length > 0 ? post.dynamics : undefined,
      hairpins: post.hairpins.length > 0 ? post.hairpins : undefined,
      span: mergeSpan(open.span, endSpan),
    });
    out.push(...post.extraBeams);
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
            tie: post.tie || undefined,
            slurStart: post.slurStart || undefined,
            slurEnd: post.slurEnd || undefined,
            highlight: post.highlight,
            aboveLabels: post.aboveLabels.length > 0 ? post.aboveLabels : undefined,
            belowLabels: post.belowLabels.length > 0 ? post.belowLabels : undefined,
            fingerings: post.fingerings.length > 0 ? post.fingerings : undefined,
            articulations: post.articulations.length > 0 ? post.articulations : undefined,
            dynamics: post.dynamics.length > 0 ? post.dynamics : undefined,
            hairpins: post.hairpins.length > 0 ? post.hairpins : undefined,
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
            aboveLabels: post.aboveLabels.length > 0 ? post.aboveLabels : undefined,
            belowLabels: post.belowLabels.length > 0 ? post.belowLabels : undefined,
            articulations: post.articulations.length > 0 ? post.articulations : undefined,
            dynamics: post.dynamics.length > 0 ? post.dynamics : undefined,
            hairpins: post.hairpins.length > 0 ? post.hairpins : undefined,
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
            span: mergeSpan(st.span, endSpan),
          });
          break;
        }
        case 'ldangle': {
          const open = next();
          nestingDepth += 1;
          try {
            if (nestingDepth > MAX_NESTING_DEPTH) {
              diagnostics.push({
                severity: 'error',
                code: 'PARSE_MAX_NESTING_DEPTH',
                message: `Block nesting depth exceeds maximum (${MAX_NESTING_DEPTH})`,
                span: open.span,
              });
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
              diagnostics.push({
                severity: 'error',
                code: 'PARSE_UNCLOSED_POLYPHONY',
                message: 'Unclosed polyphony block "<<" missing ">>"',
                span: open.span,
              });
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
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_UNEXPECTED_RBRACE',
            message: 'Unexpected "}" outside block',
            span: stray.span,
          });
          break;
        }
        case 'hairpin': {
          const strayHp = next() as Extract<Token, { type: 'hairpin' }>;
          const sym = strayHp.value === 'cresc' ? '\\<' : strayHp.value === 'dim' ? '\\>' : '\\!';
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_ORPHAN_POSTFIX',
            message: `${sym} must follow a note, chord, rest, or spacer`,
            span: strayHp.span,
          });
          break;
        }
        default: {
          const bad = next();
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_UNEXPECTED_TOKEN',
            message: `Unexpected token "${bad.type}"`,
            span: bad.span,
          });
        }
      }
    }
    return out;
  };

  const statements = parseStatementList(false);
  return { statements, diagnostics };
}
