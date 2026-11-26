import type { Alteration, BarlineKind, Diagnostic, PitchLetter, Position, Span } from './ast.js';

export type Token =
  | { readonly type: 'command'; readonly name: string; readonly span: Span }
  | { readonly type: 'string'; readonly value: string; readonly unclosed?: boolean; readonly span: Span }
  | {
      readonly type: 'pitch';
      readonly letter: PitchLetter;
      readonly alter: Alteration;
      readonly octave: number;
      readonly hasOctaveMarks: boolean;
      readonly raw: string;
      readonly span: Span;
    }
  | { readonly type: 'rest'; readonly span: Span }
  | { readonly type: 'spacer'; readonly span: Span }
  | { readonly type: 'ident'; readonly value: string; readonly span: Span }
  | { readonly type: 'int'; readonly value: number; readonly raw: string; readonly span: Span }
  | { readonly type: 'dots'; readonly count: number; readonly span: Span }
  | { readonly type: 'barline'; readonly value: BarlineKind; readonly span: Span }
  | { readonly type: 'ldangle'; readonly span: Span }
  | { readonly type: 'rdangle'; readonly span: Span }
  | { readonly type: 'hairpin'; readonly value: 'cresc' | 'dim' | 'stop'; readonly span: Span }
  | { readonly type: 'langle'; readonly span: Span }
  | { readonly type: 'rangle'; readonly span: Span }
  | { readonly type: 'doubleBackslash'; readonly span: Span }
  | { readonly type: 'lbracket'; readonly span: Span }
  | { readonly type: 'rbracket'; readonly span: Span }
  | { readonly type: 'lbrace'; readonly span: Span }
  | { readonly type: 'rbrace'; readonly span: Span }
  | { readonly type: 'lparen'; readonly span: Span }
  | { readonly type: 'rparen'; readonly span: Span }
  | { readonly type: 'tilde'; readonly span: Span }
  | { readonly type: 'bang'; readonly span: Span }
  | { readonly type: 'question'; readonly span: Span }
  | { readonly type: 'at'; readonly span: Span }
  | { readonly type: 'caret'; readonly span: Span }
  | { readonly type: 'underscore'; readonly span: Span }
  | { readonly type: 'minus'; readonly span: Span }
  | { readonly type: 'slash'; readonly span: Span }
  | { readonly type: 'equals'; readonly span: Span }
  | { readonly type: 'eof'; readonly span: Span };

export const MAX_INPUT_LENGTH = 65536;

const PITCH_RE = /^([a-g])(isis|eses|is|es)?$/;

function alterFromSuffix(suffix: string | undefined): Alteration {
  switch (suffix) {
    case 'isis':
      return 2;
    case 'is':
      return 1;
    case 'es':
      return -1;
    case 'eses':
      return -2;
    default:
      return 0;
  }
}

