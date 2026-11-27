import { describe, expect, it } from 'vitest';
import { analyze, BRAVURA_METRICS, buildPlaybackTimeline, layoutScore, parse } from '../src/index.js';
import { CLEF_SPECS, KEY_FLAT_STEPS, KEY_SHARP_STEPS } from '../src/layout/staff.js';
import type { GlyphBox } from '../src/layout/types.js';

describe('DSL Lexer, Parser, and Music IR (DSL-01..03, IR-01..05)', () => {
  it('handles pending-boundary c\'1 | without double closing or empty measures', () => {
    const ast = parse('\\clef treble \\time 4/4 c\'1 | d\'1 |.');
    const ir = analyze(ast);
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.measures).toHaveLength(2);
    expect(ir.measures[0]!.barline).toBe('|');
    expect(ir.measures[0]!.events).toHaveLength(1);
    expect(ir.measures[1]!.barline).toBe('|.');
    expect(ir.measures[1]!.events).toHaveLength(1);
  });

  it('tracks sticky duration and bar-scoped octave-specific accidentals', () => {
    const ast = parse('\\clef treble \\key g \\major \\time 4/4 fis\'4 f\' fis\'\' f\'\' | f\'4 r8. r16 r2 |');
    const ir = analyze(ast);
    expect(ir.diagnostics).toHaveLength(0);
    expect(ir.measures).toHaveLength(2);

    const m0 = ir.measures[0]!;
    const n0 = m0.events[0]!;
    const n1 = m0.events[1]!;
    const n2 = m0.events[2]!;
    const n3 = m0.events[3]!;
    if (n0.kind !== 'notes' || n1.kind !== 'notes' || n2.kind !== 'notes' || n3.kind !== 'notes') {
      throw new Error('Expected note events');
    }
    // In G major: f is sharp. fis' needs no accidental; f' needs natural; fis'' needs no accidental; f'' needs natural.
    expect(n0.notes[0]!.displayedAccidental).toBeNull();
    expect(n1.notes[0]!.displayedAccidental).toBe(0);
    expect(n2.notes[0]!.displayedAccidental).toBeNull();
    expect(n3.notes[0]!.displayedAccidental).toBe(0);

    // In measure 2, barState cleared, so f' again needs natural
    const m1n0 = ir.measures[1]!.events[0]!;
    if (m1n0.kind !== 'notes') throw new Error('Expected note event');
    expect(m1n0.notes[0]!.displayedAccidental).toBe(0);
  });

  it('diagnoses chord duplicates and conflicting same-diatonic alterations', () => {
    const ast = parse('<c\' c\' cis\'>4 r2.');
    const ir = analyze(ast);
    const codes = ir.diagnostics.map((d) => d.code);
    expect(codes).toContain('IR_DUPLICATE_CHORD_NOTE');
    expect(codes).toContain('IR_CONFLICTING_CHORD_ALTER');
    const first = ir.measures[0]!.events[0]!;
    expect(first.kind === 'notes' && first.notes.length).toBe(1);
  });

  it('rejects longest-match invalid integers like c\'164 cleanly without crashing', () => {
    const ast = parse("c'164 c'3 c',");
    expect(ast.diagnostics.some((d) => d.code === 'PARSE_INVALID_DURATION')).toBe(true);
    expect(ast.diagnostics.some((d) => d.code === 'LEX_MIXED_OCTAVE_MARKS')).toBe(true);
  });

  it('places all 56 key signature slots across treble, bass, alto, and tenor clefs (STAFF-03)', () => {
    for (const clef of ['treble', 'bass', 'alto', 'tenor'] as const) {
      // 7 sharps (\key cis \major)
      const sharpTree = layoutScore(analyze(parse(`\\clef ${clef} \\key cis \\major c'1`)), {
        metrics: BRAVURA_METRICS,
      });
      const sharpAccs = sharpTree.items.filter(
        (it): it is GlyphBox => it.kind === 'glyph' && it.role === 'keyAccidental'
      );
      expect(sharpAccs).toHaveLength(7);
      expect(sharpAccs.map((g) => Math.round(g.y * 2))).toEqual([...KEY_SHARP_STEPS[clef]]);

      // 7 flats (\key ces \major)
      const flatTree = layoutScore(analyze(parse(`\\clef ${clef} \\key ces \\major c'1`)), {
        metrics: BRAVURA_METRICS,
      });
      const flatAccs = flatTree.items.filter(
        (it): it is GlyphBox => it.kind === 'glyph' && it.role === 'keyAccidental'
      );
      expect(flatAccs).toHaveLength(7);
      expect(flatAccs.map((g) => Math.round(g.y * 2))).toEqual([...KEY_FLAT_STEPS[clef]]);
    }
  });

  it('parses \\time C and \\time C| into common/cut TimeSignatureIR and validates \\partial', () => {
    const irC = analyze(parse('\\clef treble \\time C c\'1 |'));
    expect(irC.diagnostics).toHaveLength(0);
    expect(irC.measures[0]!.time.numerator).toBe(4);
    expect(irC.measures[0]!.time.denominator).toBe(4);
    expect(irC.measures[0]!.time.symbol).toBe('common');

    const irCut = analyze(parse('\\clef treble \\time C| c\'1 |'));
    expect(irCut.diagnostics).toHaveLength(0);
    expect(irCut.measures[0]!.time.numerator).toBe(2);
    expect(irCut.measures[0]!.time.denominator).toBe(2);
    expect(irCut.measures[0]!.time.symbol).toBe('cut');

    const irPartial = analyze(parse('\\clef treble \\partial 4 \\time 3/4 c\'4 | d\'2. |.'));
    expect(irPartial.diagnostics).toHaveLength(0);
    expect(irPartial.measures[0]!.isPartial).toBe(true);
    expect(irPartial.measures[0]!.capacityOverride).toEqual({ num: 1, den: 4 });
    expect(irPartial.measures[1]!.isPartial).toBeUndefined();
  });

  it('analyzes per-pitch partial chord ties, highlights, cross-bar exemptions, and grace warnings (TIE-05)', () => {
    // 1. Lowest pitch tied in chord
    const lowIr = analyze(parse("\\clef treble <c'~ e' g'>2 <c' f' a'>2 |."));
    expect(lowIr.diagnostics).toHaveLength(0);
    expect(lowIr.ties).toHaveLength(1);
    const c4Diatonic = 4 * 7 + 0;
    const e4Diatonic = 4 * 7 + 2;
    const f4SharpDiatonic = 4 * 7 + 3;
    expect(lowIr.ties[0]!.diatonicPitch).toBe(c4Diatonic);

    // 2. Inner pitch tied in chord
    const midIr = analyze(parse("\\clef treble <c' e'~ g'>2 <d' e' a'>2 |."));
    expect(midIr.diagnostics).toHaveLength(0);
    expect(midIr.ties).toHaveLength(1);
    expect(midIr.ties[0]!.diatonicPitch).toBe(e4Diatonic);

    // 3. Per-pitch highlight + tie in either postfix order (~@tag and @tag~)
    for (const dsl of [
      "\\clef treble <c'~@lead e' g'>2 <c'@lead f' a'>2 |.",
      "\\clef treble <c'@lead~ e' g'>2 <c'@lead f' a'>2 |.",
    ]) {
      const hlIr = analyze(parse(dsl));
      expect(hlIr.diagnostics).toHaveLength(0);
      expect(hlIr.ties).toHaveLength(1);
      expect(hlIr.ties[0]!.diatonicPitch).toBe(c4Diatonic);
      const ev0 = hlIr.measures[0]!.events[0]!;
      const ev1 = hlIr.measures[0]!.events[1]!;
      if (ev0.kind !== 'notes' || ev1.kind !== 'notes') throw new Error('Expected chord events');
      expect(ev0.notes.map((n) => n.highlight)).toEqual(['lead', undefined, undefined]);
      expect(ev1.notes.map((n) => n.highlight)).toEqual(['lead', undefined, undefined]);
    }

    // 4. Partial match emits IR_UNMATCHED_TIE while preserving matched c' tie
    const partialIr = analyze(parse("\\clef treble <c'~ e'~ g'>2 <c' f' a'>2 |."));
    expect(partialIr.ties).toHaveLength(1);
    expect(partialIr.ties[0]!.diatonicPitch).toBe(c4Diatonic);
    expect(partialIr.diagnostics.some((d) => d.code === 'IR_UNMATCHED_TIE')).toBe(true);

    // 5. Cross-barline partial chord tie suppresses accidental only on the tied pitch
    const crossBarIr = analyze(
      parse("\\clef treble \\time 4/4 r2 <fis'~ ais' c''>2 | <fis' ais' d''>2 r2 |.")
    );
    expect(crossBarIr.diagnostics).toHaveLength(0);
    expect(crossBarIr.ties).toHaveLength(1);
    expect(crossBarIr.ties[0]!.diatonicPitch).toBe(f4SharpDiatonic);
    const bar1Chord = crossBarIr.measures[1]!.events[0]!;
    if (bar1Chord.kind !== 'notes') throw new Error('Expected chord event');
    expect(bar1Chord.notes[0]!.displayedAccidental).toBeNull();
    expect(bar1Chord.notes[1]!.displayedAccidental).toBe(1);

    // 6. Per-pitch tie on grace chord warns IR_UNSUPPORTED_GRACE_MARK
    const graceIr = analyze(parse("\\grace { <c'~ e'>8 } d'4 |."));
    expect(graceIr.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);
  });

  it('parses and analyzes scale degrees (DEG-01) while preserving fingering/label compatibility and audio invariance', () => {
    const ast = parse(
      '\\clef treble \\time 4/4 c\'4^\\deg "3" d\'4^\\deg "#4" e\'4_\\deg "b6" f\'4_\\deg "n7" | <c\' e\' g\'>2\\deg " 5 " g\'2^3^"^1" |.'
    );
    expect(ast.diagnostics).toHaveLength(0);

    const ir = analyze(ast);
    expect(ir.diagnostics).toHaveLength(0);
    const m0evs = ir.measures[0]!.events;
    expect(m0evs[0]!.kind === 'notes' && m0evs[0]!.annotations?.scaleDegrees).toEqual([
      { degree: 3, placement: 'above' },
    ]);
    expect(m0evs[1]!.kind === 'notes' && m0evs[1]!.annotations?.scaleDegrees).toEqual([
      { degree: 4, accidental: '#', placement: 'above' },
    ]);
    expect(m0evs[2]!.kind === 'notes' && m0evs[2]!.annotations?.scaleDegrees).toEqual([
      { degree: 6, accidental: 'b', placement: 'below' },
    ]);
    expect(m0evs[3]!.kind === 'notes' && m0evs[3]!.annotations?.scaleDegrees).toEqual([
      { degree: 7, accidental: 'n', placement: 'below' },
    ]);

    const m1evs = ir.measures[1]!.events;
    expect(m1evs[0]!.kind === 'notes' && m1evs[0]!.annotations?.scaleDegrees).toEqual([
      { degree: 5, placement: 'above' },
    ]);
    expect(m1evs[1]!.kind === 'notes' && m1evs[1]!.annotations).toEqual({
      above: ['^1'],
      below: [],
      fingerings: [{ digit: 3, placement: 'above' }],
    });

    // Zero audio/MIDI effect
    const plainIr = analyze(
      parse('\\clef treble \\time 4/4 c\'4 d\'4 e\'4 f\'4 | <c\' e\' g\'>2 g\'2 |.')
    );
    expect(buildPlaybackTimeline(ir).events).toEqual(buildPlaybackTimeline(plainIr).events);

    // Invalid scale degree arguments and invalid host errors
    for (const bad of ['c\'4^\\deg "8"', 'c\'4\\deg "0"', 'c\'4\\deg "x3"', 'c\'4\\deg 3', 'c\'4\\deg']) {
      const badAst = parse(bad);
      expect(badAst.diagnostics.some((d) => d.code === 'PARSE_INVALID_DEGREE')).toBe(true);
    }
    expect(parse('r4\\deg "3"').diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);
    expect(parse('s4_\\deg "3"').diagnostics.some((d) => d.code === 'PARSE_SPACER_POSTFIX')).toBe(true);
    expect(parse('\\deg "3" c\'4').diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

    // Disallowed cleanly in grace blocks
    const graceDegIr = analyze(parse('\\grace { c\'8\\deg "3" } d\'4 |.'));
    expect(graceDegIr.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);

    // Inherited Object.prototype names never bypass command diagnostics
    const protoAst = parse("\\constructor c'4");
    expect(protoAst.diagnostics.some((d) => d.code === 'PARSE_UNKNOWN_COMMAND')).toBe(true);
    expect(protoAst.statements.every((s) => typeof s.kind === 'string')).toBe(true);

    // Distinct tie diagnostics for pitch mismatch vs trailing tie
    expect(analyze(parse("c'4~ d'4")).diagnostics[0]?.message).toContain('mismatch');
    expect(analyze(parse("c'4 d'4~")).diagnostics[0]?.message).toContain('no target');
  });

  it('parses octave clefs (CLEF-04) and maps key signatures via baseClef', () => {
    for (const clef of ['treble_8', 'treble^8', 'bass_8', 'bass^8'] as const) {
      const ast = parse(`\\clef ${clef} c'1`);
      expect(ast.diagnostics).toHaveLength(0);
      expect(ast.statements[0]).toMatchObject({ kind: 'clef', clef });

      const base = CLEF_SPECS[clef].baseClef;
      const sharpTree = layoutScore(analyze(parse(`\\clef ${clef} \\key cis \\major c'1`)), {
        metrics: BRAVURA_METRICS,
      });
      const sharpAccs = sharpTree.items.filter(
        (it): it is GlyphBox => it.kind === 'glyph' && it.role === 'keyAccidental',
      );
      expect(sharpAccs.map((g) => Math.round(g.y * 2))).toEqual([...KEY_SHARP_STEPS[base]]);

      const flatTree = layoutScore(analyze(parse(`\\clef ${clef} \\key ces \\major c'1`)), {
        metrics: BRAVURA_METRICS,
      });
      const flatAccs = flatTree.items.filter(
        (it): it is GlyphBox => it.kind === 'glyph' && it.role === 'keyAccidental',
      );
      expect(flatAccs.map((g) => Math.round(g.y * 2))).toEqual([...KEY_FLAT_STEPS[base]]);
    }

    expect(parse('\\clef alto_8 c\'4').diagnostics.some((d) => d.code === 'PARSE_UNKNOWN_CLEF')).toBe(true);
    expect(parse('\\clef treble_15 c\'4').diagnostics.some((d) => d.code === 'PARSE_UNKNOWN_CLEF')).toBe(true);
    expect(parse('\\clef treble_ c\'4').diagnostics.some((d) => d.code === 'PARSE_UNKNOWN_CLEF')).toBe(true);
  });
});
