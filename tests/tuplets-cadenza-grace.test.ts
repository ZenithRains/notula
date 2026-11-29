import { describe, expect, it } from 'vitest';
import { rational } from '../src/core/rational.js';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import { getItemBBox } from '../src/layout/annotations.js';
import { computeSMin, resolveScoreDMin } from '../src/layout/spacing.js';
import type { BBox, GlyphBox, LineShape } from '../src/layout/types.js';

function tupletGeometry(source: string) {
  const ir = analyze(parse(source));
  expect(ir.diagnostics).toHaveLength(0);
  expect(ir.tuplets).toHaveLength(1);
  const { items } = layoutScore(ir, { metrics: BRAVURA_METRICS });
  const brackets = items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'tupletBracket');
  const digits = items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tupletDigit');
  expect(brackets).toHaveLength(4);
  expect(digits.length).toBeGreaterThan(0);
  return { items, brackets, digits, memberIds: ir.tuplets[0]!.eventIds };
}

function expectTupletClears(obstacle: BBox, marks: readonly (GlyphBox | LineShape)[], dir: 1 | -1) {
  const roles = new Set<string>();
  for (const mark of marks) {
    const box = getItemBBox(mark);
    const halfWidth = mark.kind === 'line' ? mark.thickness / 2 : 0;
    if (box.maxX + halfWidth < obstacle.minX || box.minX - halfWidth > obstacle.maxX) continue;
    const gap = dir === 1 ? box.minY - obstacle.maxY : obstacle.minY - box.maxY;
    expect(Number(gap.toFixed(3))).toBeGreaterThanOrEqual(0.25);
    roles.add(mark.role);
  }
  return roles;
}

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

  describe('reference-less \\relative { ... } first-note absolute resolution (REL-01)', () => {
    const collectPitches = (src: string) => {
      const ir = analyze(parse(src));
      const pitches = ir.measures.flatMap((m) =>
        m.events.flatMap((e) => {
          if (e.kind !== 'notes') return [];
          const gracePitches = (e.gracePrefix ?? []).map((g) =>
            g.notes.map((n) => `${n.letter}${n.alter === 1 ? '#' : n.alter === -1 ? 'b' : ''}${n.octave}`).join('/')
          );
          const main = e.notes
            .map((n) => `${n.letter}${n.alter === 1 ? '#' : n.alter === -1 ? 'b' : ''}${n.octave}`)
            .join('/');
          return [...gracePitches, main];
        })
      );
      return { ir, pitches };
    };

    it('resolves unmarked first note as absolute C3 and continues relatively', () => {
      const { ir, pitches } = collectPitches('\\time 3/4 \\relative { c4 d e } |.');
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['c3', 'd3', 'e3']);
    });

    it('resolves octave-marked first note as absolute and continues relatively', () => {
      const { ir, pitches } = collectPitches("\\time 3/4 \\relative { g''4 a b } |.");
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['g5', 'a5', 'b5']);
    });

    it('ignores leading clef and rests before initializing from the first pitched event', () => {
      const { ir, pitches } = collectPitches("\\time 3/4 \\relative { \\clef treble r4 g'4 a } |.");
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['g4', 'a4']);
    });

    it('resolves chord first tone as absolute, inner tones relatively, and anchors next event to first tone', () => {
      const { ir, pitches } = collectPitches("\\time 2/4 \\relative { <c' e g>4 c } |.");
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['c4/e4/g4', 'c4']);
    });

    it('initializes from a leading grace note so the host resolves relative to it', () => {
      const { ir, pitches } = collectPitches("\\time 4/4 \\relative { \\grace { g'16 } c1 } |.");
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['g4', 'c5']);
    });

    it('initializes polyphony voices independently without mutating parent uninitialized stack', () => {
      const ir = analyze(parse("\\time 4/4 \\relative { << { g''1 } \\\\ { b1 } >> c1 } |."));
      expect(ir.diagnostics).toHaveLength(0);
      expect(ir.measures).toHaveLength(2);
      const m0v1 = ir.measures[0]!.voices![0]!.events.filter((e) => e.kind === 'notes');
      const m0v2 = ir.measures[0]!.voices![1]!.events.filter((e) => e.kind === 'notes');
      const m1 = ir.measures[1]!.events.filter((e) => e.kind === 'notes');
      if (m0v1[0]?.kind !== 'notes' || m0v2[0]?.kind !== 'notes' || m1[0]?.kind !== 'notes') {
        throw new Error('Expected notes');
      }
      expect(`${m0v1[0].notes[0]!.letter}${m0v1[0].notes[0]!.octave}`).toBe('g5');
      expect(`${m0v2[0].notes[0]!.letter}${m0v2[0].notes[0]!.octave}`).toBe('b3');
      expect(`${m1[0].notes[0]!.letter}${m1[0].notes[0]!.octave}`).toBe('c3');
    });

    it('preserves outer anchor across nested reference-less \\relative blocks', () => {
      const { ir, pitches } = collectPitches("\\time 4/4 \\relative c' { g4 \\relative { d''4 e } f4 } |.");
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['g3', 'd5', 'e5', 'f3']);
    });

    it('keeps explicit reference pitch behavior unchanged', () => {
      const { ir, pitches } = collectPitches("\\time 2/4 \\relative c' { c4 g'4 } |.");
      expect(ir.diagnostics).toHaveLength(0);
      expect(pitches).toEqual(['c4', 'g4']);
    });

    it('clamps extreme first-note octave, warns once, and anchors subsequent notes to the clamped pitch', () => {
      const { ir, pitches } = collectPitches("\\time 2/4 \\relative { c,,,,,,4 d'4 } |.");
      expect(ir.diagnostics.filter((d) => d.code === 'IR_EXTREME_PITCH_CLAMPED')).toHaveLength(1);
      expect(pitches).toEqual(['c-2', 'd-1']);
    });

    it('matches llms.txt Template 1 absolute pitches with legacy \\relative c\'\' melody', () => {
      const abs = collectPitches(
        '\\clef treble \\key g \\major \\time 3/4 \\tempo "Andante" 4=96 g\'4\\p a\'8[( b\' c\'\' d\'\']) | fis\'4~ fis\'8[ g\' a\' b\'] | g\'2.\\fermata |.'
      );
      const rel = collectPitches(
        '\\clef treble \\key g \\major \\time 3/4 \\tempo "Andante" 4=96 \\relative c\'\' { g4\\p a8[( b c d]) | fis,4~ fis8[ g a b] | g2.\\fermata |. }'
      );
      expect(abs.ir.diagnostics).toHaveLength(0);
      expect(rel.ir.diagnostics).toHaveLength(0);
      expect(abs.pitches).toEqual(rel.pitches);
      expect(abs.pitches).toEqual(['g4', 'a4', 'b4', 'c5', 'd5', 'f#4', 'f#4', 'g4', 'a4', 'b4', 'g4']);
    });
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

  it('places the downward bracket and ratio below the neighboring sharp and natural', () => {
    const { items, brackets, digits, memberIds } = tupletGeometry(
      String.raw`<< { cis4 c4 d4 } \\ { \tuplet 2/3 { a'4 bis'4 } } >>`
    );
    const neighbors = items.filter((i): i is GlyphBox =>
      i.kind === 'glyph' && i.role === 'accidental' && !memberIds.includes(i.sourceId!)
    );
    expect(neighbors.map(i => i.glyphName)).toEqual(['accidentalSharp', 'accidentalNatural']);
    expect(digits.map(i => i.glyphName)).toEqual(['tuplet2', 'tupletColon', 'tuplet3']);
    const marks = [...brackets, ...digits];
    expect(expectTupletClears(neighbors[0]!.bbox, marks, -1)).toContain('tupletBracket');
    expect(expectTupletClears(neighbors[1]!.bbox, marks, -1)).toContain('tupletDigit');
  });

  it.each([
    String.raw`\tuplet 2/3 { \grace { b''8 } g''32 f'4 }`,
    String.raw`\tuplet 3/2 { c'4 \grace { e''8 } d'4 e'4 }`,
  ])('clears the grace prefix in %s', source => {
    const { items, brackets, digits } = tupletGeometry(source);
    const flag = items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'flag' && i.scale < 1);
    expect(flag).toBeDefined();
    const graceInk = items.filter(i => 'sourceId' in i && i.sourceId === flag!.sourceId);
    expect(graceInk.map(i => i.role)).toEqual(expect.arrayContaining(['notehead', 'stem', 'flag']));
    const marks = [...brackets, ...digits];
    for (const item of graceInk) expectTupletClears(getItemBBox(item), marks, 1);
    expect(expectTupletClears(flag!.bbox, marks, 1)).toContain('tupletBracket');
  });

  it('clears both the neighboring voice tie and the member tie', () => {
    const { items, brackets, digits } = tupletGeometry(
      String.raw`<< { d4~ d4 bes'''4 } \\ { \tuplet 3/2 { <cis'' d'' eis'' f''>4 a'4~ a'4 } } >>`
    );
    const ties = items.filter(i => i.kind === 'bezierPath' && i.role === 'tie').map(getItemBBox);
    expect(ties).toHaveLength(2);
    const marks = [...brackets, ...digits];
    expect(expectTupletClears(ties[0]!, marks, -1)).toEqual(new Set(['tupletBracket', 'tupletDigit']));
    expect(expectTupletClears(ties[1]!, marks, -1)).toContain('tupletBracket');
  });

  it.each([
    String.raw`\tuplet 3/2 { r4 r4 r4 }`,
    String.raw`\tuplet 2/3 { r4 r4 }`,
  ])('keeps both hooks and the numeral outside the staff in %s', source => {
    const { items, brackets, digits } = tupletGeometry(source);
    const staffLines = items.filter(i => i.kind === 'line' && i.role === 'staffLine');
    expect(staffLines).toHaveLength(5);
    const staffTop = Math.max(...staffLines.map(i => getItemBBox(i).maxY));
    const hooks = brackets.filter(i => i.x1 === i.x2);
    expect(hooks).toHaveLength(2);
    for (const hook of hooks) expect(Number(getItemBBox(hook).minY.toFixed(3))).toBeGreaterThanOrEqual(2.35);
    for (const digit of digits) expect(digit.bbox.minY).toBeGreaterThan(staffTop);
  });

  it('clears stems, noteheads, and hook tips on unbeamed tuplets across contours and two-voice directions (0.001 sp)', () => {
    const assertUnbeamedTupletsClean = (source: string, expectedTupletCount: number, expectedDir: 1 | -1) => {
      const ir = analyze(parse(source));
      expect(ir.diagnostics).toHaveLength(0);
      const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });

      const digits = tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tupletDigit'
      );
      const brackets = tree.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'tupletBracket'
      );
      const heads = tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
      );
      const stems = tree.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'stem'
      );
      const ledgers = tree.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine'
      );
      const rests = tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
      );

      expect(digits).toHaveLength(expectedTupletCount);
      expect(brackets).toHaveLength(expectedTupletCount * 4);

      const obstacles = [
        ...heads.map((h) => h.bbox),
        ...rests.map((r) => r.bbox),
        ...stems.map((s) => ({
          minX: Math.min(s.x1, s.x2) - s.thickness / 2,
          maxX: Math.max(s.x1, s.x2) + s.thickness / 2,
          minY: Math.min(s.y1, s.y2) - s.thickness / 2,
          maxY: Math.max(s.y1, s.y2) + s.thickness / 2,
        })),
        ...ledgers.map((l) => ({
          minX: Math.min(l.x1, l.x2) - l.thickness / 2,
          maxX: Math.max(l.x1, l.x2) + l.thickness / 2,
          minY: Math.min(l.y1, l.y2) - l.thickness / 2,
          maxY: Math.max(l.y1, l.y2) + l.thickness / 2,
        })),
      ];

      for (let t = 0; t < expectedTupletCount; t++) {
        const digit = digits[t]!;
        const groupLines = brackets.slice(t * 4, (t + 1) * 4);
        const leftHook = groupLines[0]!;
        const rightHook = groupLines[3]!;
        expect(Math.abs(leftHook.x1 - leftHook.x2)).toBeLessThan(0.001);
        expect(Math.abs(rightHook.x1 - rightHook.x2)).toBeLessThan(0.001);

        // 1. Numeral bbox clears every horizontally overlapping head/stem/ledger/rest (> 0.25 sp),
        //    including near stems inside the numeral cutout window without floating absurdly far (< 4.5 sp).
        const overlappingMid = obstacles.filter(
          (o) => o.maxX >= digit.bbox.minX - 0.3 && o.minX <= digit.bbox.maxX + 0.3
        );
        expect(overlappingMid.length).toBeGreaterThan(0);
        if (expectedDir === 1) {
          const maxMemberY = Math.max(...overlappingMid.map((o) => o.maxY));
          expect(Number((digit.bbox.minY - maxMemberY).toFixed(3))).toBeGreaterThan(0.25);
          expect(Number((digit.bbox.minY - maxMemberY).toFixed(3))).toBeLessThan(4.5);
        } else {
          const minMemberY = Math.min(...overlappingMid.map((o) => o.minY));
          expect(Number((minMemberY - digit.bbox.maxY).toFixed(3))).toBeGreaterThan(0.25);
          expect(Number((minMemberY - digit.bbox.maxY).toFixed(3))).toBeLessThan(4.5);
        }

        // 2. Both left and right hook tips clear stems & heads at bracket ends (>= 0.35 sp)
        for (const hook of [leftHook, rightHook]) {
          const nearHook = obstacles.filter(
            (o) =>
              o.maxX >= hook.x1 - hook.thickness / 2 - 0.3 &&
              o.minX <= hook.x1 + hook.thickness / 2 + 0.3
          );
          expect(nearHook.length).toBeGreaterThan(0);
          if (expectedDir === 1) {
            const hookTipY = Math.min(hook.y1, hook.y2) - hook.thickness / 2;
            const relevant = nearHook.filter((o) => o.minY < Math.max(hook.y1, hook.y2));
            const maxEndY = Math.max(...relevant.map((o) => o.maxY));
            expect(Number((hookTipY - maxEndY).toFixed(3))).toBeGreaterThanOrEqual(0.35);
          } else {
            const hookTipY = Math.max(hook.y1, hook.y2) + hook.thickness / 2;
            const relevant = nearHook.filter((o) => o.maxY > Math.min(hook.y1, hook.y2));
            const minEndY = Math.min(...relevant.map((o) => o.minY));
            expect(Number((minEndY - hookTipY).toFixed(3))).toBeGreaterThanOrEqual(0.35);
          }
        }
      }
    };

    // Exact GPT repro: Labyrinth of Shadows m. 10 (ascending + descending two-voice triplets)
    assertUnbeamedTupletsClean(
      "\\clef treble \\key d \\minor \\time 4/4 << { \\tuplet 3/2 { <f'' a''>4\\ff <a'' c'''>4 <c''' f'''>4 } \\tuplet 3/2 { <bes'' e'''>4 <a'' d'''>4 <g'' cis'''>4 } | } \\\\ { c''8[ f'' e'' d''] cis''8[ d'' e'' g''] | } >>",
      2,
      1
    );

    // Downward two-voice quarter-note triplets (hooks on first stem left side)
    assertUnbeamedTupletsClean(
      "\\clef treble \\key d \\minor \\time 4/4 << { a''8[ g'' f'' e''] d''8[ e'' f'' a''] | } \\\\ { \\tuplet 3/2 { <f' a'>4 <d' g'>4 <c' e'>4 } \\tuplet 3/2 { <b d'>4 <c' e'>4 <d' g'>4 } | } >>",
      2,
      -1
    );

    // Arch-contour triplets (middle note spikes well above/below outer notes, testing numeral & hook clearance)
    assertUnbeamedTupletsClean("\\clef treble \\time 4/4 \\tuplet 3/2 { c'4 c'''4 c'4 } r2", 1, 1);
    assertUnbeamedTupletsClean("\\clef treble \\time 4/4 \\tuplet 3/2 { f''4 b'4 f''4 } r2", 1, -1);

    // Mixed rest + chord/note unbeamed triplets (all-downward and upward mixed-stem)
    assertUnbeamedTupletsClean("\\clef treble \\time 4/4 \\tuplet 3/2 { r4 <c'' e''>4 d''4 } \\tuplet 3/2 { c''4 r4 e''4 } |", 2, -1);
    assertUnbeamedTupletsClean("\\clef treble \\time 4/4 \\tuplet 3/2 { r4 <f' a'>4 g'4 } \\tuplet 3/2 { e'4 r4 <c'' e''>4 } |", 2, 1);

    // Standard beamed triplet preserves exactBeamMatch (no bracket emitted)
    const beamed = layoutScore(analyze(parse("\\clef treble \\time 4/4 \\tuplet 3/2 { c''8 d'' e'' } r4 r2")), {
      metrics: BRAVURA_METRICS,
    });
    expect(beamed.items.some((i) => i.kind === 'line' && i.role === 'tupletBracket')).toBe(false);
    const beamPoly = beamed.items.find((i) => i.kind === 'polygon' && i.role === 'beam');
    const beamedDigit = beamed.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tupletDigit');
    expect(beamPoly && beamedDigit).toBeTruthy();
  });
});
