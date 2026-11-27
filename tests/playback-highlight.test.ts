import { describe, expect, it, vi } from 'vitest';
import { hasOwn } from '../src/dsl/ast.js';
import {
  compile,
  renderToHast,
  renderToString,
  type HastElementNode,
  type HastNode,
} from '../src/index.js';

vi.mock('notula', () => import('../src/index.js'));
vi.mock('notula/audio', () => import('../src/audio/index.js'));

function collectHastElements(node: HastNode): HastElementNode[] {
  const out: HastElementNode[] = [];
  if (node.type === 'element' && node.tagName) {
    out.push(node as HastElementNode);
  }
  for (const child of node.children ?? []) {
    out.push(...collectHastElements(child));
  }
  return out;
}

function hasClass(node: HastElementNode, cls: string): boolean {
  const cn = node.properties.className;
  return Array.isArray(cn) && cn.includes(cls);
}

describe('Phase 4 / AUD-04: data-event-id provenance & Obsidian multi-block isolation', () => {
  it('emits data-event-id on noteheads, stems, ledger lines, and single-note grace slashes in Font SVG, Standalone Paths SVG, and HAST', () => {
    const dsl = "\\clef treble \\time 4/4 c'4 \\acciaccatura { d'8 } e'4 |.";

    const fontSvg = renderToString(dsl, { standalone: false });
    expect(fontSvg).toMatch(/<text\b[^>]*class="notula-glyph notula-notehead"[^>]*data-event-id="ev-\d+"/);
    expect(fontSvg).toMatch(/<rect\b[^>]*class="notula-stem"[^>]*data-event-id="ev-\d+"/);
    expect(fontSvg).toMatch(/<rect\b[^>]*class="notula-ledgerLine"[^>]*data-event-id="ev-\d+"/);
    expect(fontSvg).toMatch(/<line\b[^>]*class="notula-graceSlash"[^>]*data-event-id="grc-\d+"/);

    const standaloneSvg = renderToString(dsl, { standalone: true });
    expect(standaloneSvg).toMatch(/<path\b[^>]*class="notula-glyph notula-notehead"[^>]*data-event-id="ev-\d+"/);
    expect(standaloneSvg).toMatch(/<rect\b[^>]*class="notula-stem"[^>]*data-event-id="ev-\d+"/);
    expect(standaloneSvg).toMatch(/<rect\b[^>]*class="notula-ledgerLine"[^>]*data-event-id="ev-\d+"/);
    expect(standaloneSvg).toMatch(/<line\b[^>]*class="notula-graceSlash"[^>]*data-event-id="grc-\d+"/);

    const hast = renderToHast(dsl, { standalone: true });
    const elements = collectHastElements(hast);
    const noteheads = elements.filter((el) => el.tagName === 'path' && hasClass(el, 'notula-notehead'));
    const stems = elements.filter((el) => el.tagName === 'rect' && hasClass(el, 'notula-stem'));
    const ledgers = elements.filter((el) => el.tagName === 'rect' && hasClass(el, 'notula-ledgerLine'));
    const graceSlashes = elements.filter((el) => el.tagName === 'line' && hasClass(el, 'notula-graceSlash'));

    expect(noteheads.length).toBeGreaterThanOrEqual(3);
    expect(stems.length).toBeGreaterThanOrEqual(3);
    expect(ledgers.length).toBeGreaterThanOrEqual(1);
    expect(graceSlashes.length).toBe(1);

    for (const el of [...noteheads, ...stems, ...ledgers, ...graceSlashes]) {
      expect(typeof el.properties.dataEventId).toBe('string');
      expect((el.properties.dataEventId as string).length).toBeGreaterThan(0);
      expect(el.properties['data-event-id']).toBeUndefined();
    }
  });

  it('omits data-event-id from shared beams, ties, slurs, tuplet brackets/digits, and multi-note grace slashes', () => {
    const dsl =
      "\\clef treble \\time 4/4 \\acciaccatura { d'16 e'16 } f'8( g'8) c'4 ~ c'4 \\tuplet 3/2 { d'4 e'4 f'4 } |.";

    for (const standalone of [false, true]) {
      const svg = renderToString(dsl, { standalone });
      expect(svg).toContain('class="notula-beam"');
      expect(svg).toContain('class="notula-tie"');
      expect(svg).toContain('class="notula-slur"');
      expect(svg).toContain('class="notula-tupletBracket"');
      expect(svg).toContain('notula-tupletDigit');
      expect(svg).toContain('class="notula-graceSlash"');

      const hast = renderToHast(dsl, { standalone });
      const elements = collectHastElements(hast);
      const shared = elements.filter(
        (el) =>
          hasClass(el, 'notula-beam') ||
          hasClass(el, 'notula-tie') ||
          hasClass(el, 'notula-slur') ||
          hasClass(el, 'notula-tupletBracket') ||
          hasClass(el, 'notula-tupletDigit') ||
          hasClass(el, 'notula-graceSlash')
      );
      expect(shared.length).toBeGreaterThanOrEqual(6);
      for (const el of shared) {
        expect(el.properties.dataEventId).toBeUndefined();
      }
    }
  });

  it('gives merged unison noteheads dual owner IDs while keeping each voice stem single-owned', () => {
    const dsl = "<< { c'4-. r4 r2 } \\\\ { c'4 r4 r2 } >> |.";
    const compiled = compile(dsl, { standalone: true });
    const v1First = compiled.ir.staves[0]!.measures[0]!.voices[0]!.events[0]!;
    const v2First = compiled.ir.staves[0]!.measures[0]!.voices[1]!.events[0]!;
    expect(v1First.id).toBe('ev-1');
    expect(v2First.id).toBe('ev-4');

    const hast = renderToHast(dsl, { standalone: true });
    const elements = collectHastElements(hast);
    const noteheads = elements.filter((el) => hasClass(el, 'notula-notehead'));
    const ledgers = elements.filter((el) => hasClass(el, 'notula-ledgerLine'));
    const stems = elements.filter((el) => hasClass(el, 'notula-stem'));

    expect(noteheads).toHaveLength(1);
    expect(noteheads[0]!.properties.dataEventId).toBe('ev-1 ev-4');
    expect(ledgers.length).toBeGreaterThanOrEqual(1);
    expect(ledgers[0]!.properties.dataEventId).toBe('ev-1 ev-4');

    expect(stems).toHaveLength(2);
    expect(stems.map((s) => s.properties.dataEventId).sort()).toEqual(['ev-1', 'ev-4']);

    const svg = renderToString(dsl, { standalone: false });
    expect(svg).toContain('data-event-id="ev-1 ev-4"');
  });

  it('omits data-event-id from neutral annotations and dotted rests (fingering, articulation, dynamic, rest, rest dot)', () => {
    const dsl = "\\clef treble \\time 4/4 c'4-1-.\\f r4. r8 r4 |.";

    for (const standalone of [false, true]) {
      const hast = renderToHast(dsl, { standalone });
      const elements = collectHastElements(hast);
      const neutral = elements.filter(
        (el) =>
          hasClass(el, 'notula-fingering') ||
          hasClass(el, 'notula-articulation') ||
          hasClass(el, 'notula-dynamic') ||
          hasClass(el, 'notula-rest')
      );
      expect(neutral.length).toBeGreaterThanOrEqual(5);
      for (const el of neutral) {
        expect(el.properties.dataEventId).toBeUndefined();
      }
      // Specifically verify the dotted rest's augmentation dot omits provenance while c'4's dot would carry it
      const dots = elements.filter((el) => hasClass(el, 'notula-dot'));
      expect(dots).toHaveLength(1);
      expect(dots[0]!.properties.dataEventId).toBeUndefined();
    }
  });

  it('isolates Play/Stop state across multiple NotulaObsidianPlugin blocks', async () => {
    const { default: NotulaObsidianPlugin } = await import('../examples/obsidian-plugin/main.js');

    const origDocument = (globalThis as { document?: unknown }).document;
    const origWindow = (globalThis as { window?: unknown }).window;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const origRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const origCaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;

    interface FakeClassList {
      add: (...tokens: string[]) => void;
      remove: (...tokens: string[]) => void;
      contains: (token: string) => boolean;
    }

    interface FakeEl {
      tagName: string;
      id: string;
      className: string;
      textContent: string;
      type: string;
      innerHTML: string;
      clientWidth: number;
      ownerDocument?: unknown;
      style: { cssText: string };
      children: FakeEl[];
      parentNode: FakeEl | null;
      listeners: Record<string, () => void>;
      attrs: Record<string, string>;
      classList: FakeClassList;
      appendChild: (c: FakeEl) => FakeEl;
      removeChild: (c: FakeEl) => FakeEl;
      remove: () => void;
      addEventListener: (ev: string, fn: () => void) => void;
      getAttribute: (name: string) => string | null;
      querySelectorAll: (selector: string) => FakeEl[];
      empty: () => void;
    }

    const makeFakeEl = (tagName = 'div', clientWidth = 600): FakeEl => {
      const classes = new Set<string>();
      const queryMatchCache = new Map<string, FakeEl>();
      const el: FakeEl = {
        tagName,
        id: '',
        className: '',
        textContent: '',
        type: '',
        innerHTML: '',
        clientWidth,
        style: { cssText: '' },
        children: [],
        parentNode: null,
        listeners: {},
        attrs: {},
        classList: {
          add: (...tokens) => tokens.forEach((t) => classes.add(t)),
          remove: (...tokens) => tokens.forEach((t) => classes.delete(t)),
          contains: (token) => classes.has(token),
        },
        appendChild(c: FakeEl) {
          c.parentNode = el;
          el.children.push(c);
          return c;
        },
        removeChild(c: FakeEl) {
          const idx = el.children.indexOf(c);
          if (idx >= 0) el.children.splice(idx, 1);
          c.parentNode = null;
          return c;
        },
        remove() {
          el.parentNode?.removeChild(el);
        },
        addEventListener(ev: string, fn: () => void) {
          el.listeners[ev] = fn;
        },
        getAttribute(name: string) {
          return hasOwn(el.attrs, name) ? el.attrs[name]! : null;
        },
        querySelectorAll(selector: string) {
          if (selector !== '[data-event-id]' || !el.innerHTML) return [];
          const matched: FakeEl[] = [];
          const re = /data-event-id="([^"]+)"/g;
          let idx = 0;
          for (const m of el.innerHTML.matchAll(re)) {
            const key = `${idx}:${m[1]}`;
            idx += 1;
            let node = queryMatchCache.get(key);
            if (!node) {
              node = makeFakeEl('path', 0);
              node.attrs['data-event-id'] = m[1]!;
              queryMatchCache.set(key, node);
            }
            matched.push(node);
          }
          return matched;
        },
        empty() {
          el.children = [];
        },
      };
      return el;
    };

    const headEl = makeFakeEl('head', 0);
    const resizeCallbacks: Array<(entries: Array<{ contentRect: { width: number } }>) => void> = [];
    class FakeResizeObserver {
      constructor(cb: (entries: Array<{ contentRect: { width: number } }>) => void) {
        resizeCallbacks.push(cb);
      }
      observe = vi.fn();
      disconnect = vi.fn();
    }

    const makeAudioParam = () => ({
      value: 0,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    });

    class FakeAudioContext {
      currentTime = 0;
      state: 'running' | 'suspended' | 'closed' = 'running';
      destination = {};
      resume = vi.fn().mockResolvedValue(undefined);
      createDynamicsCompressor = () => ({
        threshold: makeAudioParam(),
        ratio: makeAudioParam(),
        connect: vi.fn(),
      });
      createGain = () => ({
        gain: makeAudioParam(),
        connect: vi.fn(),
        disconnect: vi.fn(),
      });
      createBiquadFilter = () => ({
        type: 'lowpass',
        frequency: makeAudioParam(),
        connect: vi.fn(),
      });
      createOscillator = () => ({
        type: 'triangle',
        frequency: makeAudioParam(),
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
      });
    }

    vi.useFakeTimers();
    let audioCtxInstance!: FakeAudioContext;
    class TrackedAudioContext extends FakeAudioContext {
      constructor() {
        super();
        audioCtxInstance = this;
      }
    }

    (globalThis as { document: unknown }).document = {
      head: headEl,
      getElementById: (id: string) =>
        headEl.children.find((c) => (c as unknown as { id?: string }).id === id) ?? null,
      createElement: (tag: string) => makeFakeEl(tag),
    };
    (globalThis as { window: unknown }).window = {
      AudioContext: TrackedAudioContext,
    };
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = FakeResizeObserver;
    (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
    (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

    try {
      const plugin = new NotulaObsidianPlugin();
      let handler:
        | ((source: string, el: HTMLElement, ctx: { addChild(c: { onunload(): void }): void }) => void)
        | null = null;
      plugin.onload({
        registerMarkdownCodeBlockProcessor(_lang, fn) {
          handler = fn;
        },
      });
      expect(handler).not.toBeNull();
      expect(headEl.children).toHaveLength(1);
      expect(headEl.children[0]!.textContent).toContain('.notula-playing.notula-notehead');
      expect(headEl.children[0]!.textContent).toContain('.notula-playing.notula-graceSlash');

      const blockAEl = makeFakeEl('div', 600);
      const blockBEl = makeFakeEl('div', 600);
      const childrenA: Array<{ onunload(): void }> = [];
      const childrenB: Array<{ onunload(): void }> = [];

      handler!("\\clef treble c'4 d'4 |.", blockAEl as unknown as HTMLElement, {
        addChild: (c) => childrenA.push(c),
      });
      handler!("\\clef treble e'4 f'4 |.", blockBEl as unknown as HTMLElement, {
        addChild: (c) => childrenB.push(c),
      });

      const playBtnA = blockAEl.children[0]!.children[0]!.children[0]!;
      const stageA = blockAEl.children[0]!.children[1]!;
      const playBtnB = blockBEl.children[0]!.children[0]!.children[0]!;
      expect(playBtnA.textContent).toBe('Play');
      expect(playBtnB.textContent).toBe('Play');

      playBtnA.listeners.click!();
      expect(playBtnA.textContent).toBe('Stop');
      expect(playBtnB.textContent).toBe('Play');

      // Advance past lookahead -> ev-1 highlighted on block A, then ResizeObserver re-renders stageA
      audioCtxInstance.currentTime = 0.05;
      vi.advanceTimersByTime(45);
      expect(
        stageA.querySelectorAll('[data-event-id]').some((n) => n.classList.contains('notula-playing'))
      ).toBe(true);
      resizeCallbacks[0]!([{ contentRect: { width: 420 } }]);
      const ev1AfterResize = stageA
        .querySelectorAll('[data-event-id]')
        .filter((n) => n.getAttribute('data-event-id')?.split(/\s+/).includes('ev-1'));
      expect(ev1AfterResize.length).toBeGreaterThanOrEqual(1);
      expect(ev1AfterResize.every((n) => n.classList.contains('notula-playing'))).toBe(true);

      playBtnB.listeners.click!();
      expect(playBtnA.textContent).toBe('Play');
      expect(playBtnB.textContent).toBe('Stop');

      playBtnB.listeners.click!();
      expect(playBtnB.textContent).toBe('Play');

      const blockPopoutEl = makeFakeEl('div', 600);
      const popoutHead = makeFakeEl('head', 0);
      const popoutDoc = {
        head: popoutHead,
        getElementById: (id: string) => popoutHead.children.find((c) => c.id === id) ?? null,
        createElement: (tag: string) => makeFakeEl(tag),
      };
      blockPopoutEl.ownerDocument = popoutDoc;
      handler!("\\clef treble g'4 a'4 |.", blockPopoutEl as unknown as HTMLElement, {
        addChild: (c) => childrenB.push(c),
      });
      expect(popoutHead.children).toHaveLength(1);
      expect(popoutHead.children[0]!.textContent).toContain('.notula-playing.notula-notehead');

      childrenA[0]?.onunload();
      childrenB[0]?.onunload();
      plugin.onunload();
      expect(headEl.children).toHaveLength(0);
      expect(popoutHead.children).toHaveLength(0);
    } finally {
      vi.useRealTimers();
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { window?: unknown }).window = origWindow;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = origRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = origCaf;
    }
  });
});
