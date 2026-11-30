import { MockElement, mockDocument, mockResizeObserver, readSvgTree, SVG_NS } from './helpers/dom.js';
import MarkdownIt from 'markdown-it';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  compile,
  compileMicro,
  compileMicroHast,
  createRehypeNotulaPlugin,
  emitSvg,
  emitSvgHast,
  emitSvgTree,
  notulaMarkdownItPlugin,
  renderToSvgTree,
  type HastNode,
  type LayoutTree,
  type MarkdownItLike,
} from '../src/index.js';
import { renderNotulaInElement, type MarkdownNotulaOptions } from '../src/integrations/index.js';
import { fromLilypond } from '../src/lilypond/index.js';
import {
  type createNotulaObsidianPluginClass,
  DEFAULT_OBSIDIAN_SETTINGS,
  parseNotulaBlockHeader,
  type ObsidianChildLike,
  type ObsidianMarkdownContextLike,
  type ObsidianPluginLike,
} from '../src/integrations/obsidian.js';
import type { NotulaPlayer, AudioVoiceBackend } from '../src/audio/player.js';
import { buildPlaybackTimeline } from '../src/audio/timeline.js';
import { loadSampledPiano as loadGrandPiano } from '../examples/shared/smplr-piano.js';
import {
  MockMarkdownRenderChild, MockObsidianPlugin, mockMarkdownContext, mockObsidianModule, mockObsidianAudio, settingsRows,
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

describe('Markdown block language and preprocessing hooks', () => {
  const tierA = "{ c'1 }\n";
  const tierB = String.raw`{ c'1 } \addlyrics { One }` + '\n';
  const tierC = String.raw`\transpose c d { c'1 }` + '\n';
  const preprocess: NonNullable<MarkdownNotulaOptions['preprocess']> = (source, lang) => {
    if (lang !== 'lilypond') return source;
    const result = fromLilypond(source);
    if (!result.ok) return { source: '', reject: true };
    return { source: result.source, notice: result.omitted.length ? `Omitted: ${result.omitted.join(', ')}` : undefined };
  };
  const optIn = { languages: ['notula', 'lilypond'], preprocess };
  const script = '<script>alert(1)</script>';
  const noticeStyle = 'margin:0.35rem 0 0;font-size:11px;color:#69655d';

  function renderAcrossAdapters(source: string, options: MarkdownNotulaOptions, lang = 'LiLyPoNd') {
    const markdown = `~~~${lang}\n${source}~~~`;
    const html = new MarkdownIt().use(notulaMarkdownItPlugin, options).render(markdown);
    const nativeHtml = new MarkdownIt().render(markdown);
    const className = `highlight language-${lang}`;
    const originalHast: HastNode = {
      type: 'element', tagName: 'pre', properties: { id: 'original' }, children: [{
        type: 'element', tagName: 'code', properties: { className: className.split(' ') },
        children: [{ type: 'text', value: source }],
      }],
    };
    const hast = createRehypeNotulaPlugin(options)()({ type: 'root', children: [originalHast] }).children![0]!;
    const root = new MockElement('div');
    root.ownerDocument = mockDocument();
    const originalDom = root.appendChild(new MockElement('pre'));
    originalDom.setAttribute('id', 'original');
    const originalCode = originalDom.appendChild(new MockElement('code', className, source));
    renderNotulaInElement(root as unknown as HTMLElement, options).destroy();
    return { html, nativeHtml, hast, originalHast, dom: root.children[0]!, originalDom, originalCode };
  }

  it.each([
    { name: 'default LilyPond fence', source: tierA, options: {}, lang: 'lilypond' },
    { name: 'Tier C', source: tierC, options: optIn },
    { name: 'throwing hook', source: tierA, options: { ...optIn, preprocess() { throw new Error('conversion failed'); } } },
    { name: 'empty conversion', source: tierA, options: { ...optIn, preprocess: () => '  ' } },
    { name: 'comment-only conversion', source: tierA, options: { ...optIn, preprocess: () => '% comment' } },
    { name: 'directive-only conversion without events', source: tierA, options: { ...optIn, preprocess: () => String.raw`\clef bass` } },
    { name: 'invalid conversion', source: tierA, options: { ...optIn, preprocess: () => String.raw`\unknown c'1` } },
    { name: 'explicit rejection', source: tierA, options: { ...optIn, preprocess: () => ({ source: "c'1", reject: true }) } },
    { name: 'empty language list overriding legacy language', source: tierA, options: { ...optIn, language: 'lilypond', languages: [] } },
  ])('preserves the original code block for $name', ({ source, options, lang }) => {
    const result = renderAcrossAdapters(source, options, lang);
    expect(result.html).toBe(result.nativeHtml);
    expect(result.hast).toBe(result.originalHast);
    expect(result.dom).toBe(result.originalDom);
    expect(result.dom.getAttribute('id')).toBe('original');
    expect(result.dom.children[0]).toBe(result.originalCode);
    expect(result.originalCode.textContent).toBe(source);
  });

  it.each([
    { name: 'Tier A', source: tierA, options: optIn, lang: 'lilypond' },
    { name: 'Tier B', source: tierB, options: optIn, lang: 'lilypond', notice: 'Omitted: addlyrics' },
    { name: 'untrusted notice', source: tierA, options: { ...optIn, preprocess: () => ({ source: "c'1", notice: script }) }, lang: 'LilyPond', notice: script },
    { name: 'legacy language and string hook', source: tierA, options: { language: ' LilyPond ', preprocess: (): string => "c'1" }, lang: 'LILYPOND' },
    { name: 'default Notula language', source: "c'1\n", options: {}, lang: 'NOTULA' },
    { name: 'custom language without a hook', source: "c'1\n", options: { languages: [' Score '] }, lang: 'SCORE' },
    { name: 'string hook with default languages', source: '  original source  \n', options: { preprocess: (): string => "c'1" }, lang: 'NOTULA' },
  ])('renders $name across all adapters', ({ source, options, lang, notice }) => {
    const captureSource = vi.fn(options.preprocess);
    const hooked = options.preprocess ? { ...options, preprocess: captureSource } : options;
    const { html, hast, dom } = renderAcrossAdapters(source, hooked, lang);
    if (options.preprocess) {
      expect(captureSource.mock.calls).toEqual(Array.from({ length: 3 }, () => [source, lang.toLowerCase()]));
    }
    expect(html).toContain('<svg');
    expect(hast.children?.[0]?.tagName).toBe('svg');
    expect(dom.children[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
    if (!notice) {
      expect(html).not.toContain('notula-notice');
      expect(hast.children).toHaveLength(1);
      expect(dom.children).toHaveLength(1);
      return;
    }
    const escaped = notice === script ? '&lt;script&gt;alert(1)&lt;/script&gt;' : notice;
    expect(html).toContain(`<p class="notula-notice" style="${noticeStyle}">${escaped}</p>`);
    expect(html).not.toContain('<script>');
    expect(hast.children?.[1]).toEqual({
      type: 'element', tagName: 'p', properties: { className: ['notula-notice'], style: noticeStyle },
      children: [{ type: 'text', value: notice }],
    });
    expect(dom.children[1]).toMatchObject({ tagName: 'p', className: 'notula-notice', textContent: notice, children: [] });
    expect(dom.children[1]?.getAttribute('style')).toBe(noticeStyle);
  });

  it('preserves a multi-code pre element in DOM auto-render when one child is rejected', () => {
    const root = new MockElement('div');
    root.ownerDocument = mockDocument();
    const pre = root.appendChild(new MockElement('pre'));
    const rejected = pre.appendChild(new MockElement('code', 'language-lilypond', 'rejected content'));
    const valid = pre.appendChild(new MockElement('code', 'language-notula', "c'1"));
    renderNotulaInElement(root as unknown as HTMLElement, {
      languages: ['notula', 'lilypond'],
      preprocess: (s, lang) => (lang === 'lilypond' ? { source: '', reject: true } : s),
    }).destroy();
    expect(root.children[0]).toBe(pre);
    expect(pre.children).toEqual([rejected, valid]);
  });
});

describe('Phase 4: Markdown & Rehype Zero-Dependency Integrations', () => {
  it('shares inline wrapper classes and keeps invalid inline code intact across adapters', () => {
    const root = new MockElement('div');
    root.ownerDocument = mockDocument();
    const micro = root.appendChild(new MockElement('code', '', String.raw`notula:\pitch fis`));
    const compact = root.appendChild(new MockElement('code', '', "notula-compact:<f' b'>4"));
    const invalid = [
      String.raw`notula:\foo <bar>&`, 'notula:', 'notula-compact:',
      'notula-compact:\\clef treble', "notula-compact:c'4 \\foo",
    ];
    const rejected = invalid.map(source => {
      const code = root.appendChild(new MockElement('code', 'custom', source));
      code.setAttribute('data-label', 'preserve');
      return code;
    });
    renderNotulaInElement(root as unknown as HTMLElement).destroy();
    expect(micro.parentElement).toBeNull();
    expect(compact.parentElement).toBeNull();
    expect(root.children.slice(0, 2).map(node => node.className))
      .toEqual(['notula-inline notula-micro-wrap', 'notula-inline notula-compact-wrap']);
    expect(root.children.slice(2)).toEqual(rejected);
    expect(rejected.map(node => node.textContent)).toEqual(invalid);
    expect(rejected.every(node => node.tagName === 'code' && node.getAttribute('data-label') === 'preserve')).toBe(true);

    const markdown = new MarkdownIt();
    const defaultMarkdown = new MarkdownIt();
    notulaMarkdownItPlugin(markdown);
    for (const source of invalid) {
      const codeSpan = '`' + source + '`';
      expect(markdown.renderInline(codeSpan)).toBe(defaultMarkdown.renderInline(codeSpan));
    }

    const codeNodes: HastNode[] = invalid.map(value => ({
      type: 'element', tagName: 'code', properties: { className: ['custom'] },
      children: [{ type: 'text', value }],
    }));
    const hast = createRehypeNotulaPlugin()()({ type: 'root', children: codeNodes });
    expect(hast.children).toEqual(codeNodes);
    hast.children?.forEach((node, i) => expect(node).toBe(codeNodes[i]));
  });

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
          color: 'red',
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
          color: 'var(--label-ink)',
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
    expect(glyphText.properties?.fill).toBe('red');
    expect(glyphText.properties?.dataHl).toBe(`note'&"`);

    const annoText = allFont.find((n) => n.tagName === 'text' && n.properties?.textAnchor === 'middle')!;
    expect(annoText.properties?.fontStyle).toBe('italic');
    expect(annoText.properties?.fontWeight).toBe('700');
    expect(annoText.properties?.fill).toBe('var(--label-ink)');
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

  it('quantizes Markdown resize updates and unobserves all hosts on destroy', async () => {
    vi.resetModules();
    const { renderNotulaInElement } = await import('../src/integrations/markdown.js');
    vi.useFakeTimers();
    const makeEl = (tag: string, className = '', text = '', width = 0) =>
      new MockElement(tag, className, text, width);
    const append = (parent: MockElement, child: MockElement) => parent.appendChild(child);

    const root = makeEl('div', 'root', '', 600);
    const hostA = append(root, makeEl('section', 'host-a', '', 600));
    const hostB = append(root, makeEl('section', 'host-b', '', 720));

    const pre1 = append(hostA, makeEl('pre'));
    const code1 = append(pre1, makeEl('code', 'language-notula',
      "\\clef treble c'4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 | d''4 c''4 b'4 a'4 | g'1 |."));
    const pre2 = append(hostA, makeEl('pre'));
    const code2 = append(pre2, makeEl('code', 'language-notula', "\\clef treble g'4 a'4 b'4 c''4 |."));
    const pre3 = append(hostB, makeEl('pre'));
    const code3 = append(pre3, makeEl('code', 'language-notula', "\\clef bass c2 g2 |."));
    const inlineMicro = append(hostB, makeEl('code', '', 'notula:F#'));

    const fakeRoot = {
      clientWidth: root.clientWidth,
      querySelectorAll(selector: string) {
        if (selector === 'code') return [code1, code2, code3, inlineMicro];
        return [];
      },
    } as unknown as HTMLElement;

    const origDocument = (globalThis as { document?: unknown }).document;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;

    const { Observer, instances: observers } = mockResizeObserver();
    (globalThis as { document: unknown }).document = mockDocument();
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = Observer;

    try {
      // Fixed maxWidthSp must NOT attach an observer even with autoResize: true
      const rootFixed = makeEl('div', 'root', '', 600);
      const preFixed = append(rootFixed, makeEl('pre'));
      const codeFixed = append(preFixed, makeEl('code', 'language-notula', "\\clef treble c'4 |."));
      const fixedHandle = renderNotulaInElement(
        {
          clientWidth: 600,
          querySelectorAll: (sel: string) => (sel === 'code' ? [codeFixed] : []),
        } as unknown as HTMLElement,
        { autoResize: true, maxWidthSp: 40 }
      );
      expect(observers.length).toBe(0);
      fixedHandle.destroy();

      // Dynamic autoResize observes each distinct host.
      const preprocess = vi.fn((source: string) => ({ source, notice: 'Resize notice' }));
      const handle = renderNotulaInElement(fakeRoot, { autoResize: true, defaultPxPerSp: 12, preprocess });
      expect(observers.length).toBe(1);
      const obs = observers[0]!;
      expect(obs.observed.size).toBe(2);
      expect(obs.observed.has(hostA)).toBe(true);
      expect(obs.observed.has(hostB)).toBe(true);

      const block1 = hostA.children[0]!;
      const block2 = hostA.children[1]!;
      const block3 = hostB.children[0]!;

      const initial = [block1.children[0], block2.children[0], block3.children[0]];
      const notice = block1.children[1];
      expect(notice?.textContent).toBe('Resize notice');
      const mounted = () => [block1.children[0], block2.children[0], block3.children[0]];
      expect(initial[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      expect(hostB.children[1]!.children[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });

      for (const width of [603, 0, 602]) {
        hostA.clientWidth = width;
        obs.notify([hostA]);
        vi.advanceTimersByTime(120);
        mounted().forEach((svg, index) => expect(svg).toBe(initial[index]));
      }

      hostA.clientWidth = 360;
      obs.notify([hostA]);
      vi.advanceTimersByTime(120);
      const resized = mounted();
      expect(resized[0]).not.toBe(initial[0]);
      expect(resized[1]).not.toBe(initial[1]);
      expect(resized[2]).toBe(initial[2]);
      expect(block1.children[1]).toBe(notice);
      expect(preprocess).toHaveBeenCalledTimes(3);
      for (const [index, code] of [code1, code2].entries()) {
        expect(readSvgTree(resized[index]!)).toEqual(renderToSvgTree(code.textContent, {
          standalone: true, color: 'currentColor', pxPerSp: 12, maxWidth: 28,
        }));
      }
      expect(resized[0]!.getAttribute('viewBox')).not.toBe(initial[0]!.getAttribute('viewBox'));

      handle.destroy();
      expect(obs.observed.size).toBe(0);
      hostA.clientWidth = 720;
      obs.notify([hostA]);
      vi.advanceTimersByTime(120);
      expect(mounted()[0]).toBe(resized[0]);
    } finally {
      vi.useRealTimers();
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
  ])('renders and resizes vault-style Obsidian fixtures with a $mode', async ({ MarkdownRenderChild }) => {
    vi.resetModules();
    const { createNotulaObsidianPluginClass } = await import('../src/integrations/obsidian.js');
    vi.useFakeTimers();
    const makeMockEl = (tag = 'div', className = '', text = '', width = 600): MockElement => {
      const el = new MockElement(tag, className, text, width);
      el.ownerDocument = mockDoc;
      return el;
    };

    const origDocument = (globalThis as { document?: unknown }).document;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const origAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
    const origRaf = (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    const origCancelRaf = (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;

    const { Observer, instances: observers } = mockResizeObserver();
    const mockDoc = { ...mockDocument(), defaultView: { ResizeObserver: Observer } };
    (globalThis as { document: unknown }).document = {
      createElement() { throw new Error('Rendering must use ownerDocument'); },
    };
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor() { throw new Error('Rendering must use the observer from ownerDocument'); }
    };

    const resize = (target: MockElement, width: number) => {
      target.clientWidth = width;
      observers[0]!.notify([target]);
      vi.advanceTimersByTime(120);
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
    (globalThis as { AudioContext: unknown }).AudioContext = class {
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

      const score = "\\clef treble <c' e' g'>4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 | d''4 c''4 b'4 a'4 | g'1 |.";
      blockProcessor(
        score,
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
      stage.clientWidth = blockEl.clientWidth;
      expect(stage.className).toBe('notula-obsidian-stage');
      expect(stage.children[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      expect(stage.querySelectorAll('.notula-notehead')[0]).toMatchObject({ tagName: 'path', namespaceURI: SVG_NS });
      expect(stage.querySelectorAll('text').every(node => !node.getAttribute('font-family')?.startsWith('Bravura'))).toBe(true);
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
      const queriedGlyphs = stage.querySelectorAll('[data-event-id]');
      expect(queriedGlyphs.length).toBeGreaterThan(0);
      expect(queriedGlyphs.some((g) => g.classList.contains('notula-playing'))).toBe(true);

      const mountedSvg = stage.children[0];
      const sourceButton = toolbar.children.find(child => child.className === 'notula-obsidian-code-btn')!;
      sourceButton.fire('click');
      expect(stage.hidden).toBe(true);
      expect(playBtn.textContent).toBe('■');
      expect(rafCallbacks.size).toBeGreaterThan(0);
      sourceButton.fire('click');
      expect(stage.children[0]).toBe(mountedSvg);
      expect(queriedGlyphs.some(g => g.classList.contains('notula-playing'))).toBe(true);

      // Clicking again stops playback and clears .notula-playing
      playBtn.listeners['click']![0]!();
      expect(playBtn.textContent).toBe('▶');
      expect(playBtn.classList.contains('is-playing')).toBe(false);
      expect(queriedGlyphs.every((g) => !g.classList.contains('notula-playing'))).toBe(true);
      expect(audioContexts[0]?.state).toBe('running');
      expect(closedAudioContexts).toBe(0);

      // ResizeObserver updates stage SVG while preserving toolbar & play button
      const svgBeforeResize = stage.children[0];
      resize(stage, 360);
      expect(stage.children[0]).not.toBe(svgBeforeResize);
      expect(readSvgTree(stage.children[0]!)).toEqual(renderToSvgTree(score, {
        standalone: true, color: 'currentColor', pxPerSp: 12, maxWidth: 27.5,
      }));
      expect(stage.children[0]!.getAttribute('viewBox')).not.toBe(svgBeforeResize!.getAttribute('viewBox'));
      expect(wrap.children[0]).toBe(toolbar);

      // Rest-only blocks still offer score controls.
      const restEl = makeMockEl('div', '', '', 600);
      blockProcessor('\\clef treble r1 |.', restEl as unknown as HTMLElement, {});
      const restWrap = restEl.children[0]!;
      expect(restWrap.children).toHaveLength(3);
      expect(restWrap.children[0]!.children.map(child => child.className)).toEqual(['notula-obsidian-secondary', 'notula-obsidian-code-btn']);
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
      expect(postEl.children[0]!.className).toBe('notula-inline notula-micro-wrap');
      expect(postEl.children[0]!.querySelectorAll('path')[0]?.namespaceURI).toBe(SVG_NS);
      expect(postEl.children[1]!.className).toBe('notula-inline notula-compact-wrap');
      expect(postEl.children[1]!.querySelectorAll('path')[0]?.namespaceURI).toBe(SVG_NS);
      expect(postChildren.length).toBe(1);

      // Already-rendered .notula-obsidian-block is skipped safely by post-processor
      const untouchedSvg = stage.children[0];
      plugin.postProcessors[0]!(wrap as unknown as HTMLElement, {});
      expect(stage.children[0]).toBe(untouchedSvg);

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
      expect(observers[0]!.observed.has(stage)).toBe(false);
      expect(playBtn.textContent).toBe('▶');
      expect(rafCallbacks.size).toBe(0);
      expect(audioContexts[0]?.state).toBe('running');
      expect(closedAudioContexts).toBe(0);
      resize(stage, 800);
      expect(stage.children[0]).toBe(untouchedSvg);

      const earlyEl = makeMockEl();
      let earlyChild: ObsidianChildLike | undefined;
      blockProcessor("c'4", earlyEl as unknown as HTMLElement, {
        addChild(child) { earlyChild = child; },
      });
      const observer = observers[0]!;
      const earlyStage = earlyEl.children[0]!.children[1]!;
      const earlyButton = earlyEl.children[0]!.children[0]!.children[0]!;
      expect(observer.observed.has(earlyStage)).toBe(true);
      expect(earlyButton.listeners['click']).toHaveLength(1);
      earlyChild!.unload();
      expect(observer.unobserved.filter(target => target === earlyStage)).toHaveLength(1);
      expect(earlyButton.listeners['click']).toHaveLength(0);
      earlyChild!.onunload();
      earlyChild!.unload();
      expect(observer.unobserved.filter(target => target === earlyStage)).toHaveLength(1);

      const activeChildren: ObsidianChildLike[] = [];
      const activePlayButtons: MockElement[] = [];
      for (const source of obsidianFences) {
        const el = makeMockEl('div', '', '', 0);
        blockProcessor(source, el as unknown as HTMLElement, mockMarkdownContext(el, activeChildren));
        activePlayButtons.push(el.children[0]!.children[0]!.children[0]!);
        const notes = el.children[0]!.children[1]!;
        const initialSvg = notes.children[0];
        expect(initialSvg).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
        expect(initialSvg?.querySelectorAll('path').length).toBeGreaterThan(0);
        resize(notes, 0);
        expect(notes.children[0]).toBe(initialSvg);
        resize(notes, 360);
        expect(notes.children[0]).not.toBe(initialSvg);
        expect(readSvgTree(notes.children[0]!)).toEqual(renderToSvgTree(source, {
          standalone: true, color: 'currentColor', pxPerSp: 12, maxWidth: 27.5,
        }));
        expect(notes.children[0]!.getAttribute('viewBox')).not.toBe(initialSvg!.getAttribute('viewBox'));
      }

      const readingView = makeMockEl('div', '', '', 0);
      for (const source of obsidianFences) {
        const pre = readingView.appendChild(makeMockEl('pre'));
        pre.appendChild(makeMockEl('code', 'language-notula', source));
      }
      const paragraph = readingView.appendChild(makeMockEl('p'));
      for (const token of obsidianInlineTokens) paragraph.appendChild(makeMockEl('code', '', token));

      const skipped: MockElement[] = [];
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
        expect(block.children[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      }
      expect(paragraph.children).toHaveLength(obsidianInlineTokens.length);
      for (const [i, span] of paragraph.children.entries()) {
        const mode = obsidianInlineTokens[i]!.startsWith('notula-compact:') ? 'compact' : 'micro';
        expect(span.className).toBe('notula-inline notula-' + mode + '-wrap');
        expect(span.children[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      }
      const noteSvg = paragraph.children.at(-1)!.children[0]!;
      expect(readSvgTree(paragraph.children[16]!.children[0]!)).toEqual(readSvgTree(noteSvg));
      expect(noteSvg.querySelectorAll('path').map(node => node.getAttribute('data-glyph')))
        .toEqual(['metNoteQuarterUp', 'metAugmentationDot']);
      expect(skipped.map((code) => code.parentElement)).toEqual(parents);

      const beforeMount = processedBlocks.map((el) => el.children[0]);
      resize(readingView, 360);
      for (const [index, block] of processedBlocks.entries()) {
        const resized = block.children[0]!;
        expect(resized).not.toBe(beforeMount[index]);
        expect(readSvgTree(resized)).toEqual(renderToSvgTree(obsidianFences[index]!, {
          standalone: true, color: 'currentColor', pxPerSp: 12, maxWidth: 28,
        }));
        expect(resized.getAttribute('viewBox')).not.toBe(beforeMount[index]!.getAttribute('viewBox'));
      }
      postProcess(readingView as unknown as HTMLElement, context);
      expect(activeChildren).toHaveLength(4);
      expect(observers).toHaveLength(1);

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
      expect(observer.observed.size).toBe(0);
      expect(disabledChildren).toBe(activeChildren.length);
      expect(playingOnDisable.textContent).toBe('▶');
      expect(rafCallbacks.size).toBe(0);
      expect(audioContexts[0]?.state).toBe('closed');
      expect(closedAudioContexts).toBe(1);
      expect(() => plugin.onunload()).not.toThrow();
      expect(new Set(observer.unobserved).size).toBe(observer.unobserved.length);
      const afterDisable = processedBlocks.map((el) => el.children[0]);
      resize(readingView, 800);
      expect(processedBlocks.map((el) => el.children[0])).toEqual(afterDisable);
    } finally {
      vi.useRealTimers();
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
      (globalThis as { AudioContext?: unknown }).AudioContext = origAudioContext;
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = origRaf;
      (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = origCancelRaf;
    }
  });
});

describe('Obsidian 2.0', () => {
  let createPlugin: typeof createNotulaObsidianPluginClass;
  let Player: typeof NotulaPlayer;
  beforeEach(async () => {
    vi.resetModules();
    ({ createNotulaObsidianPluginClass: createPlugin } = await import('../src/integrations/obsidian.js'));
    ({ NotulaPlayer: Player } = await import('../src/audio/player.js'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reads only the first non-empty line and ignores unsupported tokens', () => {
    expect(parseNotulaBlockHeader('\r\n \t\r\n   %  NoTuLa : ZOOM=1.25 view=Panorama speed=.75 audio=OFF SOUND=SMPLR theme=inherit\r\nc4'))
      .toEqual({ zoom: 1.25, view: 'panorama', speed: 0.75, audio: 'off', sound: 'smplr', theme: 'inherit' });
    expect(parseNotulaBlockHeader('% notula: zoom=0.5 speed=2 view=wrap audio=on unknown=1 zoom=3'))
      .toEqual({ zoom: 0.5, speed: 2, view: 'wrap', audio: 'on' });
    expect(parseNotulaBlockHeader('% notula: zoom=NaN speed=Infinity view=wide audio=false sound=invalid theme=light speed=0x1 zoom= speed=0.25 __proto__=x'))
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
    const { Observer, instances } = mockResizeObserver();
    const doc = {
      ...mockDocument(),
      createElement: (tag: string) => new StageElement(tag),
      defaultView: {
        ResizeObserver: Observer,
        matchMedia: () => ({ matches: reducedMotion }),
        performance: { now: () => frameTime },
        requestAnimationFrame(callback: FrameRequestCallback) {
          frames.set(++nextFrame, callback);
          return nextFrame;
        },
        cancelAnimationFrame: (id: number) => frames.delete(id),
      },
    };
    class StageElement extends MockElement {
      override readonly ownerDocument = doc;
      clientLeft = 0;
      clientTop = 0;
      clientHeight = 200;
      scrollWidth = 600;
      scrollLeft = 0;
      capturedPointer?: number;

      canPlayType() { return 'probably'; }
      getBoundingClientRect() { return { left: 20, top: 10 }; }
      scrollTo = vi.fn(({ left }: { left: number }) => { this.scrollLeft = left; });
      setPointerCapture(id: number): void { this.capturedPointer = id; }
      hasPointerCapture(id: number): boolean { return this.capturedPointer === id; }
      releasePointerCapture(): void { this.capturedPointer = undefined; }

      override querySelectorAll(selector: string) {
        const nodes = super.querySelectorAll(selector);
        if (selector === '.notula-notehead[data-event-id]') {
          nodes.forEach((node, index) => Object.assign(node, {
            getBoundingClientRect: () => ({ left: 55 + index * 160 - this.scrollLeft, width: 10 }),
          }));
        }
        return nodes;
      }
    }

    vi.stubGlobal('document', doc);
    const Plugin = createPlugin(MockObsidianPlugin, { ...mockObsidianModule, ...options });
    const plugin = new Plugin();
    const children: ObsidianChildLike[] = [];
    const mount = (score: string, width = 600, target = new StageElement('div')) => {
      target.clientWidth = width;
      const el = target as unknown as HTMLElement;
      plugin.codeProcessors.get('notula')!(score, el, mockMarkdownContext(el, children));
      const wrap = target.children[0]!;
      const [toolbar, stage, source] = wrap.children as [StageElement, StageElement, StageElement];
      stage.clientWidth = width;
      const secondary = toolbar.children.find(child => child.className === 'notula-obsidian-secondary')!;
      const [view, speed, zoomOut, zoom, zoomIn, resume] = secondary.children;
      const play = toolbar!.children.find(child => child.className === 'notula-obsidian-play-btn');
      const controls = {
        view: view!, speed: speed!, zoomOut: zoomOut!, zoom: zoom!, zoomIn: zoomIn!, resume: resume!,
      };
      const selected = () => [controls.zoom.textContent, controls.view.textContent, controls.speed.value];
      return {
        target, wrap, stage, toolbar, source, play, selected, ...controls,
        sound: secondary.children.find(child => child.className === 'notula-obsidian-sound-btn'),
        status: secondary.children.find(child => child.className === 'notula-obsidian-sound-status'),
        codeButton: toolbar.children.find(child => child.className === 'notula-obsidian-code-btn')!,
        copyButton: source.children[0]!.children[0]!,
      };
    };
    const advanceFrame = (time: number) => {
      frameTime = time;
      const pending = [...frames.values()];
      frames.clear();
      for (const callback of pending) callback(time);
    };
    const resize = (target: MockElement, width: number) => {
      target.clientWidth = width;
      instances[0]!.notify([target]);
    };
    return { plugin, mount, children, resize, instances, advanceFrame, reduceMotion: () => { reducedMotion = true; } };
  }

  function sampledVoice() {
    return { noteOn: vi.fn(), stopAll: vi.fn(), dispose: vi.fn() };
  }

  function deferredSampler() {
    const requests: Array<{
      signal: AbortSignal;
      abort: ReturnType<typeof vi.fn>;
      fail: () => void;
      resolve: (backend: AudioVoiceBackend) => void;
    }> = [];
    const load = vi.fn<NonNullable<NonNullable<Parameters<typeof mountPlugin>[0]>['loadSampledPiano']>>(
      (_ctx, options) => new Promise(resolve => {
        const abort = vi.fn();
        options!.signal!.addEventListener('abort', abort, { once: true });
        requests.push({ signal: options!.signal!, abort, fail: options!.onRuntimeError!, resolve });
      })
    );
    return { load, requests };
  }

  it.each(['settings', 'header', 'no loader'])('plays offline with zero sample requests via %s', async origin => {
    vi.useFakeTimers();
    const { contexts, synth } = mockObsidianAudio();
    const { load } = deferredSampler();
    const fetchSample = vi.fn();
    vi.stubGlobal('fetch', fetchSample);
    const { plugin, mount } = mountPlugin(origin === 'no loader' ? {} : { loadSampledPiano: load });
    if (origin === 'settings') plugin.data = { defaultSound: 'builtin' };
    await plugin.onload();
    const block = mount(origin === 'header' ? "% notula: sound=builtin\nc'4" : "c'4");
    expect(block.sound).toBeUndefined();
    expect(contexts).toHaveLength(0);
    block.play!.fire('click');
    expect(load).not.toHaveBeenCalled();
    expect(fetchSample).not.toHaveBeenCalled();
    expect(synth).toHaveBeenCalledTimes(3);
    expect(block.status?.hidden).toBe(true);
    plugin.onunload();
    expect(contexts[0]?.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['default', 'header'])('loads the selected piano via %s on Play and reuses it on the same block', async origin => {
    vi.useFakeTimers();
    const { contexts, synth } = mockObsidianAudio('suspended');
    const { load, requests } = deferredSampler();
    const { plugin, mount, children } = mountPlugin({ loadSampledPiano: load });
    expect(DEFAULT_OBSIDIAN_SETTINGS.defaultSound).toBe('smplr');
    if (origin !== 'default') plugin.data = { defaultSound: 'builtin' };
    await plugin.onload();
    const block = mount(origin === 'header' ? "% notula: sound=smplr\nc'4" : "c'4");
    expect(block.sound).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(0);
    block.play!.fire('click');
    expect(load).toHaveBeenCalledOnce();
    expect(load.mock.calls[0]?.[0]).toBe(contexts[0]);
    expect(contexts[0]?.resume).toHaveBeenCalledBefore(load);
    // Avoids flashing "Loading…" during sub-150ms local sprite decodes.
    expect(block.status?.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(block.status?.textContent).toBe('Loading…');
    block.speed.value = '0.75';
    block.speed.fire('change');
    expect(load).toHaveBeenCalledOnce();
    expect(requests[0]?.signal.aborted).toBe(false);
    const backend = sampledVoice();
    requests[0]!.resolve(backend);
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.noteOn).toHaveBeenCalledOnce();
    expect(synth).not.toHaveBeenCalled();
    expect(block.status?.hidden).toBe(true);
    block.play!.fire('click');
    block.play!.fire('click');
    expect(load).toHaveBeenCalledOnce();
    expect(backend.noteOn).toHaveBeenCalledTimes(2);
    children[0]!.unload();
    expect(backend.stopAll).toHaveBeenCalledTimes(2);
    expect(backend.dispose).toHaveBeenCalledOnce();
    expect(contexts[0]?.close).not.toHaveBeenCalled();
    plugin.onunload();
    expect(contexts[0]?.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['stop', 'another block', 'child unload', 're-render', 'plugin unload'])(
    'cancels a pending piano load on %s and discards any late backend',
    async action => {
      vi.useFakeTimers();
      const { contexts, synth } = mockObsidianAudio();
      const { load, requests } = deferredSampler();
      const { plugin, mount, children, instances } = mountPlugin({ loadSampledPiano: load });
      await plugin.onload();
      const block = mount("% notula: sound=smplr\nc'4");
      block.play!.fire('click');
      const request = requests[0]!;
      expect(block.play?.textContent).toBe('■');
      expect(request.signal.aborted).toBe(false);
      switch (action) {
        case 'stop':
          block.play!.fire('click');
          break;
        case 'another block':
          mount("% notula: sound=builtin\nd'4").play!.fire('click');
          break;
        case 'child unload':
          children[0]!.unload();
          break;
        case 're-render':
          mount("e'4", 600, block.target);
          break;
        case 'plugin unload':
          plugin.onunload();
          break;
      }
      expect(block.play?.textContent).toBe('▶');
      expect(block.status).toMatchObject({ hidden: true, textContent: '' });
      expect(request.signal.aborted).toBe(true);
      expect(request.abort).toHaveBeenCalledOnce();
      const synthNotes = action === 'another block' ? 3 : 0;
      expect(synth).toHaveBeenCalledTimes(synthNotes);
      if (['child unload', 're-render', 'plugin unload'].includes(action)) {
        expect(block.codeButton.listeners.click).toHaveLength(0);
        expect(instances[0]?.observed.has(block.stage)).toBe(false);
      }
      expect(contexts[0]?.close).toHaveBeenCalledTimes(action === 'plugin unload' ? 1 : 0);
      const late = sampledVoice();
      request.fail();
      request.resolve(late);
      await vi.advanceTimersByTimeAsync(0);
      expect(late.noteOn).not.toHaveBeenCalled();
      expect(late.dispose).toHaveBeenCalledOnce();
      expect(synth).toHaveBeenCalledTimes(synthNotes);
      expect(load).toHaveBeenCalledOnce();
      plugin.onunload();
      expect(contexts[0]?.close).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('supersedes a pending piano block on the same context and releases a ready backend on cross-block play', async () => {
    vi.useFakeTimers();
    const { contexts } = mockObsidianAudio();
    const { load, requests } = deferredSampler();
    const { plugin, mount } = mountPlugin({ loadSampledPiano: load });
    await plugin.onload();
    const first = mount("% notula: sound=smplr\nc'4");
    const second = mount("% notula: sound=smplr\nd'4");
    first.play!.fire('click');
    second.play!.fire('click');
    expect(requests[0]?.signal.aborted).toBe(true);
    expect(requests[1]?.signal.aborted).toBe(false);
    expect(contexts).toHaveLength(1);
    const ready = sampledVoice();
    requests[1]!.resolve(ready);
    await vi.advanceTimersByTimeAsync(0);
    const stale = sampledVoice();
    requests[0]!.resolve(stale);
    await vi.advanceTimersByTimeAsync(0);
    expect(stale.noteOn).not.toHaveBeenCalled();
    expect(stale.dispose).toHaveBeenCalledOnce();
    expect(ready.noteOn).toHaveBeenCalledOnce();
    expect(ready.dispose).not.toHaveBeenCalled();
    first.play!.fire('click');
    expect(ready.dispose).toHaveBeenCalledOnce();
    expect(second.play?.textContent).toBe('▶');
    expect(contexts).toHaveLength(1);
    plugin.onunload();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps piano loading and note highlighting active across score and source views', async () => {
    vi.useFakeTimers();
    const { contexts } = mockObsidianAudio();
    const { load, requests } = deferredSampler();
    const { plugin, mount } = mountPlugin({ loadSampledPiano: load });
    await plugin.onload();
    const block = mount("% notula: sound=smplr\nc'4 d'4");
    block.play!.fire('click');
    block.codeButton.fire('click');
    expect(block.stage.hidden).toBe(true);
    await vi.advanceTimersByTimeAsync(150);
    expect(block.status?.textContent).toBe('Loading…');
    const backend = sampledVoice();
    requests[0]!.resolve(backend);
    await vi.advanceTimersByTimeAsync(0);
    expect(load).toHaveBeenCalledOnce();
    expect(requests[0]?.signal.aborted).toBe(false);
    expect(backend.noteOn).toHaveBeenCalledTimes(2);
    const svg = block.stage.children[0];
    contexts[0]!.currentTime += 0.1;
    await vi.advanceTimersByTimeAsync(40);
    const first = block.stage.querySelectorAll('.notula-playing')[0];
    expect(first).toBeDefined();
    block.codeButton.fire('click');
    expect(block.stage.children[0]).toBe(svg);
    expect(block.stage.querySelectorAll('.notula-playing')).toContain(first);
    block.codeButton.fire('click');
    contexts[0]!.currentTime += 0.6;
    await vi.advanceTimersByTimeAsync(40);
    block.codeButton.fire('click');
    expect(block.stage.querySelectorAll('.notula-playing')).not.toContain(first);
    expect(block.stage.querySelectorAll('.notula-playing').length).toBeGreaterThan(0);
    expect(backend.stopAll).not.toHaveBeenCalled();
    expect(block.play?.textContent).toBe('■');
    plugin.onunload();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['network', 'decode'])('falls back to synthesized playback on %s failure', async failure => {
    vi.useFakeTimers();
    const { synth } = mockObsidianAudio();
    const loadSampledPiano = vi.fn().mockRejectedValue(new Error(failure));
    const { plugin, mount } = mountPlugin({ loadSampledPiano });
    await plugin.onload();
    const block = mount("% notula: sound=smplr\nc'4");
    block.play!.fire('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(block.status).toMatchObject({ hidden: false, textContent: 'Offline fallback' });
    expect(block.play?.textContent).toBe('■');
    expect(synth).toHaveBeenCalledTimes(3);
    block.play!.fire('click');
    expect(block.status?.hidden).toBe(true);
    plugin.onunload();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['timeout', 'HTML response'])('falls back with the real piano loader on %s and can retry', async failure => {
    vi.useFakeTimers();
    const { contexts, synth } = mockObsidianAudio('suspended');
    const arrayBuffer = vi.fn();
    const fetchSample = vi.fn(async (_url: string, { signal }: { signal: AbortSignal }) => {
      if (failure === 'timeout') {
        return new Promise<never>((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      return { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), arrayBuffer };
    });
    vi.stubGlobal('fetch', fetchSample);
    const loadSampledPiano = vi.fn(loadGrandPiano);
    const { plugin, mount } = mountPlugin({ loadSampledPiano });
    await plugin.onload();
    const block = mount("c'4");
    expect(loadSampledPiano).not.toHaveBeenCalled();
    expect(fetchSample).not.toHaveBeenCalled();
    block.play!.fire('click');
    expect(contexts[0]?.resume).toHaveBeenCalledBefore(loadSampledPiano);
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSample).toHaveBeenCalled();
    if (failure === 'timeout') {
      await vi.advanceTimersByTimeAsync(2_499);
      expect(block.status?.textContent).toBe('Loading…');
      expect(synth).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(fetchSample.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true);
    expect(block.status?.textContent).toBe('Offline fallback');
    expect(synth).toHaveBeenCalledTimes(3);
    block.speed.value = '0.75';
    block.speed.fire('change');
    expect(block.status?.textContent).toBe('Offline fallback');
    expect(synth).toHaveBeenCalledTimes(6);
    expect(loadSampledPiano).toHaveBeenCalledOnce();
    block.play!.fire('click');
    block.play!.fire('click');
    expect(loadSampledPiano).toHaveBeenCalledTimes(2);
    expect(contexts).toHaveLength(1);
    expect(block.play?.textContent).toBe('■');
    if (failure === 'timeout') {
      await vi.advanceTimersByTimeAsync(150);
      expect(block.status?.textContent).toBe('Loading…');
    }
    plugin.onunload();
    await vi.advanceTimersByTimeAsync(0);
    expect(contexts[0]?.close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not use a sampler that reports failure as its load completes', async () => {
    vi.useFakeTimers();
    const { synth } = mockObsidianAudio();
    const { load, requests } = deferredSampler();
    const { plugin, mount } = mountPlugin({ loadSampledPiano: load });
    await plugin.onload();
    const block = mount("% notula: sound=smplr\nc'4");
    block.play!.fire('click');
    const backend = sampledVoice();
    requests[0]!.resolve(backend);
    requests[0]!.fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.noteOn).not.toHaveBeenCalled();
    expect(backend.dispose).toHaveBeenCalledOnce();
    expect(requests[0]?.abort).toHaveBeenCalledOnce();
    expect(synth).toHaveBeenCalledTimes(3);
    expect(block.status?.textContent).toBe('Offline fallback');
    plugin.onunload();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['replay', 'stop'])('handles a piano runtime callback followed by %s', async action => {
    vi.useFakeTimers();
    const { synth } = mockObsidianAudio();
    const { load, requests } = deferredSampler();
    const { plugin, mount } = mountPlugin({ loadSampledPiano: load });
    await plugin.onload();
    const block = mount("% notula: sound=smplr\nc'4");
    block.play!.fire('click');
    const backend = sampledVoice();
    requests[0]!.resolve(backend);
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.noteOn).toHaveBeenCalledOnce();
    requests[0]!.fail();
    requests[0]!.fail();
    if (action === 'stop') block.play!.fire('click');
    await vi.advanceTimersByTimeAsync(0);
    expect(backend.stopAll).toHaveBeenCalledOnce();
    expect(backend.dispose).toHaveBeenCalledOnce();
    expect(block.status?.textContent).toBe(action === 'replay' ? 'Offline fallback' : '');
    expect(synth).toHaveBeenCalledTimes(action === 'replay' ? 3 : 0);
    plugin.onunload();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('toggles literal source and preserves the running score until a visible Wrap reflow is needed', async () => {
    vi.useFakeTimers();
    const { plugin, mount, resize } = mountPlugin();
    const play = vi.spyOn(Player.prototype, 'play').mockImplementation(ir => {
      if (typeof ir === 'string') throw new Error('Playback needs the compiled score.');
      return buildPlaybackTimeline(ir);
    });
    const stop = vi.spyOn(Player.prototype, 'stop');
    await plugin.onload();
    const raw = '% notula: view=wrap\nc\'4^"<script> onload=" d\'4 e\'4 f\'4 |\n';
    const { target, wrap, stage, source, play: playButton, codeButton } = mount(raw);
    const code = source.children[1]!.children[0]!;
    expect(source.children[1]?.tagName).toBe('pre');
    expect(code).toMatchObject({ tagName: 'code', textContent: raw });
    expect(code.children).toHaveLength(0);
    expect(wrap.getAttribute('data-notula-rendered')).toBe('1');
    expect(source.hidden).toBe(true);
    expect(codeButton.textContent).toBe('</>');
    expect(codeButton.getAttribute('aria-label')).toBe('Show DSL source');
    expect(codeButton.getAttribute('aria-pressed')).toBe('false');

    const svg = stage.children[0];
    const index = vi.spyOn(stage, 'querySelectorAll');
    playButton!.fire('click');
    const onEvents = play.mock.lastCall![1]!.onActiveEvents!;
    const [first, second] = play.mock.results[0]!.value.visualSpans;
    onEvents([first!.eventId], first!.startSec);
    codeButton.fire('click');
    expect(source.hidden).toBe(false);
    expect(stage.hidden).toBe(true);
    expect(wrap.classList.contains('is-source-view')).toBe(true);
    expect(codeButton.getAttribute('aria-label')).toBe('Show engraved score');
    expect(codeButton.getAttribute('aria-pressed')).toBe('true');
    plugin.postProcessors[0]!(target as unknown as HTMLElement, {});
    expect(source.children[1]!.children[0]).toBe(code);
    onEvents([second!.eventId], second!.startSec);
    resize(stage, 0);
    stage.clientWidth = 600;
    codeButton.fire('click');
    expect(wrap.classList.contains('is-source-view')).toBe(false);
    expect(stage.hidden).toBe(false);
    expect(source.hidden).toBe(true);
    expect(stage.children[0]).toBe(svg);
    expect(index.mock.calls.filter(([selector]) => selector === '[data-event-id]')).toHaveLength(1);
    expect(svg?.querySelectorAll('.notula-playing').map(node => node.getAttribute('data-event-id')))
      .toContain(second!.eventId);

    codeButton.fire('click');
    resize(stage, 285);
    vi.advanceTimersByTime(120);
    expect(stage.children[0]).toBe(svg);
    codeButton.fire('click');
    expect(stage.children[0]).not.toBe(svg);
    expect(readSvgTree(stage.children[0]!))
      .toMatchObject({ attrs: renderToSvgTree(raw, {
        standalone: true, color: 'currentColor', pxPerSp: 12, maxWidth: 21,
      }).attrs });
    expect(stage.querySelectorAll('.notula-playing').map(node => node.getAttribute('data-event-id')))
      .toContain(second!.eventId);
    expect(playButton!.textContent).toBe('■');
    expect(play).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
    plugin.onunload();
  });

  it('copies the exact source and releases copy timers and listeners on child and plugin unload', async () => {
    vi.useFakeTimers();
    const { plugin, mount, children } = mountPlugin();
    await plugin.onload();
    const raw = '  % comment\r\nc\'4^"literal <tag>"\n';
    const { codeButton, copyButton } = mount(raw);
    codeButton.fire('click');
    vi.stubGlobal('navigator', {});
    await copyButton.fire('click');
    expect(copyButton.textContent).toBe('Copy');
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    await copyButton.fire('click');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(raw);
    expect(copyButton.textContent).toBe('Copied');
    vi.advanceTimersByTime(1500);
    expect(copyButton.textContent).toBe('Copy');

    await copyButton.fire('click');
    expect(vi.getTimerCount()).toBe(1);
    children[0]!.unload();
    expect(vi.getTimerCount()).toBe(0);
    expect(codeButton.listeners.click).toHaveLength(0);
    expect(copyButton.listeners.click).toHaveLength(0);

    const pending = mount(raw);
    let finishCopy!: () => void;
    writeText.mockImplementationOnce(() => new Promise<void>(resolve => { finishCopy = resolve; }));
    const copied = pending.copyButton.fire('click');
    plugin.onunload();
    finishCopy();
    await copied;
    expect(pending.copyButton.textContent).toBe('Copy');
    expect(pending.copyButton.listeners.click).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('loads and saves defaults and updates only the settings inherited by mounted blocks', async () => {
    const { plugin, mount, children } = mountPlugin();
    const loaded = { defaultZoom: 0.9, defaultView: 'panorama', defaultSpeed: 0.75, defaultSound: 'smplr' };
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
    const [zoom, view, speed, sound] = settingsRows.get(tab.containerEl)!;
    expect(settingsRows.get(tab.containerEl)?.map(row => row.name))
      .toEqual(['Default zoom', 'Default view', 'Default playback speed', 'Sound source']);
    expect(sound!.value).toBe('smplr');
    expect([...sound!.options.entries()]).toEqual([
      ['smplr', 'Grand piano (offline)'], ['builtin', 'Felt piano (synth)'],
    ]);
    expect(inherited.sound).toBeUndefined();
    expect(explicit.sound).toBeUndefined();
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
      { ...loaded, defaultZoom: 1.15, defaultView: 'wrap' },
      { ...loaded, defaultZoom: 1.15, defaultView: 'wrap', defaultSpeed: 1.5 },
    ]);
    expect(inherited.selected()).toEqual(['115%', 'Wrap', '1.5']);
    expect(explicit.selected()).toEqual(['125%', 'Wrap', '1.4']);
    expect(local.selected()).toEqual(['100%', 'Pano', '0.5']);
    expect(inherited.stage.className).toBe('notula-obsidian-stage');

    await sound!.change!('builtin');
    expect(plugin.savedData.at(-1)?.defaultSound).toBe('builtin');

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
    expect(readSvgTree(block.stage.children[0]!)).toEqual(renderToSvgTree(score.replace('\\break', ''), options));
    expect(block.toolbar.className).toBe('notula-obsidian-toolbar');
    expect(block.toolbar.children).not.toContain(block.stage);

    block.view.fire('click');
    expect(block.stage.className).toBe('notula-obsidian-stage');
    const at125 = compile(score, { ...options, maxWidth: 37.5 });
    expect(at125.layout.systems!.length).toBeGreaterThan(1);
    expect(readSvgTree(block.stage.children[0]!)).toEqual(emitSvgTree(at125.layout, options));
    block.zoomIn.fire('click');
    expect(block.zoom.textContent).toBe('135%');
    expect(readSvgTree(block.stage.children[0]!)).toEqual(renderToSvgTree(score, { ...options, pxPerSp: 16.2, maxWidth: 34.5 }));

    for (let i = 0; i < 10; i++) block.zoomIn.fire('click');
    expect(block.zoom.textContent).toBe('200%');
    expect(block.zoomIn.disabled).toBe(true);
    for (let i = 0; i < 20; i++) block.zoomOut.fire('click');
    expect(block.zoom.textContent).toBe('50%');
    expect(block.zoomOut.disabled).toBe(true);
    block.zoom.fire('click');
    expect(block.zoom.textContent).toBe('100%');
    const narrow = mount('% notula: zoom=2 theme=inherit\n' + score, 390);
    expect(readSvgTree(narrow.stage.children[0]!)).toEqual(renderToSvgTree(score, { ...options, pxPerSp: 24, maxWidth: 16 }));
    plugin.onunload();
  });

  it('follows the newest active note, pauses on a captured drag, and switches blocks on one player', async () => {
    const { plugin, mount, children, advanceFrame, reduceMotion } = mountPlugin();
    const play = vi.spyOn(Player.prototype, 'play').mockImplementation(ir => {
      if (typeof ir === 'string') throw new Error('Playback needs the compiled score.');
      return buildPlaybackTimeline(ir);
    });
    const stop = vi.spyOn(Player.prototype, 'stop');
    const dispose = vi.spyOn(Player.prototype, 'dispose');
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
    expect(Object.values(a.stage.listeners).flat()).toHaveLength(0);
    expect(stop).toHaveBeenCalledTimes(2);
    expect(dispose).not.toHaveBeenCalled();
    plugin.onunload();
    expect(dispose).toHaveBeenCalledOnce();
    expect(b.play!.textContent).toBe('▶');
  });

  it('pauses Panorama follow on native scrollbar movement during an automatic scroll', async () => {
    const { plugin, mount, children, advanceFrame, reduceMotion } = mountPlugin();
    const play = vi.spyOn(Player.prototype, 'play').mockImplementation(ir => {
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

    play.mock.lastCall![1]!.onEnd!();
    expect(playButton!.textContent).toBe('▶');
    stage.scrollLeft += 10;
    stage.fire('scroll');
    // A queued resume click can run just after playback ends.
    const view = stage.ownerDocument.defaultView;
    const requestFrame = vi.spyOn(view, 'requestAnimationFrame');
    const cancelFrame = vi.spyOn(view, 'cancelAnimationFrame');
    resume.fire('click');
    expect(requestFrame).toHaveBeenCalledOnce();
    children[0]!.unload();
    expect(cancelFrame).toHaveBeenCalledExactlyOnceWith(requestFrame.mock.results[0]!.value);
    plugin.onunload();
  });
});
