import { expandVariables, fail, isLetter, MAX_EXPANDED_CHARS, quotedOrRest, scan, tokenTextAt, type Token } from './scan.js';

export interface LilyPondImportResult {
  readonly ok: boolean;
  readonly source: string;
  readonly omitted: readonly string[];
  readonly reason?: string;
}

const MAX_MEASURE_REST_MULT = 32;
const MAX_NESTING = 24;
const metadata = /^(?:header|layout|midi|paper|with)$/;
const inert = /^(?:(?:numeric|default)TimeSignature|noBreak|(?:page|noPage)Break|(?:slur|tie|dynamic)(?:Up|Down|Neutral)|voice(?:Three|Four))$/;
const settings = /^(?:instrumentName|shortInstrumentName|midiInstrument|autoBeaming|midi(?:Minimum|Maximum)Volume|currentBarNumber)$/;
const omittedBlocks = /^(?:addlyrics|lyricmode|chordmode|chords)$/;
const omittedMarks = /^(?:trillSpan|(?:start|stop)TrillSpan|glissando|unaCorda|treCorde|espressivo|segno|coda)$/;
const native = /^(?:cadenza(?:On|Off)|break|voice(?:One|Two)|oneVoice|fermata|trill|prall|mordent|turn|breathe|caesura|p{1,3}|mp|mf|f{1,3}|sf|sfz|sffff|fp|arpeggio(?:Up|Down)?|sustain(?:On|Off))$/;
const barlines = /^(?:\|[|.:]?|:\|:?)$/;
const expressions = /^(?:\{|<<|\\(?:new|absolute|relative))$/;
type Meter = number | [Meter];
type MeasureRest = [meter: Meter, duration: number, count: number];

function isPowerOfTwo(value: number, max: number): boolean {
  return value > 0 && value <= max && (value & (value - 1)) === 0;
}

function quoted(text: string): boolean {
  return text[0] === '"';
}

function unsupported(feature: string): never {
  return fail('Unsupported ' + feature);
}

function checkOutputSize(size: number): void {
  if (size > MAX_EXPANDED_CHARS) fail('Expanded output size exceeded');
}

function pitch({ tokenText: text, english }: Token): string | undefined {
  if (english) {
    const match = /^([a-g])(ss?|ff?)?([',]*)$/.exec(text);
    if (!match) return;
    const [, letter, suffix, marks] = match;
    return suffix ? letter! + (suffix[0] === 's' ? 'is' : 'es').repeat(suffix.length) + marks! : text;
  }
  if (/^[a-g](?:(?:is){1,2}|(?:es){1,2})?[',]*$/.test(text)) return text;
  if (/^[ae]s[',]*$/.test(text)) return text[0] + 'es' + text.slice(2);
}

class Output {
  declare private readonly parts: string[];
  declare private previousTokenEnd: number;

  constructor() {
    this.parts = [];
    this.previousTokenEnd = -1;
  }

  writeFragment(text: string, token?: Token): void {
    if (!text) return;
    this.parts.push((this.parts.length && (!token || token.sourceOffset !== this.previousTokenEnd) ? ' ' : '') + text);
    this.previousTokenEnd = token ? token.sourceOffset + token.tokenText.length : -1;
  }

  get notation(): string {
    const source = this.parts.join('');
    checkOutputSize(source.length);
    return source;
  }

  bar(text: string): void {
    const last = (this.parts[this.parts.length - 1] || '').trim();
    if (last === '|' && text !== '|') {
      this.parts.pop();
    } else if (text === '|' && barlines.test(last)) return;
    this.writeFragment(text);
  }
}

function importTokens(tokens: readonly Token[]): LilyPondImportResult {
  let index = 0;
  let scores = 0;
  let relative = 0;
  let meter: Meter = 1;
  let repeating = false;
  let events = 0;
  let staves = 0;
  const rests: MeasureRest[] = [];
  const omitted = new Set<string>();

  function peek(offset = 0): string {
    return tokenTextAt(tokens, index + offset);
  }

  function take(expected?: string): Token {
    const token = tokens[index++];
    if (!token || (expected && token.tokenText !== expected)) fail('Expected ' + (expected || 'more input'));
    return token;
  }

  function eat(text: string): boolean {
    if (peek() !== text) return false;
    index++;
    return true;
  }

  function takeDots(): string {
    return peek()[0] === '.' ? take().tokenText : '';
  }

  function takeString(): string {
    const { tokenText: text } = take();
    if (!quoted(text)) fail('Expected string');
    return text;
  }

  function skipBlock(layout?: boolean): void {
    take('{');
    let depth = 1;
    while (depth > 0) {
      const { tokenText: text } = take();
      if (layout && text.includes('measureLength')) unsupported('layout measureLength');
      if (text === '{') depth++;
      if (text === '}') depth--;
    }
  }

  function property(): string {
    let name: string;
    do {
      name = take().tokenText;
      if (!isLetter(name)) fail('Expected property');
    } while (eat('.'));
    return name;
  }

  function skipValue(): void {
    const { tokenText: text } = take();
    if (quoted(text) || text.startsWith('#')) return;
    if (text === '\\markup') {
      if (quoted(peek())) take();
      else skipBlock();
      return;
    }
    const start = text === '-' || text === '+' ? take().tokenText : text;
    if (!/^\d/.test(start)) unsupported('property value');
    if (peek() === '.' && /^\d/.test(peek(1))) index += 2;
  }

  function ignore(command: string): boolean {
    const once = command === 'once';
    if (once) {
      const next = take().tokenText;
      if (next[0] !== '\\') unsupported('\\once');
      command = next.slice(1);
    }
    if (inert.test(command)) return true;
    if (metadata.test(command)) skipBlock(command === 'layout');
    else if (command === 'version') takeString();
    else if (command === 'barNumberCheck') schemeInteger();
    else if (/^(?:revert|tweak|override|set)$/.test(command)) {
      const name = property();
      if (command === 'revert') return true;
      if (command === 'set' && !settings.test(name)) unsupported(`\\set property ${name}`);
      if (command !== 'tweak') take('=');
      skipValue();
    } else if (once) unsupported('\\once');
    else return false;
    return true;
  }

  function schemeInteger(): number {
    let value = take().tokenText.replace('#', '');
    if (value === '-') value += take().tokenText;
    const number = Number(value);
    if (!Number.isSafeInteger(number)) fail('Expected integer');
    return number;
  }

  function block(out: Output, depth: number, prefix?: string): void {
    take('{');
    if (prefix !== undefined) out.writeFragment(prefix + '{');
    sequence(out, depth);
    take('}');
    if (prefix !== undefined) out.writeFragment('}');
  }

  function relativeBlock(out: Output, depth: number): void {
    out.writeFragment('\\relative');
    if (peek() !== '{') {
      const ref = pitch(take());
      if (!ref) fail('Invalid relative pitch');
      out.writeFragment(ref);
    }
    relative++;
    block(out, depth, '');
    relative--;
  }

  function context(out: Output, depth: number): void {
    const type = take().tokenText;
    if (eat('=')) takeString();
    while (eat('\\with')) skipBlock();
    if (type === 'ChordNames') {
      omitted.add(type);
      if (!eat('\\chordmode')) eat('\\chords');
      skipBlock();
    } else if (type === 'PianoStaff' || type === 'GrandStaff') {
      simultaneous(out, depth, true);
    } else if (type === 'Staff' || type === 'Voice') {
      const staff = type === 'Staff';
      const inheritedMeter = meter;
      if (staff) {
        meter = 1;
        out.writeFragment('\\staff {');
        staves++;
      }
      if (!expressions.test(peek())) fail('Expected music expression');
      item(out, depth + 1);
      if (staff) {
        out.writeFragment('}');
        meter = inheritedMeter;
      }
    } else unsupported(`context ${type}`);
  }

  function simultaneous(out: Output, depth: number, grand?: boolean): void {
    take('<<');
    const voices: Output[] = [];
    const staffOutput = new Output();
    const groupStart = staves;
    const headers = new Output();
    // Header-only expressions are hoisted, including ones that follow a voice.
    const shared: [Meter] = [meter];
    let voiceMeter: Meter = shared;
    let bare = false;
    let separated = false;
    let unnamed = false;
    let branchMusic = 0;
    while (peek() !== '>>') {
      const part = new Output();
      const next = peek();
      if (!next || next === '}') fail('Unclosed simultaneous music');
      if (eat('\\\\')) {
        if (branchMusic !== 1) unsupported('simultaneous music');
        branchMusic = 0;
        separated = true;
        continue;
      }
      meter = shared;
      const restStart = rests.length;
      const staffStart = staves;
      const eventStart = events;
      const expression = expressions.test(next);
      if (expression) {
        item(part, depth + 1);
      } else {
        sequence(part, depth, expressions);
      }
      if (staves === staffStart + 1) staffOutput.writeFragment(part.notation);
      else if (staves !== staffStart) unsupported('staff group');
      else if (events !== eventStart) {
        branchMusic++;
        bare ||= !expression;
        unnamed ||= next !== '\\new';
        if (!voices.length) voiceMeter = meter;
        if (voices.length < 2) voices.push(part);
        else {
          omitted.add('Voice');
          rests.length = restStart;
        }
      } else {
        if (meter !== shared) shared[0] = meter;
        headers.writeFragment(part.notation);
      }
    }
    take('>>');
    const staffCount = staves - groupStart;
    if (grand && staffCount !== 2) unsupported('staff group');
    if (staffCount) {
      if (voices.length || headers.notation) unsupported('staff group');
      if (grand) out.writeFragment('\\grandStaff {');
      out.writeFragment(staffOutput.notation);
      if (grand) out.writeFragment('}');
    } else {
      if (separated ? branchMusic !== 1 : bare || (unnamed && voices.length > 1)) unsupported('simultaneous music');
      out.writeFragment(headers.notation);
      if (voices[1]) {
        out.writeFragment('<< { ' + voices.map(voice => voice.notation).join(' } \\\\ { ') + ' } >>');
      } else if (voices[0]) out.writeFragment(voices[0].notation);
    }
    meter = voiceMeter === shared ? shared[0] : voiceMeter;
  }

  function lowerRepeat(out: Output, depth: number): void {
    if (repeating) fail('Nested \\repeat volta');
    take('volta');
    take('2');
    repeating = true;
    out.writeFragment('|:');
    take('{');
    sequence(out, depth, /^\\alternative$/);
    const inside = !eat('}');
    if (eat('\\alternative')) {
      take('{');
      for (const ending of ['1', '2']) {
        if (eat('\\volta')) take(ending);
        out.bar(ending === '1' ? '|' : ':|');
        out.writeFragment('\\volta ' + ending);
        block(out, depth);
      }
      out.bar('|');
      out.writeFragment('\\volta 0');
      take('}');
    } else {
      out.bar(':|');
    }
    if (inside) take('}');
    repeating = false;
  }

  function tuplet(command: string, out: Output, depth: number): void {
    const first = Number(take().tokenText);
    take('/');
    const second = Number(take().tokenText);
    const [n, d] = command === 'times' ? [second, first] : [first, second];
    if (!(n >= 2 && n <= 1024 && d >= 1 && d <= 1024)) {
      fail('Invalid tuplet ratio');
    }
    block(out, depth, `\\tuplet ${n}/${d} `);
  }

  function rest(out: Output, full: boolean): void {
    const den = Number(take().tokenText);
    const dots = takeDots().length;
    if (!isPowerOfTwo(den, 128) || dots > 6) fail('Invalid measure rest duration');
    const count = eat('*') ? Number(take().tokenText) : 1;
    if (!(count >= 1 && count <= MAX_MEASURE_REST_MULT)) fail('Invalid measure rest multiplier');
    events++;
    if (full) {
      // Resolve the meter after simultaneous headers have been hoisted.
      rests.push([meter, (2 - 2 ** -dots) / den, count]);
      out.writeFragment('\0');
    } else out.writeFragment('s1 '.repeat(count).trimEnd());
  }

  function finish(source: string): string {
    let size = source.length;
    let next = 0;
    return source.replace(quotedOrRest, text => {
      if (text !== '\0') return text;
      let [meter, duration, count] = rests[next++]!;
      while (typeof meter !== 'number') meter = meter[0];
      const measures = duration / meter;
      if (!Number.isInteger(measures)) fail('Invalid measure rest duration');
      count *= measures;
      if (count > MAX_MEASURE_REST_MULT) fail('Invalid measure rest multiplier');
      const rest = '\\measureRest '.repeat(count).trimEnd();
      size += rest.length - 1;
      checkOutputSize(size);
      return rest;
    });
  }

  function markup(out: Output): void {
    take('\\markup');
    if (!eat('{')) {
      out.writeFragment(takeString());
      return;
    }
    if (quoted(peek())) {
      out.writeFragment(takeString());
    } else {
      const label = new Output();
      while (peek() !== '}') {
        const token = take();
        if ('\\{#"$'.includes(token.tokenText[0]!)) unsupported('markup');
        label.writeFragment(token.tokenText, token);
      }
      out.writeFragment(JSON.stringify(label.notation));
    }
    take('}');
  }

  function command(command: string, out: Output, depth: number): void {
    if (ignore(command)) return;
    let args: string;
    switch (command) {
    case 'key': {
      const tonic = pitch(take());
      const mode = take().tokenText;
      if (!tonic || (mode !== '\\major' && mode !== '\\minor')) unsupported('key signature');
      args = tonic + ' ' + mode;
      break;
    }
    case 'clef': {
      args = take().tokenText;
      if (peek() === '_' || peek() === '^') args += take().tokenText + take().tokenText;
      break;
    }
    case 'time': {
      const count = take();
      args = count.tokenText;
      if (count.tokenText === 'C') {
        if (peek() === '|' && tokens[index]!.sourceOffset === count.sourceOffset + 1) args += take().tokenText;
        meter = 1;
      } else {
        take('/');
        const n = Number(count.tokenText);
        const d = Number(take().tokenText);
        if (!(n >= 1 && n <= 64) || !isPowerOfTwo(d, 64)) fail('Invalid time signature');
        args = n + '/' + d;
        meter = n / d;
      }
      break;
    }
    case 'partial':
    case 'tempo': {
      args = '';
      if (command === 'tempo' && quoted(peek())) {
        args = takeString();
        if (!/^\d/.test(peek())) break;
        args += ' ';
      }
      let duration = take().tokenText;
      if (!Number(duration)) fail('Expected duration');
      duration += takeDots();
      if (command === 'tempo') duration += take('=').tokenText + take().tokenText;
      args += duration;
      break;
    }
    case 'language':
      takeString();
      return;
    case 'score':
      if (scores++ || depth !== 1) fail('Expected a single top-level score');
      return block(out, depth);
    case 'relative': return relativeBlock(out, depth);
    case 'absolute':
      if (relative) fail('Nested absolute music');
      return block(out, depth);
    case 'new': return context(out, depth);
    case 'times':
    case 'tuplet': return tuplet(command, out, depth);
    case 'repeat': return lowerRepeat(out, depth);
    case 'ottava': {
      const shift = schemeInteger();
      if (shift < -1 || shift > 1) unsupported('octave shift');
      args = String(shift);
      break;
    }
    case 'bar': {
      const bar = takeString().slice(1, -1);
      if (!barlines.test(bar)) unsupported(`barline ${bar}`);
      out.writeFragment(bar);
      return;
    }
    case 'grace':
    case 'acciaccatura':
      return block(out, depth, '\\' + command + ' ');
    default:
      if (omittedBlocks.test(command)) {
        omitted.add(command);
        skipBlock();
      } else if (omittedMarks.test(command)) omitted.add(command);
      else if (native.test(command)) out.writeFragment('\\' + command);
      else unsupported(`command \\${command}`);
      return;
    }
    out.writeFragment('\\' + command + ' ' + args);
  }

  function item(out: Output, depth: number): void {
    if (depth > MAX_NESTING) fail('Music nesting limit exceeded');
    if (peek() === '{') return block(out, depth);
    if (peek() === '<<') return simultaneous(out, depth);
    const token = take();
    const { tokenText: text } = token;
    if (text[0] === '\\') {
      if (/^\\[()<>!]$/.test(text)) out.writeFragment(text.replace(/^\\(?=[()])/, ''), token);
      else command(text.slice(1), out, depth);
    } else if (text === 'R' || (text === 's' && peek() === '1' && peek(1) === '*')) {
      rest(out, text === 'R');
    } else if ('-^_'.includes(text)) {
      const tweaked = peek() === '\\tweak';
      while (eat('\\tweak')) ignore('tweak');
      if (tweaked && peek() === '-' && /^[0-9.>^\\-]/.test(peek(1))) take();
      const next = peek();
      if (next.startsWith('\\') && (omittedMarks.test(next.slice(1)) || (tweaked && text === '-'))) return;
      out.writeFragment(text, token);
      if (text !== '-' && next === '\\markup') markup(out);
    } else {
      const note = pitch(token);
      if (note || text === 'r' || text === 's') events++;
      else if (!quoted(text) && !barlines.test(text) && !/^[0-9<>()\[\]~!?.=]/.test(text)) {
        unsupported(`token ${text.slice(0, 40)}`);
      }
      out.writeFragment(note ?? text, token);
    }
  }

  function sequence(out: Output, depth = 0, stop?: RegExp): void {
    for (let next: string; (next = peek()) && !/^(?:}|>>|\\\\)$/.test(next);) {
      if (stop?.test(next)) break;
      item(out, depth + 1);
    }
    if (depth === 0 && peek()) fail('Unexpected closing delimiter');
  }

  const output = new Output();
  sequence(output);
  if (!events) fail('No musical output');
  return { ok: true, source: finish(output.notation), omitted: [...omitted] };
}

export function fromLilypond(source: string): LilyPondImportResult {
  try {
    return importTokens(expandVariables(scan(source)));
  } catch (error) {
    return { ok: false, source: '', omitted: [], reason: (error as Error).message };
  }
}
