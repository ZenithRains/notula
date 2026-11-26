import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  buildPlaybackTimeline,
  compile,
  layoutScore,
  parse,
  tokenize,
} from '../src/index.js';
import { buildPreamble, buildSynchronizedPreamble } from '../src/layout/staff.js';
import type { GlyphBox } from '../src/layout/types.js';

describe('Common/Cut Time (\\time C / C|) and Pickup Measures (\\partial)', () => {
  it('tokenizes and parses \\time C |:, \\time C| |:, and \\time C|: unambiguously', () => {
    const t1 = tokenize('\\time C |:');
    expect(t1.tokens.map((t) => t.type)).toEqual(['command', 'ident', 'barline', 'eof']);
    const a1 = parse('\\time C |: c\'1 :|');
    expect(a1.diagnostics).toHaveLength(0);
    expect(a1.statements[0]).toMatchObject({ kind: 'time', numerator: 4, denominator: 4, symbol: 'common' });
    expect(a1.statements[1]).toMatchObject({ kind: 'bar', barline: '|:' });

    const a2 = parse('\\time C| |: c\'1 :|');
    expect(a2.diagnostics).toHaveLength(0);
    expect(a2.statements[0]).toMatchObject({ kind: 'time', numerator: 2, denominator: 2, symbol: 'cut' });
    expect(a2.statements[1]).toMatchObject({ kind: 'bar', barline: '|:' });

    // Without whitespace before "|:", maximal munch lexes "|:" as a single barline token, leaving C as common time
    const t3 = tokenize('\\time C|:');
    expect(t3.tokens.map((t) => t.type)).toEqual(['command', 'ident', 'barline', 'eof']);
    const a3 = parse('\\time C|: c\'1 :|');
    expect(a3.diagnostics).toHaveLength(0);
    expect(a3.statements[0]).toMatchObject({ kind: 'time', numerator: 4, denominator: 4, symbol: 'common' });
    expect(a3.statements[1]).toMatchObject({ kind: 'bar', barline: '|:' });

    // Whitespace between C and | does NOT form cut time
    const a4 = parse('\\time C | c\'1 |');
    expect(a4.statements[0]).toMatchObject({ kind: 'time', numerator: 4, denominator: 4, symbol: 'common' });
    expect(a4.statements[1]).toMatchObject({ kind: 'bar', barline: '|' });
  });

  it('lays out timeSigCommon and timeSigCutCommon centered at y=0 with true ink width', () => {
    for (const [dsl, glyphName] of [
      ['\\clef treble \\time C c\'1 |', 'timeSigCommon'],
      ['\\clef treble \\time C| c\'1 |', 'timeSigCutCommon'],
    ] as const) {
      const ir = analyze(parse(dsl));
      const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });
      const timeGlyphs = tree.items.filter(
        (it): it is GlyphBox => it.kind === 'glyph' && it.role === 'timeSig'
      );
      expect(timeGlyphs).toHaveLength(1);
      const tg = timeGlyphs[0]!;
      expect(tg.glyphName).toBe(glyphName);
      expect(tg.y).toBe(0);
      const gm = BRAVURA_METRICS.glyphs[glyphName];
      expect(tg.bbox.maxX - tg.bbox.minX).toBeCloseTo(gm.width, 5);
    }

    // Direct buildPreamble & buildSynchronizedPreamble ink-centering and width contribution
    const preCommon = buildPreamble(
      'treble',
      { fifths: 0, mode: 'major' },
      { numerator: 4, denominator: 4, measureCapacity: { num: 1, den: 1 }, symbol: 'common' },
      false,
      false,
      true,
      0,
      false,
      BRAVURA_METRICS
    );
    expect(preCommon.items).toHaveLength(1);
    const cg = preCommon.items[0]!;
    expect(cg.glyphName).toBe('timeSigCommon');
    expect(cg.y).toBe(0);
    expect(preCommon.rightEdgeX - cg.bbox.minX).toBeCloseTo(BRAVURA_METRICS.glyphs.timeSigCommon.width, 5);

    const sync = buildSynchronizedPreamble(
      [
        {
          clef: 'treble',
          key: { fifths: 0, mode: 'major' },
          time: { numerator: 2, denominator: 2, measureCapacity: { num: 1, den: 1 }, symbol: 'cut' },
          showClef: true,
          showKey: false,
          showTime: true,
        },
        {
          clef: 'bass',
          key: { fifths: 0, mode: 'major' },
          time: { numerator: 12, denominator: 8, measureCapacity: { num: 3, den: 2 }, symbol: 'numeric' },
          showClef: true,
          showKey: false,
          showTime: true,
        },
      ],
      0,
      true,
      BRAVURA_METRICS
    );
    const cutGlyph = sync.perStaffItems[0]!.find((g) => g.role === 'timeSig')!;
    const numGlyphs = sync.perStaffItems[1]!.filter((g) => g.role === 'timeSig');
    const numMinX = Math.min(...numGlyphs.map((g) => g.bbox.minX));
    const numMaxX = Math.max(...numGlyphs.map((g) => g.bbox.maxX));
    expect(cutGlyph.glyphName).toBe('timeSigCutCommon');
    expect(cutGlyph.y).toBe(0);
    expect((cutGlyph.bbox.minX + cutGlyph.bbox.maxX) / 2).toBeCloseTo((numMinX + numMaxX) / 2, 5);
    expect(sync.rightEdgeX).toBeCloseTo(numMaxX, 5);

    // Narrow numeric 1/2 vs wider timeSigCommon -> timeSigCommon width governs rightEdgeX
    const syncNarrow = buildSynchronizedPreamble(
      [
        {
          clef: 'treble',
          key: { fifths: 0, mode: 'major' },
          time: { numerator: 4, denominator: 4, measureCapacity: { num: 1, den: 1 }, symbol: 'common' },
          showClef: false,
          showKey: false,
          showTime: true,
        },
        {
          clef: 'bass',
          key: { fifths: 0, mode: 'major' },
          time: { numerator: 1, denominator: 2, measureCapacity: { num: 1, den: 2 }, symbol: 'numeric' },
          showClef: false,
          showKey: false,
          showTime: true,
        },
      ],
      0,
      false,
      BRAVURA_METRICS
    );
    const gCommon = syncNarrow.perStaffItems[0]![0]!;
    expect(gCommon.bbox.maxX).toBeCloseTo(syncNarrow.rightEdgeX, 5);
    expect(gCommon.bbox.maxX - gCommon.bbox.minX).toBeCloseTo(
      BRAVURA_METRICS.glyphs.timeSigCommon.width,
      5
    );
  });

  it('rejects invalid \\partial syntax without emitting PartialStatement AST nodes', () => {
    for (const bad of ['\\partial', '\\partial 3 c\'4', '\\partial 64 c\'4', '\\partial 4... c\'4', '\\partial . c\'4']) {
      const ast = parse(bad);
      expect(ast.diagnostics.some((d) => d.code === 'PARSE_INVALID_PARTIAL_DURATION')).toBe(true);
      expect(ast.statements.some((s) => s.kind === 'partial')).toBe(false);
    }

    const valid = parse('\\partial 8.. c\'8.. |');
    expect(valid.diagnostics).toHaveLength(0);
    expect(valid.statements[0]).toMatchObject({
      kind: 'partial',
      duration: { baseDen: 8, dots: 2 },
    });
  });

  it('enforces IR \\partial constraints, deferred validation, and capacity overrides', () => {
    // Valid deferred \partial before \time
    const ok = analyze(parse('\\clef treble \\partial 4 \\time 3/4 c\'4 | d\'2. |.'));
    expect(ok.diagnostics).toHaveLength(0);
    expect(ok.measures[0]!.isPartial).toBe(true);
    expect(ok.measures[0]!.capacityOverride).toEqual({ num: 1, den: 4 });
    expect(ok.measures[0]!.capacityReached).toBe(true);

    // Pickup followed by opening repeat barline |:
    const pickupRepeat = analyze(parse('\\clef treble \\time 4/4 \\partial 4 |: c\'4 | d\'1 :|'));
    expect(pickupRepeat.diagnostics).toHaveLength(0);
    expect(pickupRepeat.measures[0]!.isPartial).toBe(true);
    expect(pickupRepeat.measures[0]!.openingBarline).toBe('|:');

    // Incomplete pickup and overflow pickup
    const inc = analyze(parse('\\clef treble \\time 4/4 \\partial 2 c\'4 | d\'1 |'));
    expect(inc.diagnostics.some((d) => d.code === 'IR_INCOMPLETE_MEASURE')).toBe(true);
    expect(inc.measures[0]!.capacityReached).toBe(false);

    const ovf = analyze(parse('\\clef treble \\time 4/4 \\partial 4 c\'2 |'));
    expect(ovf.diagnostics.some((d) => d.code === 'IR_MEASURE_OVERFLOW')).toBe(true);

    // Not at start (after measure 0 or mid-measure)
    expect(
      analyze(parse('\\time 4/4 c\'1 | \\partial 4 d\'4 |')).diagnostics.some(
        (d) => d.code === 'IR_PARTIAL_NOT_AT_START'
      )
    ).toBe(true);
    expect(
      analyze(parse('\\time 4/4 c\'4 \\partial 4 d\'4 |')).diagnostics.some(
        (d) => d.code === 'IR_PARTIAL_NOT_AT_START'
      )
    ).toBe(true);

    // Duplicate \partial
    expect(
      analyze(parse('\\time 4/4 \\partial 4 \\partial 8 c\'8 |')).diagnostics.some(
        (d) => d.code === 'IR_DUPLICATE_PARTIAL'
      )
    ).toBe(true);

    // Cadenza conflict (both orders)
    expect(
      analyze(parse('\\cadenzaOn \\partial 4 c\'4 |')).diagnostics.some(
        (d) => d.code === 'IR_PARTIAL_IN_CADENZA'
      )
    ).toBe(true);
    expect(
      analyze(parse('\\partial 4 \\cadenzaOn c\'4 |')).diagnostics.some(
        (d) => d.code === 'IR_PARTIAL_IN_CADENZA'
      )
    ).toBe(true);

    // Invalid partial >= measureCapacity (including EOF)
    expect(
      analyze(parse('\\time 2/4 \\partial 2 c\'2 |')).diagnostics.some(
        (d) => d.code === 'IR_INVALID_PARTIAL'
      )
    ).toBe(true);
    expect(
      analyze(parse('\\time 3/4 \\partial 1 c\'2. |')).diagnostics.some(
        (d) => d.code === 'IR_INVALID_PARTIAL'
      )
    ).toBe(true);
    expect(
      analyze(parse('\\time 4/4 \\partial 1')).diagnostics.some(
        (d) => d.code === 'IR_INVALID_PARTIAL'
      )
    ).toBe(true);
  });

  it('applies Gould end-aligned pickup beaming across 4/4, 2/2, and 6/8', () => {
    // 4/4 \partial 4. d'8 e'8 f'8 | -> d'8 standalone + [e'8 f'8]
    const ir44 = analyze(parse("\\clef treble \\time 4/4 \\partial 4. d'8 e'8 f'8 | g'1 |."));
    expect(ir44.diagnostics).toHaveLength(0);
    expect(ir44.measures[0]!.beamGroups).toHaveLength(1);
    expect(ir44.measures[0]!.beamGroups[0]!.eventIds).toEqual([
      ir44.measures[0]!.events[1]!.id,
      ir44.measures[0]!.events[2]!.id,
    ]);

    // 4/4 \partial 2 d'8 e'8 f'8 g'8 | -> beats 3-4 merge into one 4-eighth group
    const irHalf = analyze(parse("\\clef treble \\time 4/4 \\partial 2 d'8 e'8 f'8 g'8 | a'1 |."));
    expect(irHalf.diagnostics).toHaveLength(0);
    expect(irHalf.measures[0]!.beamGroups).toHaveLength(1);
    expect(irHalf.measures[0]!.beamGroups[0]!.eventIds).toHaveLength(4);

    // 6/8 \partial 2 d'8 e'8 f'8 g'8 | -> d'8 (beat 1) + [e'8 f'8 g'8] (beat 2)
    const ir68 = analyze(parse("\\clef treble \\time 6/8 \\partial 2 d'8 e'8 f'8 g'8 | a'2. |."));
    expect(ir68.diagnostics).toHaveLength(0);
    expect(ir68.measures[0]!.beamGroups).toHaveLength(1);
    expect(ir68.measures[0]!.beamGroups[0]!.eventIds).toEqual([
      ir68.measures[0]!.events[1]!.id,
      ir68.measures[0]!.events[2]!.id,
      ir68.measures[0]!.events[3]!.id,
    ]);
  });

  it('supports polyphony and Grand Staff pickup synchronization and warns on staff mismatch', () => {
    const poly = analyze(
      parse("\\clef treble \\time 4/4 \\partial 4 << { c'8 d'8 } \\\\ { e8 f8 } >> c'1 |.")
    );
    expect(poly.diagnostics).toHaveLength(0);
    expect(poly.measures[0]!.isPartial).toBe(true);
    expect(poly.measures[0]!.capacityOverride).toEqual({ num: 1, den: 4 });
    expect(poly.measures[0]!.voices).toHaveLength(2);

    const mismatch1 = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 \\partial 4 c'4 | d'1 |. }
          \\staff { \\clef bass \\time 4/4 c1 | g,1 |. }
        }
      `)
    );
    expect(mismatch1.diagnostics.some((d) => d.code === 'IR_STAFF_PARTIAL_MISMATCH')).toBe(true);

    const mismatch2 = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 \\partial 4 c'4 | d'1 |. }
          \\staff { \\clef bass \\time 4/4 \\partial 2 c2 | g,1 |. }
        }
      `)
    );
    expect(mismatch2.diagnostics.some((d) => d.code === 'IR_STAFF_PARTIAL_MISMATCH')).toBe(true);

    // Preset 12 full pipeline verification (cut time + pickup + polyphony + grand staff + repeat + Roman numerals)
    const preset12 = `
      \\grandStaff {
        \\staff {
          \\clef treble \\key g \\major \\time C| \\partial 4.
          \\relative c'' {
            d8 e8 fis8 |: << { g4 b4 d2 | e4 c4 a2 } \\\\ { b,4 d4 g2 | g4 e4 fis2 } >> :| g1 |.
          }
        }
        \\staff {
          \\clef bass \\key g \\major \\time C| \\partial 4.
          r4. |: g,4_"I" g4_"I" b2_"I^6" | c4_"IV" a,4_"ii" d2_"V" :| g,1_"I" |.
        }
      }
    `;
    const compiled = compile(preset12, { metrics: BRAVURA_METRICS });
    expect(compiled.diagnostics).toHaveLength(0);
    expect(compiled.ir.measures[0]!.isPartial).toBe(true);
    expect(compiled.ir.measures[0]!.time.symbol).toBe('cut');
    expect(compiled.ir.measures[0]!.barline).toBe('|:');
    const tl = buildPlaybackTimeline(compiled.ir, { bpm: 120, expandRepeats: true });
    // Measure order: [0, 1, 2, 1, 2, 3]; pickup 0.75s + 2*2*2s + 2s = 10.75s
    expect(tl.totalDurationSec).toBeCloseTo(10.75, 5);
  });

  it('guards Codex edge cases: mid-pickup polyphony, empty polyphony, inner \\partial, stray bar + \\time / \\cadenzaOn', () => {
    // 1. \partial inside polyphonic << ... >> branches rejected cleanly
    const innerPartial = analyze(parse("<< { \\partial 4 c'4 | d'1 } \\\\ { \\partial 2 e'2 | f'1 } >>"));
    expect(innerPartial.diagnostics.some((d) => d.code === 'IR_PARTIAL_IN_POLYPHONY')).toBe(true);

    // 2. Mid-pickup entry into << { ... } \\ { ... } >> preserves prefix beatPos & partial capacity
    const midPickupPoly = analyze(parse("\\time 4/4 \\partial 4 c'8 << { d'8 e'1 } \\\\ { f'4 g'1 } >>"));
    expect(midPickupPoly.measures).toHaveLength(2);
    expect(midPickupPoly.measures[0]!.isPartial).toBe(true);
    expect(midPickupPoly.measures[0]!.capacityOverride).toEqual({ num: 1, den: 4 });
    const v1m0 = midPickupPoly.measures[0]!.voices[0]!.events;
    expect(v1m0).toHaveLength(2);
    expect(v1m0[0]!.beatStart).toEqual({ num: 0, den: 1 });
    expect(v1m0[1]!.beatStart).toEqual({ num: 1, den: 8 });
    expect(midPickupPoly.measures[1]!.events).toHaveLength(2);

    // 3. Empty << { } \\ { } >> does not wipe pending \partial
    const emptyPoly = analyze(parse("\\time 4/4 \\partial 4 << { } \\\\ { } >> c'4 d'1 |."));
    expect(emptyPoly.measures).toHaveLength(2);
    expect(emptyPoly.measures[0]!.isPartial).toBe(true);
    expect(emptyPoly.measures[0]!.capacityOverride).toEqual({ num: 1, den: 4 });

    // 4. Stray barline before \time or \cadenzaOn still enforces pickup checks
    const strayThenTime = analyze(parse("\\partial 2 | \\time 2/4 c'2"));
    expect(strayThenTime.diagnostics.some((d) => d.code === 'IR_INVALID_PARTIAL')).toBe(true);

    const strayThenCadenza = analyze(parse("\\partial 4 | \\cadenzaOn c'1 |"));
    expect(strayThenCadenza.diagnostics.some((d) => d.code === 'IR_PARTIAL_IN_CADENZA')).toBe(true);

    // 5. Empty << { } \\ { } >> does not prematurely resolve pendingPartial before \time
    const emptyBeforeTime = analyze(
      parse("\\time 2/4 \\partial 2 << { } \\\\ { } >> \\time 4/4 c'2 | d'1 |.")
    );
    expect(emptyBeforeTime.diagnostics).toHaveLength(0);
    expect(emptyBeforeTime.measures[0]!.isPartial).toBe(true);
    expect(emptyBeforeTime.measures[0]!.capacityOverride).toEqual({ num: 1, den: 2 });

    // 6. Manual beaming inside polyphony preserves [d'8 e'8] when prefix note enters mid-measure
    const midManual = analyze(parse("\\time 4/4 c'8 << { d'8[ e'8] f'8 g'2 } \\\\ { a'1 } >> |."));
    expect(midManual.measures[0]!.voices[0]!.beamGroups).toHaveLength(1);
    expect(midManual.measures[0]!.voices[0]!.beamGroups[0]!.manual).toBe(true);
    expect(midManual.measures[0]!.voices[0]!.beamGroups[0]!.eventIds).toHaveLength(2);

    // 7. Polyphonic branch changing time signature invalidates \partial without resurrecting capacityOverride
    const invalidInherited = analyze(parse("\\partial 2 << { \\time 2/4 c'2 } \\\\ { d'2 } >>"));
    expect(invalidInherited.diagnostics.some((d) => d.code === 'IR_INVALID_PARTIAL')).toBe(true);
    expect(invalidInherited.measures[0]!.isPartial).toBeUndefined();
    expect(invalidInherited.measures[0]!.capacityOverride).toBeUndefined();

    // 8. v2 branch rejecting \partial clears isPartial and capacityOverride on merged measure
    const v2RejectTime = analyze(parse("\\partial 2 << { d'2 } \\\\ { \\time 2/4 c'2 } >>"));
    expect(v2RejectTime.diagnostics.some((d) => d.code === 'IR_INVALID_PARTIAL')).toBe(true);
    expect(v2RejectTime.measures[0]!.isPartial).toBeUndefined();
    expect(v2RejectTime.measures[0]!.capacityOverride).toBeUndefined();

    // 9. Prefix + branch \cadenzaOn rejection clears isPartial and capacityOverride
    const prefixCadenzaReject = analyze(parse("\\partial 4 c'8 << { \\cadenzaOn d'8 } \\\\ { e'8 } >>"));
    expect(prefixCadenzaReject.diagnostics.some((d) => d.code === 'IR_PARTIAL_IN_CADENZA')).toBe(true);
    expect(prefixCadenzaReject.measures[0]!.isPartial).toBeUndefined();
    expect(prefixCadenzaReject.measures[0]!.capacityOverride).toBeUndefined();

    // 10. Prefix + branch \cadenzaOn preserves single cadenza beam group across branch notes
    const prefixCadenzaBeam = analyze(
      parse("\\time 4/4 c'4 << { \\cadenzaOn d'8 e'8 f'8 g'8 } \\\\ { a'2. } >>")
    );
    expect(prefixCadenzaBeam.measures[0]!.voices[0]!.beamGroups).toHaveLength(1);
    expect(prefixCadenzaBeam.measures[0]!.voices[0]!.beamGroups[0]!.eventIds).toHaveLength(4);
  });
});
