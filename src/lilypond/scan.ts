export const MAX_EXPANDED_CHARS = 65_536;
const MAX_VARS = 32;
const MAX_EXPANSION_DEPTH = 8;
const lexeme = /\s+|%\{|%[^\r\n]*|\\(?:[\\()<>!]|[a-z]*)|[a-z](?:[a-z]|-(?=[a-z]))*[',]*|\d+|\.+|<<|>>|\|[.|:]?|:\|:?|[\s\S]/iy;
const schemeAtom = /['#+-]?[a-z0-9][a-z0-9-]*(?:[./]\d+)?/iy;
// Lowering uses NUL for deferred rests outside quoted strings.
export const quotedOrRest = /"(?:[^"\\]|\\[\s\S])*"|\0/g;

export interface Token {
  readonly tokenText: string;
  readonly sourceOffset: number;
  readonly english: boolean;
}

export function tokenTextAt(tokens: readonly Token[], index: number): string {
  const token = tokens[index];
  return token ? token.tokenText : '';
}

export function fail(reason: string): never {
  throw new Error(reason);
}

export function isLetter(text: string): boolean {
  return /^[a-z]/i.test(text);
}

function stringEnd(source: string, start: number): number {
  quotedOrRest.lastIndex = start;
  if (quotedOrRest.exec(source)?.index !== start) fail('Unclosed string');
  return quotedOrRest.lastIndex;
}

function schemeEnd(source: string, start: number): number {
  const first = source[start + 1];
  if (source[start] === '$' || first === '(' || first === '{') fail('Executable Scheme');
  if (first === '"') return stringEnd(source, start + 1);
  let i = start + 1;
  if (source.startsWith("'(", i)) {
    let depth = 1;
    for (i += 2; i < source.length; i++) {
      const ch = source[i];
      if (ch === '"') i = stringEnd(source, i) - 1;
      if ('#$;'.includes(ch!)) fail('Unsupported Scheme literal');
      if (ch === '(') depth++;
      if (ch === ')' && --depth === 0) return i + 1;
    }
    return fail('Unclosed Scheme literal');
  }
  schemeAtom.lastIndex = i;
  if (!schemeAtom.test(source)) fail('Unsupported Scheme literal');
  return schemeAtom.lastIndex;
}

export function scan(source: string): Token[] {
  if (source.length > MAX_EXPANDED_CHARS) fail('Input exceeds 65,536 code units');
  const tokens: Token[] = [];
  let english = false;
  let previous = '';
  for (let i = 0; i < source.length;) {
    const start = i;
    lexeme.lastIndex = i;
    let [text] = lexeme.exec(source)!;
    i = lexeme.lastIndex;
    if (text === '%{') {
      const end = source.indexOf('%}', i);
      if (end < 0) fail('Unclosed block comment');
      i = end + 2;
    }
    if (text[0] === '%' || !text.trim()) continue;
    if (text === '"' || text === '#' || text === '$') {
      i = text === '"' ? stringEnd(source, start) : schemeEnd(source, start);
      text = source.slice(start, i);
    }
    if (text === '\\include') fail('\\include is unsupported');
    if (previous === '\\language') {
      if (text !== '"nederlands"' && text !== '"english"') fail('Unsupported pitch language ' + text);
      english = text === '"english"';
    }
    tokens.push({ tokenText: text, sourceOffset: start, english });
    previous = text;
  }
  return tokens;
}

interface Binding {
  readonly sourceOffset: number;
  readonly boundTokens: readonly Token[];
}

function collectBindings(tokens: readonly Token[], bindings: Map<string, Binding>): Token[] {
  const music: Token[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const name = token.tokenText;
    const rhs = tokenTextAt(tokens, i + 2);
    if (depth === 0 && isLetter(name) && tokenTextAt(tokens, i + 1) === '=' &&
        (rhs === '{' || rhs === '\\relative')) {
      if (bindings.has(name)) fail('Duplicate variable');
      if (bindings.size === MAX_VARS) fail('Too many variables');
      const start = i + 2;
      i = rhs === '{' ? start : start + (tokenTextAt(tokens, start + 1) === '{' ? 1 : 2);
      if (tokenTextAt(tokens, i) !== '{') fail('Expected variable body');
      let braces = 1;
      while (braces > 0 && ++i < tokens.length) {
        if (tokens[i]!.tokenText === '{') braces++;
        if (tokens[i]!.tokenText === '}') braces--;
      }
      if (braces) fail('Unclosed variable');
      bindings.set(name, { sourceOffset: token.sourceOffset, boundTokens: tokens.slice(start, i + 1) });
      continue;
    }
    if (name === '{' || name === '<<') depth++;
    if (name === '}' || name === '>>') depth--;
    music.push(token);
  }
  return music;
}

export function expandVariables(tokens: readonly Token[]): Token[] {
  const bindings = new Map<string, Binding>();
  const music = collectBindings(tokens, bindings);
  if (!bindings.size) return music;
  const result: Token[] = [];
  let budget = MAX_EXPANDED_CHARS;
  const visit = (body: readonly Token[], depth: number, owner?: number): void => {
    if (depth > MAX_EXPANSION_DEPTH) fail('Variable expansion depth exceeded');
    for (const token of body) {
      // Charge references before looking up their names, even in unused bindings.
      budget -= token.tokenText.length;
      if (budget < 0) fail('Variable expansion size exceeded');
      const ref = token.tokenText[0] === '\\' ? bindings.get(token.tokenText.slice(1)) : undefined;
      if (ref) {
        // Backward references form an acyclic graph, including in unused definitions.
        if (ref.sourceOffset >= (owner ?? token.sourceOffset)) fail('Forward or cyclic variable reference');
        visit(ref.boundTokens, depth + 1, ref.sourceOffset);
      } else if (keep) result.push(token);
    }
  };
  let keep = false;
  for (const { sourceOffset, boundTokens } of bindings.values()) visit(boundTokens, 1, sourceOffset);
  keep = true;
  visit(music, 0);
  return result;
}
