import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compile,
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
  DEFAULT_OBSIDIAN_SETTINGS,
  parseNotulaBlockHeader,
  type ObsidianChildLike,
  type ObsidianMarkdownContextLike,
  type ObsidianPluginLike,
} from '../src/integrations/obsidian.js';
import { NotulaPlayer } from '../src/audio/player.js';
import { buildPlaybackTimeline } from '../src/audio/timeline.js';
import {
  MockMarkdownRenderChild, MockObsidianPlugin, mockMarkdownContext, mockObsidianModule, settingsRows,
} from './helpers/obsidian.js';

const obsidianFences = [
  String.raw`\tempo "Allegretto" 8 = 108
\grandStaff {
  \staff {
    \clef treble \key g \major \time 3/8 \partial 8
    g''16^\bracket "Neighbor" fis''@leading^\deg "7" |
    g''8 d''8 b'8\bracketEnd | a'8 c''8 fis''8 | g''4. |.
  }
  \staff {
    \clef bass \key g \major \time 3/8 \partial 8
    r8 | g,16_"I"\sustainOn d g r8\sustainOff r16 | d,8_"V" a, d | g,4._"I" |.
  }
}`,
  String.raw`\tempo "Andante" 4 = 92
\grandStaff {
  \staff {
    \clef treble \key d \minor \time 4/4
    f'4^\ch "Dm9"^\bracket "Dorian" a'4 c''4 e''4 |
    g'2^\ch "C/E" e''4 d''4\bracketEnd |
    b'4@pivot^\ch "G/B"^\deg "#6" d''4 g''4 e''4 |
    a'1^\ch "Dmadd9"\fermata |.
  }
  \staff {
    \clef bass \key d \minor \time 4/4
    <d f a>1\arpeggioUp_"i^9"\sustainOn |
    <e g c'>1\arpeggioUp_"VII^6"\sustainOff\sustainOn |
    <b, d g>1@pivot\arpeggioUp_"IV^6"\sustainOff\sustainOn |
    <d f a e'>1\arpeggioUp_"i"\sustainOff |.
  }
}`,
  String.raw`\tempo "Moderato" 4 = 88
\grandStaff {
  \staff {
    \clef treble \key g \major \time 4/4
    << { b'2^\deg "3"^\bracket "4-3 Suspension" c''2~ |
         c''4 b'4 a'4^\deg "2" fis'4@leading^\deg "7"\bracketEnd | g'1^\deg "1"\fermata |. }
    \\ { <d' g'~>2 <e' g'>2 | <d' fis'>2 <c' e'>2 | <b d'>1 |. } >>
  }
  \staff {
    \clef bass \key g \major \time 4/4
    g,2_"I" c2_"IV" | d2_"V" d,2_"V^7" | g,1_"I"\fermata |.
  }
}`,
];

