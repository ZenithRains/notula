import { describe, expect, it } from 'vitest';
import {
  compile,
  type BezierCurveShape,
  type BraceShape,
  type GlyphBox,
} from '../src/index.js';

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
});
