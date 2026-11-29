export interface CompletedPrefixResult {
  readonly renderable: string;
  readonly completedMeasures: number;
  readonly hasPendingTail: boolean;
  readonly holdWholeBlock: boolean;
}

type Block = 'bare' | 'relative' | 'staff' | 'grand' | 'nested' | 'voices';
type MeasureStream = { bars: number; pending: boolean };
type Frame = { block: Block; previous: MeasureStream | undefined; angled: boolean };
type Checkpoint = { end: number; bars: number; closers: number };

const letter = /[a-zA-Z]/;
const pitchOrRest = /^(?:[a-g](?:isis|eses|is|es)?|[rs])$/;
const whitespace = /\s/;
const quotedBarline = /^"(?:\|[|.:]?|:\|:?)"$/;

/** Checkpoints store offsets and depth, so adding a bar never copies the prefix. */
class PrefixScanner {
  private _cursor = 0;
  private _significantEnd = 0;
  private _frames: Frame[] = [];
  private _edits: [start: number, end: number][] = [];
  private _root: MeasureStream = { bars: 0, pending: false };
  private _stream: MeasureStream | undefined = this._root;
  private _block: Block | undefined;
  private _argument: 'key' | 'time' | 'bar' | undefined;
  private _dangling = false;
  private _newStaff = false;
  private _chord = false;
  private _interrupted = false;
  private _staffCount = 0;
  private _staffBars = 0;
  private _multi = false;
  private _opaqueDepth = 0;
  private _closers = 0;
  private _lastBar?: Checkpoint;
  private _lastBlock?: Checkpoint;

  constructor(private readonly _source: string) {}

  scan(): CompletedPrefixResult {
    while (!this._interrupted && this._cursor < this._source.length) this._step();
    const hold = this._multi && (this._frames.length > 0 || this._block === 'grand' || this._block === 'staff');
    const bar = this._multi ? undefined : this._lastBar;
    const last = bar && bar.end > (this._lastBlock?.end ?? 0) ? bar : this._lastBlock;
    const pending = this._interrupted || this._chord || this._frames.length > 0 || this._significantEnd > (last?.end ?? 0);
    return {
      renderable: !hold && last ? this._render(last, pending) : '',
      completedMeasures: !hold ? last?.bars ?? 0 : 0,
      hasPendingTail: hold || pending,
      holdWholeBlock: hold,
    };
  }

  private _step(): void {
    const start = this._cursor++;
    const ch = this._source[start]!;
    const next = this._source[this._cursor];
    if (whitespace.test(ch)) return;
    if (ch === '%') {
      this._comment(start, next === '{');
      return;
    }
    const argument = this._argument;
    this._argument = undefined;
    if (ch === '"') {
      this._string();
      if (argument === 'bar' && !this._interrupted && quotedBarline.test(this._source.slice(start, this._cursor))) {
        this._checkpointBar();
      }
    } else if (this._chord) {
      if (ch === '>') this._chord = false;
    } else if (ch === '\\') this._command(next);
    else if (next === ch && (ch === '<' || ch === '>')) {
      this._cursor++;
      if (ch === '<') this._open(this._block === 'grand' ? 'grand' : 'voices', start, true);
      else this._close(start, true);
    } else if (ch === '<') {
      this._chord = true;
      this._note();
    } else if (ch === '{') this._open(this._block ?? 'bare', start, false);
    else if (ch === '}') this._close(start, false);
    else if (ch === '|' || (ch === ':' && next === '|')) this._barline(start, ch, next);
    else if (letter.test(ch)) {
      const word = this._word(start);
      if (this._newStaff && (word === 'PianoStaff' || word === 'GrandStaff')) this._markGrand();
      else if (argument === 'time' && word === 'C' && this._source[this._cursor] === '|' &&
          !':.|'.includes(this._source[this._cursor + 1] ?? ' ')) this._cursor++;
      else if (argument !== 'key' && !this._block && pitchOrRest.test(word)) this._note();
      this._newStaff = false;
    }
    // Caret and minus can also complete a marcato or tenuto postfix.
    this._dangling = ch === '_' || ((ch === '^' || ch === '-') && !this._dangling);
    this._significantEnd = this._cursor;
  }

  private _word(start: number): string {
    while (this._cursor < this._source.length && letter.test(this._source[this._cursor]!)) this._cursor++;
    return this._source.slice(start, this._cursor);
  }

