import { describe, expect, it } from 'vitest';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import type { LineShape, PolygonShape } from '../src/layout/types.js';

describe('Beaming, Wedge Elimination, and Minimum Stems (BEAM-01..06)', () => {
  it('groups 4/4 eighth notes into two 4-note beams without crossing half-bar (BEAM-01)', () => {
    const ir = analyze(parse("\\clef treble \\time 4/4 c'8 d' e' f' g' a' b' c''"));
    expect(ir.measures[0]!.beamGroups).toHaveLength(2);
    expect(ir.measures[0]!.beamGroups[0]!.eventIds).toHaveLength(4);
    expect(ir.measures[0]!.beamGroups[1]!.eventIds).toHaveLength(4);
  });

  it('groups 6/8 compound meter into 3-eighth groups (BEAM-01)', () => {
    const ir = analyze(parse("\\clef treble \\time 6/8 c'8 d' e' f' g' a'"));
    expect(ir.measures[0]!.beamGroups).toHaveLength(2);
    expect(ir.measures[0]!.beamGroups[0]!.eventIds).toHaveLength(3);
  });

  it('forces horizontal beam on concave/convex interior extreme pitch (BEAM-04)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble \\time 4/4 c'8[ c''8 d'8]")), {
      metrics: BRAVURA_METRICS,
    });
    const beams = tree.items.filter((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam');
    expect(beams).toHaveLength(1);
    const pts = beams[0]!.points;
    expect(pts[0]!.y).toBeCloseTo(pts[1]!.y, 5);
  });

  it('produces wedge-free beams with valid min stem length on Codex counterexample (BEAM-05, BEAM-06)', () => {
    // Low ascending 8ths (e' = -3.5 sp? Wait: e' in treble is step -4 = -2.0 sp; f = -3.5 sp = c'4? c'= -3.0, b = -3.5, g' = -2.0)
    const tree = layoutScore(analyze(parse('\\clef treble \\time 4/4 b8[ g\'8] r2.')), {
      metrics: BRAVURA_METRICS,
    });
    const beams = tree.items.filter((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam');
    const stems = tree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem');
    expect(beams).toHaveLength(1);
    expect(stems).toHaveLength(2);

    const pts = beams[0]!.points;
    const slope = (pts[1]!.y - pts[0]!.y) / (pts[1]!.x - pts[0]!.x);
    expect(Math.abs(slope)).toBeLessThanOrEqual(0.4 + 1e-6);

    // Check stem lengths >= 2.5 - interiorClip
    expect(stems[0]!.y2 - (-3.5)).toBeGreaterThanOrEqual(2.4);
    expect(stems[1]!.y2 - (-2.0)).toBeGreaterThanOrEqual(2.4);

    // Verify no beam edge creates a narrow wedge (0 < gap < 0.18) with any staff line
    const halfStaff = BRAVURA_METRICS.engravingDefaults.staffLineThickness / 2;
    for (const L of [-2, -1, 0, 1, 2]) {
      for (const y of [pts[0]!.y, pts[1]!.y, pts[2]!.y, pts[3]!.y]) {
        if (y > L + halfStaff) {
          expect(y - (L + halfStaff)).toBeGreaterThanOrEqual(0.18 - 1e-6);
        }
        if (y < L - halfStaff) {
          expect(L - halfStaff - y).toBeGreaterThanOrEqual(0.18 - 1e-6);
        }
      }
    }
  });

  it('caps 2-note second-interval beam slant to <= 0.37 sp without staff-line wedges (e\'16 f\'8.)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble \\time 4/4 e'16 f'8. r2.")), {
      metrics: BRAVURA_METRICS,
    });
    const beams = tree.items.filter((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam');
    expect(beams.length).toBeGreaterThanOrEqual(1);
    const primary = beams[0]!;
    const pts = primary.points;
    expect(Math.abs(pts[1]!.y - pts[0]!.y)).toBeLessThanOrEqual(0.37 + 1e-6);

    const halfStaff = BRAVURA_METRICS.engravingDefaults.staffLineThickness / 2;
    for (const b of beams) {
      for (const L of [-2, -1, 0, 1, 2]) {
        for (const y of [b.points[0]!.y, b.points[1]!.y, b.points[2]!.y, b.points[3]!.y]) {
          if (y > L + halfStaff) {
            expect(y - (L + halfStaff)).toBeGreaterThanOrEqual(0.18 - 1e-6);
          }
          if (y < L - halfStaff) {
            expect(L - halfStaff - y).toBeGreaterThanOrEqual(0.18 - 1e-6);
          }
        }
      }
    }
  });

  it('end-aligns pickup measure beaming in 4/4 and groups cut-time 2/2 by half-note beats', () => {
    const pickupIr = analyze(parse("\\clef treble \\time 4/4 \\partial 4. d'8 e'8 f'8 | g'1 |."));
    expect(pickupIr.diagnostics).toHaveLength(0);
    const m0 = pickupIr.measures[0]!;
    expect(m0.beamGroups).toHaveLength(1);
    expect(m0.beamGroups[0]!.eventIds).toEqual([m0.events[1]!.id, m0.events[2]!.id]);
    expect(m0.events[0]!.beatStart).toEqual({ num: 0, den: 1 });
    expect(m0.events[1]!.beatStart).toEqual({ num: 1, den: 8 });
    expect(m0.events[2]!.beatStart).toEqual({ num: 1, den: 4 });

    const cutIr = analyze(parse("\\clef treble \\time C| \\partial 4. d'8 e'8 f'8 | g'1 |."));
    expect(cutIr.diagnostics).toHaveLength(0);
    expect(cutIr.measures[0]!.beamGroups).toHaveLength(1);
    expect(cutIr.measures[0]!.beamGroups[0]!.eventIds).toHaveLength(3);
  });
});
