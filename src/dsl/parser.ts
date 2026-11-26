import type {
  AstDocument,
  AstDuration,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  Span,
} from './ast.js';
import { tokenize, type Token } from './lexer.js';

const VALID_BASE_DENS = new Set([1, 2, 4, 8, 16, 32]);
const VALID_TIME_DENS = new Set([1, 2, 4, 8, 16, 32, 64]);
const VALID_CLEFS = new Set<ClefName>(['treble', 'bass', 'alto', 'tenor']);
const VALID_BARLINES = new Set<BarlineKind>(['|', '||', '|.']);

function mergeSpan(a: Span, b: Span): Span {
  return { start: a.start, end: b.end };
}

export function parse(source: string): AstDocument {
  const { tokens, diagnostics: lexDiags } = tokenize(source);
  const diagnostics: Diagnostic[] = [...lexDiags];
  const statements: AstStatement[] = [];

  let idx = 0;
  const peek = (): Token => tokens[idx] ?? tokens[tokens.length - 1]!;
  const next = (): Token => {
    const t = peek();
    if (t.type !== 'eof') idx += 1;
    return t;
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

  const parseCommand = (): void => {
    const cmd = next() as Extract<Token, { type: 'command' }>;
    switch (cmd.name) {
      case 'clef': {
        const arg = peek();
        if (arg.type === 'ident' || arg.type === 'string') {
          const val = (next() as Extract<Token, { type: 'ident' | 'string' }>).value;
          if (VALID_CLEFS.has(val as ClefName)) {
            statements.push({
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
          statements.push({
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
        const numTok = peek();
        if (numTok.type !== 'int' || numTok.value <= 0) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_TIME_NUM',
            message: 'Expected positive integer numerator after \\time',
            span: numTok.span,
          });
          break;
        }
        next();

        const slashTok = peek();
        if (slashTok.type !== 'slash') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_TIME_SLASH',
            message: 'Expected "/" in \\time numerator/denominator',
            span: slashTok.span,
          });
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

        statements.push({
          kind: 'time',
          numerator: numTok.value,
          denominator: denTok.value,
          span: mergeSpan(cmd.span, denTok.span),
        });
        break;
      }

      case 'bar': {
        const arg = peek();
        if (arg.type !== 'string') {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_EXPECTED_BAR_STRING',
            message: 'Expected barline string literal ("|", "||", or "|.") after \\bar',
            span: cmd.span,
          });
          break;
        }
        next();
        if (!VALID_BARLINES.has(arg.value as BarlineKind)) {
          diagnostics.push({
            severity: 'error',
            code: 'PARSE_UNSUPPORTED_BARLINE',
            message: `Unsupported barline "${arg.value}". MVP supports "|", "||", "|."`,
            span: arg.span,
          });
          break;
        }
        statements.push({
          kind: 'bar',
          barline: arg.value as BarlineKind,
          explicit: true,
          span: mergeSpan(cmd.span, arg.span),
        });
        break;
      }

      default: {
        diagnostics.push({
          severity: 'error',
          code: 'PARSE_UNKNOWN_COMMAND',
          message: `Unknown command "\\${cmd.name}"`,
          span: cmd.span,
        });
      }
    }
  };

  const parseChord = (): void => {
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
        pitches.push({
          letter: pt.letter,
          alter: pt.alter,
          octave: pt.octave,
          span: pt.span,
        });
        continue;
      }
      if (t.type === 'barline' || t.type === 'command') {
        break;
      }
      const bad = next();
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_INVALID_CHORD_TOKEN',
        message: 'Only pitch names are allowed inside <...>',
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

    if (pitches.length === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'PARSE_EMPTY_CHORD',
        message: 'Chord <> must contain at least one pitch',
        span: mergeSpan(open.span, endSpan),
      });
      return;
    }

    statements.push({
      kind: 'chord',
      pitches,
      duration,
      span: mergeSpan(open.span, endSpan),
    });
  };

  while (peek().type !== 'eof') {
    const t = peek();
    switch (t.type) {
      case 'command':
        parseCommand();
        break;
      case 'barline': {
        const bt = next() as Extract<Token, { type: 'barline' }>;
        statements.push({ kind: 'bar', barline: bt.value, explicit: true, span: bt.span });
        break;
      }
      case 'pitch': {
        const pt = next() as Extract<Token, { type: 'pitch' }>;
        const duration = parseOptionalDuration();
        const span = duration ? mergeSpan(pt.span, duration.span) : pt.span;
        statements.push({
          kind: 'note',
          pitch: {
            letter: pt.letter,
            alter: pt.alter,
            octave: pt.octave,
            span: pt.span,
          },
          duration,
          span,
        });
        break;
      }
      case 'rest': {
        const rt = next() as Extract<Token, { type: 'rest' }>;
        const duration = parseOptionalDuration();
        const span = duration ? mergeSpan(rt.span, duration.span) : rt.span;
        statements.push({ kind: 'rest', duration, span });
        break;
      }
      case 'langle':
        parseChord();
        break;
      case 'lbracket': {
        const lb = next();
        statements.push({ kind: 'beamOpen', span: lb.span });
        break;
      }
      case 'rbracket': {
        const rb = next();
        statements.push({ kind: 'beamClose', span: rb.span });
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

  return { statements, diagnostics };
}
