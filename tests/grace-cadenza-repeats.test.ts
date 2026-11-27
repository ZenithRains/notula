import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  buildPlaybackTimeline,
  compile,
  layoutScore,
  parse,
} from '../src/index.js';
import { GRACE_CONSTANTS } from '../src/layout/grace.js';
import type { BezierCurveShape, GlyphBox, LineShape, Point } from '../src/layout/types.js';

function evalCubic(pts: readonly [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: u2 * u * pts[0].x + 3 * u2 * t * pts[1].x + 3 * u * t2 * pts[2].x + t2 * t * pts[3].x,
    y: u2 * u * pts[0].y + 3 * u2 * t * pts[1].y + 3 * u * t2 * pts[2].y + t2 * t * pts[3].y,
  };
}

function assertMonotoneSlurBelow(curve: BezierCurveShape): void {
  for (const pts of [curve.outer, curve.inner]) {
    const p0 = pts[0];
    const p3 = pts[3];
    const vx = p3.x - p0.x;
    const vy = p3.y - p0.y;
    const L = Math.hypot(vx, vy);
    expect(vx).toBeGreaterThan(0.2);
    const tx = vx / L;
    const ty = vy / L;
    const s1 = (pts[1].x - p0.x) * tx + (pts[1].y - p0.y) * ty;
    const s2 = (pts[2].x - p0.x) * tx + (pts[2].y - p0.y) * ty;
    expect(s1).toBeGreaterThanOrEqual(-1e-6);
    expect(s2).toBeGreaterThanOrEqual(s1 - 1e-6);
    expect(s2).toBeLessThanOrEqual(L + 1e-6);
  }
  // dir = -1: outer arc dips below inner arc at midpoint
  const outerMid = evalCubic(curve.outer, 0.5);
  const innerMid = evalCubic(curve.inner, 0.5);
  expect(outerMid.y).toBeLessThan(innerMid.y);
  const midThick = Math.hypot(innerMid.x - outerMid.x, innerMid.y - outerMid.y);
  expect(midThick).toBeCloseTo(BRAVURA_METRICS.engravingDefaults.slurMidpointThickness * 0.85, 3);
}