export function tokenize(source: string): {
  tokens: Token[];
  diagnostics: Diagnostic[];
  truncated: boolean;
} {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  const truncated = source.length > MAX_INPUT_LENGTH;
  const input = truncated ? source.slice(0, MAX_INPUT_LENGTH) : source;

  let offset = 0;
  let line = 1;
  let column = 1;

  const pos = (): Position => ({ line, column, offset });

  const advance = (count = 1): void => {
    for (let i = 0; i < count && offset < input.length; i++) {
      if (input[offset] === '\n') {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      offset += 1;
    }
  };

  while (offset < input.length) {
    const ch = input[offset]!;

    if (/\s/.test(ch)) {
      advance();
      continue;
    }

    if (ch === '%') {
      while (offset < input.length && input[offset] !== '\n') {
        advance();
      }
      continue;
    }

    const start = pos();

    if (ch === '\\') {
      const nextCh = input[offset + 1];
      if (nextCh === '\\') {
        advance(2);
        tokens.push({ type: 'doubleBackslash', span: { start, end: pos() } });
        continue;
      }
      if (nextCh === '<' || nextCh === '>' || nextCh === '!') {
        advance(2);
        tokens.push({
          type: 'hairpin',
          value: nextCh === '<' ? 'cresc' : nextCh === '>' ? 'dim' : 'stop',
          span: { start, end: pos() },
        });
        continue;
      }
      advance();
      const nameStart = offset;
      while (offset < input.length && /[a-zA-Z]/.test(input[offset]!)) {
        advance();
      }
      const name = input.slice(nameStart, offset);
      const span: Span = { start, end: pos() };
      if (name.length === 0) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX_EMPTY_COMMAND',
          message: 'Expected command name after "\\"',
          span,
        });
      } else {
        tokens.push({ type: 'command', name, span });
      }
      continue;
    }

    if (ch === '"') {
      advance();
      let value = '';
      let closed = false;
      while (offset < input.length) {
        const cur = input[offset]!;
        if (cur === '"') {
          advance();
          closed = true;
          break;
        }
        if (cur === '\n' || cur === '\r') {
          break;
        }
        if (cur === '\\' && offset + 1 < input.length) {
          const escNext = input[offset + 1]!;
          advance();
          if (escNext === '\n' || escNext === '\r') {
            break;
          }
          value += escNext;
          advance();
          continue;
        }
        value += cur;
        advance();
      }
      const span: Span = { start, end: pos() };
      if (!closed) {
        diagnostics.push({
          severity: 'error',
          code: 'LEX_UNCLOSED_STRING',
          message: 'Unterminated string literal',
          span,
        });
      }
      tokens.push({ type: 'string', value, ...(closed ? {} : { unclosed: true }), span });
      continue;
    }

    if (ch === ':') {
      if (input.slice(offset, offset + 3) === ':|:') {
        advance(3);
        tokens.push({ type: 'barline', value: ':|:', span: { start, end: pos() } });
      } else if (input.slice(offset, offset + 2) === ':|') {
        advance(2);
        tokens.push({ type: 'barline', value: ':|', span: { start, end: pos() } });
      } else {
        advance();
        diagnostics.push({
          severity: 'error',
          code: 'LEX_UNEXPECTED_CHAR',
          message: 'Unexpected character ":" (expected :| or :|:)',
          span: { start, end: pos() },
        });
      }
      continue;
    }

    if (ch === '|') {
      if (input.slice(offset, offset + 2) === '|:') {
        advance(2);
        tokens.push({ type: 'barline', value: '|:', span: { start, end: pos() } });
      } else if (input.slice(offset, offset + 2) === '|.') {
        advance(2);
        tokens.push({ type: 'barline', value: '|.', span: { start, end: pos() } });
      } else if (input.slice(offset, offset + 2) === '||') {
        advance(2);
        tokens.push({ type: 'barline', value: '||', span: { start, end: pos() } });
      } else {
        advance();
        tokens.push({ type: 'barline', value: '|', span: { start, end: pos() } });
      }
      continue;
    }

    if (ch === '<' && input[offset + 1] === '<') {
      advance(2);
      tokens.push({ type: 'ldangle', span: { start, end: pos() } });
      continue;
    }
    if (ch === '>' && input[offset + 1] === '>') {
      advance(2);
      tokens.push({ type: 'rdangle', span: { start, end: pos() } });
      continue;
    }

    const singleMap: Record<string, Token['type']> = {
      '<': 'langle',
      '>': 'rangle',
      '[': 'lbracket',
      ']': 'rbracket',
      '{': 'lbrace',
      '}': 'rbrace',
      '(': 'lparen',
      ')': 'rparen',
      '~': 'tilde',
      '!': 'bang',
      '?': 'question',
      '@': 'at',
      '^': 'caret',
      '_': 'underscore',
      '-': 'minus',
      '/': 'slash',
      '=': 'equals',
    };
    const singleType = singleMap[ch];
    if (singleType) {
      advance();
      tokens.push({ type: singleType, span: { start, end: pos() } } as Token);
      continue;
    }

    if (ch === '.') {
      const dotStart = offset;
      while (offset < input.length && input[offset] === '.') {
        advance();
      }
      tokens.push({
        type: 'dots',
        count: offset - dotStart,
        span: { start, end: pos() },
      });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const numStart = offset;
      while (offset < input.length && /[0-9]/.test(input[offset]!)) {
        advance();
      }
      const raw = input.slice(numStart, offset);
      const parsed = Number.parseInt(raw, 10);
      const value = Number.isSafeInteger(parsed) ? parsed : Number.MAX_SAFE_INTEGER + 1;
      tokens.push({
        type: 'int',
        value,
        raw,
        span: { start, end: pos() },
      });
      continue;
    }

    if (/[a-zA-Z]/.test(ch)) {
      const wordStart = offset;
      while (offset < input.length && /[a-zA-Z]/.test(input[offset]!)) {
        advance();
      }
      const word = input.slice(wordStart, offset);

      if (word === 'r') {
        tokens.push({ type: 'rest', span: { start, end: pos() } });
        continue;
      }
      if (word === 's') {
        tokens.push({ type: 'spacer', span: { start, end: pos() } });
        continue;
      }

      const pitchMatch = PITCH_RE.exec(word);
      if (pitchMatch) {
        const letter = pitchMatch[1] as PitchLetter;
        const alter = alterFromSuffix(pitchMatch[2]);
        let upCount = 0;
        let downCount = 0;
        let mixed = false;
        while (offset < input.length && (input[offset] === "'" || input[offset] === ',')) {
          if (input[offset] === "'") {
            if (downCount > 0) mixed = true;
            upCount += 1;
          } else {
            if (upCount > 0) mixed = true;
            downCount += 1;
          }
          advance();
        }
        const span: Span = { start, end: pos() };
        if (mixed) {
          diagnostics.push({
            severity: 'error',
            code: 'LEX_MIXED_OCTAVE_MARKS',
            message: `Cannot mix "'" and "," octave marks on pitch "${word}"`,
            span,
          });
        }
        tokens.push({
          type: 'pitch',
          letter,
          alter,
          octave: 3 + upCount - downCount,
          hasOctaveMarks: upCount > 0 || downCount > 0,
          raw: word,
          span,
        });
        continue;
      }

      tokens.push({ type: 'ident', value: word, span: { start, end: pos() } });
      continue;
    }

    advance();
    diagnostics.push({
      severity: 'error',
      code: 'LEX_UNEXPECTED_CHAR',
      message: `Unexpected character "${ch}"`,
      span: { start, end: pos() },
    });
  }

  const eofPos = pos();
  if (truncated) {
    diagnostics.push({
      severity: 'error',
      code: 'LEX_INPUT_TOO_LONG',
      message: `Input length (${source.length}) exceeds maximum (${MAX_INPUT_LENGTH}); truncated`,
      span: { start: eofPos, end: eofPos },
    });
  }
  tokens.push({ type: 'eof', span: { start: eofPos, end: eofPos } });
  return { tokens, diagnostics, truncated };
}
