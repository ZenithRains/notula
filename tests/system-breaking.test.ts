import { describe, expect, it } from 'vitest';
import {
  compile,
  type BezierCurveShape,
  type BraceShape,
  type GlyphBox,
  type LineShape,
} from '../src/index.js';
import { CROSS_SYSTEM_CONSTANTS, TIE_SLUR_CONSTANTS } from '../src/layout/ties-slurs.js';

function curveYMid(c: BezierCurveShape): number {
  return (c.outer[1].y + c.outer[2].y) / 2;
}

function curveAnchorY(c: BezierCurveShape): number {
  return (c.outer[0].y + c.outer[3].y) / 2;
}

function isCurveUp(c: BezierCurveShape): boolean {
  return curveYMid(c) > curveAnchorY(c);
}

describe('Phase 3: Responsive Single-Page System Breaking & Cross-System Curves', () => {
  const eightBarDsl = `
    \\clef treble \\key g \\major \\time 3/4
    \\relative c'' {
      d4 g,8( a b c) | d4 g,4 g4 | e'8( d c b a g) | fis4( a4 d4~ |
      d8 b g a b c) | b4( g4 c4) | a8( fis d e fis d) | g2. |.
    }
  `;

  it('splits an 8-bar melody into balanced systems under maxWidth and justifies non-final systems', () => {
    const res72 = compile(eightBarDsl, { maxWidth: 72 });
    expect(res72.diagnostics).toHaveLength(0);
    const systems72 = res72.layout.systems ?? [];
    expect(systems72.length).toBeGreaterThanOrEqual(2);
    expect(systems72[0]!.measureIndices.length).toBeGreaterThanOrEqual(3);
    expect(systems72[0]!.measureIndices.length).toBeLessThanOrEqual(5);
    expect(Math.abs(systems72[0]!.width - 72)).toBeLessThan(0.15);

    const res = compile(eightBarDsl, { maxWidth: 52 });
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems.length).toBeGreaterThanOrEqual(2);
    expect(Math.abs(systems[0]!.width - 52)).toBeLessThan(0.15);

    // Vertical spacing invariant: consecutive systems have clean non-overlapping gap
    for (let i = 1; i < systems.length; i += 1) {
      expect(systems[i]!.maxY).toBeLessThan(systems[i - 1]!.minY - 3.0);
    }
  });

  it('keeps short trailing last system ragged right instead of over-stretching', () => {
    const res = compile(
      '\\clef treble \\time 4/4 c\'4 d\' e\' f\' | g\' a\' b\' c\'\' | c\'\' b\' a\' g\' | f\' e\' d\' c\' | c\'1 |.',
      { maxWidth: 46 },
    );
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems.length).toBeGreaterThanOrEqual(2);
    const lastSys = systems[systems.length - 1]!;
    if (lastSys.measureIndices.length === 1) {
      expect(lastSys.width).toBeLessThan(46 * 0.65);
    }
  });

  it('adds courtesy clef and key signature on continuation systems and omits redundant time signature', () => {
    const res = compile(eightBarDsl, { maxWidth: 52 });
    const systems = res.layout.systems ?? [];
    expect(systems.length).toBeGreaterThanOrEqual(2);

    const sys1Bounds = systems[1]!;
    const sys1Clefs = res.layout.items.filter(
      (i): i is GlyphBox =>
        i.kind === 'glyph' &&
        i.role === 'clef' &&
        i.y <= sys1Bounds.maxY &&
        i.y >= sys1Bounds.minY,
    );
    const sys1Keys = res.layout.items.filter(
      (i): i is GlyphBox =>
        i.kind === 'glyph' &&
        i.role === 'keyAccidental' &&
        i.y <= sys1Bounds.maxY &&
        i.y >= sys1Bounds.minY,
    );
    const sys1Times = res.layout.items.filter(
      (i): i is GlyphBox =>
        i.kind === 'glyph' &&
        i.role === 'timeSig' &&
        i.y <= sys1Bounds.maxY &&
        i.y >= sys1Bounds.minY,
    );

    expect(sys1Clefs.length).toBeGreaterThanOrEqual(1);
    expect(sys1Keys.length).toBeGreaterThanOrEqual(1);
    expect(sys1Times).toHaveLength(0);
  });

  it('supports explicit \\break without maxWidth and splits cross-system ties and slurs', () => {
    const res = compile(
      '\\clef treble \\time 4/4 c\'2 d\'4( e\'4~ | \\break e\'4 d\'4 c\'2) |.',
      {},
    );
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems).toHaveLength(2);
    expect(systems[0]!.measureIndices).toEqual([0]);
    expect(systems[1]!.measureIndices).toEqual([1]);

    const ties = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie',
    );
    const slurs = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur',
    );
    expect(ties).toHaveLength(2);
    expect(slurs).toHaveLength(2);
  });

  it('emits a curly brace on every system when wrapping a Grand Staff', () => {
    const res = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\time 4/4 c''1 | d''1 | \\break e''1 | f''1 |. }
        \\staff { \\clef bass \\time 4/4 c1 | g,1 | \\break a,1 | f,1 |. }
      }`,
      {},
    );
    expect(res.diagnostics).toHaveLength(0);
    expect(res.layout.systems).toHaveLength(2);

    const braces = res.layout.items.filter((i): i is BraceShape => i.kind === 'brace');
    expect(braces).toHaveLength(2);
    expect(braces[0]!.bbox.minY).toBeGreaterThan(braces[1]!.bbox.maxY);
  });

  it('enforces Preset 11 incoming continuation clearance >= 0.45 sp and span >= 1.15 sp on Grand Staff', () => {
    const preset11 = `\\grandStaff {
      \\staff {
        \\clef treble \\key g \\major \\time 3/4
        \\relative c'' {
          d4 g,8( a b c) | d4 g,4 g4 | e'8( d c b a g) | fis4( a4 d4~ |
          d8 b g a b c) | b4( g4 c4) | a8( fis d e fis d) | g2. |.
        }
      }
      \\staff {
        \\clef bass \\key g \\major \\time 3/4
        g2 b4 | b4 d'4 b4 | c'2. | d'4 c'4 b4 |
        g2 e4 | d2 c4 | d2 d4 | g,2. |.
      }
    }`;

    const res = compile(preset11, { maxWidth: 72 });
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems.length).toBeGreaterThanOrEqual(2);

    const sys1 = systems[1]!;
    const sys1TopY = sys1.staffCenterYs[0]!;
    const preambleGlyphsSys1 = res.layout.items.filter(
      (i): i is GlyphBox =>
        i.kind === 'glyph' &&
        (i.role === 'clef' || i.role === 'keyAccidental' || i.role === 'timeSig') &&
        Math.abs(i.y - sys1TopY) <= 5.0
    );
    const preambleRightInkX = Math.max(...preambleGlyphsSys1.map((g) => g.bbox.maxX));

    const sys1Heads = res.layout.items
      .filter(
        (i): i is GlyphBox =>
          i.kind === 'glyph' && i.role === 'notehead' && Math.abs(i.y - sys1TopY) <= 5.0
      )
      .sort((a, b) => a.x - b.x);
    const firstHeadSys1 = sys1Heads[0]!;

    const sys1Ties = res.layout.items.filter(
      (i): i is BezierCurveShape =>
        i.kind === 'bezierPath' &&
        i.role === 'tie' &&
        i.outer[0].y <= sys1.maxY &&
        i.outer[0].y >= sys1TopY - 5.0
    );
    expect(sys1Ties.length).toBeGreaterThanOrEqual(1);
    const incomingTie = sys1Ties.sort((a, b) => a.outer[0].x - b.outer[0].x)[0]!;
    const tieSpan = incomingTie.outer[3].x - incomingTie.outer[0].x;
    expect(incomingTie.outer[0].x - preambleRightInkX).toBeGreaterThanOrEqual(
      CROSS_SYSTEM_CONSTANTS.incomingEdgePad - 1e-6
    );
    expect(tieSpan).toBeGreaterThanOrEqual(CROSS_SYSTEM_CONSTANTS.minIncomingTieSpan - 1e-6);
    expect(incomingTie.outer[3].x).toBeLessThanOrEqual(
      firstHeadSys1.bbox.minX - TIE_SLUR_CONSTANTS.tieHorizontalGap + 1e-6
    );
  });

  it('splits 2-note, 3-note, and partial chord ties with unified ceil(k/2) polarity across systems', () => {
    const twoNote = compile("\\clef treble \\time 4/4 <c' e'>1~ | \\break <c' e'>1 |.", {});
    const twoTies = twoNote.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(twoTies).toHaveLength(4);
    const twoSys0 = twoTies.filter((t) => t.outer[0].y > -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    const twoSys1 = twoTies.filter((t) => t.outer[0].y < -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    expect(isCurveUp(twoSys0[0]!)).toBe(false);
    expect(isCurveUp(twoSys0[1]!)).toBe(true);
    expect(isCurveUp(twoSys1[0]!)).toBe(false);
    expect(isCurveUp(twoSys1[1]!)).toBe(true);

    const threeNote = compile("\\clef treble \\time 4/4 <c' e' g'>1~ | \\break <c' e' g'>1 |.", {});
    const threeTies = threeNote.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(threeTies).toHaveLength(6);
    const threeSys0 = threeTies.filter((t) => t.outer[0].y > -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    const threeSys1 = threeTies.filter((t) => t.outer[0].y < -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    expect(threeSys0.map(isCurveUp)).toEqual([false, true, true]);
    expect(threeSys1.map(isCurveUp)).toEqual([false, true, true]);

    const partial = compile("\\clef treble \\time 4/4 <c' e' g'>1~ | \\break <c' e' a'>1 |.", {});
    const partialTies = partial.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(partialTies).toHaveLength(4);
    const partSys0 = partialTies.filter((t) => t.outer[0].y > -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    const partSys1 = partialTies.filter((t) => t.outer[0].y < -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    expect(partSys0.map(isCurveUp)).toEqual([false, true]);
    expect(partSys1.map(isCurveUp)).toEqual([false, true]);
  });

  it('clears :| and |: repeat barline dots for cross-system outgoing and incoming curves', () => {
    const res = compile(
      "\\clef treble \\time 4/4 c'2 d'4( e'4~ :| \\break |: e'4 d'4 c'2) |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems).toHaveLength(2);
    const sys0 = systems[0]!;
    const sys1 = systems[1]!;

    const dotsSys0 = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y >= sys0.minY
    );
    const dotsSys1 = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot' && i.y <= sys1.maxY
    );
    expect(dotsSys0.length).toBe(2);
    expect(dotsSys1.length).toBe(2);

    const closingDotLeftX = Math.min(...dotsSys0.map((d) => d.bbox.minX));
    const openingDotRightX = Math.max(...dotsSys1.map((d) => d.bbox.maxX));

    const sys0Curves = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.outer[0].y >= sys0.minY
    );
    const sys1Curves = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.outer[0].y <= sys1.maxY
    );
    expect(sys0Curves).toHaveLength(2);
    expect(sys1Curves).toHaveLength(2);

    for (const c of sys0Curves) {
      expect(c.outer[3].x).toBeLessThanOrEqual(
        closingDotLeftX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad + 1e-6
      );
    }
    for (const c of sys1Curves) {
      expect(c.outer[0].x).toBeGreaterThanOrEqual(
        openingDotRightX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad - 1e-6
      );
    }
    const incomingTie = sys1Curves.find((c) => c.role === 'tie')!;
    expect(incomingTie.outer[3].x - incomingTie.outer[0].x).toBeGreaterThanOrEqual(
      CROSS_SYSTEM_CONSTANTS.minIncomingTieSpan - 1e-6
    );
  });

  it('renders 3-system slur with outgoing, bridge, and incoming segments inside system bounds', () => {
    const res = compile(
      "\\clef treble \\time 4/4 c'4( d'4 e'4 f'4 | \\break g'4 a'4 b'4 c''4 | \\break c''4 b'4 a'4 g'4) |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems).toHaveLength(3);

    const slurs = res.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(slurs).toHaveLength(3);

    // Bridge slur resides vertically in system 1 and starts after system 1's preamble
    const sys1 = systems[1]!;
    const bridgeSlur = slurs.find(
      (s) => s.outer[0].y <= sys1.maxY && s.outer[0].y >= sys1.minY
    )!;
    expect(bridgeSlur).toBeDefined();
    const sys1PreambleMaxX = Math.max(
      ...res.layout.items
        .filter(
          (i): i is GlyphBox =>
            i.kind === 'glyph' &&
            i.role === 'clef' &&
            i.y <= sys1.maxY &&
            i.y >= sys1.minY
        )
        .map((g) => g.bbox.maxX)
    );
    const sys1ClosingBarX = Math.min(
      ...res.layout.items
        .filter(
          (i): i is LineShape =>
            i.kind === 'line' &&
            i.role === 'barline' &&
            i.y1 <= sys1.maxY &&
            i.y2 >= sys1.minY
        )
        .map((l) => l.x1 - l.thickness / 2)
    );
    expect(bridgeSlur.outer[0].x).toBeGreaterThanOrEqual(
      sys1PreambleMaxX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad - 1e-6
    );
    expect(bridgeSlur.outer[3].x).toBeLessThanOrEqual(
      sys1ClosingBarX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad + 1e-6
    );
  });

  it('preserves voice stemRole polarity across system breaks in 2-voice staves and Grand Staff', () => {
    const poly = compile(
      "\\clef treble \\time 4/4 << { g'2. e'4(~ | \\break e'4 d'2.) } \\\\ { c'2. c'4~ | \\break c'4 b2. } >> |.",
      {}
    );
    expect(poly.diagnostics).toHaveLength(0);
    const ties = poly.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    const slurs = poly.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(ties).toHaveLength(4);
    expect(slurs).toHaveLength(2);
    for (const s of slurs) {
      expect(isCurveUp(s)).toBe(true);
    }
    const sys0Ties = ties.filter((t) => t.outer[0].y > -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    const sys1Ties = ties.filter((t) => t.outer[0].y < -5).sort((a, b) => a.outer[0].y - b.outer[0].y);
    expect(isCurveUp(sys0Ties[0]!)).toBe(false);
    expect(isCurveUp(sys0Ties[1]!)).toBe(true);
    expect(isCurveUp(sys1Ties[0]!)).toBe(false);
    expect(isCurveUp(sys1Ties[1]!)).toBe(true);

    const grand = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\time 4/4 c''1 | \\break d''1 |. }
        \\staff { \\clef bass \\time 4/4 c1~ | \\break c2( g,2) |. }
      }`,
      {}
    );
    expect(grand.diagnostics).toHaveLength(0);
    const grandTies = grand.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(grandTies).toHaveLength(2);
  });

  it('sanitizes NaN/Infinity system options and marks overflowed when constrained', () => {
    const nanOpts = compile(eightBarDsl, {
      maxWidth: Number.NaN,
      targetWidth: Number.POSITIVE_INFINITY,
      systemGap: Number.NaN,
    });
    expect(nanOpts.diagnostics).toHaveLength(0);
    expect(Number.isFinite(nanOpts.layout.width)).toBe(true);
    expect(Number.isFinite(nanOpts.layout.minY)).toBe(true);
    expect(Number.isFinite(nanOpts.layout.maxY)).toBe(true);
    expect(nanOpts.svg).not.toContain('NaN');

    const clampedGap = compile("\\clef treble \\time 4/4 c'1 | \\break d'1 |.", {
      systemGap: -10,
    });
    const sys = clampedGap.layout.systems ?? [];
    expect(sys).toHaveLength(2);
    expect(sys[0]!.minY - sys[1]!.maxY).toBeGreaterThanOrEqual(3.5 - 1e-6);

    const tight = compile(
      "\\clef treble \\time 4/4 c'8 d'8 e'8 f'8 g'8 a'8 b'8 c''8~ | c''1 |.",
      { maxWidth: 8 }
    );
    expect(tight.layout.overflowed).toBe(true);
  });

  it('preserves full-span slur direction across breaks and keeps outgoing tie clear of compact repeat dots', () => {
    const slurBreak = compile(
      "\\clef treble \\time 2/4 e'4( f'4 | \\break b'4 a'4 | \\break e'4 f'4) |.",
      {}
    );
    expect(slurBreak.diagnostics).toHaveLength(0);
    const slurWhole = compile(
      "\\clef treble \\time 2/4 e'4( f'4 | b'4 a'4 | e'4 f'4) |.",
      {}
    );
    const wholeDir = isCurveUp(
      slurWhole.layout.items.find((i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur')!
    );
    expect(wholeDir).toBe(true);
    const splitSlurs = slurBreak.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    );
    expect(splitSlurs).toHaveLength(3);
    for (const s of splitSlurs) {
      expect(isCurveUp(s)).toBe(wholeDir);
    }

    const compactRepeat = compile(
      "\\clef treble \\time 6/4 c'1.~ :| \\break c'1. |.",
      { mode: 'compact' }
    );
    const sys0RepeatDots = compactRepeat.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'repeatDot' && i.y > -3
    );
    expect(sys0RepeatDots.length).toBeGreaterThanOrEqual(2);
    const sys0MinDotX = Math.min(...sys0RepeatDots.map((d) => d.bbox.minX));
    const outTie = compactRepeat.layout.items
      .filter((i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie')
      .sort((a, b) => b.outer[0].y - a.outer[0].y)[0]!;
    expect(outTie.outer[3].x).toBeLessThanOrEqual(
      sys0MinDotX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad + 1e-6
    );

    const compactTrailingSpacer = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\time 1/4 \\cadenzaOn c''16..~ :| \\break c''4 |. }
        \\staff { \\clef bass \\time 1/4 \\cadenzaOn s16 s16 :| s4 |. }
      }`,
      { mode: 'compact' }
    );
    const tsDots = compactTrailingSpacer.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'repeatDot' && i.y > -3
    );
    const tsTies = compactTrailingSpacer.layout.items.filter(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
    );
    expect(tsTies).toHaveLength(2);
    const tsOutgoingTie = tsTies.find((t) => t.outer[0].y > -3)!;
    expect(tsOutgoingTie).toBeDefined();
    const tsMinDotX = Math.min(...tsDots.map((d) => d.bbox.minX));
    expect(tsOutgoingTie.outer[3].x).toBeLessThanOrEqual(
      tsMinDotX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad + 1e-6
    );
  });
});