  private _comment(start: number, block: boolean): void {
    if (!block) {
      while (this._cursor < this._source.length && this._source[this._cursor] !== '\n') this._cursor++;
      return;
    }
    const end = this._source.indexOf('%}', this._cursor + 1);
    if (end === -1) this._interrupted = true;
    else {
      this._cursor = end + 2;
      this._edits.push([start, this._cursor]);
    }
  }

  private _string(): void {
    while (this._cursor < this._source.length) {
      const ch = this._source[this._cursor++]!;
      if (ch === '"') return;
      if (ch === '\n' || ch === '\r') break;
      if (ch === '\\') {
        const escaped = this._source[this._cursor];
        if (escaped === '\n' || escaped === '\r') break;
        this._cursor++;
      }
    }
    this._interrupted = true;
  }

  private _markGrand(): void {
    this._multi = true;
    this._block = 'grand';
  }

  private _note(): void {
    if (this._stream) this._stream.pending = true;
  }

  private _command(next: string | undefined): void {
    this._newStaff = false;
    this._block = undefined;
    if (next === '\\' || next === '<' || next === '>' || next === '!') {
      this._cursor++;
      return;
    }
    const name = this._word(this._cursor);
    if (name === 'key' || name === 'time' || (name === 'bar' && !this._dangling)) this._argument = name;
    else if (name === 'relative') this._block = 'relative';
    else if (name === 'staff') {
      this._multi ||= ++this._staffCount > 1;
      this._block = 'staff';
    } else if (name === 'grandStaff') this._markGrand();
    else if (name === 'new') this._newStaff = true;
    else if (name === 'tuplet' || name === 'grace' || name === 'acciaccatura' || name === 'hl') {
      this._block = 'nested';
      if (name === 'tuplet' || name === 'hl') this._note();
    } else if (name === 'measureRest') this._note();
  }

  private _open(block: Block, start: number, angled: boolean): void {
    this._block = undefined;
    this._frames.push({ block, previous: this._stream, angled });
    if (block === 'bare') {
      // The core DSL accepts braced command bodies, but has no bare block statement.
      if (this._opaqueDepth === 0) this._edits.push([start, this._cursor]);
    } else if (block === 'relative' || block === 'staff') {
      this._closers++;
      if (block === 'staff') this._stream = { bars: 0, pending: false };
    } else {
      if (block === 'voices') this._note();
      this._opaqueDepth++;
      this._stream = undefined;
    }
  }

  private _close(start: number, angled: boolean): void {
    const frame = this._frames[this._frames.length - 1];
    if (!frame || frame.angled !== angled || this._block) {
      this._interrupted = true;
      return;
    }
    this._frames.pop();
    const { block, previous } = frame;
    let bars = this._stream ? this._stream.bars + Number(this._stream.pending) : 0;
    if (block === 'bare') {
      if (this._opaqueDepth === 0) this._edits.push([start, this._cursor]);
    } else if (block === 'relative' || block === 'staff') {
      this._closers--;
      if (block === 'staff') this._staffBars = Math.max(this._staffBars, bars);
    } else {
      this._opaqueDepth--;
      if (block === 'grand') bars = this._staffBars;
      if (block === 'voices') bars = this._root.bars + Number(this._root.pending);
    }
    this._stream = previous;
    if (this._frames.length === 0 && block !== 'nested') {
      this._lastBlock = { end: this._cursor, bars: this._multi ? Math.max(this._staffBars, bars) : bars, closers: 0 };
    }
  }

  private _barline(start: number, ch: string, next: string | undefined): void {
    if (ch === ':') this._cursor += this._source[start + 2] === ':' ? 2 : 1;
    else if (next === '|' || next === ':' || next === '.') this._cursor++;
    if (!this._dangling) this._checkpointBar();
  }

  private _checkpointBar(): void {
    if (!this._stream || this._block) return;
    if (this._stream.pending) {
      this._stream.bars++;
      this._stream.pending = false;
    }
    if (this._opaqueDepth === 0 && this._stream.bars > 0) {
      this._lastBar = { end: this._cursor, bars: this._stream.bars, closers: this._closers };
    }
  }

  private _render(last: Checkpoint, pending: boolean): string {
    const end = pending ? last.end : this._source.length;
    const pieces: string[] = [];
    let start = 0;
    for (const [from, to] of this._edits) {
      if (to > end) break;
      pieces.push(this._source.slice(start, from), ' ');
      start = to;
    }
    pieces.push(this._source.slice(start, end), ' }'.repeat(last.closers));
    return start ? pieces.join('').trim() : pieces.join('');
  }
}

export function extractCompletedPrefix(source: string): CompletedPrefixResult {
  return new PrefixScanner(source).scan();
}
