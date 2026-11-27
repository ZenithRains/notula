import { describe, expect, it } from 'vitest';
import { rational } from '../src/core/rational.js';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import { computeSMin, resolveScoreDMin } from '../src/layout/spacing.js';
import type { GlyphBox, LineShape } from '../src/layout/types.js';

describe('Tuplets, Cadenza, Grace Notes, Repeat Barlines, Relative, and !/? (spec/08)', () => {
  it('computes exact tuplet Rational sums and omits bracket iff exact beam match (TUP-01, TUP-02)', () => {
    const ir1 = analyze(parse("\\clef treble \\time 4/4 \\tuplet 3/2 { c'8 d' e' } r4 r2"));
    expect(ir1.diagnostics).toHaveLength(0);
    const tEvents = ir1.measures[0]!.events.slice(0, 3);
    const sum = tEvents.reduce((acc, e) => acc + e.duration.num / e.duration.den, 0);
    expect(sum).toBeCloseTo(0.25, 12);
    expect(ir1.tuplets[0]!.eventIds).toEqual(ir1.measures[0]!.beamGroups[0]!.eventIds);

    const tree1 = layoutScore(ir1, { metrics: BRAVURA_METRICS });
    expect(tree1.items.some((i) => i.kind === 'glyph' && i.role === 'tupletDigit')).toBe(true);
    expect(tree1.items.some((i) => i.kind === 'line' && i.role === 'tupletBracket')).toBe(false);

    // Mixed quarter + eighth in 3/2 -> draws bracket!
    const ir2 = analyze(parse("\\clef treble \\time 4/4 \\tuplet 3/2 { c'4 d'8 } r4 r2"));
    expect(ir2.diagnostics).toHaveLength(0);
    const tree2 = layoutScore(ir2, { metrics: BRAVURA_METRICS });
    expect(tree2.items.some((i) => i.kind === 'line' && i.role === 'tupletBracket')).toBe(true);

    // 5:4 quintuplet exact 1/4 duration
    const ir5 = analyze(parse("\\clef treble \\time 4/4 \\tuplet 5/4 { c'16 d' e' f' g' } r4 r2"));
    expect(ir5.diagnostics).toHaveLength(0);
    expect(ir5.measures[0]!.capacityReached).toBe(true);
  });

  it('supports \\cadenzaOn free meter without overflow warnings (CAD-01)', () => {
    const ir = analyze(
      parse("\\clef treble \\cadenzaOn c'8 d' e' f' g' a' b' c'' d''4 e''2 |. \\cadenzaOff")
    );
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.measures).toHaveLength(1);
    expect(ir.measures[0]!.barline).toBe('|.');
  });

  it('suppresses implicit 4/4 and isolates tuplet beaming in Preset 8 cadenza (CAD-01, TUP-01)', () => {
    const src =
      "\\clef treble \\cadenzaOn \\acciaccatura { fis''8 } g''4( e''8 \\tuplet 5/4 { d''16 c'' b' a' g' } fis'4 ~ fis'8[ e'8] d'2) |.";
    const ir = analyze(parse(src));
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.measures[0]!.showTime).toBe(false);

    // Quintuplet forms its own unified 5-note beam group without absorbing e''8
    expect(ir.tuplets).toHaveLength(1);
    const tupIds = ir.tuplets[0]!.eventIds;
    expect(tupIds).toHaveLength(5);
    expect(ir.measures[0]!.beamGroups.some((bg) => bg.eventIds.join(',') === tupIds.join(','))).toBe(true);

    const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });
    expect(tree.items.some((i) => i.kind === 'glyph' && i.role === 'timeSig')).toBe(false);
    expect(tree.items.some((i) => i.kind === 'line' && i.role === 'tupletBracket')).toBe(false);
  });

  it('handles grace notes barState, d_min exclusion, accidental clearance, and acciaccatura slash (GRC-01..03)', () => {
    const ir = analyze(parse("\\clef treble \\time 4/4 cis'1 \\grace { cis'32 } cis'2 r2"));
    expect(ir.diagnostics).toHaveLength(0);
    expect(resolveScoreDMin(ir.minEventDuration)).toEqual(rational(1, 8));
    expect(computeSMin(resolveScoreDMin(ir.minEventDuration))).toBeCloseTo(2.6, 5);

    const m1 = ir.measures[1]!;
    const host = m1.events[0]!;
    if (host.kind !== 'notes') throw new Error('Expected host note');
    expect(host.gracePrefix?.[0]!.notes[0]!.displayedAccidental).toBe(1);
    expect(host.notes[0]!.displayedAccidental).toBeNull();

    // Acciaccatura emits graceSlash and clears host accidental
    const treeAcc = layoutScore(
      analyze(parse("\\clef treble \\time 4/4 \\acciaccatura { d''8 } cis''1")),
      { metrics: BRAVURA_METRICS }
    );
    const slashes = treeAcc.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'graceSlash'
    );
    expect(slashes).toHaveLength(1);

    const accs = treeAcc.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
    );
    const graceHeads = treeAcc.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
    );
    expect(accs).toHaveLength(1);
    expect(graceHeads).toHaveLength(1);
    expect(graceHeads[0]!.bbox.maxX).toBeLessThanOrEqual(accs[0]!.bbox.minX - 0.44);
  });

  it('lays out repeat barlines |:, :|, :|: with exact SMuFL widths and preserves leading |: (REP-01)', () => {
    const ir = analyze(parse("\\clef treble \\time 4/4 |: c'1 :|: d'1 :|"));
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.measures).toHaveLength(2);
    expect(ir.measures[0]!.openingBarline).toBe('|:');
    expect(ir.measures[0]!.barline).toBe(':|:');
    expect(ir.measures[1]!.barline).toBe(':|');

    const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });
    const dots = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot');
    // |: (2 dots) + :|: (4 dots) + :| (2 dots) = 8 dots
    expect(dots).toHaveLength(8);
  });

  it('expands \\relative octaves across chords, rests, tuplets, and repeat barlines (REL-01) and forces !/? (ACC-05)', () => {
    const ir = analyze(
      parse("\\time 3/4 \\relative c' { |: <c e g>4 r4 \\tuplet 3/2 { b8 c d } :|: g4 fis!4 fis?4 :| }")
    );
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.measures).toHaveLength(2);

    const m0 = ir.measures[0]!;
    const chord = m0.events[0]!;
    if (chord.kind !== 'notes') throw new Error('Expected chord');
    expect(chord.notes.map((n) => `${n.letter}${n.octave}`)).toEqual(['c4', 'e4', 'g4']);

    const tupNotes = m0.events.slice(2, 5).map((e) => {
      if (e.kind !== 'notes') throw new Error('Expected note');
      return `${e.notes[0]!.letter}${e.notes[0]!.octave}`;
    });
    expect(tupNotes).toEqual(['b3', 'c4', 'd4']);

    const m1 = ir.measures[1]!;
    const g4 = m1.events[0]!;
    const fis1 = m1.events[1]!;
    const fis2 = m1.events[2]!;
    if (g4.kind !== 'notes' || fis1.kind !== 'notes' || fis2.kind !== 'notes') {
      throw new Error('Expected notes');
    }
    expect(`${g4.notes[0]!.letter}${g4.notes[0]!.octave}`).toBe('g4');
    expect(fis1.notes[0]!.displayedAccidental).toBe(1);
    expect(fis2.notes[0]!.displayedAccidental).toBe(1);
    expect(fis2.notes[0]!.cautionary).toBe(true);
  });

  it('renders singleton tuplet fragments across explicit \\break and auto-wrapped systems without overlapping hooks', () => {
    for (const opts of [
      {},
      { maxWidth: 16 },
    ] as const) {
      const src =
        Object.keys(opts).length === 0
          ? '\\time 3/16 \\tuplet 2/3 { c8 | \\break d8 } |.'
          : '\\time 3/16 \\tuplet 2/3 { c8 | d8 } |.';
      const ir = analyze(parse(src));
      expect(ir.diagnostics).toHaveLength(0);
      const tree = layoutScore(ir, { metrics: BRAVURA_METRICS, ...opts });
      const systems = tree.systems!;
      expect(systems).toHaveLength(2);

      for (const sys of systems) {
        const digits = tree.items.filter(
          (i): i is GlyphBox =>
            i.kind === 'glyph' &&
            i.role === 'tupletDigit' &&
            i.bbox.minY >= sys.minY &&
            i.bbox.maxY <= sys.maxY
        );
        const brackets = tree.items.filter(
          (i): i is LineShape =>
            i.kind === 'line' &&
            i.role === 'tupletBracket' &&
            i.y1 >= sys.minY &&
            i.y1 <= sys.maxY
        );
        // 2:3 numeral uses 3 glyphs ('2', ':', '3') and bracket has 4 line segments (left hook, left arm, right arm, right hook)
        expect(digits).toHaveLength(3);
        expect(brackets).toHaveLength(4);

        const leftHookX = Math.min(...brackets.map((b) => Math.min(b.x1, b.x2)));
        const rightHookX = Math.max(...brackets.map((b) => Math.max(b.x1, b.x2)));
        const digitsMinX = Math.min(...digits.map((d) => d.bbox.minX));
        const digitsMaxX = Math.max(...digits.map((d) => d.bbox.maxX));
        expect(leftHookX).toBeLessThan(digitsMinX - 0.1);
        expect(rightHookX).toBeGreaterThan(digitsMaxX + 0.1);

        for (const item of [...digits.flatMap((d) => [d.x, d.y]), ...brackets.flatMap((b) => [b.x1, b.y1, b.x2, b.y2])]) {
          expect(Number.isFinite(item)).toBe(true);
        }
      }
    }
  });
});
