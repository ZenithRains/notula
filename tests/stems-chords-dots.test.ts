import { describe, expect, it } from 'vitest';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import type { GlyphBox, LineShape } from '../src/layout/types.js';

function getNoteheads(source: string): GlyphBox[] {
  const tree = layoutScore(analyze(parse(source)), { metrics: BRAVURA_METRICS });
  return tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead');
}

function getStems(source: string): LineShape[] {
  const tree = layoutScore(analyze(parse(source)), { metrics: BRAVURA_METRICS });
  return tree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem');
}

describe('Stems, Chords, and Dots (STEM-01..03, CHORD-01, DOT-01)', () => {
  it('enforces middle-line and symmetric chord tie-break rules (STEM-01)', () => {
    // b' (step 0) -> down
    const [bStem] = getStems("\\clef treble b'4");
    expect(bStem!.y2).toBeLessThan(bStem!.y1);

    // <g' b' d''> (steps -2, 0, +2 -> mean 0) -> down
    const [gbdStem] = getStems("\\clef treble <g' b' d''>4");
    expect(gbdStem!.y2).toBeLessThan(gbdStem!.y1);

    // <g' c'' d''> (steps -2, +1, +2 -> mean +1/3 > 0) -> down
    const [gcdStem] = getStems("\\clef treble <g' c'' d''>4");
    expect(gcdStem!.y2).toBeLessThan(gcdStem!.y1);

    // <g' a' d''> (steps -2, -1, +2 -> mean -1/3 < 0) -> up
    const [gadStem] = getStems("\\clef treble <g' a' d''>4");
    expect(gadStem!.y2).toBeGreaterThan(gadStem!.y1);
  });

  it('displaces seconds flush with stem thickness to 1e-3 sp precision (STEM-02, CHORD-01)', () => {
    const expectedDx =
      BRAVURA_METRICS.glyphs.noteheadBlack.width - BRAVURA_METRICS.engravingDefaults.stemThickness; // 1.06

    // <c' d'>4 (up stem): c' at dx=0, d' at dx=+1.06
    const headsUp = getNoteheads("\\clef treble <c' d'>4");
    const [stemUp] = getStems("\\clef treble <c' d'>4");
    expect(headsUp).toHaveLength(2);
    expect(headsUp[1]!.x - headsUp[0]!.x).toBeCloseTo(expectedDx, 3);
    // Displaced right head left edge equals stem left edge
    expect(headsUp[1]!.bbox.minX).toBeCloseTo(stemUp!.x1 - stemUp!.thickness / 2, 3);

    // <a' b'>4 (down stem): b' at dx=0, a' at dx=-1.06
    const headsDown = getNoteheads("\\clef treble <a' b'>4");
    const [stemDown] = getStems("\\clef treble <a' b'>4");
    expect(headsDown).toHaveLength(2);
    expect(headsDown[0]!.x - headsDown[1]!.x).toBeCloseTo(-expectedDx, 3);
    // Displaced left head right edge equals stem right edge
    expect(headsDown[0]!.bbox.maxX).toBeCloseTo(stemDown!.x1 + stemDown!.thickness / 2, 3);

    // 4-note cluster <c' d' e' f'>4 alternates 0, +1.06, 0, +1.06
    const cluster = getNoteheads("\\clef treble <c' d' e' f'>4");
    expect(cluster).toHaveLength(4);
    expect(cluster[1]!.x - cluster[0]!.x).toBeCloseTo(expectedDx, 3);
    expect(cluster[2]!.x - cluster[0]!.x).toBeCloseTo(0, 3);
    expect(cluster[3]!.x - cluster[0]!.x).toBeCloseTo(expectedDx, 3);
  });

  it('displaces whole-note chord seconds without BBox overlap (CHORD-01)', () => {
    const wholeHeads = getNoteheads("\\clef treble <c' d'>1");
    expect(wholeHeads).toHaveLength(2);
    expect(wholeHeads[1]!.bbox.minX).toBeGreaterThanOrEqual(wholeHeads[0]!.bbox.maxX - 1e-6);
  });

  it('extends extreme-pitch stems to middle staff line y = 0 (STEM-03)', () => {
    const [lowStem] = getStems('\\clef treble a4');
    expect(lowStem!.y2).toBeGreaterThanOrEqual(0 - 1e-6);

    const [highStem] = getStems("\\clef treble c''''4");
    expect(highStem!.y2).toBeLessThanOrEqual(0 + 1e-6);
  });

  it('allocates distinct odd-step dot rows without running out on 4-note clusters (DOT-01)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble <b' c'' d'' e''>4.")), {
      metrics: BRAVURA_METRICS,
    });
    const dots = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dot');
    expect(dots).toHaveLength(4);
    const steps = dots.map((d) => Math.round(d.y * 2));
    // All must be odd (in spaces) and strictly distinct
    for (const s of steps) {
      expect(Math.abs(s % 2)).toBe(1);
    }
    expect(new Set(steps).size).toBe(4);
  });
});
