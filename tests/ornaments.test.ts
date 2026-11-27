import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_GLYPH_PATHS,
  BRAVURA_METRICS,
  compile,
  emitSvg,
  emitSvgHast,
  parse,
  renderToString,
  type BBox,
  type BezierCurveShape,
  type GlyphBox,
  type Point,
  type TextBox,
} from '../src/index.js';
import { ARTICULATION_CONSTANTS } from '../src/layout/articulations.js';

function bboxesOverlap(a: BBox, b: BBox, tol = 1e-4): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol
  );
}

function cubicPoint(pts: readonly [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  return {
    x:
      u ** 3 * pts[0].x +
      3 * u ** 2 * t * pts[1].x +
      3 * u * t ** 2 * pts[2].x +
      t ** 3 * pts[3].x,
    y:
      u ** 3 * pts[0].y +
      3 * u ** 2 * t * pts[1].y +
      3 * u * t ** 2 * pts[2].y +
      t ** 3 * pts[3].y,
  };
}

describe('Ornaments: ORN-01 (DSL / AST / IR)', () => {
  it('parses and normalizes \\trill, \\prall, \\mordent, and \\turn with auto/^/_ placements and chord attachment', () => {
    const res = analyze(
      parse(
        "\\clef treble \\time 4/4 c'4\\trill d'4^\\prall e'4_\\mordent f'4\\turn | <c' e' g'>4\\trill <d' f' a'>4^\\prall <e' g' b'>4_\\mordent <f' a' c''>4_\\turn |."
      )
    );
    expect(res.diagnostics).toHaveLength(0);
    expect(res.measures).toHaveLength(2);

    const m0 = res.measures[0]!.events;
    expect(m0).toHaveLength(4);
    expect(m0[0]!.kind === 'notes' && m0[0]!.ornament).toEqual({ kind: 'trill', placement: 'auto' });
    expect(m0[1]!.kind === 'notes' && m0[1]!.ornament).toEqual({ kind: 'prall', placement: 'above' });
    expect(m0[2]!.kind === 'notes' && m0[2]!.ornament).toEqual({ kind: 'mordent', placement: 'below' });
    expect(m0[3]!.kind === 'notes' && m0[3]!.ornament).toEqual({ kind: 'turn', placement: 'auto' });

    const m1 = res.measures[1]!.events;
    expect(m1).toHaveLength(4);
    expect(m1[0]!.kind === 'notes' && m1[0]!.notes.length).toBe(3);
    expect(m1[0]!.kind === 'notes' && m1[0]!.ornament).toEqual({ kind: 'trill', placement: 'auto' });
    expect(m1[1]!.kind === 'notes' && m1[1]!.ornament).toEqual({ kind: 'prall', placement: 'above' });
    expect(m1[2]!.kind === 'notes' && m1[2]!.ornament).toEqual({ kind: 'mordent', placement: 'below' });
    expect(m1[3]!.kind === 'notes' && m1[3]!.ornament).toEqual({ kind: 'turn', placement: 'below' });
  });

  it('rejects ornaments on rests/spacers, orphans, grace notes, and conflicting duplicates', () => {
    for (const [src, code] of [
      ['r4\\trill', 'PARSE_REST_POSTFIX'],
      ['r4^\\prall', 'PARSE_REST_POSTFIX'],
      ['s4\\mordent', 'PARSE_SPACER_POSTFIX'],
      ['s4_\\turn', 'PARSE_SPACER_POSTFIX'],
      ["\\trill c'4", 'PARSE_ORPHAN_POSTFIX'],
      ["^\\turn c'4", 'PARSE_ORPHAN_POSTFIX'],
    ] as const) {
      const parsed = parse(src);
      expect(parsed.diagnostics.some((d) => d.code === code)).toBe(true);
    }

    const graceRes = analyze(parse("\\grace { c'8\\trill } d'4 | \\acciaccatura { e'8\\mordent } d'4 |."));
    expect(graceRes.diagnostics.filter((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toHaveLength(2);

    const dupRes = analyze(parse("c'4\\trill\\mordent d'4^\\prall_\\turn |."));
    expect(dupRes.diagnostics.filter((d) => d.code === 'IR_CONFLICTING_ORNAMENT')).toHaveLength(2);
    const ev0 = dupRes.measures[0]!.events[0]!;
    const ev1 = dupRes.measures[0]!.events[1]!;
    expect(ev0.kind === 'notes' && ev0.ornament).toEqual({ kind: 'trill', placement: 'auto' });
    expect(ev1.kind === 'notes' && ev1.ornament).toEqual({ kind: 'prall', placement: 'above' });
  });
});

describe('Ornaments: ORN-02 (LayoutTree sp Invariants & SVG)', () => {
  it('maps all 4 ornaments to exact SMuFL glyphs with role "ornament", >= 2.565 sp outside-staff clearance, and <= 0.001 sp horizontal centering', () => {
    const res = compile(
      "\\clef treble \\time 4/4 g'4\\trill a'4\\prall b'4\\mordent c''4\\turn | <c' e' g'>4\\trill e'4_\\mordent r2 |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);

    const ornaments = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ornament'
    );
    expect(ornaments).toHaveLength(6);
    expect(ornaments.slice(0, 4).map((o) => o.glyphName)).toEqual([
      'ornamentTrill',
      'ornamentShortTrill',
      'ornamentMordent',
      'ornamentTurn',
    ]);
    expect(ornaments[4]!.glyphName).toBe('ornamentTrill');
    expect(ornaments[5]!.glyphName).toBe('ornamentMordent');

    // Above ornaments stay strictly outside staff (minY >= 2.565 sp)
    for (const o of ornaments.slice(0, 5)) {
      expect(o.bbox.minY).toBeGreaterThanOrEqual(2.565 - 1e-6);
    }
    // Below ornament stays strictly below staff (maxY <= -2.565 sp)
    expect(ornaments[5]!.bbox.maxY).toBeLessThanOrEqual(-2.565 + 1e-6);

    // Horizontal centering within 0.001 sp of host notehead/chord column center
    const noteheads = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    for (const o of ornaments) {
      const hostHeads = noteheads.filter((h) => h.sourceId === o.sourceId);
      expect(hostHeads.length).toBeGreaterThan(0);
      const topOrBotHead =
        o.bbox.minY > 0 ? hostHeads[hostHeads.length - 1]! : hostHeads[0]!;
      const hostCenterX = (topOrBotHead.bbox.minX + topOrBotHead.bbox.maxX) / 2;
      const ornCenterX = (o.bbox.minX + o.bbox.maxX) / 2;
      expect(Math.abs(ornCenterX - hostCenterX)).toBeLessThanOrEqual(0.001);
    }
  });

  it('enforces strict stacking order (staccato -> tenuto -> slur -> accent/marcato -> ornament -> fermata -> above-text) with zero overlap', () => {
    // 1) Prompt reference snippet: c'4-.->^\trill\fermata^"Trill"
    const res1 = compile('\\clef treble \\time 4/4 c\'4-.->^\\trill\\fermata^"Trill" r2. |.', {});
    expect(res1.diagnostics).toHaveLength(0);

    const orn1 = res1.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ornament'
    )!;
    const ferm1 = res1.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'fermataAbove'
    )!;
    const text1 = res1.layout.items.find(
      (i): i is TextBox => i.kind === 'text' && i.role === 'analysisAbove'
    )!;
    expect(orn1).toBeDefined();
    expect(ferm1).toBeDefined();
    expect(text1).toBeDefined();
    expect(orn1.bbox.minY).toBeGreaterThanOrEqual(2.565 - 1e-6);
    expect(ferm1.bbox.minY - orn1.bbox.maxY).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.fermataGap - 1e-6
    );
    expect(text1.bbox.minY).toBeGreaterThan(ferm1.bbox.maxY);

    // 2) Full all-above stack on single column: staccato -> tenuto -> slur -> accent -> marcato -> ornament -> fermata -> above-text
    const res2 = compile(
      '\\clef treble \\time 2/4 c\'\'4-.--->^-^^\\trill\\fermata^"Trill"( d\'\'4) |.',
      {}
    );
    expect(res2.diagnostics).toHaveLength(0);

    const stacc = res2.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'articStaccatoAbove'
    )!;
    const tenuto = res2.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'articTenutoAbove'
    )!;
    const slur = res2.layout.items.find(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    )!;
    const accent = res2.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'articAccentAbove'
    )!;
    const marcato = res2.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'articMarcatoAbove'
    )!;
    const orn2 = res2.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ornament'
    )!;
    const ferm2 = res2.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'fermataAbove'
    )!;
    const text2 = res2.layout.items.find(
      (i): i is TextBox => i.kind === 'text' && i.role === 'analysisAbove'
    )!;

    const slurStartOuterY = cubicPoint(slur.outer, 0).y;
    const slurStartInnerY = cubicPoint(slur.inner, 0).y;
    expect(tenuto.bbox.minY).toBeGreaterThan(stacc.bbox.maxY);
    expect(slurStartInnerY).toBeGreaterThan(tenuto.bbox.maxY);
    expect(accent.bbox.minY).toBeGreaterThan(slurStartOuterY);
    expect(marcato.bbox.minY - accent.bbox.maxY).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.marcatoGap - 1e-6
    );
    expect(orn2.bbox.minY - marcato.bbox.maxY).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.ornamentGap - 1e-6
    );
    expect(ferm2.bbox.minY - orn2.bbox.maxY).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.fermataGap - 1e-6
    );
    expect(text2.bbox.minY).toBeGreaterThan(ferm2.bbox.maxY);

    const stackedBoxes: BBox[] = [
      stacc.bbox,
      tenuto.bbox,
      accent.bbox,
      marcato.bbox,
      orn2.bbox,
      ferm2.bbox,
      text2.bbox,
    ];
    for (let i = 0; i < stackedBoxes.length; i++) {
      for (let j = i + 1; j < stackedBoxes.length; j++) {
        expect(bboxesOverlap(stackedBoxes[i]!, stackedBoxes[j]!)).toBe(false);
      }
    }
  });

  it('places voice-2 auto ornaments below, respects explicit ^/_ overrides, and keeps single-voice \\stemDown ornaments above', () => {
    const poly = compile(
      "\\clef treble \\time 2/4 << { c''4\\trill d''4_\\prall } \\\\ { e'4\\mordent f'4^\\turn } >> |.",
      {}
    );
    expect(poly.diagnostics).toHaveLength(0);

    const orns = poly.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ornament'
    );
    expect(orns).toHaveLength(4);

    const v1AutoTrill = orns.find((o) => o.glyphName === 'ornamentTrill')!;
    const v1ExplicitBelowPrall = orns.find((o) => o.glyphName === 'ornamentShortTrill')!;
    const v2AutoMordent = orns.find((o) => o.glyphName === 'ornamentMordent')!;
    const v2ExplicitAboveTurn = orns.find((o) => o.glyphName === 'ornamentTurn')!;

    expect(v1AutoTrill.bbox.minY).toBeGreaterThanOrEqual(2.565 - 1e-6);
    expect(v1ExplicitBelowPrall.bbox.maxY).toBeLessThanOrEqual(-2.565 + 1e-6);
    expect(v2AutoMordent.bbox.maxY).toBeLessThanOrEqual(-2.565 + 1e-6);
    expect(v2ExplicitAboveTurn.bbox.minY).toBeGreaterThanOrEqual(2.565 - 1e-6);

    const stemDownSingle = compile("\\clef treble \\time 2/4 d''4\\trill e''4 |.", {});
    expect(stemDownSingle.diagnostics).toHaveLength(0);
    const singleOrn = stemDownSingle.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ornament'
    )!;
    expect(singleOrn.bbox.minY).toBeGreaterThanOrEqual(2.565 - 1e-6);
  });

  it('propagates highlight color/tag and emits Font SVG, Standalone <path> SVG, and HAST for all 4 ornament glyphs', () => {
    for (const gName of [
      'ornamentTrill',
      'ornamentShortTrill',
      'ornamentMordent',
      'ornamentTurn',
    ] as const) {
      const d = BRAVURA_GLYPH_PATHS.paths[gName];
      expect(typeof d).toBe('string');
      expect(d.length).toBeGreaterThan(10);
      expect(BRAVURA_METRICS.glyphs[gName]).toBeDefined();
    }

    const dsl = "\\clef treble \\time 4/4 \\hl leading { c'4\\trill } d'4\\prall e'4\\mordent f'4\\turn |.";
    const compiled = compile(dsl, {});
    expect(compiled.diagnostics).toHaveLength(0);

    const trillGlyph = compiled.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ornament' && i.glyphName === 'ornamentTrill'
    )!;
    expect(trillGlyph.color).toBe('#dc2626');
    expect(trillGlyph.highlightTag).toBe('leading');
    expect(trillGlyph.sourceId).toBeDefined();

    const fontSvg = emitSvg(compiled.layout, { standalone: false });
    expect(fontSvg).toContain('class="notula-glyph notula-ornament"');
    expect(fontSvg).toContain('data-glyph="ornamentTrill"');
    expect(fontSvg).toContain('data-glyph="ornamentShortTrill"');
    expect(fontSvg).toContain('data-glyph="ornamentMordent"');
    expect(fontSvg).toContain('data-glyph="ornamentTurn"');
    expect(fontSvg).toContain('fill="#dc2626"');
    expect(fontSvg).toContain('data-hl="leading"');

    const standaloneSvg = renderToString(dsl, { standalone: true });
    expect(standaloneSvg).not.toContain('<text class="notula-glyph');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-ornament"');
    expect(standaloneSvg).not.toContain('d=""');

    const hast = emitSvgHast(compiled.layout, { standalone: true });
    const glyphsGroup = hast.children.find(
      (c) =>
        c.type === 'element' &&
        Array.isArray(c.properties.className) &&
        c.properties.className.includes('notula-glyphs')
    );
    expect(glyphsGroup && glyphsGroup.type === 'element').toBe(true);
    if (glyphsGroup && glyphsGroup.type === 'element') {
      const ornNodes = glyphsGroup.children.filter(
        (n) =>
          n.type === 'element' &&
          Array.isArray(n.properties.className) &&
          n.properties.className.includes('notula-ornament')
      );
      expect(ornNodes).toHaveLength(4);
    }
  });
});
