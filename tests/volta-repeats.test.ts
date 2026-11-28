import { describe, expect, it, vi } from 'vitest';
import {
  BRAVURA_METRICS,
  compile,
  compileMicro,
  createRehypeNotulaPlugin,
  emitSvg,
  emitSvgHast,
  notulaMarkdownItPlugin,
  renderNotulaInElement,
  type GlyphBox,
  type HastNode,
  type LineShape,
  type MarkdownItLike,
  type TextBox,
} from '../src/index.js';
import { getItemBBox } from '../src/layout/annotations.js';
import { SYSTEM_CONSTANTS, VOLTA_CONSTANTS } from '../src/layout/systems.js';

function collectHastNodes(node: HastNode): HastNode[] {
  const out: HastNode[] = [node];
  for (const child of node.children ?? []) {
    out.push(...collectHastNodes(child));
  }
  return out;
}

describe('Volta Brackets (REP-03), Repeat Splitting (P1 #2), Left-Edge Bounds (P1 #3), & Embed currentColor (P1 #4)', () => {
  describe('P1 #2: System-Break Repeat Splitting (:|: -> :| + |:)', () => {
    it('splits :|: at explicit \\break into closing :| and post-preamble opening |: on single staff and Grand Staff', () => {
      const single = compile(
        "\\clef treble \\key g \\major \\time 4/4 c'1 :|: \\break d'1 :|",
        {}
      );
      expect(single.diagnostics).toHaveLength(0);
      const sys = single.layout.systems ?? [];
      expect(sys).toHaveLength(2);

      const sys0Dots = single.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y >= sys[0]!.minY
      );
      const sys1Dots = single.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y <= sys[1]!.maxY
      );
      // Outgoing system 0 has only closing :| (2 dots), incoming system 1 has opening |: (2 dots) + closing :| (2 dots) = 4 dots
      expect(sys0Dots).toHaveLength(2);
      expect(sys1Dots).toHaveLength(4);

      const sys1PreambleMaxX = Math.max(
        ...single.layout.items
          .filter(
            (i): i is GlyphBox =>
              i.kind === 'glyph' &&
              (i.role === 'clef' || i.role === 'keyAccidental') &&
              i.y <= sys[1]!.maxY &&
              i.y >= sys[1]!.minY
          )
          .map((g) => g.bbox.maxX)
      );
      const sys1FirstHead = single.layout.items
        .filter(
          (i): i is GlyphBox =>
            i.kind === 'glyph' && i.role === 'notehead' && i.y <= sys[1]!.maxY && i.y >= sys[1]!.minY
        )
        .sort((a, b) => a.x - b.x)[0]!;
      const sys1OpeningDots = sys1Dots.sort((a, b) => a.x - b.x).slice(0, 2);
      expect(sys1OpeningDots[0]!.bbox.minX).toBeGreaterThan(sys1PreambleMaxX);
      expect(sys1OpeningDots[0]!.bbox.maxX).toBeLessThan(sys1FirstHead.bbox.minX);

      // Grand Staff connected barline splitting across \break
      const grand = compile(
        `\\grandStaff {
          \\staff { \\clef treble \\time 4/4 c''1 :|: \\break d''1 :| }
          \\staff { \\clef bass \\time 4/4 c1 :|: \\break g,1 :| }
        }`,
        {}
      );
      expect(grand.diagnostics).toHaveLength(0);
      const grandSys = grand.layout.systems ?? [];
      expect(grandSys).toHaveLength(2);

      const gSys0Dots = grand.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y >= grandSys[0]!.minY
      );
      const gSys1Dots = grand.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y <= grandSys[1]!.maxY
      );
      expect(gSys0Dots).toHaveLength(4); // 2 staves * 2 dots for closing :|
      expect(gSys1Dots).toHaveLength(8); // 2 staves * (2 opening |: + 2 closing :|)

      // Also verify standalone opening repeat '|:' at a break becomes '|' at outgoing end and post-preamble '|:' on incoming system
      const openSplit = compile(
        "\\clef treble \\key g \\major \\time 4/4 c'1 |: \\break d'1 :|",
        {}
      );
      expect(openSplit.diagnostics).toHaveLength(0);
      const openSys = openSplit.layout.systems ?? [];
      expect(openSys).toHaveLength(2);
      const openSys0Dots = openSplit.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y >= openSys[0]!.minY
      );
      const openSys1Dots = openSplit.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y <= openSys[1]!.maxY
      );
      expect(openSys0Dots).toHaveLength(0);
      expect(openSys1Dots).toHaveLength(4); // opening |: + closing :|
    });

    it('keeps DP line-break width reservation consistent with split |: opening barline under maxWidth', () => {
      const auto = compile(
        "\\clef treble \\time 4/4 c'4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 :|: c''4 b'4 a'4 g'4 | f'4 e'4 d'4 c'4 :|",
        { maxWidth: 40 }
      );
      expect(auto.diagnostics).toHaveLength(0);
      const sys = auto.layout.systems ?? [];
      expect(sys.length).toBeGreaterThanOrEqual(2);

      // Find the system starting at measure 2 (right after measure 1's ':|:')
      const m2Sys = sys.find((s) => s.measureIndices[0] === 2);
      expect(m2Sys).toBeDefined();
      expect(m2Sys!.width).toBeLessThanOrEqual(40 + 1e-3);

      const m2Dots = auto.layout.items.filter(
        (i): i is GlyphBox =>
          i.kind === 'glyph' && i.role === 'repeatDot' && i.y <= m2Sys!.maxY && i.y >= m2Sys!.minY
      );
      // Must include opening |: dots on m2Sys
      expect(m2Dots.some((d) => d.x < 10)).toBe(true);
    });
  });

  describe('P1 #3: Left-Edge Textbook Label Bounds', () => {
    it('clamps leftmost analysisAbove, analysisBelow, and Roman numeral labels to bbox.minX >= staffStartX', () => {
      const single = compile(
        '\\clef treble \\time 4/4 c\'4^"VeryLongAnalyticalHeaderOnBeatOne"_"VeryLongHarmonicExplanation" d\'4 e\'4 f\'4 |.',
        {}
      );
      expect(single.diagnostics).toHaveLength(0);
      const texts = single.layout.items.filter((i): i is TextBox => i.kind === 'text');
      expect(texts.length).toBeGreaterThanOrEqual(2);
      for (const tb of texts) {
        expect(tb.bbox.minX).toBeGreaterThanOrEqual(-1e-6);
      }

      // Also check beat 2 long below label when beat 1 has no label
      const beat2Long = compile(
        '\\clef treble \\time 4/4 c\'4 d\'4_"SuperLongHarmonicLabelExtendingFarLeftward" e\'4 f\'4 |.',
        {}
      );
      const beat2Texts = beat2Long.layout.items.filter((i): i is TextBox => i.kind === 'text');
      for (const tb of beat2Texts) {
        expect(tb.bbox.minX).toBeGreaterThanOrEqual(0.2 - 1e-3);
      }

      // Grand staff: labels clamp to staffStartX = 1.5
      const grand = compile(
        `\\grandStaff {
          \\staff { \\clef treble \\time 4/4 c''4^"VeryLongGrandStaffTopAnnotation" d''4 e''4 f''4 |. }
          \\staff { \\clef bass \\time 4/4 c4_"V^6_5/V" d4 e4 f4 |. }
        }`,
        {}
      );
      const grandTexts = grand.layout.items.filter((i): i is TextBox => i.kind === 'text');
      for (const tb of grandTexts) {
        expect(tb.bbox.minX).toBeGreaterThanOrEqual(SYSTEM_CONSTANTS.grandStaffMarginLeft - 1e-3);
      }
      const grandFigs = grand.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass'
      );
      for (const fg of grandFigs) {
        expect(fg.bbox.minX).toBeGreaterThanOrEqual(SYSTEM_CONSTANTS.grandStaffMarginLeft - 1e-3);
      }
    });

    it('updates LayoutTree.width and overflowed when a clamped left-edge label exceeds maxWidth', () => {
      const constrained = compile(
        '\\clef treble \\time 4/4 c\'4^"ExtraordinarilyLongAnalyticalAnnotationLabel" d\'4 e\'4 f\'4 |.',
        { maxWidth: 20 }
      );
      const above = constrained.layout.items.find(
        (i): i is TextBox => i.kind === 'text' && i.role === 'analysisAbove'
      )!;
      expect(above.bbox.minX).toBeCloseTo(0, 3);
      expect(above.bbox.maxX).toBeGreaterThan(20);
      expect(constrained.layout.width).toBeGreaterThanOrEqual(above.bbox.maxX - 1e-3);
      expect(constrained.layout.overflowed).toBe(true);
      expect(constrained.svg).toContain('viewBox="0 0 ');
    });
  });

  describe('P1 #4: Dark-Mode currentColor Embeds & Standalone #18181b Preservation', () => {
    it('defaults markdown-it, rehype, renderNotulaInElement, and Obsidian embeds to currentColor while keeping standalone #18181b', async () => {
      // Standalone emitSvg & compileMicro stay #18181b
      const standalone = compile("\\clef treble c'4 |.");
      expect(standalone.svg).toContain('fill="#18181b"');
      expect(emitSvg(standalone.layout)).toContain('fill="#18181b"');
      expect(compileMicro('F#').svg).toContain('fill="#18181b"');

      // markdown-it defaults to currentColor, respects explicit override
      const md: MarkdownItLike = { renderer: { rules: {} } };
      notulaMarkdownItPlugin(md);
      const mdBlock = md.renderer.rules.fence!([{ info: 'notula', content: "c'4 |." }], 0);
      const mdMicro = md.renderer.rules.code_inline!([{ content: 'notula:F#' }], 0);
      const mdCompact = md.renderer.rules.code_inline!(
        [{ content: "notula-compact:\\clef treble c'4" }],
        0
      );
      expect(mdBlock).toContain('fill="currentColor"');
      expect(mdBlock).not.toContain('#18181b');
      expect(mdMicro).toContain('fill="currentColor"');
      expect(mdCompact).toContain('fill="currentColor"');

      const mdCustom: MarkdownItLike = { renderer: { rules: {} } };
      notulaMarkdownItPlugin(mdCustom, { color: '#334155' });
      const mdCustomBlock = mdCustom.renderer.rules.fence!([{ info: 'notula', content: "c'4 |." }], 0);
      expect(mdCustomBlock).toContain('fill="#334155"');

      // rehype defaults to currentColor, respects explicit override
      const hastTree: HastNode = {
        type: 'root',
        children: [
          {
            type: 'element',
            tagName: 'p',
            children: [
              { type: 'element', tagName: 'code', children: [{ type: 'text', value: 'notula:Bb' }] },
              {
                type: 'element',
                tagName: 'code',
                children: [{ type: 'text', value: "notula-compact:\\clef treble c'4" }],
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
        ],
      };
      const rehypeOut = createRehypeNotulaPlugin()()(hastTree);
      const gNodes = collectHastNodes(rehypeOut).filter((n) => n.tagName === 'g');
      expect(gNodes.length).toBeGreaterThan(0);
      expect(gNodes.every((g) => g.properties?.fill === 'currentColor')).toBe(true);

      const rehypeCustom = createRehypeNotulaPlugin({ color: '#111827' })()(hastTree);
      const customGNodes = collectHastNodes(rehypeCustom).filter((n) => n.tagName === 'g');
      expect(customGNodes.every((g) => g.properties?.fill === '#111827')).toBe(true);

      // renderNotulaInElement defaults to currentColor
      const origDoc = (globalThis as { document?: unknown }).document;
      interface MiniEl {
        tagName: string;
        className: string;
        textContent: string;
        innerHTML: string;
        parentElement: MiniEl | null;
        children: MiniEl[];
        replaceWith: (n: MiniEl) => void;
      }
      const mkEl = (tag: string, textContent = ''): MiniEl => {
        const el: MiniEl = {
          tagName: tag,
          className: '',
          textContent,
          innerHTML: '',
          parentElement: null,
          children: [],
          replaceWith(n: MiniEl) {
            if (!el.parentElement) return;
            const idx = el.parentElement.children.indexOf(el);
            if (idx >= 0) el.parentElement.children[idx] = n;
            n.parentElement = el.parentElement;
          },
        };
        return el;
      };
      const rootEl = mkEl('div');
      const preEl = mkEl('pre');
      preEl.parentElement = rootEl;
      rootEl.children.push(preEl);
      const codeBlock = mkEl('code', "\\clef treble c'4 |.");
      codeBlock.parentElement = preEl;
      preEl.children.push(codeBlock);
      const inlineEl = mkEl('code', 'notula:F#');
      inlineEl.parentElement = rootEl;
      rootEl.children.push(inlineEl);

      (globalThis as { document: unknown }).document = { createElement: (t: string) => mkEl(t) };
      try {
        const handle = renderNotulaInElement({
          clientWidth: 600,
          querySelectorAll: (sel: string) =>
            sel === 'pre > code.language-notula' ? [codeBlock] : sel === 'code' ? [inlineEl] : [],
        } as unknown as HTMLElement);
        expect(rootEl.children[0]!.innerHTML).toContain('fill="currentColor"');
        expect(rootEl.children[1]!.innerHTML).toContain('fill="currentColor"');
        handle.destroy();
      } finally {
        (globalThis as { document?: unknown }).document = origDoc;
      }

      // Obsidian plugin renders currentColor
      const { createNotulaObsidianPluginClass } = await import('../src/integrations/obsidian.js');
      const { MockObsidianPlugin } = await import('./helpers/obsidian.js');
      const NotulaObsidianPlugin = createNotulaObsidianPluginClass(MockObsidianPlugin);
      const obsPlugin = new NotulaObsidianPlugin();
      const origDocObs = (globalThis as { document?: unknown }).document;
      const origRO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
      const makeObsEl = (clientWidth = 600) => {
        const el = {
          id: '',
          className: '',
          textContent: '',
          type: '',
          innerHTML: '',
          clientWidth,
          style: { cssText: '' },
          children: [] as unknown[],
          appendChild(c: unknown) {
            el.children.push(c);
            return c;
          },
          addEventListener: vi.fn(),
          empty() {
            el.children = [];
          },
        };
        return el;
      };
      const head = makeObsEl(0);
      (globalThis as { document: unknown }).document = {
        head,
        getElementById: () => null,
        createElement: () => makeObsEl(),
      };
      (globalThis as { ResizeObserver: unknown }).ResizeObserver = undefined;
      try {
        await obsPlugin.onload();
        const handler = obsPlugin.codeProcessors.get('notula');
        const target = makeObsEl(600);
        handler!("\\clef treble c'4 |.", target as unknown as HTMLElement, {});
        const stage = (target.children[0] as { children: Array<{ innerHTML: string }> }).children[1]!;
        expect(stage.innerHTML).toContain('fill="currentColor"');
        expect(stage.innerHTML).not.toContain('fill="#18181b"');
        obsPlugin.onunload();
      } finally {
        (globalThis as { document?: unknown }).document = origDocObs;
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origRO;
      }
    });
  });

  describe('REP-03: Volta Brackets Geometry, Clearance, Splitting, & SVG Emission', () => {
    it('lays out aligned ending 1 + ending 2 brackets with exact 0.001 sp hook/label geometry and ending2Closed toggling', () => {
      const closedDsl = "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 ||";
      const closed = compile(closedDsl, {});
      expect(closed.diagnostics).toHaveLength(0);
      expect(closed.ir.voltas).toHaveLength(1);
      expect(closed.ir.voltas![0]!.ending2Closed).toBe(true);

      const brackets = closed.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'voltaBracket'
      );
      const labels = closed.layout.items
        .filter((i): i is TextBox => i.kind === 'text' && i.role === 'voltaLabel')
        .sort((a, b) => a.x - b.x);

      // Closed ending 1 (roof + 2 hooks = 3) + closed ending 2 (roof + 2 hooks = 3) = 6 lines
      expect(brackets).toHaveLength(6);
      expect(labels.map((l) => l.text)).toEqual(['1.', '2.']);

      const roofs = brackets
        .filter((l) => Math.abs(l.y1 - l.y2) < 1e-6)
        .sort((a, b) => a.x1 - b.x1);
      const hooks = brackets
        .filter((l) => Math.abs(l.x1 - l.x2) < 1e-6)
        .sort((a, b) => a.x1 - b.x1);
      expect(roofs).toHaveLength(2);
      expect(hooks).toHaveLength(4);

      const expectedThick = BRAVURA_METRICS.engravingDefaults.repeatEndingLineThickness;
      expect(roofs[0]!.thickness).toBeCloseTo(expectedThick, 3);
      expect(roofs[0]!.y1).toBeCloseTo(roofs[1]!.y1, 3);

      const sharedRoofY = roofs[0]!.y1;
      for (const h of hooks) {
        expect(h.y2).toBeCloseTo(sharedRoofY + expectedThick / 2, 3);
        expect(sharedRoofY - h.y1).toBeCloseTo(VOLTA_CONSTANTS.hookLength, 3);
      }

      // Ending 1 right hook sits before ending 2 left hook with non-overlapping gap
      expect(hooks[2]!.x1).toBeGreaterThan(hooks[1]!.x1);
      expect(hooks[1]!.x1).toBeLessThan(roofs[0]!.x2);
      expect(hooks[2]!.x1).toBeGreaterThan(roofs[1]!.x1);

      // Labels tucked top-left inside hooks
      expect(labels[0]!.bbox.minX).toBeGreaterThan(hooks[0]!.x1);
      expect(labels[0]!.bbox.maxY).toBeLessThan(sharedRoofY - expectedThick / 2);
      expect(labels[0]!.bbox.minY).toBeGreaterThanOrEqual(sharedRoofY - VOLTA_CONSTANTS.hookLength - 1e-3);
      expect(labels[1]!.bbox.minX).toBeGreaterThan(hooks[2]!.x1);
      expect(labels[1]!.bbox.maxY).toBeLessThan(sharedRoofY - expectedThick / 2);

      // Open ending 2 (no || / |. / \volta 0) omits right hook
      const openDsl = "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 |";
      const open = compile(openDsl, {});
      expect(open.diagnostics).toHaveLength(0);
      expect(open.ir.voltas![0]!.ending2Closed).toBe(false);
      const openBrackets = open.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'voltaBracket'
      );
      const openHooks = openBrackets.filter((l) => Math.abs(l.x1 - l.x2) < 1e-6);
      // Ending 1 (2 hooks) + Ending 2 (left hook only = 1 hook) = 3 hooks total
      expect(openHooks).toHaveLength(3);

      // SVG + HAST emission
      const svgFont = emitSvg(closed.layout, { standalone: false });
      expect(svgFont).toContain('class="notula-voltaBracket"');
      expect(svgFont).toContain('class="notula-text notula-voltaLabel"');
      expect(svgFont).toContain('>1.</text>');
      expect(svgFont).toContain('>2.</text>');
      const hast = emitSvgHast(closed.layout, { standalone: true });
      const hastNodes = collectHastNodes(hast);
      expect(
        hastNodes.some(
          (n) => Array.isArray(n.properties?.className) && n.properties!.className.includes('notula-voltaBracket')
        )
      ).toBe(true);
    });

    it('clears top-staff notes, beams, tuplets, slurs, dynamics, and above-labels by >= 1.0 sp and stays only on top staff in Grand Staff', () => {
      const highObstacles = compile(
        "\\clef treble \\time 4/4 |: c'1 | \\volta 1 \\tuplet 3/2 { a''8^\\f( b''8 c'''8) } c'''4^\"Climax\" b''2 :| \\volta 2 c'1 ||",
        {}
      );
      expect(highObstacles.diagnostics).toHaveLength(0);
      const hooks = highObstacles.layout.items.filter(
        (i): i is LineShape =>
          i.kind === 'line' && i.role === 'voltaBracket' && Math.abs(i.x1 - i.x2) < 1e-6
      );
      const hookBottomY = Math.min(...hooks.map((h) => h.y1));

      const roofs = highObstacles.layout.items
        .filter(
          (i): i is LineShape =>
            i.kind === 'line' && i.role === 'voltaBracket' && Math.abs(i.y1 - i.y2) < 1e-6
        )
        .sort((a, b) => a.x1 - b.x1);
      expect(roofs[0]!.y1).toBeCloseTo(roofs[1]!.y1, 3);

      // Every non-volta item overlapping ending 1 horizontally must sit >= 1.0 sp below hookBottomY
      const e1MinX = roofs[0]!.x1;
      const e1MaxX = roofs[0]!.x2;
      let maxObstacleMaxY = -Infinity;
      for (const it of highObstacles.layout.items) {
        if (it.kind === 'line' && (it.role === 'voltaBracket' || it.role === 'staffLine')) continue;
        if (it.kind === 'text' && it.role === 'voltaLabel') continue;
        const b = getItemBBox(it);
        if (b.maxX >= e1MinX - 0.1 && b.minX <= e1MaxX + 0.1) {
          maxObstacleMaxY = Math.max(maxObstacleMaxY, b.maxY);
        }
      }
      expect(hookBottomY - maxObstacleMaxY).toBeGreaterThanOrEqual(1.0 - 1e-3);

      // Grand Staff: volta brackets only on staffIdx === 0 (y > 0)
      const grand = compile(
        `\\grandStaff {
          \\staff { \\clef treble \\time 4/4 |: c''1 | \\volta 1 d''1 :| \\volta 2 e''1 || }
          \\staff { \\clef bass \\time 4/4 |: c1 | g,1 :| c1 || }
        }`,
        {}
      );
      expect(grand.diagnostics).toHaveLength(0);
      const grandVoltaLines = grand.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'voltaBracket'
      );
      const grandVoltaLabels = grand.layout.items.filter(
        (i): i is TextBox => i.kind === 'text' && i.role === 'voltaLabel'
      );
      expect(grandVoltaLines).toHaveLength(6);
      expect(grandVoltaLabels).toHaveLength(2);
      for (const l of grandVoltaLines) {
        expect(l.y1).toBeGreaterThan(2.0);
      }
    });

    it('splits multi-measure ending 1 and ending 2 across system breaks with continuation labels and accurate hooks', () => {
      const splitClosed = compile(
        "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 | \\break e'1 :| \\volta 2 f'1 | \\break g'1 ||",
        {}
      );
      expect(splitClosed.diagnostics).toHaveLength(0);
      const sys = splitClosed.layout.systems ?? [];
      expect(sys).toHaveLength(3);

      const brackets = splitClosed.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'voltaBracket'
      );
      const labels = splitClosed.layout.items.filter(
        (i): i is TextBox => i.kind === 'text' && i.role === 'voltaLabel'
      );

      // Labels repeated on continuation slices: '1.' on sys 0 & sys 1; '2.' on sys 1 & sys 2
      expect(labels.filter((l) => l.text === '1.')).toHaveLength(2);
      expect(labels.filter((l) => l.text === '2.')).toHaveLength(2);

      const sys0Lines = brackets.filter((b) => b.y1 >= sys[0]!.minY && b.y1 <= sys[0]!.maxY);
      const sys1Lines = brackets.filter((b) => b.y1 >= sys[1]!.minY && b.y1 <= sys[1]!.maxY);
      const sys2Lines = brackets.filter((b) => b.y1 >= sys[2]!.minY && b.y1 <= sys[2]!.maxY);

      // Sys 0: ending 1 slice 1 (roof + left hook only -> 2 lines)
      expect(sys0Lines.filter((l) => Math.abs(l.y1 - l.y2) < 1e-6)).toHaveLength(1);
      expect(sys0Lines.filter((l) => Math.abs(l.x1 - l.x2) < 1e-6)).toHaveLength(1);

      // Sys 1: ending 1 slice 2 (roof + right hook) + ending 2 slice 1 (roof + left hook) -> 2 roofs, 2 hooks, shared y!
      const sys1Roofs = sys1Lines
        .filter((l) => Math.abs(l.y1 - l.y2) < 1e-6)
        .sort((a, b) => a.x1 - b.x1);
      const sys1Hooks = sys1Lines
        .filter((l) => Math.abs(l.x1 - l.x2) < 1e-6)
        .sort((a, b) => a.x1 - b.x1);
      expect(sys1Roofs).toHaveLength(2);
      expect(sys1Hooks).toHaveLength(2);
      expect(sys1Roofs[0]!.y1).toBeCloseTo(sys1Roofs[1]!.y1, 3);
      // Sys 1 hook 0 is right hook of ending 1 slice 2; hook 1 is left hook of ending 2 slice 1
      expect(sys1Hooks[0]!.x1).toBeCloseTo(sys1Roofs[0]!.x2 - sys1Roofs[0]!.thickness / 2, 3);
      expect(sys1Hooks[1]!.x1).toBeCloseTo(sys1Roofs[1]!.x1 + sys1Roofs[1]!.thickness / 2, 3);

      // Sys 2: ending 2 slice 2 closed (roof + right hook only -> 1 roof, 1 hook)
      const sys2Roofs = sys2Lines.filter((l) => Math.abs(l.y1 - l.y2) < 1e-6);
      const sys2Hooks = sys2Lines.filter((l) => Math.abs(l.x1 - l.x2) < 1e-6);
      expect(sys2Roofs).toHaveLength(1);
      expect(sys2Hooks).toHaveLength(1);
      expect(sys2Hooks[0]!.x1).toBeCloseTo(sys2Roofs[0]!.x2 - sys2Roofs[0]!.thickness / 2, 3);

      // Open ending 2 continuation slice omits right hook on final slice
      const splitOpen = compile(
        "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 | \\break f'1 |",
        {}
      );
      expect(splitOpen.diagnostics).toHaveLength(0);
      const openSys = splitOpen.layout.systems ?? [];
      expect(openSys).toHaveLength(2);
      const openSys1Lines = splitOpen.layout.items.filter(
        (i): i is LineShape =>
          i.kind === 'line' &&
          i.role === 'voltaBracket' &&
          i.y1 >= openSys[1]!.minY &&
          i.y1 <= openSys[1]!.maxY
      );
      expect(openSys1Lines.filter((l) => Math.abs(l.y1 - l.y2) < 1e-6)).toHaveLength(1);
      expect(openSys1Lines.filter((l) => Math.abs(l.x1 - l.x2) < 1e-6)).toHaveLength(0);
    });
  });

  describe('IR_VOLTA_* & IR_NESTED_REPEAT Diagnostics', () => {
    const hasCode = (dsl: string, code: string): boolean =>
      compile(dsl, {}).diagnostics.some((d) => d.code === code);

    it('reports IR_NESTED_REPEAT and all IR_VOLTA_* validation diagnostics accurately', () => {
      const nested = compile("\\clef treble \\time 4/4 |: c'1 |: d'1 :| :|", {});
      expect(nested.ir.hasInvalidRepeats).toBe(true);
      expect(nested.diagnostics.some((d) => d.code === 'IR_NESTED_REPEAT')).toBe(true);

      expect(
        hasCode("\\clef treble \\time 4/4 c'1 | \\volta 1 d'1 :| \\volta 2 e'1 ||", 'IR_VOLTA_MISSING_REPEAT_START')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: \\volta 1 d'1 :| \\volta 2 e'1 ||", 'IR_VOLTA_NO_COMMON_BAR')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 | \\volta 2 e'1 ||", 'IR_VOLTA_MISSING_REPEAT_END')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :|", 'IR_VOLTA_MISSING_ENDING2')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 :| \\volta 2 e'1 ||", 'IR_VOLTA_MISSING_ENDING1')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 | \\volta 2 f'1 ||", 'IR_VOLTA_DUPLICATE_ENDING2')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 \\volta 2 d'1 ||", 'IR_VOLTA_EMPTY_ENDING')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 | \\volta 1 f'1 :| \\volta 2 g'1 ||", 'IR_VOLTA_UNCLOSED_ENDING2')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 c'1 | \\volta 0 d'1 ||", 'IR_VOLTA_UNEXPECTED_END')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 \\key g \\major d'1 :| \\volta 2 e'1 ||", 'IR_VOLTA_SIG_CHANGE_IN_ENDING1')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1~ :| \\volta 2 d'1 ||", 'IR_VOLTA_CURVE_CROSSING')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 | |: e'1 :| \\volta 2 f'1 ||", 'IR_VOLTA_NESTED_IN_ENDING')
      ).toBe(true);
      expect(
        hasCode("\\grandStaff { \\staff { \\clef treble c'1 } \\staff { \\clef bass \\volta 1 c1 } }", 'IR_VOLTA_NON_TOP_STAFF')
      ).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | c'4 \\volta 1 d'4 e'2 :| \\volta 2 f'1 ||", 'IR_VOLTA_MID_MEASURE')
      ).toBe(true);

      // Edge-case guards from Codex adversarial audit:
      // 1) Duplicate |: at score start and overlapping :| before :|: trigger IR_NESTED_REPEAT
      expect(hasCode("\\clef treble \\time 4/4 |: |: c'1 :|", 'IR_NESTED_REPEAT')).toBe(true);
      expect(hasCode("\\clef treble \\time 4/4 |: c'1 :| d'1 :|: e'1 :|", 'IR_NESTED_REPEAT')).toBe(true);
      expect(hasCode("\\clef treble \\time 4/4 |: c'1 :| \\volta 2 d'1 :|: e'1 :|", 'IR_NESTED_REPEAT')).toBe(true);
      expect(
        hasCode("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 || f'1 :|: g'1 :|", 'IR_NESTED_REPEAT')
      ).toBe(true);
      // 2) Grand Staff padding cannot synthesize a missing volta 2 ending
      expect(
        hasCode(
          `\\grandStaff {
            \\staff { \\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 }
            \\staff { \\clef bass \\time 4/4 c1 | d1 | e1 | f1 || }
          }`,
          'IR_VOLTA_EMPTY_ENDING'
        )
      ).toBe(true);
      // 3) Deferred mid-measure key change inside ending 1 rejected
      expect(
        hasCode(
          "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'2 \\key g \\major e'2 :| \\volta 2 fis'1 ||",
          'IR_VOLTA_SIG_CHANGE_IN_ENDING1'
        )
      ).toBe(true);
      // 4) Curves crossing ending 1 beyond ending 2, and hairpins crossing into ending 2 rejected
      expect(
        hasCode(
          "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1( :| \\volta 2 e'1 || f'1) |.",
          'IR_VOLTA_CURVE_CROSSING'
        )
      ).toBe(true);
      expect(
        hasCode(
          "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1\\< :| \\volta 2 e'1\\f ||",
          'IR_VOLTA_CURVE_CROSSING'
        )
      ).toBe(true);
      // 5) Leading \volta 0 at measure 0 and delayed \volta 0 after || emit IR_VOLTA_UNEXPECTED_END
      expect(
        hasCode("\\clef treble \\time 4/4 \\volta 0 c'1", 'IR_VOLTA_UNEXPECTED_END')
      ).toBe(true);
      expect(
        hasCode(
          "\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 || f'1 | \\volta 0 g'1 |.",
          'IR_VOLTA_UNEXPECTED_END'
        )
      ).toBe(true);
      // 6) Grand Staff lower-staff nested repeat preserved before barline sync
      expect(
        hasCode(
          `\\grandStaff {
            \\staff { \\clef treble \\time 4/4 |: c'1 |. d'1 | e'1 |. }
            \\staff { \\clef bass \\time 4/4 |: c1 |: d1 :| e1 :| }
          }`,
          'IR_NESTED_REPEAT'
        )
      ).toBe(true);
      // 7) Decimal arguments to \volta emit PARSE_INVALID_VOLTA without creating a VoltaRegionIR
      const dec1 = compile("\\clef treble \\time 4/4 |: c'1 | \\volta 1.0 d'1 :| \\volta 2.0 e'1 ||", {});
      expect(dec1.diagnostics.some((d) => d.code === 'PARSE_INVALID_VOLTA')).toBe(true);
      expect(dec1.ir.voltas).toBeUndefined();
    });
  });
});
