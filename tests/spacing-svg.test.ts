import { describe, expect, it } from 'vitest';
import { rational } from '../src/core/rational.js';
import { analyze, BRAVURA_METRICS, compile, emitSvg, layoutScore, parse } from '../src/index.js';
import {
  buildBarlineShapes,
  buildConnectedBarlineShapes,
  computeIdealSpace,
  computeSMin,
  resolveScoreDMin,
} from '../src/layout/spacing.js';
import type { BarlineKind } from '../src/dsl/ast.js';
import type { GlyphBox } from '../src/layout/types.js';

describe('Horizontal Spacing and SVG Emitter (SPC-01..05, ARCH-06)', () => {
  it('keeps idealSpace strictly positive even on c\'4 r32 and preserves sub-linear compression (SPC-01)', () => {
    const ir = analyze(parse("\\clef treble \\time 4/4 c'4 r32 r32 r16 r8 r2"));
    const dMin = resolveScoreDMin(ir.minEventDuration);
    const sMin = computeSMin(dMin);

    expect(dMin).toEqual(rational(1, 32));
    const r32Space = computeIdealSpace(rational(1, 32), dMin, sMin);
    expect(r32Space).toBeGreaterThan(0);

    const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });
    for (const col of tree.debug.columns) {
      expect(col.springWidth).toBeGreaterThan(0);
    }

    // Whole note width < 8 * eighth note width under same baseline
    const dMinStd = resolveScoreDMin(rational(1, 8));
    const sMinStd = computeSMin(dMinStd);
    expect(computeIdealSpace(rational(1, 1), dMinStd, sMinStd)).toBeLessThan(
      8 * computeIdealSpace(rational(1, 8), dMinStd, sMinStd)
    );
  });

  it('prevents inter-column glyph overlap on dense chords with accidentals and dots (SPC-02)', () => {
    const tree = layoutScore(
      analyze(parse("\\clef treble \\time 4/4 <cis' eis' gis' bis'>4. <des' f' aes' ces''>8 <ais' b'>2")),
      { metrics: BRAVURA_METRICS }
    );
    const cols = tree.debug.columns;
    expect(cols).toHaveLength(3);
    expect(cols[0]!.rodRight + 0.55).toBeLessThanOrEqual(cols[1]!.rodLeft + 1e-6);
    expect(cols[1]!.rodRight + 0.55).toBeLessThanOrEqual(cols[2]!.rodLeft + 1e-6);
  });

  it('supports block justification and guards empty-score targetWidth without NaN (SPC-05)', () => {
    const ir = analyze(parse("\\clef treble \\time 4/4 c'4 d' e' f' |."));
    const natural = layoutScore(ir, { metrics: BRAVURA_METRICS });
    const target = natural.width + 15;
    const justified = layoutScore(ir, { metrics: BRAVURA_METRICS, targetWidth: target });
    expect(justified.width).toBeCloseTo(target, 3);
    expect(justified.overflowed).toBe(false);

    // Empty score justification guard
    const emptyTree = layoutScore(analyze(parse('')), {
      metrics: BRAVURA_METRICS,
      targetWidth: 40,
    });
    expect(Number.isFinite(emptyTree.width)).toBe(true);
    expect(emptyTree.width).toBeGreaterThan(0);
  });

  it('emits deterministic SVG with debug overlay and exact final barline width alignment', () => {
    const res1 = compile("\\clef treble \\time 4/4 c'4 d'8 e' f'2 |.", { debug: false });
    const res2 = compile("\\clef treble \\time 4/4 c'4 d'8 e' f'2 |.", { debug: false });
    expect(res1.svg).toBe(res2.svg);
    expect(res1.svg).toContain('class="notula-score"');
    expect(res1.svg).not.toContain('notula-debug-overlay');

    // Every staffLine ends exactly at layout.width
    const staffLines = res1.layout.items.filter(
      (i): i is Extract<typeof i, { kind: 'line' }> => i.kind === 'line' && i.role === 'staffLine'
    );
    expect(staffLines).toHaveLength(5);
    for (const sl of staffLines) {
      expect(sl.x2).toBeCloseTo(res1.layout.width, 6);
    }

    const debugSvg = emitSvg(res1.layout, { debug: true });
    expect(debugSvg).toContain('class="notula-debug-overlay"');
    expect(debugSvg).toContain('<circle cx=');

    const glyphs = res1.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph');
    expect(glyphs.length).toBeGreaterThan(0);
  });

  it('produces exact expected barline geometry and maintains parity with buildConnectedBarlineShapes for all 6 kinds', () => {
    const { thinBarlineThickness, thickBarlineThickness, barlineSeparation, repeatBarlineDotSeparation, staffLineThickness } =
      BRAVURA_METRICS.engravingDefaults;
    const halfSpan = 2 + staffLineThickness / 2;
    const x0 = 12.5;
    const kinds: readonly BarlineKind[] = ['|', '||', '|.', '|:', ':|', ':|:'];
    for (const kind of kinds) {
      const single = buildBarlineShapes(kind, x0, BRAVURA_METRICS);
      const connected = buildConnectedBarlineShapes(kind, x0, [0], BRAVURA_METRICS);
      expect(single).toEqual(connected);
      expect(single.totalWidth).toBeGreaterThan(0);
      expect(single.rightEdgeX).toBeGreaterThan(x0);
      for (const l of single.shapes) {
        expect(l.y1).toBeCloseTo(-halfSpan, 6);
        expect(l.y2).toBeCloseTo(halfSpan, 6);
        expect(l.role).toBe('barline');
      }
      for (const d of single.dots) {
        expect(d.glyphName).toBe('repeatDot');
        expect(d.role).toBe('repeatDot');
        expect(Math.abs(d.y)).toBe(0.5);
      }
    }

    const bar = buildBarlineShapes('|', x0, BRAVURA_METRICS);
    expect(bar.shapes).toHaveLength(1);
    expect(bar.dots).toHaveLength(0);

    const dbl = buildBarlineShapes('||', x0, BRAVURA_METRICS);
    expect(dbl.shapes).toHaveLength(2);
    expect(dbl.dots).toHaveLength(0);
    expect(dbl.shapes[1]!.x1 - dbl.shapes[0]!.x1).toBeCloseTo(thinBarlineThickness + barlineSeparation, 6);

    const fin = buildBarlineShapes('|.', x0, BRAVURA_METRICS);
    expect(fin.shapes).toHaveLength(2);
    expect(fin.dots).toHaveLength(0);
    expect(fin.shapes[0]!.thickness).toBe(thinBarlineThickness);
    expect(fin.shapes[1]!.thickness).toBe(thickBarlineThickness);

    const repStart = buildBarlineShapes('|:', x0, BRAVURA_METRICS);
    expect(repStart.shapes).toHaveLength(2);
    expect(repStart.dots).toHaveLength(2);
    expect(repStart.dots[0]!.x).toBeGreaterThan(repStart.shapes[1]!.x1);

    const repEnd = buildBarlineShapes(':|', x0, BRAVURA_METRICS);
    expect(repEnd.shapes).toHaveLength(2);
    expect(repEnd.dots).toHaveLength(2);
    expect(repEnd.dots[0]!.x).toBeLessThan(repEnd.shapes[0]!.x1);

    const repBoth = buildBarlineShapes(':|:', x0, BRAVURA_METRICS);
    expect(repBoth.shapes).toHaveLength(3);
    expect(repBoth.dots).toHaveLength(4);
    expect(repeatBarlineDotSeparation).toBeGreaterThan(0);
  });
});