const obsidianInlineTokens = String.raw`notula:\time{3/8}
notula:D# \deg{#4}
notula:\rn{i}
notula-compact:\clef treble <a' c'' e''>2
notula:G# \deg{#7}
notula:\rn{V}
notula:Dm9
notula:C/E
notula:\deg{#6}
notula:B
notula:G/B
notula:\rn{IV^6}
notula:\rn{I}
notula:\rn{ii^6_5}
notula:\rn{V^7}
notula:\rn{I}
notula:\note 4.
notula:\mf
notula:\fermata
notula:\note{4.}`.split('\n');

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
      setAttribute: (name: string, value: string) => void;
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
        setAttribute() {},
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
      obs.cb([{ target: hostA as unknown as Element, contentRect: { width: 720 } }]);
      expect(b1SetCount).toBe(1);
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

  it.each([
    { mode: 'native MarkdownRenderChild', MarkdownRenderChild: MockMarkdownRenderChild },
    { mode: 'fallback Component', MarkdownRenderChild: undefined },
  ])('renders and resizes vault-style Obsidian fixtures with a $mode', ({ MarkdownRenderChild }) => {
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
      removeEventListener: (ev: string, fn: () => void) => void;
      replaceWith: (next: MockObsidianEl) => void;
      empty: () => void;
      matches: (sel: string) => boolean;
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
        ownerDocument: mockDoc,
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
        removeEventListener(ev: string, fn: () => void) {
          el.listeners[ev] = (el.listeners[ev] ?? []).filter((listener) => listener !== fn);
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
        matches(sel: string) {
          return sel === 'pre > code.language-notula' && el.tagName === 'code' &&
            el.classList.contains('language-notula') && el.parentElement?.tagName === 'pre';
        },
        closest(selectors: string) {
          const matches = selectors.split(', ').some((selector) => {
            if (selector.startsWith('.')) return el.className.split(' ').includes(selector.slice(1));
            if (selector === '[data-notula-rendered="1"]') return el.attrs['data-notula-rendered'] === '1';
            return el.tagName === selector;
          });
          return matches ? el : el.parentElement?.closest(selectors) ?? null;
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
          return el.children.flatMap((child) => [
            ...(sel === child.tagName || child.matches(sel) ? [child] : []),
            ...child.querySelectorAll(sel),
          ]);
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
      get defaultView() { return { ResizeObserver: MockResizeObserver }; },
    };
    const observers: Array<{
      cb: (entries: Array<{ target: Element; contentRect: { width: number } }>) => void;
      disconnected: boolean;
      disconnectCount: number;
    }> = [];

    (globalThis as { document: unknown }).document = {
      createElement() { throw new Error('Rendering must use ownerDocument'); },
    };
    class MockResizeObserver {
      private rec: (typeof observers)[number];
      constructor(cb: (entries: Array<{ target: Element; contentRect: { width: number } }>) => void) {
        this.rec = { cb, disconnected: false, disconnectCount: 0 };
        observers.push(this.rec);
      }
      observe() {}
      disconnect() {
        this.rec.disconnected = true;
        this.rec.disconnectCount += 1;
      }
    }
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor() { throw new Error('Rendering must use the observer from ownerDocument'); }
    };

    const makeParam = () => ({
      value: 0,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      cancelScheduledValues() {},
      setTargetAtTime() {},
    });
    const audioContexts: Array<{ state: AudioContextState }> = [];
    let closedAudioContexts = 0;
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
        state: AudioContextState = 'running';
        get currentTime() {
          return mockAudioTime;
        }
        destination = {};
        constructor() {
          audioContexts.push(this);
        }
        close(): Promise<void> {
          closedAudioContexts += 1;
          this.state = 'closed';
          return Promise.resolve();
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

      const PluginClass = createNotulaObsidianPluginClass(MockPlugin, { MarkdownRenderChild });
      const plugin = new PluginClass();
      plugin.onload();

      expect(plugin.superLoaded).toBe(true);
      expect(plugin.codeProcessors.has('notula')).toBe(true);
      expect(plugin.postProcessors.length).toBe(1);

      const blockProcessor = plugin.codeProcessors.get('notula')!;
      const blockEl = makeMockEl('div', '', '', 0);
      const children: ObsidianChildLike[] = [];

      blockProcessor(
        "\\clef treble <c' e' g'>4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 | d''4 c''4 b'4 a'4 | g'1 |.",
        blockEl as unknown as HTMLElement,
        mockMarkdownContext(blockEl, children)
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
      expect(playBtn.textContent).toBe('▶');
      const stage = wrap.children[1]!;
      expect(stage.className).toBe('notula-obsidian-stage');
      expect(stage.innerHTML).toContain('<path class="notula-glyph');
      expect(stage.innerHTML).not.toContain('font-family="Bravura');
      expect(audioContexts).toHaveLength(0); // lazy until Play click

      // Clicking Play lazily creates player + highlighter and activates .notula-playing
      playBtn.listeners['click']![0]!();
      expect(audioContexts).toHaveLength(1);
      expect(playBtn.textContent).toBe('■');
      expect(playBtn.classList.contains('is-playing')).toBe(true);
      mockAudioTime = 0.1;
      for (const [id, cb] of Array.from(rafCallbacks)) {
        rafCallbacks.delete(id);
        cb();
      }
      const queriedGlyphs = (stage as unknown as { __lastQueriedGlyphs?: MockObsidianEl[] })
        .__lastQueriedGlyphs ?? [];
      expect(queriedGlyphs.length).toBeGreaterThan(0);
      expect(queriedGlyphs.some((g) => g.classList.contains('notula-playing'))).toBe(true);

      // Clicking again stops playback and clears .notula-playing
      playBtn.listeners['click']![0]!();
      expect(playBtn.textContent).toBe('▶');
      expect(playBtn.classList.contains('is-playing')).toBe(false);
      expect(queriedGlyphs.every((g) => !g.classList.contains('notula-playing'))).toBe(true);
      expect(audioContexts[0]?.state).toBe('running');
      expect(closedAudioContexts).toBe(0);

      // ResizeObserver updates stage SVG while preserving toolbar & play button
      const svgBeforeResize = stage.innerHTML;
      observers[0]!.cb([{ target: blockEl as unknown as Element, contentRect: { width: 360 } }]);
      expect(stage.innerHTML).not.toBe(svgBeforeResize);
      expect(wrap.children[0]).toBe(toolbar);

      // Rest-only blocks still offer score controls.
      const restEl = makeMockEl('div', '', '', 600);
      blockProcessor('\\clef treble r1 |.', restEl as unknown as HTMLElement, {});
      const restWrap = restEl.children[0]!;
      expect(restWrap.children).toHaveLength(2);
      expect(restWrap.children[0]!.children.map(child => child.className)).toEqual(['notula-obsidian-secondary']);
      expect(restWrap.children[1]!.className).toBe('notula-obsidian-stage');

      // Inline markdown post-processor handles notula: and notula-compact:
      const postEl = makeMockEl('p');
      const inlineMicro = postEl.appendChild(makeMockEl('code', '', 'notula:F#m7'));
      const inlineCompact = postEl.appendChild(
        makeMockEl('code', '', "notula-compact:\\clef treble <c' e' g'>4")
      );
      expect(inlineMicro.textContent).toBe('notula:F#m7');
      expect(inlineCompact.textContent).toContain('notula-compact:');

      const postChildren: ObsidianChildLike[] = [];
      plugin.postProcessors[0]!(postEl as unknown as HTMLElement, mockMarkdownContext(postEl, postChildren));
      expect(postEl.children[0]!.className).toBe('notula-inline');
      expect(postEl.children[0]!.innerHTML).toContain('<path class="notula-glyph');
      expect(postEl.children[1]!.className).toBe('notula-inline');
      expect(postEl.children[1]!.innerHTML).toContain('<path class="notula-glyph');
      expect(postChildren.length).toBe(1);

      // Already-rendered .notula-obsidian-block is skipped safely by post-processor
      const untouchedSvg = stage.innerHTML;
      plugin.postProcessors[0]!(wrap as unknown as HTMLElement, {});
      expect(stage.innerHTML).toBe(untouchedSvg);

      playBtn.listeners['click']![0]!();
      expect(playBtn.textContent).toBe('■');
      const child = children[0]!;
      let registeredDisposals = 0;
      child.register!(() => { registeredDisposals += 1; });
      const nested = new MockMarkdownRenderChild(blockEl as unknown as HTMLElement);
      const removed = new MockMarkdownRenderChild(blockEl as unknown as HTMLElement);
      expect(child.addChild!(nested)).toBe(nested);
      child.addChild!(removed);
      expect(child.removeChild!(removed)).toBe(removed);
      child.unload();
      child.unload();
      expect(registeredDisposals).toBe(1);
      expect(nested.unloadCount).toBe(1);
      expect(removed.unloadCount).toBe(1);
      expect(observers[0]!.disconnected).toBe(true);
      expect(playBtn.textContent).toBe('▶');
      expect(rafCallbacks.size).toBe(0);
      expect(audioContexts[0]?.state).toBe('running');
      expect(closedAudioContexts).toBe(0);
      observers[0]!.cb([{ target: blockEl as unknown as Element, contentRect: { width: 800 } }]);
      expect(stage.innerHTML).toBe(untouchedSvg);

      const earlyEl = makeMockEl();
      let earlyChild: ObsidianChildLike | undefined;
      blockProcessor("c'4", earlyEl as unknown as HTMLElement, {
        addChild(child) { earlyChild = child; },
      });
      const earlyObserver = observers.at(-1)!;
      const earlyButton = earlyEl.children[0]!.children[0]!.children[0]!;
      expect(earlyObserver.disconnectCount).toBe(0);
      expect(earlyButton.listeners['click']).toHaveLength(1);
      earlyChild!.unload();
      expect(earlyObserver.disconnectCount).toBe(1);
      expect(earlyButton.listeners['click']).toHaveLength(0);
      earlyChild!.onunload();
      earlyChild!.unload();
      expect(earlyObserver.disconnectCount).toBe(1);

      const resize = (observer: (typeof observers)[number], target: MockObsidianEl, width: number) => {
        observer.cb([{ target: target as unknown as Element, contentRect: { width } }]);
      };
      const activeChildren: ObsidianChildLike[] = [];
      const activePlayButtons: MockObsidianEl[] = [];
      for (const source of obsidianFences) {
        const el = makeMockEl('div', '', '', 0);
        blockProcessor(source, el as unknown as HTMLElement, mockMarkdownContext(el, activeChildren));
        activePlayButtons.push(el.children[0]!.children[0]!.children[0]!);
        const notes = el.children[0]!.children[1]!;
        const initialSvg = notes.innerHTML;
        expect(initialSvg).toContain('<svg');
        expect(initialSvg).toContain('<path class="notula-glyph');
        const observer = observers.at(-1)!;
        resize(observer, el, 0);
        expect(notes.innerHTML).toBe(initialSvg);
        resize(observer, el, 360);
        expect(notes.innerHTML).not.toBe(initialSvg);
        expect(notes.innerHTML).toContain('<svg');
      }

      const readingView = makeMockEl('div', '', '', 0);
      for (const source of obsidianFences) {
        const pre = readingView.appendChild(makeMockEl('pre'));
        pre.appendChild(makeMockEl('code', 'language-notula', source));
      }
      const paragraph = readingView.appendChild(makeMockEl('p'));
      for (const token of obsidianInlineTokens) paragraph.appendChild(makeMockEl('code', '', token));

      const skipped: MockObsidianEl[] = [];
      for (const className of ['notula-obsidian-block', 'notula-inline', 'notula-block']) {
        const wrapper = readingView.appendChild(makeMockEl('div', className));
        if (className === 'notula-block') wrapper.setAttribute('data-notula-rendered', '1');
        skipped.push(wrapper.appendChild(makeMockEl('code', '', 'notula:F#')));
        const pre = wrapper.appendChild(makeMockEl('pre'));
        skipped.push(pre.appendChild(makeMockEl('code', 'language-notula', obsidianFences[0])));
      }
      const literal = readingView.appendChild(makeMockEl('pre'));
      skipped.push(literal.appendChild(makeMockEl('code', '', 'notula:C')));
      const parents = skipped.map((code) => code.parentElement);

      const postProcess = plugin.postProcessors[0]!;
      const context = mockMarkdownContext(readingView, activeChildren);
      postProcess(readingView as unknown as HTMLElement, context);
      expect(activeChildren).toHaveLength(4);
      const processedBlocks = readingView.children.slice(0, obsidianFences.length);
      for (const block of processedBlocks) {
        expect(block.getAttribute('data-notula-rendered')).toBe('1');
        expect(block.innerHTML).toContain('<svg');
      }
      expect(paragraph.children).toHaveLength(obsidianInlineTokens.length);
      for (const span of paragraph.children) {
        expect(span.className).toBe('notula-inline');
        expect(span.innerHTML).toContain('<svg');
      }
      expect(paragraph.children[16]!.innerHTML).toBe(paragraph.children.at(-1)!.innerHTML);
      expect(paragraph.children.at(-1)!.innerHTML).toContain('data-glyph="metNoteQuarterUp"');
      expect(paragraph.children.at(-1)!.innerHTML).toContain('data-glyph="metAugmentationDot"');
      expect(skipped.map((code) => code.parentElement)).toEqual(parents);

      const postObserver = observers.at(-1)!;
      const beforeMount = processedBlocks.map((el) => el.innerHTML);
      resize(postObserver, readingView, 360);
      expect(processedBlocks.map((el) => el.innerHTML)).not.toEqual(beforeMount);
      postProcess(readingView as unknown as HTMLElement, context);
      expect(activeChildren).toHaveLength(4);
      expect(observers.at(-1)).toBe(postObserver);

      const plain = makeMockEl('p');
      plain.appendChild(makeMockEl('code', '', 'example'));
      Object.defineProperty(plain, 'ownerDocument', {
        get() { throw new Error('Plain paragraphs must skip the renderer'); },
      });
      postProcess(plain as unknown as HTMLElement, mockMarkdownContext(plain, activeChildren));
      expect(activeChildren).toHaveLength(4);

      let disabledChildren = 0;
      for (const activeChild of activeChildren) {
        if (MarkdownRenderChild) expect(activeChild).toBeInstanceOf(MarkdownRenderChild);
        activeChild.register!(() => { disabledChildren += 1; });
      }
      const playingOnDisable = activePlayButtons.at(-1)!;
      playingOnDisable.listeners['click']![0]!();
      expect(playingOnDisable.textContent).toBe('■');
      expect(audioContexts).toHaveLength(1);
      expect(audioContexts[0]?.state).toBe('running');
      const cleanupError = new Error('first child cleanup failed');
      activeChildren[0]!.register!(() => { throw cleanupError; });
      activeChildren[1]!.register!(() => { throw new Error('second child cleanup failed'); });

      expect(plugin.registered).toEqual([]);
      expect(() => plugin.onunload()).toThrow(cleanupError);
      expect(plugin.superUnloaded).toBe(true);
      expect(observers.every(({ disconnected }) => disconnected)).toBe(true);
      expect(disabledChildren).toBe(activeChildren.length);
      expect(playingOnDisable.textContent).toBe('▶');
      expect(rafCallbacks.size).toBe(0);
      expect(audioContexts[0]?.state).toBe('closed');
      expect(closedAudioContexts).toBe(1);
      expect(() => plugin.onunload()).not.toThrow();
      expect(observers.every(({ disconnectCount }) => disconnectCount === 1)).toBe(true);
      const afterDisable = processedBlocks.map((el) => el.innerHTML);
      resize(postObserver, readingView, 800);
      expect(processedBlocks.map((el) => el.innerHTML)).toEqual(afterDisable);
    } finally {
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
      (globalThis as { window?: unknown }).window = origWindow;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = origRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = origCancelRaf;
    }
  });
});

