import { describe, expect, it } from 'vitest';
import { rational } from '../src/core/rational.js';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import { buildVariableBezier } from '../src/layout/ties-slurs.js';
import type { BezierCurveShape, GlyphBox, LineShape, Point } from '../src/layout/types.js';

function cubic(pts: readonly [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  return {
    x: u ** 3 * pts[0].x + 3 * u ** 2 * t * pts[1].x + 3 * u * t ** 2 * pts[2].x + t ** 3 * pts[3].x,
    y: u ** 3 * pts[0].y + 3 * u ** 2 * t * pts[1].y + 3 * u * t ** 2 * pts[2].y + t ** 3 * pts[3].y,
  };
}

describe('Ties and Variable-Width Slurs (TIE-01..04, SLUR-01..03)', () => {
  it('constructs exact 0.10 sp endpoint and 0.22 sp midpoint thickness with monotonic chord projections (TIE-04)', () => {
    const curve = buildVariableBezier(
      { x: 0, y: 0 },
      { x: 2, y: 1.5 },
      { x: 6, y: 1.5 },
      { x: 8, y: 0 },
      1,
      0.1,
      0.22
    );
    expect(curve).not.toBeNull();
    const c = curve!;
    expect(Math.hypot(c.outer[0].x - c.inner[0].x, c.outer[0].y - c.inner[0].y)).toBeCloseTo(0.1, 4);
    expect(Math.hypot(c.outer[3].x - c.inner[3].x, c.outer[3].y - c.inner[3].y)).toBeCloseTo(0.1, 4);

    const midOut = cubic(c.outer, 0.5);
    const midIn = cubic(c.inner, 0.5);
    expect(Math.hypot(midOut.x - midIn.x, midOut.y - midIn.y)).toBeCloseTo(0.22, 4);

    // Reject self-intersecting non-monotonic control points
    const bad = buildVariableBezier(
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: -1, y: 0 },
      { x: 1, y: 0 },
      1,
      0.1,
      0.22
    );
    expect(bad).toBeNull();
  });

  it('implements deterministic cross-bar tie accidental exemption without skipping barState reset (TIE-01)', () => {
    for (const src of ["cis'1 ~ cis'2 cis'2", "cis'1 ~ | cis'2 cis'2"]) {
      const ir = analyze(parse(src));
      expect(ir.diagnostics).toHaveLength(0);
      expect(ir.measures).toHaveLength(2);
      expect(ir.ties).toHaveLength(1);
      const displayed = ir.measures.flatMap((m) =>
        m.events.flatMap((e) => (e.kind === 'notes' ? e.notes.map((n) => n.displayedAccidental) : []))
      );
      expect(displayed).toEqual([1, null, 1]);
    }
  });

  it('preserves tie across intervening grace note group and assigns host beatStart accurately (TIE-01, GRC-01)', () => {
    const ir = analyze(parse("c'4 ~ \\grace { d'8 } c'4 r2"));
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.ties).toHaveLength(1);
    const secondHost = ir.measures[0]!.events[1]!;
    expect(secondHost.kind).toBe('notes');
    expect(secondHost.beatStart).toEqual(rational(1, 4));
    expect(secondHost.kind === 'notes' && secondHost.gracePrefix?.length).toBe(1);
  });

  it('lifts phrasing slur clear of tall intermediate note stems (SLUR-03)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble \\time 4/4 c'4( c''4 e'4) r4")), {
      metrics: BRAVURA_METRICS,
    });
    const slurs = tree.items.filter((i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur');
    const stems = tree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem');
    const heads = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead');
    expect(slurs).toHaveLength(1);
    expect(heads).toHaveLength(3);
    expect(stems).toHaveLength(3);

    // Middle note c''4 (all stems? c'=up, c''=down, e'=up -> mixed -> slur above +1)
    const c5Head = heads[1]!;
    const slur = slurs[0]!;
    const samples = Array.from({ length: 24 }, (_, k) => cubic(slur.inner, (k + 1) / 25));
    const overC5 = samples.filter((pt) => pt.x >= c5Head.bbox.minX - 0.1 && pt.x <= c5Head.bbox.maxX + 0.1);
    expect(overC5.length).toBeGreaterThan(0);
    for (const pt of overC5) {
      expect(pt.y).toBeGreaterThanOrEqual(c5Head.bbox.maxY + 0.27);
    }
  });
});
