// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { analyze, BRAVURA_METRICS, compile, layoutScore, parse } from '../src/index.js';
import { getItemBBox } from '../src/layout/annotations.js';
import type { GlyphBox, LineShape, PolygonShape } from '../src/layout/types.js';
import { checkScoreInvariants } from './helpers/invariants.js';

describe('POLY-06 rest clearance from finished beams', () => {
  it('moves both rests above the opposite voice stems after an acciaccatura', () => {
    const score = String.raw`<< { r8 r8 } \\ { \acciaccatura { e'16 f'16 } c'''8[ c'''8] } >>`;
    const { layout, ir, diagnostics } = compile(score);
    expect(diagnostics).toEqual([]);
    const ids = ir.measures[0]!.beamGroups[0]!.eventIds;
    const stems = layout.items.filter((item): item is LineShape =>
      item.kind === 'line' && item.role === 'stem' && ids.includes(item.sourceId!));
    const rests = layout.items.filter((item): item is GlyphBox => item.kind === 'glyph' && item.role === 'rest');
    expect(stems).toHaveLength(2);
    expect(rests.map((rest) => rest.y)).toEqual([6.5, 6.5]);
    for (const [i, rest] of rests.entries()) {
      const stem = getItemBBox(stems[i]!);
      expect(stem.maxX).toBeGreaterThan(rest.bbox.minX);
      expect(stem.minX).toBeLessThan(rest.bbox.maxX);
      expect(rest.bbox.minY - stem.maxY).toBeGreaterThanOrEqual(0.30);
    }
    expect(checkScoreInvariants(score)).toMatchObject({ p0: [], p1: [] });
  });

  it('keeps a displaced half rest and its ledger on the same staff step', () => {
    const score = String.raw`<< { c8[ c8 c8 c8] } \\ { r2 } >>`;
    const { layout } = compile(score);
    const rest = layout.items.find((item): item is GlyphBox => item.kind === 'glyph' && item.role === 'rest')!;
    expect(rest.y).toBe(-8);
    const ledgers = layout.items.filter((item): item is LineShape =>
      item.kind === 'line' && item.role === 'ledgerLine' && !item.sourceId);
    expect(ledgers).toHaveLength(1);
    expect(ledgers[0]).toMatchObject({ y1: rest.y, y2: rest.y });
    expect(checkScoreInvariants(score)).toMatchObject({ p0: [], p1: [] });
  });
});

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

describe('Polyphonic beam clearance', () => {
  it.each([
    ['upper acciaccatura', String.raw`<< { \acciaccatura { e'16 f'16 } g'4 } \\ { a'4 } >>`, 2, 2],
    ['lower grace group', String.raw`<< { f'4 } \\ { \grace { e'16 f'16 } g'4 } >>`, 2, 2],
    ['two grace groups on a shared head', String.raw`<< { \acciaccatura { e'16 f'16 } g'4 } \\ { \grace { e'16 f'16 } g'4 } >>`, 4, 1],
  ] as const)('places the %s before the whole beat', (_name, snippet, graceCount, hostCount) => {
    const options = { maxWidth: 35 };
    const { diagnostics, layout } = compile(snippet, options);
    expect(diagnostics).toEqual([]);
    const heads = layout.items.filter((item): item is GlyphBox => item.kind === 'glyph' && item.role === 'notehead');
    const graceHeads = heads.filter((head) => head.scale < 1).sort((a, b) => a.x - b.x);
    const hosts = heads.filter((head) => head.scale === 1);
    const beams = layout.items.filter((item) => item.kind === 'polygon' && item.role === 'beam');
    const hostStems = layout.items.filter((item): item is LineShape => item.kind === 'line' && item.role === 'stem' &&
      hosts.some((head) => head.sourceId === item.sourceId || head.sourceIds?.includes(item.sourceId!)));
    expect(graceHeads).toHaveLength(graceCount);
    expect(hosts).toHaveLength(hostCount);
    expect(hostStems).toHaveLength(2);
    expect(beams).toHaveLength(graceCount);

    const beatLeft = Math.min(...hosts.map((head) => head.bbox.minX),
      ...hostStems.map((stem) => stem.x1 - stem.thickness / 2));
    for (const item of [...graceHeads, ...beams]) {
      expect(beatLeft - getItemBBox(item).maxX).toBeGreaterThanOrEqual(0.45 - 1e-6);
    }
    if (graceCount === 4) {
      expect(graceHeads[2]!.bbox.minX - graceHeads[1]!.bbox.maxX).toBeGreaterThanOrEqual(0.45 - 1e-6);
    }
    expect(checkScoreInvariants(snippet, options)).toMatchObject({ p0: [], p1: [] });
  });

  it.each([
    ['downward primary', String.raw`<< { g'16[ c'16] } \\ { a'8[ b'8] } >>`, 1, -1, 1],
    ['upward primary', String.raw`<< { d'8[ e'8] } \\ { f'16[ c''16] } >>`, 0, 1, 1],
    ['upward secondary beamlet', String.raw`<< { d'16[ e'8] } \\ { f'32[ c''32] } >>`, 0, 1, 2],
  ] as const)('clears a foreign interior head with the %s', (_name, snippet, voice, dir, count) => {
    const options = { maxWidth: 37 };
    const { diagnostics, ir, layout } = compile(snippet, options);
    expect(diagnostics).toEqual([]);
    const voices = ir.measures[0]!.voices;
    const ids = voices[voice]!.beamGroups[0]!.eventIds;
    const foreignId = voices[1 - voice]!.events[1]!.id;
    const head = layout.items.find((item): item is GlyphBox =>
      item.kind === 'glyph' && item.role === 'notehead' && item.sourceId === foreignId);
    if (!head) throw new Error('Missing foreign notehead');
    const stems = layout.items.filter((item): item is LineShape =>
      item.kind === 'line' && item.role === 'stem' && ids.includes(item.sourceId!))
      .sort((a, b) => a.x1 - b.x1);
    expect(stems).toHaveLength(2);
    const [first, last] = stems;
    const beams = layout.items.filter((item): item is PolygonShape => item.kind === 'polygon' && item.role === 'beam' &&
      item.points[0]!.x === first!.x1 && item.points[1]!.x <= last!.x1);
    expect(beams).toHaveLength(count);
    const primary = beams.find((beam) => beam.points[1]!.x === last!.x1)!;
    for (const [idx, stem] of stems.entries()) {
      expect(dir * (stem.y2 - stem.y1)).toBeGreaterThan(0);
      expect(dir * (primary.points[idx]!.y - stem.y2)).toBeGreaterThanOrEqual(-1e-6);
      expect(dir * (stem.y2 - primary.points[3 - idx]!.y)).toBeGreaterThan(0);
    }
    for (const beam of beams) {
      const [a, b] = [beam.points[3]!, beam.points[2]!];
      const left = Math.max(a.x, head.bbox.minX);
      const right = Math.min(b.x, head.bbox.maxX);
      expect(right).toBeGreaterThan(left);
      for (const x of [left, right]) {
        const innerY = a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
        const headEdge = dir > 0 ? head.bbox.maxY : head.bbox.minY;
        expect(dir * (innerY - headEdge)).toBeGreaterThanOrEqual(0.25 - 1e-6);
      }
    }
    expect(checkScoreInvariants(snippet, options)).toMatchObject({ p0: [], p1: [] });
  });
});