describe('Obsidian 2.0', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads only the first non-empty line and ignores unsupported tokens', () => {
    expect(parseNotulaBlockHeader('\r\n \t\r\n   %  NoTuLa : ZOOM=1.25 view=Panorama speed=.75 audio=OFF theme=inherit\r\nc4'))
      .toEqual({ zoom: 1.25, view: 'panorama', speed: 0.75, audio: 'off', theme: 'inherit' });
    expect(parseNotulaBlockHeader('% notula: zoom=0.5 speed=2 view=wrap audio=on unknown=1 zoom=3'))
      .toEqual({ zoom: 0.5, speed: 2, view: 'wrap', audio: 'on' });
    expect(parseNotulaBlockHeader('% notula: zoom=NaN speed=Infinity view=wide audio=false theme=light speed=0x1 zoom= speed=0.25 __proto__=x'))
      .toEqual({});
    for (const source of ['', '   ', 'c4\n% notula: zoom=1.5', '% comment\n% notula: zoom=1.5', '% notula:']) {
      expect(parseNotulaBlockHeader(source)).toEqual({});
    }
  });

  function mountPlugin(options: Parameters<typeof createNotulaObsidianPluginClass>[1] = {}) {
    let reducedMotion = false;
    let nextFrame = 0;
    let frameTime = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const doc = {
      createElement: (tag: string) => new MockElement(tag),
      defaultView: {
        matchMedia: () => ({ matches: reducedMotion }),
        performance: { now: () => frameTime },
        requestAnimationFrame(callback: FrameRequestCallback) {
          frames.set(++nextFrame, callback);
          return nextFrame;
        },
        cancelAnimationFrame: (id: number) => frames.delete(id),
      },
    };
    class MockElement {
      readonly ownerDocument = doc;
      readonly attrs = new Map<string, string>();
      readonly children: MockElement[] = [];
      readonly listeners = new Map<string, (event: Record<string, unknown>) => void>();
      readonly classes = new Set<string>();
      readonly classList = {
        add: (name: string) => this.classes.add(name),
        remove: (name: string) => this.classes.delete(name),
      };
      textContent = '';
      innerHTML = '';
      className = '';
      value = '';
      hidden = false;
      disabled = false;
      clientLeft = 0;
      clientTop = 0;
      clientHeight = 200;
      clientWidth = 600;
      scrollWidth = 600;
      scrollLeft = 0;
      capturedPointer?: number;

      constructor(readonly tag: string) {}

      appendChild(child: MockElement): void { this.children.push(child); }
      empty(): void { this.children.length = 0; }
      setAttribute(key: string, value: string): void { this.attrs.set(key, value); }
      addEventListener(type: string, handler: (event: Record<string, unknown>) => void): void {
        this.listeners.set(type, handler);
      }
      removeEventListener(type: string): void { this.listeners.delete(type); }
      fire(type: string, data: Record<string, unknown> = {}): void { this.listeners.get(type)?.(data); }
      getBoundingClientRect() { return { left: 20, top: 10 }; }
      scrollTo = vi.fn(({ left }: { left: number }) => { this.scrollLeft = left; });
      setPointerCapture(id: number): void { this.capturedPointer = id; }
      hasPointerCapture(id: number): boolean { return this.capturedPointer === id; }
      releasePointerCapture(): void { this.capturedPointer = undefined; }

      querySelectorAll(selector: string) {
        if (!selector.includes('[data-event-id]')) return [];
        const ownerIds = Array.from(this.innerHTML.matchAll(/class="[^"]*\bnotula-notehead\b[^"]*"[^>]*data-event-id="([^"]+)"/g),
          match => match[1]!);
        return ownerIds.map((ids, index) => ({
          getAttribute: () => ids,
          getBoundingClientRect: () => ({ left: 55 + index * 160 - this.scrollLeft, width: 10 }),
          classList: { add: vi.fn(), remove: vi.fn() },
        }));
      }
    }

    vi.stubGlobal('document', doc);
    const Plugin = createNotulaObsidianPluginClass(MockObsidianPlugin, { ...mockObsidianModule, ...options });
    const plugin = new Plugin();
    const children: ObsidianChildLike[] = [];
    const mount = (score: string, width = 600) => {
      const target = new MockElement('div');
      target.clientWidth = width;
      const el = target as unknown as HTMLElement;
      plugin.codeProcessors.get('notula')!(score, el, mockMarkdownContext(el, children));
      const [toolbar, stage] = target.children[0]!.children;
      const secondary = toolbar!.children.at(-1)!;
      const [view, speed, zoomOut, zoom, zoomIn, resume] = secondary.children;
      const play = toolbar!.children.find(child => child.className === 'notula-obsidian-play-btn');
      const controls = {
        view: view!, speed: speed!, zoomOut: zoomOut!, zoom: zoom!, zoomIn: zoomIn!, resume: resume!,
      };
      const selected = () => [controls.zoom.textContent, controls.view.textContent, controls.speed.value];
      return { stage: stage!, toolbar: toolbar!, play, selected, ...controls };
    };
    const advanceFrame = (time: number) => {
      frameTime = time;
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(time);
    };
    return { plugin, mount, children, advanceFrame, reduceMotion: () => { reducedMotion = true; } };
  }

  it('loads and saves defaults and updates only the settings inherited by mounted blocks', async () => {
    const { plugin, mount, children } = mountPlugin();
    const loaded = { defaultZoom: 0.9, defaultView: 'panorama', defaultSpeed: 0.75 };
    plugin.data = loaded;
    const load = vi.spyOn(plugin, 'loadData');
    const save = vi.spyOn(plugin, 'saveData');
    const ready = plugin.onload();
    const inherited = mount("c'1");
    expect(inherited.selected()).toEqual([
      '100%', 'Wrap', String(DEFAULT_OBSIDIAN_SETTINGS.defaultSpeed),
    ]);
    await ready;
    expect(load).toHaveBeenCalledOnce();
    expect(inherited.selected()).toEqual(['90%', 'Pano', '0.75']);
    expect(inherited.stage.className).toContain('is-panorama');

    const explicit = mount("% notula: zoom=1.25 view=wrap speed=1.4 audio=off\nc'1");
    expect(explicit.selected()).toEqual(['125%', 'Wrap', '1.4']);
    expect(explicit.speed.children.map(option => option.value)).toContain('1.4');
    expect(explicit.play).toBeUndefined();

    const local = mount("% notula: zoom=1.5 view=wrap speed=1.25\nc'1");
    local.zoom.fire('click');
    local.view.fire('click');
    local.speed.value = '0.5';
    local.speed.fire('change');
    expect(local.selected()).toEqual(['100%', 'Pano', '0.5']);

    expect(plugin.settingsTabs).toHaveLength(1);
    const tab = plugin.settingsTabs[0]!;
    tab.display();
    const [zoom, view, speed] = settingsRows.get(tab.containerEl)!;
    expect([zoom!.name, view!.name, speed!.name]).toEqual(['Default Zoom', 'Default View', 'Default Speed']);
    expect([zoom!.value, view!.value, speed!.value]).toEqual(['0.9', 'panorama', '0.75']);
    expect([...zoom!.options.values()]).toEqual(['75%', '90%', '100%', '115%', '125%', '150%']);
    expect([...view!.options.values()]).toEqual(['Wrap', 'Panorama']);
    expect([...speed!.options.values()]).toEqual(['0.5×', '0.75×', '1×', '1.25×', '1.5×']);

    const zoomSave = zoom!.change!('1.15');
    const viewSave = view!.change!('wrap');
    const speedSave = speed!.change!('1.5');
    await Promise.all([zoomSave, viewSave, speedSave]);
    expect(save).toHaveBeenCalledTimes(3);
    expect(plugin.savedData).toEqual([
      { ...loaded, defaultZoom: 1.15 },
      { defaultZoom: 1.15, defaultView: 'wrap', defaultSpeed: 0.75 },
      { defaultZoom: 1.15, defaultView: 'wrap', defaultSpeed: 1.5 },
    ]);
    expect(inherited.selected()).toEqual(['115%', 'Wrap', '1.5']);
    expect(explicit.selected()).toEqual(['125%', 'Wrap', '1.4']);
    expect(local.selected()).toEqual(['100%', 'Pano', '0.5']);
    expect(inherited.stage.className).toBe('notula-obsidian-stage');

    const detached = mount("d'1");
    children.at(-1)!.unload();
    await zoom!.change!('0.75');
    expect(detached.selected()).toEqual(['115%', 'Wrap', '1.5']);
    plugin.onunload();
  });

  it.each(['invalid', 'unavailable'])('uses the built-in defaults when saved settings are %s', async (state) => {
    const { plugin, mount } = mountPlugin();
    plugin.data = { defaultZoom: NaN, defaultView: 'wide', defaultSpeed: 10 };
    if (state === 'unavailable') vi.spyOn(plugin, 'loadData').mockRejectedValue(new Error('read failed'));
    await plugin.onload();
    expect(plugin.settingsTabs).toHaveLength(1);
    expect(mount("c'4").selected()).toEqual(['100%', 'Wrap', '1']);
    plugin.onunload();
  });

  it('removes explicit breaks only in Panorama and reflows Wrap at the effective zoom', async () => {
    const { plugin, mount } = mountPlugin({ color: '#123456' });
    await plugin.onload();
    const score = "\\time 4/4 c'4 d' e' f' | \\break e'4 f' g' a' | g'4 a' b' c'' |.";
    const options = { standalone: true, color: 'currentColor', pxPerSp: 15 };
    const block = mount('% notula: zoom=1.25 view=panorama theme=inherit\n' + score);
    expect(block.stage.className).toBe('notula-obsidian-stage is-panorama');
    expect(block.stage.innerHTML).toBe(compile(score.replace('\\break', ''), options).svg);
    expect(block.toolbar.className).toBe('notula-obsidian-toolbar');
    expect(block.toolbar.children).not.toContain(block.stage);

    block.view.fire('click');
    expect(block.stage.className).toBe('notula-obsidian-stage');
    const at125 = compile(score, { ...options, maxWidth: 37.5 });
    expect(at125.layout.systems!.length).toBeGreaterThan(1);
    expect(block.stage.innerHTML).toBe(at125.svg);
    block.zoomIn.fire('click');
    expect(block.zoom.textContent).toBe('135%');
    expect(block.stage.innerHTML).toBe(compile(score, { ...options, pxPerSp: 16.2, maxWidth: 34.5 }).svg);

    for (let i = 0; i < 10; i++) block.zoomIn.fire('click');
    expect(block.zoom.textContent).toBe('200%');
    expect(block.zoomIn.disabled).toBe(true);
    for (let i = 0; i < 20; i++) block.zoomOut.fire('click');
    expect(block.zoom.textContent).toBe('50%');
    expect(block.zoomOut.disabled).toBe(true);
    block.zoom.fire('click');
    expect(block.zoom.textContent).toBe('100%');
    const narrow = mount('% notula: zoom=2 theme=inherit\n' + score, 390);
    expect(narrow.stage.innerHTML).toBe(compile(score, { ...options, pxPerSp: 24, maxWidth: 16 }).svg);
    plugin.onunload();
  });

  it('follows the newest active note, pauses on a captured drag, and switches blocks on one player', async () => {
    const { plugin, mount, children, advanceFrame, reduceMotion } = mountPlugin();
    const play = vi.spyOn(NotulaPlayer.prototype, 'play').mockImplementation(ir => {
      if (typeof ir === 'string') throw new Error('Playback needs the compiled score.');
      return buildPlaybackTimeline(ir);
    });
    const stop = vi.spyOn(NotulaPlayer.prototype, 'stop');
    const dispose = vi.spyOn(NotulaPlayer.prototype, 'dispose');
    await plugin.onload();
    const a = mount("% notula: view=panorama speed=1.25\nc'4 d'4 e'4 f'4 |.");
    const b = mount("a'4");
    expect(play).not.toHaveBeenCalled();

    a.stage.clientWidth = 200;
    a.stage.scrollWidth = 800;
    a.play!.fire('click');
    expect(a.play!.attrs.get('aria-label')).toBe('Stop music snippet');
    const call = play.mock.calls[0]![1]!;
    expect(call.playbackRate).toBe(1.25);
    const timeline = play.mock.results[0]!.value;
    const [first, second, third] = timeline.visualSpans;
    a.stage.scrollTo.mockClear();
    call.onActiveEvents!([first!.eventId], first!.startSec);
    expect(a.stage.scrollTo).not.toHaveBeenCalled();
    call.onActiveEvents!([first!.eventId, second!.eventId], second!.startSec);
    advanceFrame(0);
    advanceFrame(180);
    expect(a.stage.scrollLeft).toBe(130);

    a.stage.fire('pointerdown', { isPrimary: true, button: 0, pointerType: 'mouse', pointerId: 4, clientX: 0 });
    expect(a.stage.capturedPointer).toBe(4);
    a.stage.fire('pointermove', { pointerId: 4, clientX: 30 });
    expect(a.stage.scrollLeft).toBe(100);
    expect(a.resume.hidden).toBe(false);
    a.stage.fire('pointerup', { pointerId: 4 });
    expect(a.stage.capturedPointer).toBeUndefined();
    a.stage.scrollTo.mockClear();
    call.onActiveEvents!([third!.eventId], third!.startSec);
    expect(a.stage.scrollTo).not.toHaveBeenCalled();

    reduceMotion();
    a.resume.fire('click');
    expect(a.resume.hidden).toBe(true);
    expect(a.stage.scrollTo).toHaveBeenLastCalledWith({ left: 290, behavior: 'auto' });
    a.stage.fire('wheel', { deltaX: 40 });
    expect(a.resume.hidden).toBe(false);

    a.speed.value = '0.75';
    a.speed.fire('change');
    expect(play.mock.lastCall?.[1]?.playbackRate).toBe(0.75);
    expect(a.resume.hidden).toBe(true);
    expect(a.stage.scrollLeft).toBe(0);
    b.play!.fire('click');
    expect(play.mock.lastCall?.[1]?.playbackRate).toBe(1);
    expect(new Set(play.mock.contexts).size).toBe(1);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(a.play!.textContent).toBe('▶');
    expect(b.play!.textContent).toBe('■');

    children[0]!.unload();
    expect(a.stage.listeners.size).toBe(0);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(dispose).not.toHaveBeenCalled();
    plugin.onunload();
    expect(dispose).toHaveBeenCalledOnce();
    expect(b.play!.textContent).toBe('▶');
  });

  it('pauses Panorama follow on native scrollbar movement during an automatic scroll', async () => {
    const { plugin, mount, advanceFrame, reduceMotion } = mountPlugin();
    const play = vi.spyOn(NotulaPlayer.prototype, 'play').mockImplementation(ir => {
      if (typeof ir === 'string') throw new Error('Playback needs the compiled score.');
      return buildPlaybackTimeline(ir);
    });
    await plugin.onload();
    const { stage, play: playButton, resume } = mount("% notula: view=panorama\nc'4 d'4 e'4 f'4 |.");
    stage.clientWidth = 200;
    stage.scrollWidth = 800;
    stage.scrollLeft = 20;
    stage.fire('scroll');
    expect(resume.hidden).toBe(true);

    playButton!.fire('click');
    stage.fire('scroll');
    expect(stage.scrollLeft).toBe(0);
    expect(resume.hidden).toBe(true);
    const onActiveEvents = play.mock.lastCall![1]!.onActiveEvents!;
    const [, second, third] = play.mock.results[0]!.value.visualSpans;
    onActiveEvents([second!.eventId], second!.startSec);
    advanceFrame(0);
    advanceFrame(45);
    expect(stage.scrollLeft).toBeGreaterThan(0);
    expect(stage.scrollLeft).toBeLessThan(75);
    stage.fire('scroll');
    expect(resume.hidden).toBe(true);

    // Native scrollbar input can move in the same direction and emit only a scroll event.
    stage.scrollLeft = 75;
    stage.fire('scroll');
    expect(resume.hidden).toBe(false);
    onActiveEvents([third!.eventId], third!.startSec);
    advanceFrame(90);
    expect(stage.scrollLeft).toBe(75);

    reduceMotion();
    resume.fire('click');
    expect(resume.hidden).toBe(false);
    stage.scrollLeft = 80;
    stage.fire('scroll');
    advanceFrame(135);
    expect(resume.hidden).toBe(false);
    advanceFrame(180);
    stage.fire('scroll');
    expect(stage.scrollLeft).toBe(290);
    expect(resume.hidden).toBe(true);

    stage.fire('pointerdown', {
      target: stage, isPrimary: true, button: 0, pointerType: 'mouse', pointerId: 5, clientY: 215,
    });
    expect(stage.capturedPointer).toBeUndefined();
    expect(resume.hidden).toBe(false);
    plugin.onunload();
  });
});
