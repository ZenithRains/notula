import { describe, expect, it } from 'vitest';
import {
  compileMicro,
  compileMicroHast,
  createRehypeNotulaPlugin,
  emitSvg,
  emitSvgHast,
  notulaMarkdownItPlugin,
  renderNotulaInElement,
  type HastNode,
  type LayoutTree,
  type MarkdownItLike,
} from '../src/index.js';
import {
  createNotulaObsidianPluginClass,
  type ObsidianChildLike,
  type ObsidianMarkdownContextLike,
  type ObsidianPluginLike,
} from '../src/integrations/obsidian.js';

function collectAllNodes(node: HastNode): HastNode[] {
  const out: HastNode[] = [node];
  for (const child of node.children ?? []) {
    out.push(...collectAllNodes(child));
  }
  return out;
}

describe('Phase 4: Markdown & Rehype Zero-Dependency Integrations', () => {
  it('renders fenced notula blocks and inline micro/compact spans via markdown-it plugin', () => {
    const fakeMd: MarkdownItLike = {
      renderer: {
        rules: {
          fence: (tokens, idx) => `<pre><code>${tokens[idx]!.content}</code></pre>`,
          code_inline: (tokens, idx) => `<code>${tokens[idx]!.content}</code>`,
        },
      },
    };

    notulaMarkdownItPlugin(fakeMd, { standalone: true });

    const blockHtml = fakeMd.renderer.rules.fence!(
      [{ info: 'notula maxWidth=50', content: '\\clef treble c\'4 d\' e\' f\' |.' }],
      0
    );
    expect(blockHtml).toContain('class="notula-block"');
    expect(blockHtml).toContain('<path class="notula-glyph');
    expect(blockHtml).not.toContain('font-family="Bravura');

    const jsHtml = fakeMd.renderer.rules.fence!(
      [{ info: 'typescript', content: 'const x = 1;' }],
      0
    );
    expect(jsHtml).toBe('<pre><code>const x = 1;</code></pre>');

    const microHtml = fakeMd.renderer.rules.code_inline!([{ content: 'notula:F#' }], 0);
    expect(microHtml).toContain('notula-micro-wrap');
    expect(microHtml).toContain('<path class="notula-glyph');

    const compactHtml = fakeMd.renderer.rules.code_inline!(
      [{ content: 'notula-compact:\\clef treble <c\' e\' g\'>4' }],
      0
    );
    expect(compactHtml).toContain('notula-compact-wrap');
    expect(compactHtml).toContain('width:');
    expect(compactHtml).not.toContain('font-family="Bravura');

    const plainCode = fakeMd.renderer.rules.code_inline!([{ content: 'plain()' }], 0);
    expect(plainCode).toBe('<code>plain()</code>');
  });

  it('transforms HAST syntax trees into structured element nodes (zero raw) across Display, Compact, and Micro', () => {
    const tree: HastNode = {
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'p',
          children: [
            { type: 'text', value: 'Leading tone ' },
            { type: 'element', tagName: 'code', children: [{ type: 'text', value: 'notula:F#' }] },
            {
              type: 'element',
              tagName: 'code',
              children: [{ type: 'text', value: "notula-compact:\\clef treble <c' e' g'>4" }],
            },
          ],
        },
        {
          type: 'element',
          tagName: 'pre',
          children: [
            {
              type: 'element',
              tagName: 'code',
              properties: { className: ['language-notula'] },
              children: [{ type: 'text', value: "\\clef treble c'1 |." }],
            },
          ],
        },
        {
          type: 'element',
          tagName: 'pre',
          children: [
            {
              type: 'element',
              tagName: 'code',
              properties: { className: ['language-notula'] },
              data: { meta: 'compact maxWidth=40' },
              children: [{ type: 'text', value: "\\clef treble c'4 d'4 |." }],
            },
          ],
        },
        {
          type: 'element',
          tagName: 'pre',
          children: [
            {
              type: 'element',
              tagName: 'code',
              properties: { className: ['language-notula'] },
              data: { meta: 'micro' },
              children: [{ type: 'text', value: '\\note 4 Bb' }],
            },
          ],
        },
      ],
    };

    for (const standalone of [true, false]) {
      const plugin = createRehypeNotulaPlugin({ standalone });
      const out = plugin()(tree);
      const allNodes = collectAllNodes(out);
      expect(allNodes.some((n) => n.type === 'raw')).toBe(false);

      const pMicro = out.children![0]!.children![1]!;
      expect(pMicro.type).toBe('element');
      expect(pMicro.tagName).toBe('span');
      expect(pMicro.properties?.className).toEqual(['notula-inline', 'notula-micro-wrap']);
      const microSvg = pMicro.children![0]!;
      expect(microSvg.type).toBe('element');
      expect(microSvg.tagName).toBe('svg');
      expect(microSvg.properties?.className).toEqual(['notula-micro']);
      const microNodes = collectAllNodes(microSvg);
      if (standalone) {
        expect(microNodes.some((n) => n.tagName === 'path' && n.properties?.dataGlyph === 'accidentalSharp')).toBe(true);
      } else {
        expect(microNodes.some((n) => n.tagName === 'text' && n.properties?.fontFamily === 'Bravura, serif')).toBe(true);
      }

      const pCompact = out.children![0]!.children![2]!;
      expect(pCompact.type).toBe('element');
      expect(pCompact.tagName).toBe('span');
      expect(pCompact.properties?.className).toEqual(['notula-inline', 'notula-compact-wrap']);
      const compactSvg = pCompact.children![0]!;
      expect(compactSvg.tagName).toBe('svg');
      expect(compactSvg.properties?.className).toEqual(['notula-score', 'notula-compact']);

      const displayBlock = out.children![1]!;
      expect(displayBlock.type).toBe('element');
      expect(displayBlock.tagName).toBe('div');
      expect(displayBlock.properties?.className).toEqual(['notula-block']);
      const displaySvg = displayBlock.children![0]!;
      expect(displaySvg.tagName).toBe('svg');
      expect(displaySvg.properties?.className).toEqual(['notula-score']);

      const compactBlock = out.children![2]!;
      expect(compactBlock.type).toBe('element');
      expect(compactBlock.tagName).toBe('div');
      expect(compactBlock.children![0]!.properties?.className).toEqual([
        'notula-score',
        'notula-compact',
      ]);

      const microBlock = out.children![3]!;
      expect(microBlock.type).toBe('element');
      expect(microBlock.tagName).toBe('span');
      expect(microBlock.children![0]!.properties?.className).toEqual(['notula-micro']);

      const svgNodes = collectAllNodes(displaySvg);
      if (standalone) {
        expect(svgNodes.some((n) => n.tagName === 'path' && n.properties?.dataGlyph)).toBe(true);
        expect(svgNodes.some((n) => n.properties?.fontFamily === 'Bravura, serif')).toBe(false);
      } else {
        expect(
          svgNodes.some(
            (n) =>
              n.tagName === 'text' &&
              n.properties?.fontFamily === 'Bravura, serif' &&
              n.children?.[0]?.type === 'text'
          )
        ).toBe(true);
      }
    }
  });

  it('maps SVG HAST properties per property-information/lib/svg.js and avoids double-escaping', () => {
    const rawText = `a'b"c<d>&e`;
    const tree: LayoutTree = {
      mode: 'display',
      width: 12,
      minY: -2,
      maxY: 3,
      overflowed: false,
      items: [
        {
          kind: 'line',
          role: 'stem',
          x1: 1,
          y1: 0,
          x2: 3,
          y2: 2,
          thickness: 0.12,
          highlightTag: `hl'&"<1>`,
        },
        {
          kind: 'glyph',
          role: 'notehead',
          glyphName: 'noteheadBlack',
          x: 2,
          y: 0,
          scale: 1,
          bbox: { minX: 2, minY: -0.5, maxX: 3.2, maxY: 0.5 },
          color: `red'&"`,
          highlightTag: `note'&"`,
        },
        {
          kind: 'text',
          role: 'analysisAbove',
          text: rawText,
          x: 4,
          y: 2.5,
          fontSizeSp: 1.2,
          align: 'center',
          italic: true,
          bold: true,
          bbox: { minX: 3, minY: 2, maxX: 5, maxY: 3 },
          color: `blue'&<`,
          highlightTag: `tag'&"`,
        },
      ],
      debug: {
        columns: [{ eventId: 'e1', time: { num: 0, den: 1 }, x: 2, rodLeft: 1.5, rodRight: 3.5, springWidth: 2 }],
        anchors: [{ x: 2, y: 0, label: 'a0' }],
      },
    };

    const xmlFont = emitSvg(tree, { standalone: false, debug: true });
    expect(xmlFont).toContain(`data-hl="tag&apos;&amp;&quot;"`);
    expect(xmlFont).toContain(`>a&apos;b&quot;c&lt;d&gt;&amp;e</text>`);
    expect(xmlFont).not.toContain('&amp;apos;');

    const hastFont = emitSvgHast(tree, { standalone: false, debug: true });
    const allFont = collectAllNodes(hastFont);
    expect(allFont.some((n) => n.type === 'raw')).toBe(false);

    const diagLine = allFont.find((n) => n.tagName === 'line' && n.properties?.strokeWidth !== undefined)!;
    expect(diagLine.properties?.strokeLineCap).toBe('butt');
    expect(diagLine.properties?.dataHl).toBe(`hl'&"<1>`);

    const debugDashLine = allFont.find((n) => n.tagName === 'line' && n.properties?.strokeDashArray !== undefined)!;
    expect(debugDashLine.properties?.strokeDashArray).toEqual(['3', '3']);

    const glyphText = allFont.find((n) => n.tagName === 'text' && n.properties?.dataGlyph === 'noteheadBlack')!;
    expect(glyphText.properties?.className).toEqual(['notula-glyph', 'notula-notehead']);
    expect(glyphText.properties?.fontFamily).toBe('Bravura, serif');
    expect(glyphText.properties?.fontSize).toBeTypeOf('string');
    expect(glyphText.properties?.fill).toBe(`red'&"`);
    expect(glyphText.properties?.dataHl).toBe(`note'&"`);

    const annoText = allFont.find((n) => n.tagName === 'text' && n.properties?.textAnchor === 'middle')!;
    expect(annoText.properties?.fontStyle).toBe('italic');
    expect(annoText.properties?.fontWeight).toBe('700');
    expect(annoText.properties?.fill).toBe(`blue'&<`);
    expect(annoText.properties?.dataHl).toBe(`tag'&"`);
    expect(annoText.children).toEqual([{ type: 'text', value: rawText }]);

    const hastStandalone = emitSvgHast(tree, { standalone: true });
    const allStandalone = collectAllNodes(hastStandalone);
    const glyphPath = allStandalone.find((n) => n.tagName === 'path' && n.properties?.dataGlyph === 'noteheadBlack')!;
    expect(glyphPath.properties?.transform).toBeTypeOf('string');
    expect(glyphPath.properties?.d).toBeTypeOf('string');

    // Micro HAST + XML single-escape parity
    const microExpr = `A&B's <tag> \\note 4`;
    const microSvg = compileMicro(microExpr, { standalone: false }).svg;
    expect(microSvg).toContain('&amp;');
    expect(microSvg).toContain('&apos;');
    expect(microSvg).not.toContain('&amp;apos;');

    const microHast = compileMicroHast(microExpr, { standalone: true });
    const microNodes = collectAllNodes(microHast);
    expect(microNodes.some((n) => n.type === 'raw')).toBe(false);
    expect(microNodes.some((n) => n.type === 'text' && n.value === "A&B's")).toBe(true);
    expect(microNodes.some((n) => n.tagName === 'path' && n.properties?.dataGlyph === 'metNoteQuarterUp')).toBe(true);
  });

  it('uses a single quantized per-block ResizeObserver in renderNotulaInElement and cleans up on destroy()', () => {
    interface FakeEl {
      tagName: string;
      className: string;
      textContent: string;
      innerHTML: string;
      clientWidth: number;
      parentElement: FakeEl | null;
      children: FakeEl[];
      replaceWith: (next: FakeEl) => void;
    }

    const makeEl = (tagName: string, className = '', textContent = '', clientWidth = 0): FakeEl => {
      const el: FakeEl = {
        tagName,
        className,
        textContent,
        innerHTML: '',
        clientWidth,
        parentElement: null,
        children: [],
        replaceWith(next: FakeEl) {
          const p = el.parentElement;
          if (!p) return;
          const idx = p.children.indexOf(el);
          if (idx >= 0) p.children[idx] = next;
          next.parentElement = p;
          el.parentElement = null;
        },
      };
      return el;
    };

    const append = (parent: FakeEl, child: FakeEl): FakeEl => {
      child.parentElement = parent;
      parent.children.push(child);
      return child;
    };

    const root = makeEl('div', 'root', '', 600);
    const hostA = append(root, makeEl('section', 'host-a', '', 600));
    const hostB = append(root, makeEl('section', 'host-b', '', 720));

    const pre1 = append(hostA, makeEl('pre'));
    const code1 = append(pre1, makeEl('code', 'language-notula', "\\clef treble c'4 d'4 e'4 f'4 |."));
    const pre2 = append(hostA, makeEl('pre'));
    const code2 = append(pre2, makeEl('code', 'language-notula', "\\clef treble g'4 a'4 b'4 c''4 |."));
    const pre3 = append(hostB, makeEl('pre'));
    const code3 = append(pre3, makeEl('code', 'language-notula', "\\clef bass c2 g2 |."));
    const inlineMicro = append(hostB, makeEl('code', '', 'notula:F#'));

    const fakeRoot = {
      clientWidth: root.clientWidth,
      querySelectorAll(selector: string) {
        if (selector === 'pre > code.language-notula') return [code1, code2, code3];
        if (selector === 'code') return [inlineMicro];
        return [];
      },
    } as unknown as HTMLElement;

    const origDocument = (globalThis as { document?: unknown }).document;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;

    const observers: Array<{
      cb: (entries: Array<{ target: Element; contentRect: { width: number } }>) => void;
      observed: Set<Element>;
      disconnected: boolean;
    }> = [];

    (globalThis as { document: unknown }).document = {
      createElement: (tag: string) => makeEl(tag),
    };
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
      private rec: (typeof observers)[number];
      constructor(cb: (entries: Array<{ target: Element; contentRect: { width: number } }>) => void) {
        this.rec = { cb, observed: new Set(), disconnected: false };
        observers.push(this.rec);
      }
      observe(el: Element) {
        this.rec.observed.add(el);
      }
      disconnect() {
        this.rec.disconnected = true;
        this.rec.observed.clear();
      }
    };

    try {
      // Fixed maxWidthSp must NOT attach an observer even with autoResize: true
      const rootFixed = makeEl('div', 'root', '', 600);
      const preFixed = append(rootFixed, makeEl('pre'));
      const codeFixed = append(preFixed, makeEl('code', 'language-notula', "\\clef treble c'4 |."));
      const fixedHandle = renderNotulaInElement(
        {
          clientWidth: 600,
          querySelectorAll: (sel: string) => (sel === 'pre > code.language-notula' ? [codeFixed] : []),
        } as unknown as HTMLElement,
        { autoResize: true, maxWidthSp: 40 }
      );
      expect(observers.length).toBe(0);
      fixedHandle.destroy();

      // Dynamic autoResize attaches ONE ResizeObserver tracking Map<Element, Set<BlockRecord>>
      const handle = renderNotulaInElement(fakeRoot, { autoResize: true, defaultPxPerSp: 12 });
      expect(observers.length).toBe(1);
      const obs = observers[0]!;
      expect(obs.observed.size).toBe(2);
      expect(obs.observed.has(hostA as unknown as Element)).toBe(true);
      expect(obs.observed.has(hostB as unknown as Element)).toBe(true);

      const block1 = hostA.children[0]!;
      const block2 = hostA.children[1]!;
      const block3 = hostB.children[0]!;

      let b1SetCount = 0;
      let b2SetCount = 0;
      let b3SetCount = 0;
      const trackInner = (el: FakeEl, bump: () => void) => {
        let cur = el.innerHTML;
        Object.defineProperty(el, 'innerHTML', {
          get: () => cur,
          set: (v: string) => {
            cur = v;
            bump();
          },
        });
      };
      trackInner(block1, () => (b1SetCount += 1));
      trackInner(block2, () => (b2SetCount += 1));
      trackInner(block3, () => (b3SetCount += 1));

      // Initial width 600 -> quantized 48; jitter 603 -> still 48 -> ZERO re-renders
      obs.cb([{ target: hostA as unknown as Element, contentRect: { width: 603 } }]);
      expect(b1SetCount).toBe(0);
      expect(b2SetCount).toBe(0);
      expect(b3SetCount).toBe(0);

      // Hidden rawW <= 0 -> skipped without poisoning cache
      obs.cb([{ target: hostA as unknown as Element, contentRect: { width: 0 } }]);
      expect(b1SetCount).toBe(0);

      // Reappear at same quantized width 602 -> 48 -> still skipped because cache wasn't poisoned
      obs.cb([{ target: hostA as unknown as Element, contentRect: { width: 602 } }]);
      expect(b1SetCount).toBe(0);

      // Real width change on hostA (360 -> quantized 28) re-renders ONLY hostA blocks
      obs.cb([{ target: hostA as unknown as Element, contentRect: { width: 360 } }]);
      expect(b1SetCount).toBe(1);
      expect(b2SetCount).toBe(1);
      expect(b3SetCount).toBe(0);

      handle.destroy();
      expect(obs.disconnected).toBe(true);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
    }
  });

  it('typechecks against strict upstream markdown-it plugin/RenderRule signatures and renders via md.use(...)', () => {
    interface UpstreamToken {
      type: string;
      tag: string;
      info: string;
      content: string;
      markup: string;
      nesting: number;
    }
    type UpstreamRenderRule = (
      tokens: UpstreamToken[],
      idx: number,
      options: { breaks?: boolean },
      env: Record<string, unknown>,
      self: { renderToken: (tokens: UpstreamToken[], idx: number) => string }
    ) => string;

    class UpstreamMarkdownIt {
      renderer: {
        rules: {
          fence?: UpstreamRenderRule;
          code_inline?: UpstreamRenderRule;
          [key: string]: UpstreamRenderRule | undefined;
        };
      } = { rules: {} };

      use<TParams extends unknown[]>(
        plugin: (md: UpstreamMarkdownIt, ...params: TParams) => void,
        ...params: TParams
      ): this {
        plugin(this, ...params);
        return this;
      }
    }

    const md1 = new UpstreamMarkdownIt();
    md1.use(notulaMarkdownItPlugin, { standalone: true });
    const out1 = md1.renderer.rules.fence!(
      [{ type: 'fence', tag: 'code', info: 'notula', content: "c'4 d' e' f' |.", markup: '```', nesting: 0 }],
      0,
      {},
      {},
      { renderToken: () => '' }
    );
    expect(out1).toContain('<div class="notula-block">');

    const md2 = new UpstreamMarkdownIt();
    notulaMarkdownItPlugin(md2, { standalone: false });
    const out2 = md2.renderer.rules.code_inline!(
      [{ type: 'code_inline', tag: 'code', info: '', content: 'notula:F#', markup: '`', nesting: 0 }],
      0,
      {},
      {},
      { renderToken: () => '' }
    );
    expect(out2).toContain('notula-micro-wrap');
  });

  it('creates an Obsidian plugin class handling fenced blocks, inline post-processing, lazy audio highlight, and cleanup', () => {
    interface MockClassList {
      set: Set<string>;
      add: (...tokens: string[]) => void;
      remove: (...tokens: string[]) => void;
      contains: (token: string) => boolean;
    }

    interface MockObsidianEl {
      tagName: string;
      className: string;
      textContent: string;
      type: string;
      innerHTML: string;
      clientWidth: number;
      attrs: Record<string, string>;
      parentElement: MockObsidianEl | null;
      children: MockObsidianEl[];
      listeners: Record<string, Array<() => void>>;
      classList: MockClassList;
      ownerDocument?: unknown;
      setAttribute: (k: string, v: string) => void;
      getAttribute: (k: string) => string | null;
      appendChild: (c: MockObsidianEl) => MockObsidianEl;
      addEventListener: (ev: string, fn: () => void) => void;
      replaceWith: (next: MockObsidianEl) => void;
      empty: () => void;
      closest: (sel: string) => MockObsidianEl | null;
      querySelectorAll: (sel: string) => MockObsidianEl[];
    }

    const makeClassList = (initial = ''): MockClassList => {
      const set = new Set(initial.split(/\s+/).filter(Boolean));
      return {
        set,
        add(...tokens: string[]) {
          for (const t of tokens) if (t) set.add(t);
        },
        remove(...tokens: string[]) {
          for (const t of tokens) set.delete(t);
        },
        contains(token: string) {
          return set.has(token);
        },
      };
    };

    const makeMockEl = (tagName = 'div', className = '', textContent = '', clientWidth = 600): MockObsidianEl => {
      const el: MockObsidianEl = {
        tagName,
        className,
        textContent,
        type: '',
        innerHTML: '',
        clientWidth,
        attrs: {},
        parentElement: null,
        children: [],
        listeners: {},
        classList: makeClassList(className),
        setAttribute(k: string, v: string) {
          el.attrs[k] = v;
        },
        getAttribute(k: string) {
          return el.attrs[k] ?? null;
        },
        appendChild(c: MockObsidianEl) {
          c.parentElement = el;
          el.children.push(c);
          return c;
        },
        addEventListener(ev: string, fn: () => void) {
          (el.listeners[ev] ??= []).push(fn);
        },
        replaceWith(next: MockObsidianEl) {
          const p = el.parentElement;
          if (!p) return;
          const idx = p.children.indexOf(el);
          if (idx >= 0) p.children[idx] = next;
          next.parentElement = p;
          el.parentElement = null;
        },
        empty() {
          el.children = [];
          el.innerHTML = '';
        },
        closest(sel: string) {
          if (
            sel.includes('notula-obsidian-block') &&
            (el.attrs['data-notula-rendered'] === '1' || el.className.includes('notula-obsidian-block'))
          ) {
            return el;
          }
          return el.parentElement ? el.parentElement.closest(sel) : null;
        },
        querySelectorAll(sel: string) {
          if (sel === '[data-event-id]') {
            const matched: MockObsidianEl[] = [];
            const re = /data-event-id="([^"]+)"/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(el.innerHTML)) !== null) {
              const fakeGlyph = makeMockEl('path');
              fakeGlyph.setAttribute('data-event-id', m[1]!);
              matched.push(fakeGlyph);
            }
            el.attrs['__lastQueryCount'] = String(matched.length);
            (el as unknown as { __lastQueriedGlyphs?: MockObsidianEl[] }).__lastQueriedGlyphs = matched;
            return matched;
          }
          if (sel === 'code') {
            return el.children.filter((c) => c.tagName.toLowerCase() === 'code');
          }
          return [];
        },
      };
      return el;
    };

    const origDocument = (globalThis as { document?: unknown }).document;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const origWindow = (globalThis as { window?: unknown }).window;
    const origRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const origCancelRaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;

    const mockDoc = {
      createElement: (tag: string) => makeMockEl(tag),
    };
    const observers: Array<{
      cb: (entries: Array<{ target: Element; contentRect: { width: number } }>) => void;
      disconnected: boolean;
    }> = [];

    (globalThis as { document: unknown }).document = mockDoc;
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
      private rec: (typeof observers)[number];
      constructor(cb: (entries: Array<{ target: Element; contentRect: { width: number } }>) => void) {
        this.rec = { cb, disconnected: false };
        observers.push(this.rec);
      }
      observe() {}
      disconnect() {
        this.rec.disconnected = true;
      }
    };

    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      cancelScheduledValues() {},
      setTargetAtTime() {},
    });
    let createdAudioContexts = 0;
    let mockAudioTime = 0;
    const rafCallbacks = new Map<number, () => void>();
    let nextRafId = 1;
    (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = (cb: () => void) => {
      const id = nextRafId++;
      rafCallbacks.set(id, cb);
      return id;
    };
    (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = (id: number) => {
      rafCallbacks.delete(id);
    };
    (globalThis as { window: unknown }).window = {
      AudioContext: class {
        state: 'running' = 'running';
        get currentTime() {
          return mockAudioTime;
        }
        destination = {};
        constructor() {
          createdAudioContexts += 1;
        }
        createDynamicsCompressor() {
          return { threshold: makeParam(), ratio: makeParam(), connect() {} };
        }
        createGain() {
          return { gain: makeParam(), connect() {} };
        }
        createBiquadFilter() {
          return { type: 'lowpass', frequency: makeParam(), connect() {} };
        }
        createOscillator() {
          return { type: 'triangle', frequency: makeParam(), connect() {}, start() {}, stop() {} };
        }
      },
    };

    try {
      class MockPlugin implements ObsidianPluginLike {
        superLoaded = false;
        superUnloaded = false;
        codeProcessors = new Map<
          string,
          (source: string, el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void | Promise<void>
        >();
        postProcessors: Array<
          (el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void | Promise<void>
        > = [];
        registered: Array<() => void> = [];

        registerMarkdownCodeBlockProcessor(
          language: string,
          handler: (
            source: string,
            el: HTMLElement,
            ctx: ObsidianMarkdownContextLike
          ) => void | Promise<void>
        ): void {
          this.codeProcessors.set(language, handler);
        }

        registerMarkdownPostProcessor(
          processor: (el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void | Promise<void>
        ): void {
          this.postProcessors.push(processor);
        }

        register(cb: () => void): void {
          this.registered.push(cb);
        }

        onload(): void {
          this.superLoaded = true;
        }

        onunload(): void {
          this.superUnloaded = true;
        }
      }

      const PluginClass = createNotulaObsidianPluginClass(MockPlugin);
      const plugin = new PluginClass();
      plugin.onload();

      expect(plugin.superLoaded).toBe(true);
      expect(plugin.codeProcessors.has('notula')).toBe(true);
      expect(plugin.postProcessors.length).toBe(1);

      const blockProcessor = plugin.codeProcessors.get('notula')!;
      const blockEl = makeMockEl('div', '', '', 600);
      blockEl.ownerDocument = mockDoc;
      const children: ObsidianChildLike[] = [];

      blockProcessor(
        "\\clef treble <c' e' g'>4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 | d''4 c''4 b'4 a'4 | g'1 |.",
        blockEl as unknown as HTMLElement,
        {
          addChild(c) {
            children.push(c);
          },
        }
      );

      expect(children.length).toBe(1);
      expect(observers.length).toBe(1);
      const wrap = blockEl.children[0]!;
      expect(wrap.className).toBe('notula-obsidian-block notula-block');
      expect(wrap.getAttribute('data-notula-rendered')).toBe('1');
      const toolbar = wrap.children[0]!;
      expect(toolbar.className).toBe('notula-obsidian-toolbar');
      const playBtn = toolbar.children[0]!;
      expect(playBtn.className).toBe('notula-obsidian-play-btn');
      expect(playBtn.textContent).toBe('▶ Play');
      const stage = wrap.children[1]!;
      expect(stage.className).toBe('notula-obsidian-stage');
      expect(stage.innerHTML).toContain('<path class="notula-glyph');
      expect(stage.innerHTML).not.toContain('font-family="Bravura');
      expect(createdAudioContexts).toBe(0); // lazy until Play click

      // Clicking Play lazily creates player + highlighter and activates .notula-playing
      playBtn.listeners['click']![0]!();
      expect(createdAudioContexts).toBe(1);
      expect(playBtn.textContent).toBe('■ Stop');
      expect(playBtn.classList.contains('is-playing')).toBe(true);
      mockAudioTime = 0.1;
      for (const [, cb] of Array.from(rafCallbacks)) {
        cb();
      }
      const queriedGlyphs = (stage as unknown as { __lastQueriedGlyphs?: MockObsidianEl[] })
        .__lastQueriedGlyphs ?? [];
      expect(queriedGlyphs.length).toBeGreaterThan(0);
      expect(queriedGlyphs.some((g) => g.classList.contains('notula-playing'))).toBe(true);

      // Clicking again stops playback and clears .notula-playing
      playBtn.listeners['click']![0]!();
      expect(playBtn.textContent).toBe('▶ Play');
      expect(playBtn.classList.contains('is-playing')).toBe(false);
      expect(queriedGlyphs.every((g) => !g.classList.contains('notula-playing'))).toBe(true);

      // ResizeObserver updates stage SVG while preserving toolbar & play button
      const svgBeforeResize = stage.innerHTML;
      observers[0]!.cb([{ target: blockEl as unknown as Element, contentRect: { width: 360 } }]);
      expect(stage.innerHTML).not.toBe(svgBeforeResize);
      expect(wrap.children[0]).toBe(toolbar);

      // Rest-only block omits play toolbar
      const restEl = makeMockEl('div', '', '', 600);
      blockProcessor('\\clef treble r1 |.', restEl as unknown as HTMLElement, {});
      expect(restEl.children[0]!.children.length).toBe(1);
      expect(restEl.children[0]!.children[0]!.className).toBe('notula-obsidian-stage');

      // Inline markdown post-processor handles notula: and notula-compact:
      const postEl = makeMockEl('p');
      const inlineMicro = postEl.appendChild(makeMockEl('code', '', 'notula:F#m7'));
      const inlineCompact = postEl.appendChild(
        makeMockEl('code', '', "notula-compact:\\clef treble <c' e' g'>4")
      );
      expect(inlineMicro.textContent).toBe('notula:F#m7');
      expect(inlineCompact.textContent).toContain('notula-compact:');

      const postChildren: ObsidianChildLike[] = [];
      plugin.postProcessors[0]!(postEl as unknown as HTMLElement, {
        addChild(c) {
          postChildren.push(c);
        },
      });
      expect(postEl.children[0]!.className).toBe('notula-inline');
      expect(postEl.children[0]!.innerHTML).toContain('<path class="notula-glyph');
      expect(postEl.children[1]!.className).toBe('notula-inline');
      expect(postEl.children[1]!.innerHTML).toContain('<path class="notula-glyph');
      expect(postChildren.length).toBe(1);

      // Already-rendered .notula-obsidian-block is skipped safely by post-processor
      const untouchedSvg = stage.innerHTML;
      plugin.postProcessors[0]!(wrap as unknown as HTMLElement, {});
      expect(stage.innerHTML).toBe(untouchedSvg);

      // Cleanup via child onunload + plugin onunload
      children[0]!.onunload?.();
      expect(observers[0]!.disconnected).toBe(true);
      plugin.onunload();
      expect(plugin.superUnloaded).toBe(true);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
      (globalThis as { window?: unknown }).window = origWindow;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = origRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = origCancelRaf;
    }
  });
});
