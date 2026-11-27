import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  compile,
  parse,
  renderToHast,
  renderToString,
  type LayoutItem,
  type LineShape,
  type TextBox,
} from '../src/index.js';
import {
  BRACKET_CONSTANTS,
  estimateTextWidthSp,
  getItemBBox,
} from '../src/layout/annotations.js';
import type { HastElementNode } from '../src/svg/emitter.js';

function collectHastElements(node: HastElementNode): HastElementNode[] {
  const out: HastElementNode[] = [node];
  for (const ch of node.children) {
    if (ch.type === 'element') out.push(...collectHastElements(ch));
  }
  return out;
}

function isHoriz(line: LineShape): boolean {
  return Math.abs(line.y1 - line.y2) < 1e-6;
}

function isVert(line: LineShape): boolean {
  return Math.abs(line.x1 - line.x2) < 1e-6;
}

describe('BRK-01: Labeled Horizontal Analysis Brackets', () => {
  describe('DSL & Parser validation', () => {
    it('parses \\bracket, ^\\bracket, _\\bracket and \\bracketEnd on notes and chords', () => {
      const ast = parse(
        'c\'4\\bracket "Motif a" <e\' g\'>4_\\bracket "Tonic" d\'4^\\bracket "Upper" e\'4\\bracketEnd |.'
      );
      expect(ast.diagnostics).toHaveLength(0);

      const n0 = ast.statements[0]!;
      const c1 = ast.statements[1]!;
      const n2 = ast.statements[2]!;
      const n3 = ast.statements[3]!;
      expect(n0.kind === 'note' && n0.bracketMarks?.[0]).toMatchObject({
        kind: 'start',
        placement: 'above',
        label: 'Motif a',
      });
      expect(c1.kind === 'chord' && c1.bracketMarks?.[0]).toMatchObject({
        kind: 'start',
        placement: 'below',
        label: 'Tonic',
      });
      expect(n2.kind === 'note' && n2.bracketMarks?.[0]).toMatchObject({
        kind: 'start',
        placement: 'above',
        label: 'Upper',
      });
      expect(n3.kind === 'note' && n3.bracketMarks?.[0]).toMatchObject({
        kind: 'end',
      });
    });

    it('trims labels and enforces 1..24 Unicode code points without control chars', () => {
      const ok24Ascii = parse(`c'4\\bracket "  ${'a'.repeat(24)}  " d'4\\bracketEnd`);
      expect(ok24Ascii.diagnostics).toHaveLength(0);
      expect(
        ok24Ascii.statements[0]!.kind === 'note' &&
          ok24Ascii.statements[0]!.bracketMarks?.[0]
      ).toMatchObject({ kind: 'start', label: 'a'.repeat(24) });

      const ok24Surrogate = parse(`c'4\\bracket "${'𝄞'.repeat(24)}" d'4\\bracketEnd`);
      expect(ok24Surrogate.diagnostics).toHaveLength(0);

      const over24Ascii = parse(`c'4\\bracket "${'a'.repeat(25)}"`);
      expect(over24Ascii.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const over24Surrogate = parse(`c'4\\bracket "${'𝄞'.repeat(25)}"`);
      expect(over24Surrogate.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const emptyLabel = parse('c\'4\\bracket ""');
      expect(emptyLabel.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const whitespaceLabel = parse('c\'4\\bracket "   "');
      expect(whitespaceLabel.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const missingString = parse("c'4\\bracket d'4");
      expect(missingString.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const ctrlAscii = parse('c\'4\\bracket "ab\u0007cd"');
      expect(ctrlAscii.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const ctrlC1 = parse('c\'4\\bracket "ab\u0085cd"');
      expect(ctrlC1.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);
    });

    it('rejects invalid placement prefixes, invalid hosts, and orphan commands', () => {
      const aboveEnd = parse("c'4^\\bracketEnd");
      expect(
        aboveEnd.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET_PLACEMENT')
      ).toBe(true);

      const belowEnd = parse("c'4_\\bracketEnd");
      expect(
        belowEnd.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET_PLACEMENT')
      ).toBe(true);

      const minusPrefix = parse('c\'4-\\bracket "A"');
      expect(minusPrefix.diagnostics.some((d) => d.severity === 'error')).toBe(true);

      const onRestStart = parse('r4\\bracket "A"');
      expect(onRestStart.diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);

      const onRestEnd = parse('r4\\bracketEnd');
      expect(onRestEnd.diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);

      const onMeasureRest = parse('\\measureRest\\bracket "A"');
      expect(onMeasureRest.diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);

      const onSpacerStart = parse('s4\\bracket "A"');
      expect(onSpacerStart.diagnostics.some((d) => d.code === 'PARSE_SPACER_POSTFIX')).toBe(true);

      const onSpacerEnd = parse('s4\\bracketEnd');
      expect(onSpacerEnd.diagnostics.some((d) => d.code === 'PARSE_SPACER_POSTFIX')).toBe(true);

      const orphanStart = parse('\\bracket "A" c\'4');
      expect(orphanStart.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

      const orphanEnd = parse("\\bracketEnd c'4");
      expect(orphanEnd.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);
    });
  });

  describe('IR semantics, polyphony, and diagnostics', () => {
    it('keeps event IDs unchanged via separate brk_N counter and handles single-event + chaining', () => {
      const plainIr = analyze(parse("\\clef treble \\time 4/4 c'4 d'4 e'4 f'4 |."));
      const brkIr = analyze(
        parse(
          '\\clef treble \\time 4/4 c\'4\\bracket "S"\\bracketEnd d\'4\\bracket "A" e\'4\\bracketEnd_\\bracket "B" f\'4\\bracketEnd |.'
        )
      );
      expect(brkIr.diagnostics).toHaveLength(0);

      const plainEvIds = plainIr.staves[0]!.measures[0]!.events.map((e) => e.id);
      const brkEvIds = brkIr.staves[0]!.measures[0]!.events.map((e) => e.id);
      expect(brkEvIds).toEqual(plainEvIds);

      const brackets = brkIr.staves[0]!.analysisBrackets ?? [];
      expect(brackets).toHaveLength(3);
      expect(brackets[0]).toEqual({
        id: 'brk_1',
        voiceId: 'v1',
        placement: 'above',
        label: 'S',
        startEventId: brkEvIds[0]!,
        endEventId: brkEvIds[0]!,
      });
      expect(brackets[1]).toEqual({
        id: 'brk_2',
        voiceId: 'v1',
        placement: 'above',
        label: 'A',
        startEventId: brkEvIds[1]!,
        endEventId: brkEvIds[2]!,
      });
      expect(brackets[2]).toEqual({
        id: 'brk_3',
        voiceId: 'v1',
        placement: 'below',
        label: 'B',
        startEventId: brkEvIds[2]!,
        endEventId: brkEvIds[3]!,
      });
    });

    it('warns on nested, orphan end, unclosed, and grace brackets', () => {
      const nested = analyze(
        parse("c'4\\bracket \"First\" d'4\\bracket \"Second\" e'4\\bracketEnd f'4\\bracketEnd |.")
      );
      expect(nested.diagnostics.map((d) => d.code)).toEqual([
        'IR_NESTED_BRACKET',
        'IR_ORPHAN_BRACKET_END',
      ]);
      expect(nested.staves[0]!.analysisBrackets).toHaveLength(1);
      expect(nested.staves[0]!.analysisBrackets![0]!.label).toBe('First');

      const unclosed = analyze(parse("c'4\\bracket \"Open\" d'4 r2 |."));
      expect(unclosed.diagnostics.some((d) => d.code === 'IR_UNCLOSED_BRACKET')).toBe(true);
      expect(unclosed.staves[0]!.analysisBrackets).toBeUndefined();

      const grace = analyze(
        parse('\\clef treble \\time 4/4 \\acciaccatura { d\'8\\bracket "G" } c\'4 r2. |.')
      );
      expect(grace.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);
      expect(grace.staves[0]!.analysisBrackets).toBeUndefined();
    });

    it('preserves v1 and v2 brackets across polyphonic merge', () => {
      const ir = analyze(
        parse(
          '\\clef treble \\time 4/4 << { e\'4^\\bracket "V1" f\'4\\bracketEnd g\'2 } \\\\ { c\'4_\\bracket "V2" d\'4 e\'4\\bracketEnd f\'4 } >> |.'
        )
      );
      expect(ir.diagnostics).toHaveLength(0);
      const brackets = ir.staves[0]!.analysisBrackets ?? [];
      expect(brackets).toHaveLength(2);
      expect(brackets.map((b) => [b.voiceId, b.placement, b.label])).toEqual([
        ['v1', 'above', 'V1'],
        ['v2', 'below', 'V2'],
      ]);
    });
  });

  describe('LayoutTree geometry, wrapping, reservation, and Grand Staff clearance', () => {
    it('emits 0.16 sp strokes, 0.65 sp hooks (left-only, 0-hook middle, right-only), and single centered label across 3-system wrap', () => {
      const res = compile(
        "\\clef treble \\time 4/4 c'4 d'4\\bracket \"Phrase A\" e'4 f'4 | g'4 a'4 b'4 c''4 | d''4 e''4\\bracketEnd f''4 g''4 |.",
        { maxWidth: 26 }
      );
      expect(res.diagnostics).toHaveLength(0);
      const systems = res.layout.systems ?? [];
      expect(systems).toHaveLength(3);

      const brkLines = res.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'analysisBracket'
      );
      const brkLabels = res.layout.items.filter(
        (i): i is TextBox => i.kind === 'text' && i.role === 'analysisBracketLabel'
      );

      // Label emitted ONCE on sys 0
      expect(brkLabels).toHaveLength(1);
      expect(brkLabels[0]!.text).toBe('Phrase A');
      expect(brkLabels[0]!.align).toBe('center');
      expect(brkLabels[0]!.fontSizeSp).toBe(BRACKET_CONSTANTS.labelFontSizeSp);

      const expectedThick = BRAVURA_METRICS.engravingDefaults.thinBarlineThickness;
      expect(expectedThick).toBeCloseTo(0.16, 4);
      for (const l of brkLines) {
        expect(l.thickness).toBeCloseTo(expectedThick, 4);
      }

      const inSystem = (item: LayoutItem, sysIdx: number): boolean => {
        const b = getItemBBox(item);
        const s = systems[sysIdx]!;
        return b.minY >= s.minY - 1e-4 && b.maxY <= s.maxY + 1e-4;
      };

      const sys0Lines = brkLines.filter((l) => inSystem(l, 0));
      const sys1Lines = brkLines.filter((l) => inSystem(l, 1));
      const sys2Lines = brkLines.filter((l) => inSystem(l, 2));

      // System 0: 1 rail + 1 left hook
      expect(sys0Lines.filter(isHoriz)).toHaveLength(1);
      expect(sys0Lines.filter(isVert)).toHaveLength(1);
      const sys0Rail = sys0Lines.find(isHoriz)!;
      const sys0Hook = sys0Lines.find(isVert)!;
      expect(Math.abs(sys0Hook.y2 - sys0Hook.y1)).toBeCloseTo(BRACKET_CONSTANTS.hookLengthSp, 3);
      expect(sys0Hook.x1).toBeCloseTo(sys0Rail.x1 + expectedThick / 2, 3);

      // Label centered over emitted rail midpoint (x1 + x2) / 2 with >= 0.25 sp gap
      expect(brkLabels[0]!.x).toBeCloseTo((sys0Rail.x1 + sys0Rail.x2) / 2, 6);
      expect(brkLabels[0]!.bbox.minY - (sys0Rail.y1 + expectedThick / 2)).toBeGreaterThanOrEqual(
        BRACKET_CONSTANTS.labelGapSp - 1e-6
      );

      // Middle system 1: 1 rail + 0 hooks + 0 labels
      expect(sys1Lines.filter(isHoriz)).toHaveLength(1);
      expect(sys1Lines.filter(isVert)).toHaveLength(0);
      expect(inSystem(brkLabels[0]!, 1)).toBe(false);

      // Final system 2: 1 rail + 1 right hook + 0 labels
      expect(sys2Lines.filter(isHoriz)).toHaveLength(1);
      expect(sys2Lines.filter(isVert)).toHaveLength(1);
      const sys2Rail = sys2Lines.find(isHoriz)!;
      const sys2Hook = sys2Lines.find(isVert)!;
      expect(Math.abs(sys2Hook.y2 - sys2Hook.y1)).toBeCloseTo(BRACKET_CONSTANTS.hookLengthSp, 3);
      expect(sys2Hook.x1).toBeCloseTo(sys2Rail.x2 - expectedThick / 2, 3);
      expect(inSystem(brkLabels[0]!, 2)).toBe(false);
    });

    it('reserves width for short-span long-label brackets and supports compact mode', () => {
      const label = 'LongAnalyticLabelX';
      const expectedMinSpan = Math.max(
        BRACKET_CONSTANTS.minFragmentWidthSp,
        estimateTextWidthSp(label, BRACKET_CONSTANTS.labelFontSizeSp) +
          BRACKET_CONSTANTS.labelPadSp
      );

      for (const mode of ['display', 'compact'] as const) {
        const res = compile(`\\clef treble c'4\\bracket "${label}"\\bracketEnd`, { mode });
        expect(res.diagnostics).toHaveLength(0);
        const rail = res.layout.items.find(
          (i): i is LineShape => i.kind === 'line' && i.role === 'analysisBracket' && isHoriz(i)
        )!;
        const hooks = res.layout.items.filter(
          (i): i is LineShape => i.kind === 'line' && i.role === 'analysisBracket' && isVert(i)
        );
        expect(hooks).toHaveLength(2);
        const spanW = hooks[1]!.x1 - hooks[0]!.x1;
        expect(spanW).toBeGreaterThanOrEqual(BRACKET_CONSTANTS.minFragmentWidthSp - 1e-3);
        expect(spanW).toBeLessThanOrEqual(1.3); // True endpoint hooks remain anchored to c'4 notehead
        expect(res.layout.width).toBeGreaterThanOrEqual(expectedMinSpan - 1e-3);
        expect(rail.x2).toBeLessThanOrEqual(res.layout.width + 1e-3);

        const lbl = res.layout.items.find(
          (i): i is TextBox => i.kind === 'text' && i.role === 'analysisBracketLabel'
        )!;
        expect(lbl.bbox.minX).toBeGreaterThanOrEqual(0);
        expect(lbl.bbox.maxX).toBeLessThanOrEqual(res.layout.width + 1e-3);
        expect(res.layout.maxY).toBeGreaterThanOrEqual(lbl.bbox.maxY - 1e-6);
      }
    });

    it('clears slurs, Roman numerals, pedals, tempo, connected barlines, and earlier brackets by >= 0.40 sp on Grand Staff', () => {
      const res = compile(
        `
        \\grandStaff {
          \\staff {
            \\clef treble \\time 4/4 \\tempo "Allegro" 4 = 120
            << { c''4(\\bracket "Upper 1" d''4 e''4 f''4)\\bracketEnd } \\\\ { c'4^\\bracket "Upper 2" d'4 e'4 f'4\\bracketEnd } >> |.
          }
          \\staff {
            \\clef bass \\time 4/4
            c4\\sustainOn _"I" _\\bracket "HC" d4 _"V" e4\\sustainOff f4\\bracketEnd |.
          }
        }
        `,
        {}
      );
      expect(res.diagnostics).toHaveLength(0);

      const brkLines = res.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'analysisBracket'
      );
      const brkLabels = res.layout.items.filter(
        (i): i is TextBox => i.kind === 'text' && i.role === 'analysisBracketLabel'
      );
      expect(brkLabels.map((l) => l.text)).toEqual(['Upper 1', 'Upper 2', 'HC']);

      // Group lines + label per bracket by vertical proximity
      const hcLabel = brkLabels.find((l) => l.text === 'HC')!;
      const hcRail = brkLines.find(
        (l) => isHoriz(l) && l.y1 < 0 && Math.abs(l.y1 - l.thickness / 2 - BRACKET_CONSTANTS.labelGapSp - hcLabel.bbox.maxY) < 0.05
      )!;
      expect(hcRail).toBeDefined();
      const hcHooks = brkLines.filter(
        (l) => isVert(l) && Math.abs(l.y1 - hcRail.y1) < 1e-4
      );
      expect(hcHooks).toHaveLength(2);
      const hcHookTop = Math.max(...hcHooks.map((h) => Math.max(h.y1, h.y2)));

      // HC must clear Roman numerals, Pedals, and connected barlines by >= 0.40 sp
      const nonBracketObstacles = res.layout.items.filter(
        (i) =>
          !(i.kind === 'line' && (i.role === 'staffLine' || i.role === 'analysisBracket')) &&
          !(i.kind === 'text' && i.role === 'analysisBracketLabel')
      );
      const hcXMin = Math.min(hcRail.x1, hcLabel.bbox.minX);
      const hcXMax = Math.max(hcRail.x2, hcLabel.bbox.maxX);
      for (const obs of nonBracketObstacles) {
        const ob = getItemBBox(obs);
        if (ob.maxX >= hcXMin - 0.1 && ob.minX <= hcXMax + 0.1) {
          expect(ob.minY - hcHookTop).toBeGreaterThanOrEqual(
            BRACKET_CONSTANTS.obstacleGapSp - 1e-4
          );
        }
      }

      // Upper 2 must stack above Upper 1 (clearing Upper 1's label by >= 0.40 sp)
      const u1Label = brkLabels.find((l) => l.text === 'Upper 1')!;
      const u2Label = brkLabels.find((l) => l.text === 'Upper 2')!;
      const u2Rail = brkLines.find(
        (l) => isHoriz(l) && Math.abs(u2Label.bbox.minY - (l.y1 + l.thickness / 2) - BRACKET_CONSTANTS.labelGapSp) < 0.05
      )!;
      const u2Hooks = brkLines.filter((l) => isVert(l) && Math.abs(l.y1 - u2Rail.y1) < 1e-4);
      const u2HookTip = Math.min(...u2Hooks.map((h) => Math.min(h.y1, h.y2)));
      expect(u2HookTip - u1Label.bbox.maxY).toBeGreaterThanOrEqual(
        BRACKET_CONSTANTS.obstacleGapSp - 1e-4
      );

      // Layout bounds must encompass top and bottom bracket labels
      expect(res.layout.maxY).toBeGreaterThanOrEqual(u2Label.bbox.maxY - 1e-6);
      expect(res.layout.minY).toBeLessThanOrEqual(hcLabel.bbox.minY + 1e-6);
    });

    it('clears closing-then-opening chained brackets cleanly', () => {
      const res = compile(
        '\\clef treble \\time 4/4 c\'4\\bracket "A" d\'4\\bracketEnd\\bracket "B" e\'4\\bracketEnd f\'4 |.'
      );
      expect(res.diagnostics).toHaveLength(0);
      const labels = res.layout.items.filter(
        (i): i is TextBox => i.kind === 'text' && i.role === 'analysisBracketLabel'
      );
      expect(labels).toHaveLength(2);
      const rails = res.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'analysisBracket' && isHoriz(i)
      );
      expect(rails).toHaveLength(2);
      // B overlaps A's rail at d'4 -> B hook tips clear A's rail by >= 0.40 sp
      const bHooks = res.layout.items.filter(
        (i): i is LineShape =>
          i.kind === 'line' &&
          i.role === 'analysisBracket' &&
          isVert(i) &&
          Math.abs(i.y1 - rails[1]!.y1) < 1e-4
      );
      const bTip = Math.min(...bHooks.map((h) => Math.min(h.y1, h.y2)));
      const aRailTop = rails[0]!.y1 + rails[0]!.thickness / 2;
      expect(bTip - aRailTop).toBeGreaterThanOrEqual(
        BRACKET_CONSTANTS.obstacleGapSp - 1e-4
      );
    });

    it('renders Preset 29 Grand Staff + \\break + grace + pedal + Roman numerals cleanly with zero diagnostics', () => {
      const preset29 = `
% Form & cadence analysis brackets across Grand Staff + \\break (BRK-01)
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    \\grace { d''16 } c''8[@primary(\\bracket "Motiv a" b'8 a'8 g'8]) e''4~ e''4 |
    d''4( c''4 b'2) | \\break
    a'4( c''4)\\bracketEnd b'4 c''4 |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    <c, g, e>2\\sustainOn_"I" <f, c f>2\\sustainOff_"IV" |
    <d, a, f>2\\sustainOn_"ii"_\\bracket "HC" <g, d f>2\\sustainOff_"V^7"\\bracketEnd |
    <f, c f>2_"IV" <g, d f>4\\sustainOn_"V^7"_\\bracket "PAC"
    <c, g, e>4\\sustainOff_"I"\\bracketEnd |.
  }
}`;
      const res = compile(preset29, { maxWidth: 52 });
      expect(res.diagnostics).toHaveLength(0);
      expect(res.layout.systems).toHaveLength(2);
      const labels = res.layout.items.filter(
        (i): i is TextBox => i.kind === 'text' && i.role === 'analysisBracketLabel'
      );
      expect(labels.map((l) => l.text)).toEqual(['Motiv a', 'HC', 'PAC']);
    });
  });

  describe('SVG, HAST, and Safari 14 compatibility', () => {
    it('emits crisp rect and text classes in standalone SVG and HAST, and works when Object.hasOwn is undefined', () => {
      const src = '\\clef treble c\'4\\bracket "Theme" d\'4\\bracketEnd |.';
      const svgStandalone = renderToString(src, { standalone: true });
      expect(svgStandalone).toContain('<rect class="notula-analysisBracket"');
      expect(svgStandalone).toContain('<text class="notula-text notula-analysisBracketLabel"');

      const hast = renderToHast(src, { standalone: true });
      const elems = collectHastElements(hast);
      const rects = elems.filter(
        (n) =>
          n.tagName === 'rect' &&
          Array.isArray(n.properties.className) &&
          n.properties.className.includes('notula-analysisBracket')
      );
      const texts = elems.filter(
        (n) =>
          n.tagName === 'text' &&
          Array.isArray(n.properties.className) &&
          n.properties.className.includes('notula-analysisBracketLabel')
      );
      expect(rects).toHaveLength(3); // 1 rail + 2 hooks
      expect(texts).toHaveLength(1);

      const origHasOwn = Reflect.get(Object, 'hasOwn');
      try {
        Object.defineProperty(Object, 'hasOwn', { value: undefined, configurable: true });
        expect(() => renderToString(src, { standalone: true })).not.toThrow();
      } finally {
        Object.defineProperty(Object, 'hasOwn', { value: origHasOwn, configurable: true });
      }
    });

    it('enforces Codex edge invariants: edge-tab & minus-prefix rejection, polyphony v1 continuity, anchored 1-note hooks, emoji viewBox, and 0.000 sp rail centering', () => {
      // Edge control characters before .trim() & minus prefixes (-\bracket / -\bracketEnd)
      const tabDoc = parse('c4\\bracket "\u0009A" c4\\bracketEnd');
      expect(tabDoc.diagnostics.some((d) => d.code === 'PARSE_INVALID_BRACKET')).toBe(true);

      const minusRes = compile('c4-\\bracket "A" d4-\\bracketEnd |.');
      expect(minusRes.ir.diagnostics.filter((d) => d.code === 'PARSE_INVALID_BRACKET_PLACEMENT')).toHaveLength(2);
      expect(minusRes.ir.staves[0]!.analysisBrackets ?? []).toHaveLength(0);

      // Polyphony v1 continuity across << ... >> boundaries + nested error inside v1
      const crossPoly = compile('c4\\bracket "M1" << { d4\\bracketEnd e2\\bracket "M2" } \\\\ { r2. } >> f1\\bracketEnd |.');
      expect(crossPoly.ir.diagnostics).toHaveLength(0);
      expect(crossPoly.ir.staves[0]!.analysisBrackets).toHaveLength(2);
      const nestPoly = compile('c4\\bracket "Outer" << { d4\\bracket "Inner" e2\\bracketEnd } \\\\ { r2. } >> f1 |.');
      expect(nestPoly.ir.diagnostics.some((d) => d.code === 'IR_NESTED_BRACKET')).toBe(true);

      // Short 1-note bracket with wide label keeps hooks anchored on f4 and clears closing barline
      const oneNote = compile('\\clef treble \\time 4/4 c4 d4 e4 f4\\bracket "LongAnalyticLabelX"\\bracketEnd |.');
      const fHeads = oneNote.layout.items.filter(
        (it) => it.kind === 'glyph' && it.role === 'notehead'
      );
      const lastHead = getItemBBox(fHeads[fHeads.length - 1]!);
      const brkLines = oneNote.layout.items.filter(
        (it): it is LineShape => it.kind === 'line' && it.role === 'analysisBracket'
      );
      const vertHooks = brkLines.filter((l) => Math.abs(l.x1 - l.x2) < 1e-6);
      expect(vertHooks).toHaveLength(2);
      expect(vertHooks[0]!.x1).toBeGreaterThanOrEqual(lastHead.minX - 0.05);
      expect(vertHooks[1]!.x1).toBeLessThanOrEqual(lastHead.maxX + 0.05);

      // 24 emoji label fits within viewBox bounds
      const emojiLabel = '😀'.repeat(24);
      const emojiRes = compile(`c4\\bracket "${emojiLabel}" d4\\bracketEnd |.`);
      const emojiBox = emojiRes.layout.items.find(
        (it): it is TextBox => it.kind === 'text' && it.role === 'analysisBracketLabel'
      )!;
      expect(emojiRes.layout.width).toBeGreaterThanOrEqual(emojiBox.bbox.maxX - 1e-6);

      // Exact rail midpoint centering on Preset 29 ("Motiv a" has left hook only -> rail extends -ht left)
      const preset29 = compile(
        '\\grandStaff {\n' +
          '  \\staff { \\clef treble \\key c \\major \\time 4/4 \\grace { d\'\'16 } c\'\'8[@primary(\\bracket "Motiv a" b\'8 a\'8 g\'8]) e\'\'4~ e\'\'4 | d\'\'4( c\'\'4 b\'2) | \\break a\'4( c\'\'4)\\bracketEnd b\'4 c\'\'4 |. }\n' +
          '  \\staff { \\clef bass \\key c \\major \\time 4/4 <c, g, e>2\\sustainOn_"I" <f, c f>2\\sustainOff_"IV" | <d, a, f>2\\sustainOn_"ii"_\\bracket "HC" <g, d f>2\\sustainOff_"V^7"\\bracketEnd | <f, c f>2_"IV" <g, d f>4\\sustainOn_"V^7"_\\bracket "PAC" <c, g, e>4\\sustainOff_"I"\\bracketEnd |. }\n' +
          '}',
        { maxWidth: 52 }
      );
      const motivLabel = preset29.layout.items.find(
        (it): it is TextBox => it.kind === 'text' && it.role === 'analysisBracketLabel' && it.text === 'Motiv a'
      )!;
      const motivRail = preset29.layout.items.find(
        (it): it is LineShape =>
          it.kind === 'line' && it.role === 'analysisBracket' && Math.abs(it.y1 - it.y2) < 1e-6 && it.y1 > 0
      )!;
      expect(motivLabel.x).toBeCloseTo((motivRail.x1 + motivRail.x2) / 2, 6);
    });
  });
});
