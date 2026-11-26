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
  type LineShape,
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

describe('Articulations & Dynamics: Stage 1 (DSL/AST/IR)', () => {
  it('parses valid articulation and dynamic postfixes including chords, double-dots, rests, and spacers', () => {
    const res = analyze(
      parse(
        "\\clef treble \\time 4/4 c'4..-. <c' e'>16-. d'4^- e'4_> | f'4-^ g'4\\fermata r4\\fermata s4\\p | r4\\mf s4\\fff a'4\\sfz b'4\\fp |."
      )
    );
    expect(res.diagnostics).toHaveLength(0);
    expect(res.measures).toHaveLength(3);

    const m0 = res.measures[0]!.events;
    expect(m0[0]!.kind).toBe('notes');
    if (m0[0]!.kind === 'notes') {
      expect(m0[0]!.dots).toBe(2);
      expect(m0[0]!.articulations).toEqual([{ kind: 'staccato', placement: 'auto' }]);
    }
    expect(m0[1]!.kind).toBe('notes');
    if (m0[1]!.kind === 'notes') {
      expect(m0[1]!.articulations).toEqual([{ kind: 'staccato', placement: 'auto' }]);
    }
    if (m0[2]!.kind === 'notes') {
      expect(m0[2]!.articulations).toEqual([{ kind: 'tenuto', placement: 'above' }]);
    }
    if (m0[3]!.kind === 'notes') {
      expect(m0[3]!.articulations).toEqual([{ kind: 'accent', placement: 'below' }]);
    }

    const m1 = res.measures[1]!.events;
    if (m1[0]!.kind === 'notes') {
      expect(m1[0]!.articulations).toEqual([{ kind: 'marcato', placement: 'auto' }]);
    }
    if (m1[1]!.kind === 'notes') {
      expect(m1[1]!.articulations).toEqual([{ kind: 'fermata', placement: 'auto' }]);
    }
    expect(m1[2]!.kind).toBe('rest');
    if (m1[2]!.kind === 'rest') {
      expect(m1[2]!.articulations).toEqual([{ kind: 'fermata', placement: 'auto' }]);
    }
    expect(m1[3]!.kind).toBe('spacer');
    expect(m1[3]!.dynamic).toEqual({ kind: 'p', placement: 'auto' });

    const m2 = res.measures[2]!.events;
    expect(m2[0]!.dynamic).toEqual({ kind: 'mf', placement: 'auto' });
    expect(m2[1]!.dynamic).toEqual({ kind: 'fff', placement: 'auto' });
    expect(m2[2]!.dynamic).toEqual({ kind: 'sfz', placement: 'auto' });
    expect(m2[3]!.dynamic).toEqual({ kind: 'fp', placement: 'auto' });
  });

  it('rejects malformed postfixes, chord-internal articulations, invalid rest/spacer marks, and orphans, and recovers unclosed chords', () => {
    const doubleDotStacc = parse("c'4-..");
    expect(
      doubleDotStacc.diagnostics.some((d) => d.code === 'PARSE_INVALID_ARTICULATION')
    ).toBe(true);

    const insideChord = parse("<c'4-> e'>4");
    expect(insideChord.diagnostics.length).toBeGreaterThan(0);

    const unclosedChord = parse("<c' e' \\\\ a4");
    expect(unclosedChord.diagnostics.some((d) => d.code === 'PARSE_UNCLOSED_CHORD')).toBe(true);
    expect(unclosedChord.statements.length).toBeGreaterThan(0);

    const restStacc = parse('r4-.');
    expect(restStacc.diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);

    const restSfz = parse('r4\\sfz');
    expect(restSfz.diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);

    const spacerFermata = parse('s4\\fermata');
    expect(spacerFermata.diagnostics.some((d) => d.code === 'PARSE_SPACER_POSTFIX')).toBe(true);

    const orphanDyn = parse('\\p c\'4');
    expect(orphanDyn.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

    const orphanFermata = parse('\\fermata c\'4');
    expect(orphanFermata.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);
  });

  it('emits IR warnings for grace marks and duplicate/conflicting articulations & dynamics', () => {
    const graceIr = analyze(parse("\\grace { c'8-. } d'4"));
    expect(graceIr.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);

    const conflictArt = analyze(parse("c'4^.-_. d'4\\p\\f"));
    expect(
      conflictArt.diagnostics.some((d) => d.code === 'IR_CONFLICTING_ARTICULATION')
    ).toBe(true);
    expect(
      conflictArt.diagnostics.some((d) => d.code === 'IR_CONFLICTING_DYNAMIC')
    ).toBe(true);

    const polyDyn = analyze(parse("\\clef treble << { c''4\\p } \\\\ { e'4\\f } >>"));
    expect(polyDyn.diagnostics.some((d) => d.code === 'IR_CONFLICTING_DYNAMIC')).toBe(true);
  });
});

describe('Articulations & Dynamics: Stage 2 (LayoutTree sp Invariants)', () => {
  it('snaps Stage A staccato & tenuto inside staff to clear spaces without hitting staff lines, and stacks staccato -> tenuto by stackGap (0.30 sp)', () => {
    // Space note a'4 (y = -0.5, stem UP -> side = below): staccato snaps to S = -1.5, tenuto steps outside staff
    const res1 = compile("\\clef treble \\time 4/4 a'4-. c''4-. c'4-.-- r4 |.", {});
    expect(res1.diagnostics).toHaveLength(0);

    const artics = res1.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    expect(artics).toHaveLength(4);
    const halfStaff = BRAVURA_METRICS.engravingDefaults.staffLineThickness / 2;

    // 1) a'4-. inside staff -> centered at S = -1.5
    const a4Stacc = artics[0]!;
    expect(a4Stacc.glyphName).toBe('articStaccatoBelow');
    expect((a4Stacc.bbox.minY + a4Stacc.bbox.maxY) / 2).toBeCloseTo(-1.5, 4);
    for (const L of [-2, -1, 0, 1, 2]) {
      expect(
        a4Stacc.bbox.maxY <= L - halfStaff - 0.06 + 1e-6 ||
          a4Stacc.bbox.minY >= L + halfStaff + 0.06 - 1e-6
      ).toBe(true);
    }

    // 2) c''4-. (y = +0.5, stem DOWN -> side = above): snaps to S = +1.5
    const c5Stacc = artics[1]!;
    expect(c5Stacc.glyphName).toBe('articStaccatoAbove');
    expect((c5Stacc.bbox.minY + c5Stacc.bbox.maxY) / 2).toBeCloseTo(1.5, 4);

    // 3) c'4-.-_ (y = -3.0, stem UP -> side = below): staccato closer, tenuto outside by stackGap (0.30 sp)
    const c4Stacc = artics[2]!;
    const c4Tenuto = artics[3]!;
    expect(c4Stacc.glyphName).toBe('articStaccatoBelow');
    expect(c4Tenuto.glyphName).toBe('articTenutoBelow');
    expect(c4Stacc.bbox.minY - c4Tenuto.bbox.maxY).toBeCloseTo(
      ARTICULATION_CONSTANTS.stackGap,
      4
    );
  });

  it('clears Stage A inner articulations under tuplets, intra-system slur endpoints, and cross-system slur halves', () => {
    // 1) Intra-system slur endpoint staccato & tenuto (c'4-.( d'4 e'4 f'4-.--))
    const intra = compile("\\clef treble \\time 4/4 c'4-.( d'4 e'4 f'4-.--) |.", {});
    expect(intra.diagnostics).toHaveLength(0);
    const intraSlur = intra.layout.items.find(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    )!;
    const intraArtics = intra.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    expect(intraSlur).toBeDefined();
    expect(intraArtics).toHaveLength(3);

    // Slur inner edge at endpoint t=0 & t=1 and sampled ribbon must stay strictly clear of endpoint staccato/tenuto
    const slurSamplePts = Array.from({ length: 41 }, (_, k) => cubicPoint(intraSlur.inner, k / 40));
    for (const art of intraArtics) {
      for (const pt of slurSamplePts) {
        if (pt.x >= art.bbox.minX - 0.1 && pt.x <= art.bbox.maxX + 0.1) {
          expect(pt.y).toBeLessThanOrEqual(art.bbox.minY - 0.25);
        }
      }
    }

    // 2) Cross-system slur with inner articulations on BOTH outgoing and incoming endpoints
    const cross = compile(
      "\\clef treble \\time 2/4 c'4-.( d'4) c'4-.( d'4 | e'4 f'4-.--) |.",
      { maxWidth: 28 }
    );
    expect(cross.diagnostics).toHaveLength(0);
    expect((cross.layout.systems ?? []).length).toBeGreaterThanOrEqual(2);
    const crossSlurs = cross.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    const crossArtics = cross.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    expect(crossSlurs.length).toBeGreaterThanOrEqual(2);
    for (const slur of crossSlurs) {
      const pts = Array.from({ length: 33 }, (_, k) => cubicPoint(slur.inner, k / 32));
      for (const art of crossArtics) {
        for (const pt of pts) {
          if (pt.x >= art.bbox.minX - 0.08 && pt.x <= art.bbox.maxX + 0.08) {
            expect(Math.abs(pt.y - (art.bbox.minY + art.bbox.maxY) / 2)).toBeGreaterThan(
              (art.bbox.maxY - art.bbox.minY) / 2 + 0.15
            );
          }
        }
      }
    }

    // 3) Tuplet bracket/digits clear Stage A inner articulations on stem/tuplet side
    const tup = compile("\\clef treble \\time 4/4 \\tuplet 3/2 { d''4^. e''4^- f''4^. } r2 |.", {});
    expect(tup.diagnostics).toHaveLength(0);
    const tupBrackets = tup.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'tupletBracket'
    );
    const tupDigits = tup.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tupletDigit'
    );
    const tupArtics = tup.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    expect(tupArtics).toHaveLength(3);
    expect(tupBrackets.length).toBeGreaterThan(0);
    expect(tupDigits.length).toBeGreaterThan(0);
    for (const art of tupArtics) {
      for (const d of tupDigits) {
        expect(bboxesOverlap(art.bbox, d.bbox)).toBe(false);
      }
    }
  });

  it('enforces Stage B accent line-clearance, marcato above-staff default, rest fermata centering, and outermost fermata ordering', () => {
    const res = compile(
      "\\clef treble \\time 4/4 b'4-> a'4-^ g'4-.--->-^\\fermata r4\\fermata |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);

    const artics = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    const rests = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
    );
    const halfStaff = BRAVURA_METRICS.engravingDefaults.staffLineThickness / 2;

    // 1) b'4-> (y=0, stem down -> side=above): accent must clear all staff lines by >= 0.12 sp
    const b4Accent = artics.find((a) => a.sourceId === 'ev-1' && a.glyphName === 'articAccentAbove')!;
    expect(b4Accent).toBeDefined();
    for (const L of [-2, -1, 0, 1, 2]) {
      expect(
        b4Accent.bbox.minY >= L + halfStaff + ARTICULATION_CONSTANTS.staffLineClearance - 1e-6 ||
          b4Accent.bbox.maxY <= L - halfStaff - ARTICULATION_CONSTANTS.staffLineClearance + 1e-6
      ).toBe(true);
    }

    // 2) a'4-^ (marcato default above, strictly outside staff lines by marcatoGap)
    const a4Marcato = artics.find((a) => a.sourceId === 'ev-2' && a.glyphName === 'articMarcatoAbove')!;
    expect(a4Marcato).toBeDefined();
    expect(a4Marcato.bbox.minY).toBeGreaterThanOrEqual(
      2 + halfStaff + ARTICULATION_CONSTANTS.marcatoGap - 1e-6
    );

    // 3) g'4 with full stack (staccato -> tenuto -> accent below, marcato -> fermata above)
    const g4Fermata = artics.find((a) => a.sourceId === 'ev-3' && a.glyphName === 'fermataAbove')!;
    expect(g4Fermata).toBeDefined();
    expect(g4Fermata.bbox.minY).toBeGreaterThanOrEqual(
      2 + halfStaff + ARTICULATION_CONSTANTS.fermataGap - 1e-6
    );

    // 4) r4\fermata centered horizontally on rest glyph ink center and strictly above staff
    const r4 = rests[0]!;
    const r4Fermata = artics.find((a) => a.sourceId === 'ev-4' && a.glyphName === 'fermataAbove')!;
    expect(r4Fermata).toBeDefined();
    const restCenter = (r4.bbox.minX + r4.bbox.maxX) / 2;
    const fermCenter = (r4Fermata.bbox.minX + r4Fermata.bbox.maxX) / 2;
    expect(fermCenter).toBeCloseTo(restCenter, 4);
    expect(r4Fermata.bbox.minY).toBeGreaterThanOrEqual(
      2 + halfStaff + ARTICULATION_CONSTANTS.fermataGap - 1e-6
    );

    // Outermost fermata over slur + marcato + fingering + above-dynamic + above-label
    const stackRes = compile(
      "\\clef treble \\time 2/4 c''4-^-1^\\p^\"dolce\"\\fermata( d''4) |.",
      {}
    );
    expect(stackRes.diagnostics).toHaveLength(0);
    const sFerm = stackRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'fermataAbove'
    )!;
    const sMarc = stackRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'articMarcatoAbove'
    )!;
    const sFing = stackRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'fingering'
    )!;
    const sDynAbove = stackRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
    )!;
    const sLabelAbove = stackRes.layout.items.find(
      (i): i is TextBox => i.kind === 'text' && i.role === 'analysisAbove'
    )!;
    expect(sFerm.bbox.minY).toBeGreaterThan(sMarc.bbox.maxY);
    expect(sFing.bbox.minY).toBeGreaterThan(sFerm.bbox.maxY);
    expect(sDynAbove.bbox.minY).toBeGreaterThan(sFing.bbox.maxY);
    expect(sLabelAbove.bbox.minY).toBeGreaterThan(sDynAbove.bbox.maxY);

    // 2-voice polyphony side rules: v1 -> above, v2 -> below (including marcato & fermata)
    const polyRes = compile(
      "\\clef treble \\time 2/4 << { c''4-.-^\\fermata d''4 } \\\\ { e'4-.-^\\fermata f'4 } >> |.",
      {}
    );
    expect(polyRes.diagnostics).toHaveLength(0);
    const polyArtics = polyRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    expect(polyArtics.map((a) => a.glyphName)).toContain('articStaccatoAbove');
    expect(polyArtics.map((a) => a.glyphName)).toContain('articMarcatoAbove');
    expect(polyArtics.map((a) => a.glyphName)).toContain('fermataAbove');
    expect(polyArtics.map((a) => a.glyphName)).toContain('articStaccatoBelow');
    expect(polyArtics.map((a) => a.glyphName)).toContain('articMarcatoBelow');
    expect(polyArtics.map((a) => a.glyphName)).toContain('fermataBelow');
  });

  it('aligns dynamics on unified system baseline, handles spacers, and guarantees >= 0.45 sp horizontal clearance across barlines', () => {
    const res = compile(
      "\\clef treble \\time 2/4 c'4\\fff s4\\p | c'4\\sfz d'4 |.",
      { mode: 'compact' }
    );
    expect(res.diagnostics).toHaveLength(0);

    const dyns = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')
      .sort((a, b) => a.bbox.minX - b.bbox.minX);

    expect(dyns).toHaveLength(3);
    expect(dyns.map((d) => d.glyphName)).toEqual([
      'dynamicFFF',
      'dynamicPiano',
      'dynamicSforzato',
    ]);

    // Unified baseline across column + spacer + barline
    expect(dyns[0]!.y).toBeCloseTo(dyns[1]!.y, 5);
    expect(dyns[1]!.y).toBeCloseTo(dyns[2]!.y, 5);

    // Horizontal ink clearance >= 0.45 sp between consecutive dynamics including across barline
    expect(dyns[1]!.bbox.minX - dyns[0]!.bbox.maxX).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.dynamicHorizontalGap - 1e-6
    );
    expect(dyns[2]!.bbox.minX - dyns[1]!.bbox.maxX).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.dynamicHorizontalGap - 1e-6
    );

    // Spacer-only measure barline containment
    const spacerBar = compile('\\clef treble \\time 2/4 s4\\fff s4\\mf |.', {});
    expect(spacerBar.diagnostics).toHaveLength(0);
    const spDyns = spacerBar.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')
      .sort((a, b) => a.bbox.minX - b.bbox.minX);
    const staffLine = spacerBar.layout.items.find(
      (i): i is LineShape => i.kind === 'line' && i.role === 'staffLine'
    )!;
    expect(spDyns).toHaveLength(2);
    expect(spDyns[0]!.bbox.minX).toBeGreaterThanOrEqual(staffLine.x1);
    expect(spDyns[1]!.bbox.maxX).toBeLessThanOrEqual(staffLine.x2);
    expect(spDyns[1]!.bbox.minX - spDyns[0]!.bbox.maxX).toBeGreaterThanOrEqual(
      ARTICULATION_CONSTANTS.dynamicHorizontalGap - 1e-6
    );
  });

  it('orders Grand Staff dynamics strictly above Roman numerals and expands inter-staff clearance', () => {
    const gs = compile(
      `
      \\grandStaff {
        \\staff { \\clef treble \\time 4/4 c'4\\p_"I" d'4 e'4\\sfz f'4 | c'1\\fp_"I" |. }
        \\staff { \\clef bass \\time 4/4 c2 g2\\fermata | c1\\p |. }
      }
      `,
      {}
    );
    expect(gs.diagnostics).toHaveLength(0);

    const trebleDyns = gs.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic' && i.y > -8
    );
    const romanRoots = gs.layout.items.filter(
      (i): i is TextBox => i.kind === 'text' && i.role === 'romanRoot'
    );
    const bassFermata = gs.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'fermataAbove'
    )!;

    expect(trebleDyns.length).toBeGreaterThanOrEqual(3);
    expect(romanRoots).toHaveLength(2);
    expect(bassFermata).toBeDefined();

    const minDynY = Math.min(...trebleDyns.map((d) => d.bbox.minY));
    const maxRomanY = Math.max(...romanRoots.map((r) => r.bbox.maxY));
    const minRomanY = Math.min(...romanRoots.map((r) => r.bbox.minY));

    // Upper-staff Roman numerals sit strictly below upper-staff dynamics
    expect(maxRomanY).toBeLessThanOrEqual(minDynY - 0.65 + 1e-6);
    // Lower-staff fermata sits strictly below upper-staff Roman numerals (GRAND-02)
    expect(bassFermata.bbox.maxY).toBeLessThan(minRomanY);
  });

  it('emits articulation & dynamic roles in Font SVG, Standalone SVG (non-empty paths for all new glyphs), and HAST', () => {
    const allGlyphNames = [
      'articStaccatoAbove',
      'articStaccatoBelow',
      'articAccentAbove',
      'articAccentBelow',
      'articTenutoAbove',
      'articTenutoBelow',
      'articMarcatoAbove',
      'articMarcatoBelow',
      'fermataAbove',
      'fermataBelow',
      'dynamicPPP',
      'dynamicPP',
      'dynamicPiano',
      'dynamicMP',
      'dynamicMF',
      'dynamicForte',
      'dynamicFF',
      'dynamicFFF',
      'dynamicSforzato',
      'dynamicFortePiano',
    ] as const;

    for (const gName of allGlyphNames) {
      const d = BRAVURA_GLYPH_PATHS.paths[gName];
      expect(typeof d).toBe('string');
      expect(d.length).toBeGreaterThan(5);
    }

    const dsl = "\\clef treble \\time 4/4 c'4-.\\ppp d'4^-\\pp e'4->\\p f'4^^\\mp | c'4\\mf d'4\\f e'4\\ff f'4\\fff | c'4\\sfz d'4\\fp r4\\fermata s4 |.";
    const compiled = compile(dsl, {});
    expect(compiled.diagnostics).toHaveLength(0);

    const fontSvg = emitSvg(compiled.layout, { standalone: false });
    expect(fontSvg).toContain('class="notula-glyph notula-articulation"');
    expect(fontSvg).toContain('class="notula-glyph notula-dynamic"');
    expect(fontSvg).toContain('data-glyph="fermataAbove"');
    expect(fontSvg).toContain('data-glyph="dynamicSforzato"');

    const standaloneSvg = renderToString(dsl, { standalone: true });
    expect(standaloneSvg).not.toContain('<text class="notula-glyph');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-articulation"');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-dynamic"');
    expect(standaloneSvg).not.toContain('d=""');

    const hast = emitSvgHast(compiled.layout, { standalone: true });
    const glyphsGroup = hast.children.find(
      (c) => c.type === 'element' && Array.isArray(c.properties.className) && c.properties.className.includes('notula-glyphs')
    );
    expect(glyphsGroup && glyphsGroup.type === 'element').toBe(true);
    if (glyphsGroup && glyphsGroup.type === 'element') {
      expect(
        glyphsGroup.children.some(
          (n) => n.type === 'element' && Array.isArray(n.properties.className) && n.properties.className.includes('notula-articulation')
        )
      ).toBe(true);
      expect(
        glyphsGroup.children.some(
          (n) => n.type === 'element' && Array.isArray(n.properties.className) && n.properties.className.includes('notula-dynamic')
        )
      ).toBe(true);
    }
  });

  it('guards Codex P1/P2 regressions: polyphonic slur-vs-tenuto, wrapped slur, tuplet hooks, chord fingering stack gap, compact spacer preamble rod, and spec snippet', () => {
    const segHitsBox = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      halfThick: number,
      box: { minX: number; minY: number; maxX: number; maxY: number }
    ): boolean => {
      const minX = Math.min(x1, x2) - halfThick;
      const maxX = Math.max(x1, x2) + halfThick;
      const minY = Math.min(y1, y2) - halfThick;
      const maxY = Math.max(y1, y2) + halfThick;
      return maxX >= box.minX && minX <= box.maxX && maxY >= box.minY && minY <= box.maxY;
    };

    const slurClearOfStageABoxes = (res: ReturnType<typeof compile>): void => {
      const slurs = res.layout.items.filter(
        (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
      );
      const tenutos = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
      );
      expect(slurs.length).toBeGreaterThanOrEqual(1);
      expect(tenutos.length).toBeGreaterThanOrEqual(1);
      const evalPt = (pts: readonly [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }], t: number) => {
        const u = 1 - t;
        return {
          x: u * u * u * pts[0].x + 3 * u * u * t * pts[1].x + 3 * u * t * t * pts[2].x + t * t * t * pts[3].x,
          y: u * u * u * pts[0].y + 3 * u * u * t * pts[1].y + 3 * u * t * t * pts[2].y + t * t * t * pts[3].y,
        };
      };
      for (const sl of slurs) {
        for (let k = 0; k <= 500; k++) {
          const t = k / 500;
          const o = evalPt(sl.outer, t);
          const n = evalPt(sl.inner, t);
          const c = { x: (o.x + n.x) / 2, y: (o.y + n.y) / 2 };
          for (const box of tenutos.map((g) => g.bbox)) {
            for (const p of [c, n, o]) {
              const inside = p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY;
              expect(inside).toBe(false);
            }
          }
        }
      }
    };

    // 1. P1: Slur excursion & endpoint clearance in polyphony
    slurClearOfStageABoxes(compile("<< c4( g''4^.) \\\\ e''4^- b'4 >>", {}));
    // 2. P1: Cross-system outgoing slur clearance over polyphonic tenuto
    slurClearOfStageABoxes(
      compile("\\time 2/4 << c'4( c''''4 | c'4 g'4) \\\\ g'''4^- g'4 | s2 >>", { maxWidth: 16 })
    );

    // 3. P1: Tuplet vertical hooks strictly clear Stage A staccato & tenuto
    const tupRes = compile("\\tuplet 3/2 { c''4-.-- g'4 g'4 } r2 |.", {});
    expect(tupRes.diagnostics).toHaveLength(0);
    const tupLines = tupRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'tupletBracket'
    );
    const tupArtics = tupRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation'
    );
    expect(tupLines.length).toBeGreaterThanOrEqual(4);
    for (const line of tupLines) {
      for (const art of tupArtics) {
        expect(segHitsBox(line.x1, line.y1, line.x2, line.y2, line.thickness / 2, art.bbox)).toBe(
          false
        );
      }
    }

    // 4. P2: Chord fingering stack gap remains 0.25 sp
    const fingRes = compile("<c' e'>4^1^2 |.", {});
    const fings = fingRes.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'fingering')
      .sort((a, b) => a.bbox.minY - b.bbox.minY);
    expect(fings).toHaveLength(2);
    expect(fings[1]!.bbox.minY - fings[0]!.bbox.maxY).toBeCloseTo(0.25, 4);

    // 5. P2: Compact spacer dynamic s1\fff clears clef preamble
    const spacerCompact = compile('s1\\fff', { mode: 'compact' });
    const clefGlyph = spacerCompact.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'clef'
    )!;
    const fffGlyph = spacerCompact.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicFFF'
    )!;
    expect(fffGlyph.bbox.minX).toBeGreaterThanOrEqual(clefGlyph.bbox.maxX + 0.19);

    // 6. P2: Spec 14 Golden Snippet 2 compiles cleanly with zero diagnostics
    const golden2 = compile(
      '\\clef treble \\time 4/4 |: << { r4 c\'4 r2 } \\\\ { s4\\ff s2. } >> d\'2 e\'2\\p :|',
      {}
    );
    expect(golden2.diagnostics).toHaveLength(0);
  });
});