describe('Grace Notes, Acciaccatura Slurs, Cadenza & Repeats (GRC-04)', () => {
  it('emits downward acciaccatura slur for single \\acciaccatura (both up-stem and down-stem hosts)', () => {
    // Upward-stem host (e'4)
    const upRes = compile("\\clef treble \\time 4/4 \\acciaccatura { d'8 } e'4 r4 r2 |.", {
      metrics: BRAVURA_METRICS,
    });
    expect(upRes.diagnostics).toHaveLength(0);
    const upSlurs = upRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(upSlurs).toHaveLength(1);
    assertMonotoneSlurBelow(upSlurs[0]!);

    const upGraceHead = upRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
    )!;
    const upHostHead = upRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale === 1
    )!;
    const upP0Mid = {
      x: (upSlurs[0]!.outer[0].x + upSlurs[0]!.inner[0].x) / 2,
      y: (upSlurs[0]!.outer[0].y + upSlurs[0]!.inner[0].y) / 2,
    };
    const upP3Mid = {
      x: (upSlurs[0]!.outer[3].x + upSlurs[0]!.inner[3].x) / 2,
      y: (upSlurs[0]!.outer[3].y + upSlurs[0]!.inner[3].y) / 2,
    };
    expect(upP0Mid.x).toBeCloseTo((upGraceHead.bbox.minX + upGraceHead.bbox.maxX) / 2, 4);
    expect(upP0Mid.y).toBeCloseTo(upGraceHead.bbox.minY - 0.22, 4);
    expect(upP3Mid.x).toBeCloseTo((upHostHead.bbox.minX + upHostHead.bbox.maxX) / 2 - 0.10, 4);
    expect(upP3Mid.y).toBeCloseTo(upHostHead.bbox.minY - 0.25, 4);

    // Downward-stem host (c''4) stops at left side of downward stem (minX + 0.12)
    const downRes = compile("\\clef treble \\time 4/4 \\acciaccatura { b'8 } c''4 r4 r2 |.", {
      metrics: BRAVURA_METRICS,
    });
    expect(downRes.diagnostics).toHaveLength(0);
    const downSlurs = downRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(downSlurs).toHaveLength(1);
    assertMonotoneSlurBelow(downSlurs[0]!);

    const downHostHead = downRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale === 1
    )!;
    const downP3MidX = (downSlurs[0]!.outer[3].x + downSlurs[0]!.inner[3].x) / 2;
    expect(downP3MidX).toBeCloseTo(downHostHead.bbox.minX + 0.12, 4);
    // Must stay near the notehead and NOT dive below the downward stem (-3.0 sp)
    const downSlurMinY = Math.min(
      ...Array.from({ length: 65 }, (_, k) => evalCubic(downSlurs[0]!.outer, k / 64).y)
    );
    expect(downSlurMinY).toBeGreaterThan(-1.5);
  });

  it('connects beamed \\acciaccatura from its first grace head and clears low intermediate grace heads and host accidentals', () => {
    // Multi-note beamed acciaccatura dipping low on the 2nd grace note
    const beamedRes = compile(
      "\\clef treble \\time 4/4 \\acciaccatura { d''16 a'16 } c''4 r4 r2 |.",
      { metrics: BRAVURA_METRICS }
    );
    expect(beamedRes.diagnostics).toHaveLength(0);
    const slurs = beamedRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(slurs).toHaveLength(1);
    assertMonotoneSlurBelow(slurs[0]!);

    const graceHeads = beamedRes.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1)
      .sort((a, b) => a.bbox.minX - b.bbox.minX);
    expect(graceHeads).toHaveLength(2);
    const firstP0X = (slurs[0]!.outer[0].x + slurs[0]!.inner[0].x) / 2;
    expect(firstP0X).toBeCloseTo((graceHeads[0]!.bbox.minX + graceHeads[0]!.bbox.maxX) / 2, 4);

    // Every slur sample horizontally overlapping the 2nd (lower) grace head clears its bottom
    const lowHead = graceHeads[1]!;
    for (let s = 0; s <= 128; s++) {
      const pt = evalCubic(slurs[0]!.inner, s / 128);
      if (pt.x >= lowHead.bbox.minX && pt.x <= lowHead.bbox.maxX) {
        expect(pt.y).toBeLessThanOrEqual(lowHead.bbox.minY - 0.14);
      }
    }

    // Host chromatic sharp accidental clearance + GRC-02 toHostGap + GRC-03 slash invariance
    const sharpHost = compile("\\clef treble \\time 4/4 \\acciaccatura { d''8 } cis''1 |.", {
      metrics: BRAVURA_METRICS,
    });
    const sharpSlurs = sharpHost.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(sharpSlurs).toHaveLength(1);
    assertMonotoneSlurBelow(sharpSlurs[0]!);

    const hostSharp = sharpHost.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
    )!;
    for (let s = 0; s <= 128; s++) {
      const pt = evalCubic(sharpSlurs[0]!.inner, s / 128);
      if (pt.x >= hostSharp.bbox.minX - 0.04 && pt.x <= hostSharp.bbox.maxX + 0.04) {
        expect(pt.y).toBeLessThanOrEqual(hostSharp.bbox.minY - 0.14);
      }
    }
    const graceHead = sharpHost.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
    )!;
    expect(hostSharp.bbox.minX - graceHead.bbox.maxX).toBeGreaterThanOrEqual(
      GRACE_CONSTANTS.toHostGap - 1e-6
    );
    expect(
      sharpHost.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'graceSlash')
    ).toHaveLength(1);
  });

  it('attaches to the lowest notehead of a chord host and propagates highlight color/tag', () => {
    const res = compile(
      "\\clef treble \\time 4/4 \\hl primary { \\acciaccatura { g'8 } } <c'' e'' g''>4 r4 r2 |.",
      { metrics: BRAVURA_METRICS }
    );
    expect(res.diagnostics).toHaveLength(0);
    const slurs = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(slurs).toHaveLength(1);
    assertMonotoneSlurBelow(slurs[0]!);
    expect(slurs[0]!.highlightTag).toBe('primary');
    expect(slurs[0]!.color).toBe('#2563eb');

    const hostHeads = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale === 1)
      .sort((a, b) => a.y - b.y);
    const lowestHost = hostHeads[0]!;
    const p3MidY = (slurs[0]!.outer[3].y + slurs[0]!.inner[3].y) / 2;
    expect(p3MidY).toBeCloseTo(lowestHost.bbox.minY - 0.25, 4);
  });

  it('emits 0 slurs for ordinary \\grace and anchors mixed \\grace + \\acciaccatura to the final acciaccatura block', () => {
    const plain = compile(
      "\\clef treble \\time 4/4 \\grace { d'8 e'16 } f'4 \\grace { g'8 } a'4 r2 |.",
      { metrics: BRAVURA_METRICS }
    );
    expect(plain.diagnostics).toHaveLength(0);
    expect(
      plain.layout.items.filter((i) => i.kind === 'bezierPath' && i.role === 'slur')
    ).toHaveLength(0);

    const mixed = compile(
      "\\clef treble \\time 4/4 \\grace { c'8 } \\acciaccatura { d'8 e'8 } f'4 r4 r2 |.",
      { metrics: BRAVURA_METRICS }
    );
    expect(mixed.diagnostics).toHaveLength(0);
    const slurs = mixed.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(slurs).toHaveLength(1);
    const graceHeads = mixed.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1)
      .sort((a, b) => a.bbox.minX - b.bbox.minX);
    expect(graceHeads).toHaveLength(3);
    // Starts from d'8 (second grace head overall, first of final acciaccatura block)
    const p0MidX = (slurs[0]!.outer[0].x + slurs[0]!.inner[0].x) / 2;
    expect(p0MidX).toBeCloseTo((graceHeads[1]!.bbox.minX + graceHeads[1]!.bbox.maxX) / 2, 4);
  });

  it('attaches acciaccatura slurs cleanly inside wrapped multi-system scores and updates vertical envelope', () => {
    const src = [
      '\\clef treble \\time 4/4',
      "\\acciaccatura { c'8 } d'4 e'4 f'4 g'4 |",
      "\\acciaccatura { a'8 } b'4 c''4 d''4 e''4 |",
      "\\acciaccatura { f''8 } g''4 a''4 b''4 c'''4 |.",
    ].join(' ');
    const res = compile(src, { metrics: BRAVURA_METRICS, maxWidth: 28 });
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems!;
    expect(systems.length).toBeGreaterThanOrEqual(2);

    const slurs = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(slurs).toHaveLength(3);

    for (const slur of slurs) {
      assertMonotoneSlurBelow(slur);
      const minSlurY = Math.min(
        ...Array.from({ length: 65 }, (_, k) => evalCubic(slur.outer, k / 64).y)
      );
      expect(minSlurY).toBeGreaterThanOrEqual(res.layout.minY - 1e-6);

      // Belongs cleanly to a single system vertical envelope
      const ownerSys = systems.find(
        (sys) =>
          slur.outer[0].y >= sys.minY - 1e-6 &&
          slur.outer[0].y <= sys.maxY + 1e-6 &&
          slur.outer[3].y >= sys.minY - 1e-6 &&
          slur.outer[3].y <= sys.maxY + 1e-6
      );
      expect(ownerSys).toBeDefined();
      expect(minSlurY).toBeGreaterThanOrEqual(ownerSys!.minY - 1e-6);
    }

    // Low bass note acciaccatura extends tree.minY below the staff (-2.065)
    const lowRes = compile("\\clef bass \\time 4/4 \\acciaccatura { f,8 } e,1 |.", {
      metrics: BRAVURA_METRICS,
    });
    const lowSlur = lowRes.layout.items.find(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    )!;
    const minOuterY = Math.min(...lowSlur.outer.map((p) => p.y));
    expect(lowRes.layout.minY).toBeLessThanOrEqual(minOuterY + 1e-6);
  });

  it('tracks polyphony shifts (unison merge and 2nd collision) without detaching acciaccatura slurs', () => {
    const unisonRes = compile(
      "\\clef treble \\time 4/4 << { \\acciaccatura { b'8 } c''4 r4 r2 } \\\\ { c''4 r4 r2 } >> |.",
      { metrics: BRAVURA_METRICS }
    );
    expect(unisonRes.diagnostics).toHaveLength(0);
    const unisonSlurs = unisonRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(unisonSlurs).toHaveLength(1);
    assertMonotoneSlurBelow(unisonSlurs[0]!);

    const unisonGrace = unisonRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
    )!;
    const p0X = (unisonSlurs[0]!.outer[0].x + unisonSlurs[0]!.inner[0].x) / 2;
    expect(p0X).toBeCloseTo((unisonGrace.bbox.minX + unisonGrace.bbox.maxX) / 2, 4);

    // Voice crossing / shifted v1 column in 2-voice polyphony
    const crossRes = compile(
      "\\clef treble \\time 4/4 << { \\acciaccatura { d'8 } e'4 r4 r2 } \\\\ { g'4 r4 r2 } >> |.",
      { metrics: BRAVURA_METRICS }
    );
    expect(crossRes.diagnostics).toHaveLength(0);
    const crossSlurs = crossRes.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(crossSlurs).toHaveLength(1);
    assertMonotoneSlurBelow(crossSlurs[0]!);
    const crossGrace = crossRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
    )!;
    expect((crossSlurs[0]!.outer[0].x + crossSlurs[0]!.inner[0].x) / 2).toBeCloseTo(
      (crossGrace.bbox.minX + crossGrace.bbox.maxX) / 2,
      4
    );
  });

  it('adds +1 slur on Preset 8 and +2 slurs on Preset 16 while keeping GRC-03 slashes and audio timings invariant', () => {
    const preset8 =
      "\\clef treble \\cadenzaOn \\acciaccatura { fis''8 } g''4( e''8 \\tuplet 5/4 { d''16 c'' b' a' g' } fis'4 ~ fis'8[ e'8] d'2) |.";
    const p8Ir = analyze(parse(preset8));
    expect(p8Ir.diagnostics).toHaveLength(0);
    const p8Tree = layoutScore(p8Ir, { metrics: BRAVURA_METRICS });
    const p8Slurs = p8Tree.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    const p8Slashes = p8Tree.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'graceSlash'
    );
    // 1 phrase slur + 1 acciaccatura slur = 2 slurs; GRC-03 slash count remains 1
    expect(p8Slurs).toHaveLength(2);
    expect(p8Slashes).toHaveLength(1);

    const preset16 = [
      '\\clef treble \\key c \\major \\time 4/4',
      '\\tempo "Allegro" 4 = 120',
      "\\acciaccatura { g'8 } fis'4 \\grace { d'8. e'16 } c'4 \\grace { c'8 d'16 e'16 } g'2 |",
      '\\tempo "Meno mosso" 4. = 66',
      "\\grace { c'4 d'8 } e'4 \\grace { e'16[ f'16] g'16 } a'4 g'2 |",
      '\\tempo "a tempo"',
      "\\acciaccatura { b'16 c''16 } d''4 c''4 b'4 c''4 |.",
    ].join('\n');
    const p16Ir = analyze(parse(preset16));
    expect(p16Ir.diagnostics).toHaveLength(0);
    const p16Tree = layoutScore(p16Ir, { metrics: BRAVURA_METRICS });
    const p16Slurs = p16Tree.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    const p16Slashes = p16Tree.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'graceSlash'
    );
    // +2 acciaccatura slurs (0 from plain \grace blocks), 2 GRC-03 slashes
    expect(p16Slurs).toHaveLength(2);
    expect(p16Slashes).toHaveLength(2);
    p16Slurs.forEach(assertMonotoneSlurBelow);

    // Playback timeline invariance: acciaccatura and plain grace audio timings depend strictly on IR
    const accIr = analyze(parse("\\clef treble \\time 4/4 \\acciaccatura { g'8 } fis'4 c'4 d'4 e'4 |."));
    const plainIr = analyze(parse("\\clef treble \\time 4/4 \\grace { g'8 } fis'4 c'4 d'4 e'4 |."));
    const accTl = buildPlaybackTimeline(accIr);
    const plainTl = buildPlaybackTimeline(plainIr);
    const accGraceAudio = accTl.events.filter((e) => e.isGrace);
    const accHostAudio = accTl.events.find((e) => !e.isGrace)!;
    expect(accGraceAudio).toHaveLength(1);
    expect(accGraceAudio[0]!.startSec).toBeCloseTo(0, 6);
    expect(accGraceAudio[0]!.durationSec).toBeCloseTo(0.0675, 6);
    expect(accHostAudio.startSec).toBeCloseTo(0.075, 6);
    expect(accTl.events.map((e) => [e.startSec, e.durationSec])).toEqual(
      plainTl.events.map((e) => [e.startSec, e.durationSec])
    );
  });

  it('prevents compact clipping, clears steep grace drops & host accidentals, and preserves slur-accent spacing', () => {
    const compactSlope = compile("\\acciaccatura { c8 c8 } c''4", { mode: 'compact' });
    const slopeSlur = compactSlope.layout.items.find(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    )!;
    expect(slopeSlur).toBeDefined();
    for (const curve of [slopeSlur.outer, slopeSlur.inner]) {
      for (let s = 0; s <= 16; s++) {
        const u = 1 - s / 16;
        const t = s / 16;
        const x = u ** 3 * curve[0].x + 3 * u ** 2 * t * curve[1].x + 3 * u * t ** 2 * curve[2].x + t ** 3 * curve[3].x;
        expect(x).toBeLessThanOrEqual(compactSlope.layout.width + 1e-6);
      }
    }

    // Host natural & steep downward second grace note remain cleared by inner slur curve
    for (const dsl of ["\\acciaccatura { c8 c,,8 } c4", "\\acciaccatura { f''8 bes'8 } b'4"]) {
      const c = compile(dsl);
      const slur = c.layout.items.find(
        (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
      )!;
      expect(slur).toBeDefined();
      assertMonotoneSlurBelow(slur);
      const innerMinY = Math.min(...slur.inner.map((p) => p.y));
      expect(innerMinY).toBeGreaterThanOrEqual(c.layout.minY - 1e-6);
    }

    // Obstacle sampling preserves original accent clearance under phrase slurs
    const accPhrase = compile("a'4( fis'4-> a'4) fis'4 |.");
    const accent = accPhrase.layout.items.find((i) => i.role === 'articulation')!;
    expect(accent.kind === 'glyph' && accent.y).toBeCloseTo(-2.45, 3);
  });
});
