import { describe, expect, it } from 'vitest';
import {
  BRAVURA_METRICS,
  compile,
  emitSvg,
  emitSvgHast,
  renderToString,
  type GlyphBox,
  type HastElementNode,
  type LineShape,
  type TextBox,
} from '../src/index.js';
import { ARTICULATION_CONSTANTS, HAIRPIN_CONSTANTS } from '../src/layout/articulations.js';
import {
  buildKeySignatureGlyphSequence,
  KEY_FLAT_STEPS,
  KEY_SHARP_STEPS,
  PREAMBLE_CONSTANTS,
} from '../src/layout/staff.js';
import { CROSS_SYSTEM_CONSTANTS } from '../src/layout/ties-slurs.js';

const CAP_R = BRAVURA_METRICS.engravingDefaults.hairpinThickness / 2;

function pairHairpinArms(lines: readonly LineShape[]): Array<{ top: LineShape; bot: LineShape }> {
  const sorted = [...lines].sort((a, b) => a.x1 - b.x1 || b.y1 - a.y1);
  const pairs: Array<{ top: LineShape; bot: LineShape }> = [];
  for (let i = 0; i < sorted.length; i += 2) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    const top = a.y1 + a.y2 >= b.y1 + b.y2 ? a : b;
    const bot = top === a ? b : a;
    pairs.push({ top, bot });
  }
  return pairs;
}

describe('Cycle 5 Part 1: Key Signature Transitions & Cancellation Naturals (STAFF-07)', () => {
  it('builds exact glyph sequences & gaps across all transition table rows and clefs', () => {
    const cMaj = { fifths: 0, mode: 'major' as const };
    const gMaj = { fifths: 1, mode: 'major' as const };
    const dMaj = { fifths: 2, mode: 'major' as const };
    const eMaj = { fifths: 4, mode: 'major' as const };
    const bbMaj = { fifths: -2, mode: 'major' as const };
    const ebMaj = { fifths: -3, mode: 'major' as const };
    const abMaj = { fifths: -4, mode: 'major' as const };

    // 1. No previousKey or unchanged fifths
    expect(buildKeySignatureGlyphSequence('treble', cMaj, undefined, BRAVURA_METRICS)).toEqual([]);
    expect(buildKeySignatureGlyphSequence('treble', dMaj, dMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalSharp', staffStep: KEY_SHARP_STEPS.treble[0]!, gapBefore: 0 },
      {
        glyphName: 'accidentalSharp',
        staffStep: KEY_SHARP_STEPS.treble[1]!,
        gapBefore: PREAMBLE_CONSTANTS.keyAccidentalGap,
      },
    ]);
    expect(buildKeySignatureGlyphSequence('treble', dMaj, undefined, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalSharp', staffStep: KEY_SHARP_STEPS.treble[0]!, gapBefore: 0 },
      {
        glyphName: 'accidentalSharp',
        staffStep: KEY_SHARP_STEPS.treble[1]!,
        gapBefore: PREAMBLE_CONSTANTS.keyAccidentalGap,
      },
    ]);

    // 2. 0 -> nonzero
    expect(buildKeySignatureGlyphSequence('bass', bbMaj, cMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalFlat', staffStep: KEY_FLAT_STEPS.bass[0]!, gapBefore: 0 },
      {
        glyphName: 'accidentalFlat',
        staffStep: KEY_FLAT_STEPS.bass[1]!,
        gapBefore: PREAMBLE_CONSTANTS.keyAccidentalGap,
      },
    ]);

    // 3. Nonzero -> 0 (cancellation naturals using NEW clef table)
    for (const clef of ['treble', 'bass', 'alto', 'tenor'] as const) {
      expect(buildKeySignatureGlyphSequence(clef, cMaj, dMaj, BRAVURA_METRICS)).toEqual([
        { glyphName: 'accidentalNatural', staffStep: KEY_SHARP_STEPS[clef][0]!, gapBefore: 0 },
        {
          glyphName: 'accidentalNatural',
          staffStep: KEY_SHARP_STEPS[clef][1]!,
          gapBefore: PREAMBLE_CONSTANTS.keyAccidentalGap,
        },
      ]);
      expect(buildKeySignatureGlyphSequence(clef, cMaj, ebMaj, BRAVURA_METRICS)).toEqual([
        { glyphName: 'accidentalNatural', staffStep: KEY_FLAT_STEPS[clef][0]!, gapBefore: 0 },
        {
          glyphName: 'accidentalNatural',
          staffStep: KEY_FLAT_STEPS[clef][1]!,
          gapBefore: PREAMBLE_CONSTANTS.keyAccidentalGap,
        },
        {
          glyphName: 'accidentalNatural',
          staffStep: KEY_FLAT_STEPS[clef][2]!,
          gapBefore: PREAMBLE_CONSTANTS.keyAccidentalGap,
        },
      ]);
    }

    // 4. Cross-family (+2 -> -3 and -2 -> +1): naturals, 0.35 sp gap, new accidentals
    expect(buildKeySignatureGlyphSequence('treble', ebMaj, dMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalNatural', staffStep: 4, gapBefore: 0 },
      { glyphName: 'accidentalNatural', staffStep: 1, gapBefore: 0.25 },
      { glyphName: 'accidentalFlat', staffStep: 0, gapBefore: 0.35 },
      { glyphName: 'accidentalFlat', staffStep: 3, gapBefore: 0.25 },
      { glyphName: 'accidentalFlat', staffStep: -1, gapBefore: 0.25 },
    ]);
    expect(buildKeySignatureGlyphSequence('alto', gMaj, bbMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalNatural', staffStep: KEY_FLAT_STEPS.alto[0]!, gapBefore: 0 },
      { glyphName: 'accidentalNatural', staffStep: KEY_FLAT_STEPS.alto[1]!, gapBefore: 0.25 },
      { glyphName: 'accidentalSharp', staffStep: KEY_SHARP_STEPS.alto[0]!, gapBefore: 0.35 },
    ]);

    // 5. Same-sign reduction (+4 -> +1 and -4 -> -2): retained accidentals, 0.35 sp gap, naturals
    expect(buildKeySignatureGlyphSequence('treble', gMaj, eMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalSharp', staffStep: 4, gapBefore: 0 },
      { glyphName: 'accidentalNatural', staffStep: 1, gapBefore: 0.35 },
      { glyphName: 'accidentalNatural', staffStep: 5, gapBefore: 0.25 },
      { glyphName: 'accidentalNatural', staffStep: 2, gapBefore: 0.25 },
    ]);
    expect(buildKeySignatureGlyphSequence('bass', bbMaj, abMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalFlat', staffStep: KEY_FLAT_STEPS.bass[0]!, gapBefore: 0 },
      { glyphName: 'accidentalFlat', staffStep: KEY_FLAT_STEPS.bass[1]!, gapBefore: 0.25 },
      { glyphName: 'accidentalNatural', staffStep: KEY_FLAT_STEPS.bass[2]!, gapBefore: 0.35 },
      { glyphName: 'accidentalNatural', staffStep: KEY_FLAT_STEPS.bass[3]!, gapBefore: 0.25 },
    ]);

    // 6. Same-sign expansion (+1 -> +3): new accidentals only
    expect(buildKeySignatureGlyphSequence('tenor', { fifths: 3, mode: 'major' }, gMaj, BRAVURA_METRICS)).toEqual([
      { glyphName: 'accidentalSharp', staffStep: KEY_SHARP_STEPS.tenor[0]!, gapBefore: 0 },
      { glyphName: 'accidentalSharp', staffStep: KEY_SHARP_STEPS.tenor[1]!, gapBefore: 0.25 },
      { glyphName: 'accidentalSharp', staffStep: KEY_SHARP_STEPS.tenor[2]!, gapBefore: 0.25 },
    ]);
  });

  it('renders exact 0.25/0.35 sp gaps, simultaneous clef+key cancellations, mid-measure deferral, and polyphony transitions', () => {
    // Cross-family D -> Bb with simultaneous clef change to bass: naturals must use bass clef sharp steps (2, -1)
    const cross = compile(
      "\\clef treble \\key d \\major \\time 4/4 d'1 | \\clef bass \\key bes \\major bes,1 |.",
      {}
    );
    expect(cross.diagnostics).toHaveLength(0);
    const keyGlyphs = cross.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental')
      .sort((a, b) => a.x - b.x);
    expect(keyGlyphs).toHaveLength(6); // 2 sharps in m0 + (2 naturals + 2 flats) in m1
    const m1Keys = keyGlyphs.slice(2);
    expect(m1Keys.map((g) => g.glyphName)).toEqual([
      'accidentalNatural',
      'accidentalNatural',
      'accidentalFlat',
      'accidentalFlat',
    ]);
    expect(m1Keys.map((g) => g.y)).toEqual([1.0, -0.5, -1.0, 0.5]);
    expect(m1Keys[1]!.bbox.minX - m1Keys[0]!.bbox.maxX).toBeCloseTo(0.25, 4);
    expect(m1Keys[2]!.bbox.minX - m1Keys[1]!.bbox.maxX).toBeCloseTo(0.35, 4);
    expect(m1Keys[3]!.bbox.minX - m1Keys[2]!.bbox.maxX).toBeCloseTo(0.25, 4);

    // Mid-measure deferral: \key inside measure 0 applies to measure 1
    const deferred = compile(
      "\\clef treble \\key g \\major \\time 4/4 g'4 \\key c \\major a'4 b'4 c''4 | c'1 |.",
      {}
    );
    expect(deferred.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_KEY')).toBe(true);
    const defKeys = deferred.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental')
      .sort((a, b) => a.x - b.x);
    expect(defKeys.map((k) => k.glyphName)).toEqual(['accidentalSharp', 'accidentalNatural']);
    expect(defKeys[1]!.x).toBeGreaterThan(
      deferred.layout.items.find((i): i is LineShape => i.kind === 'line' && i.role === 'barline')!.x1
    );

    // Polyphony key reduction E -> G (and conflicting voice 2 key warning)
    const poly = compile(
      "\\clef treble \\key e \\major \\time 4/4 << { e''1 } \\\\ { e'1 } >> \\key g \\major << { g''1 } \\\\ { b'1 } >> |.",
      {}
    );
    expect(poly.diagnostics).toHaveLength(0);
    const polyKeys = poly.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental')
      .sort((a, b) => a.x - b.x);
    expect(polyKeys).toHaveLength(8); // 4 sharps in m0 + (1 sharp + 3 naturals) in m1
    const m1PolyKeys = polyKeys.slice(4);
    expect(m1PolyKeys.map((k) => k.glyphName)).toEqual([
      'accidentalSharp',
      'accidentalNatural',
      'accidentalNatural',
      'accidentalNatural',
    ]);
    expect(m1PolyKeys[1]!.bbox.minX - m1PolyKeys[0]!.bbox.maxX).toBeCloseTo(0.35, 4);

    const polyConflict = compile(
      "\\clef treble \\time 4/4 << { \\key g \\major g''1 } \\\\ { \\key d \\major d'1 } >> |.",
      {}
    );
    expect(polyConflict.diagnostics.some((d) => d.code === 'IR_POLYPHONY_SIGNATURE_CONFLICT')).toBe(
      true
    );
    expect(
      polyConflict.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental'
      )
    ).toHaveLength(1);
  });

  it('handles Grand Staff cancellation-only staff and system-head breaks to 0 fifths without repeating naturals or reserving phantom gaps', () => {
    // Grand Staff where only upper staff cancels G -> C while lower staff stays in C major, with a time change
    const gs = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\key g \\major \\time 4/4 g'1 | \\key c \\major \\time 3/4 c'2. |. }
        \\staff { \\clef bass \\key c \\major \\time 4/4 c1 | \\key c \\major \\time 3/4 c2. |. }
      }`,
      {}
    );
    expect(gs.diagnostics).toHaveLength(0);
    const sys0 = gs.layout.systems![0]!;
    const topY = sys0.staffCenterYs[0]!;
    const botY = sys0.staffCenterYs[1]!;

    const m1NaturalsTop = gs.layout.items.filter(
      (i): i is GlyphBox =>
        i.kind === 'glyph' && i.glyphName === 'accidentalNatural' && Math.abs(i.y - topY) <= 4
    );
    const m1KeysBot = gs.layout.items.filter(
      (i): i is GlyphBox =>
        i.kind === 'glyph' && i.role === 'keyAccidental' && Math.abs(i.y - botY) <= 4
    );
    expect(m1NaturalsTop).toHaveLength(1);
    expect(m1KeysBot).toHaveLength(0);

    // 3/4 time signatures in measure 1 remain horizontally aligned across both staves
    const m1Times = gs.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'timeSig' && i.glyphName === 'timeSig3')
      .sort((a, b) => b.y - a.y);
    expect(m1Times).toHaveLength(2);
    expect(m1Times[0]!.x).toBeCloseTo(m1Times[1]!.x, 5);

    // System-head break to 0 fifths: System 1 renders cancellation natural once; System 2 omits key and phantom gap
    const sysBreak = compile(
      "\\clef treble \\key g \\major \\time 4/4 g'1 | \\break \\key c \\major d'1 | \\break d'1 |.",
      {}
    );
    expect(sysBreak.diagnostics).toHaveLength(0);
    const systems = sysBreak.layout.systems!;
    expect(systems).toHaveLength(3);

    const sysKeys = (sIdx: number) =>
      sysBreak.layout.items.filter(
        (i): i is GlyphBox =>
          i.kind === 'glyph' &&
          i.role === 'keyAccidental' &&
          i.y <= systems[sIdx]!.maxY &&
          i.y >= systems[sIdx]!.minY
      );
    expect(sysKeys(0).map((k) => k.glyphName)).toEqual(['accidentalSharp']);
    expect(sysKeys(1).map((k) => k.glyphName)).toEqual(['accidentalNatural']);
    expect(sysKeys(2)).toHaveLength(0);

    // System 2 first notehead (d'1, no ledger line) sits at preambleToFirstNoteGap after clef (no phantom clefToKeyGap)
    const sys2Clef = sysBreak.layout.items.find(
      (i): i is GlyphBox =>
        i.kind === 'glyph' &&
        i.role === 'clef' &&
        i.y <= systems[2]!.maxY &&
        i.y >= systems[2]!.minY
    )!;
    const sys2Note = sysBreak.layout.items.find(
      (i): i is GlyphBox =>
        i.kind === 'glyph' &&
        i.role === 'notehead' &&
        i.y <= systems[2]!.maxY &&
        i.y >= systems[2]!.minY
    )!;
    expect(sys2Note.bbox.minX - sys2Clef.bbox.maxX).toBeCloseTo(
      PREAMBLE_CONSTANTS.preambleToFirstNoteGap,
      4
    );

    // Nonzero key continues repeating on subsequent system heads
    const repeatNz = compile(
      "\\clef treble \\key g \\major \\time 4/4 g'1 | \\break d'1 | \\break g'1 |.",
      {}
    );
    for (let s = 0; s < 3; s++) {
      const sb = repeatNz.layout.systems![s]!;
      const k = repeatNz.layout.items.filter(
        (i): i is GlyphBox =>
          i.kind === 'glyph' && i.role === 'keyAccidental' && i.y <= sb.maxY && i.y >= sb.minY
      );
      expect(k.map((g) => g.glyphName)).toEqual(['accidentalSharp']);
    }
  });
});

describe('Cycle 5 Part 2: Dynamic Hairpins (HAIRPIN-01..04)', () => {
  it('supports spacer-only hairpins, same-onset glyphless g4\\!\\> (0.40 sp), g4\\f\\> (0.45 sp), and repeat rejection', () => {
    // 1. Spacer-only hairpin in compact mode clears closing barline with round cap
    const spacerRes = compile('\\clef treble \\time 4/4 s4\\< s4 s4 s4\\! |.', { mode: 'compact' });
    expect(spacerRes.diagnostics).toHaveLength(0);
    const spacerHps = spacerRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
    );
    expect(spacerHps).toHaveLength(2);
    const barline = spacerRes.layout.items.find(
      (i): i is LineShape => i.kind === 'line' && i.role === 'barline'
    )!;
    expect(spacerHps[0]!.x2 - spacerHps[0]!.x1).toBeGreaterThanOrEqual(
      HAIRPIN_CONSTANTS.minSpan - 1e-6
    );
    expect(spacerHps[0]!.x2 + CAP_R).toBeLessThan(barline.x1 - barline.thickness / 2);

    // 2. Same-onset glyphless g'4\!\>
    const glyphless = compile("\\clef treble \\time 4/4 c'4\\< d'4 g'4\\!\\> a'4\\! |.", {});
    expect(glyphless.diagnostics).toHaveLength(0);
    const glPairs = pairHairpinArms(
      glyphless.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(glPairs).toHaveLength(2);
    const cresc = glPairs[0]!;
    const dim = glPairs[1]!;
    // Shared baseline optical center
    expect(cresc.top.y1).toBeCloseTo(dim.top.y2, 5);
    // Ink-to-ink gap between right cap of cresc and left cap of dim === 0.40 sp
    const inkGap = (dim.top.x1 - CAP_R) - (cresc.top.x2 + CAP_R);
    expect(inkGap).toBeCloseTo(HAIRPIN_CONSTANTS.sharedOnsetGap, 4);

    // 3. Same-onset with dynamic glyph g'4\f\>
    const withDyn = compile("\\clef treble \\time 4/4 c'4\\p\\< d'4 g'4\\f\\> a'4\\p |.", {});
    expect(withDyn.diagnostics).toHaveLength(0);
    const dyns = withDyn.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')
      .sort((a, b) => a.x - b.x);
    const dynPairs = pairHairpinArms(
      withDyn.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(dyns).toHaveLength(3);
    expect(dynPairs).toHaveLength(2);
    expect((dynPairs[0]!.top.x1 - CAP_R) - dyns[0]!.bbox.maxX).toBeCloseTo(
      HAIRPIN_CONSTANTS.dynGap,
      4
    );
    expect(dyns[1]!.bbox.minX - (dynPairs[0]!.top.x2 + CAP_R)).toBeCloseTo(
      HAIRPIN_CONSTANTS.dynGap,
      4
    );
    expect((dynPairs[1]!.top.x1 - CAP_R) - dyns[1]!.bbox.maxX).toBeCloseTo(
      HAIRPIN_CONSTANTS.dynGap,
      4
    );
    expect(dyns[2]!.bbox.minX - (dynPairs[1]!.top.x2 + CAP_R)).toBeCloseTo(
      HAIRPIN_CONSTANTS.dynGap,
      4
    );

    // 4. Repeat crossing ignored with warning
    const rep = compile("\\clef treble \\time 4/4 c'4\\< d'2. :| e'4 f'2.\\! |.", {});
    expect(rep.diagnostics.some((d) => d.code === 'IR_HAIRPIN_CROSSES_REPEAT')).toBe(true);
    expect(
      rep.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    ).toHaveLength(0);
  });

  it('enforces minimum span >= 1.5 sp in tight single-system, polyphony voice 0->1, and DP-broken layouts', () => {
    const tight = compile("\\clef treble \\time 4/4 c'16\\pp\\< d'16\\f e'8 f'4 g'2 |.", {
      mode: 'compact',
    });
    expect(tight.diagnostics).toHaveLength(0);
    const pairs = pairHairpinArms(
      tight.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.top.x2 - pairs[0]!.top.x1).toBeGreaterThanOrEqual(
      HAIRPIN_CONSTANTS.minSpan - 1e-6
    );

    // Polyphony hairpin spanning voice 0 -> voice 1 across beats
    const polyHp = compile(
      "\\clef treble \\time 2/4 << { c''4\\< d''4 } \\\\ { e'4 f'4\\! } >> |.",
      {}
    );
    expect(polyHp.diagnostics).toHaveLength(0);
    const polyPairs = pairHairpinArms(
      polyHp.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(polyPairs).toHaveLength(1);
    expect(polyPairs[0]!.top.x2 - polyPairs[0]!.top.x1).toBeGreaterThanOrEqual(
      HAIRPIN_CONSTANTS.minSpan - 1e-6
    );

    // DP breaking reflects hairpin-widened measure width cleanly without overflowing maxWidth
    const dpNoHp = compile(
      "\\clef treble \\time 2/4 c'16\\fff d'16\\f e'8 f'4 | g'4 a'4 | b'4 c''4 |.",
      { maxWidth: 26, mode: 'compact' }
    );
    const dpWithHp = compile(
      "\\clef treble \\time 2/4 c'16\\fff\\> d'16\\f e'8 f'4 | g'4 a'4 | b'4 c''4 |.",
      { maxWidth: 26, mode: 'compact' }
    );
    expect(dpWithHp.diagnostics).toHaveLength(0);
    expect(dpWithHp.layout.systems![0]!.width).toBeGreaterThanOrEqual(
      dpNoHp.layout.systems![0]!.width - 1e-6
    );
    const dpPairs = pairHairpinArms(
      dpWithHp.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(dpPairs).toHaveLength(1);
    expect(dpPairs[0]!.top.x2 - dpPairs[0]!.top.x1).toBeGreaterThanOrEqual(
      HAIRPIN_CONSTANTS.minSpan - 1e-6
    );
  });

  it('splits 2-system and 3-system cresc/dim hairpins with matched seam apertures and omits < 0.6 sp fragments safely', () => {
    // 2-system crescendo split (seam fraction = 0.50)
    const twoSys = compile(
      "\\clef treble \\time 4/4 c'4\\p\\< d'4 e'4 f'4 | \\break g'4 a'4 b'4 c''4\\f |.",
      {}
    );
    expect(twoSys.diagnostics).toHaveLength(0);
    const systems2 = twoSys.layout.systems!;
    expect(systems2).toHaveLength(2);
    const pairs2 = pairHairpinArms(
      twoSys.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(pairs2).toHaveLength(2);
    const out2 = pairs2.find((p) => p.top.y1 > systems2[0]!.minY)!;
    const in2 = pairs2.find((p) => p.top.y1 < systems2[1]!.maxY)!;

    // Matched 0.50 aperture at seam (0.50 * 1.0 = 0.50 sp)
    expect(out2.top.y2 - out2.bot.y2).toBeCloseTo(0.5, 4);
    expect(in2.top.y1 - in2.bot.y1).toBeCloseTo(0.5, 4);
    expect(in2.top.y2 - in2.bot.y2).toBeCloseTo(1.0, 4);

    // Outgoing right cap ends at closing barline - 0.20, incoming left cap starts at preambleRight + 0.45
    const sys0Bar = twoSys.layout.items
      .filter((i): i is LineShape => i.kind === 'line' && i.role === 'barline' && i.y1 > systems2[0]!.minY)
      .sort((a, b) => b.x1 - a.x1)[0]!;
    expect(out2.top.x2 + CAP_R).toBeCloseTo(
      sys0Bar.x1 - sys0Bar.thickness / 2 - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad,
      4
    );
    const sys1PreMaxX = Math.max(
      ...twoSys.layout.items
        .filter(
          (i): i is GlyphBox =>
            i.kind === 'glyph' &&
            (i.role === 'clef' || i.role === 'keyAccidental' || i.role === 'timeSig') &&
            i.y <= systems2[1]!.maxY &&
            i.y >= systems2[1]!.minY
        )
        .map((g) => g.bbox.maxX)
    );
    expect(in2.top.x1 - CAP_R).toBeCloseTo(
      sys1PreMaxX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad,
      4
    );

    // 3-system crescendo (0 -> 0.35 -> 0.65 -> 1.0) and diminuendo (1.0 -> 0.65 -> 0.35 -> 0)
    const threeCresc = compile(
      "\\clef treble \\time 4/4 c'4\\< d'4 e'4 f'4 | \\break g'4 a'4 b'4 c''4 | \\break d''4 e''4 f''4 g''4\\! |.",
      {}
    );
    expect(threeCresc.layout.systems).toHaveLength(3);
    const pairs3c = pairHairpinArms(
      threeCresc.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    ).sort((a, b) => b.top.y1 - a.top.y1);
    expect(pairs3c).toHaveLength(3);
    expect(pairs3c[0]!.top.y2 - pairs3c[0]!.bot.y2).toBeCloseTo(0.35, 4);
    expect(pairs3c[1]!.top.y1 - pairs3c[1]!.bot.y1).toBeCloseTo(0.35, 4);
    expect(pairs3c[1]!.top.y2 - pairs3c[1]!.bot.y2).toBeCloseTo(0.65, 4);
    expect(pairs3c[2]!.top.y1 - pairs3c[2]!.bot.y1).toBeCloseTo(0.65, 4);
    expect(pairs3c[2]!.top.y2 - pairs3c[2]!.bot.y2).toBeCloseTo(1.0, 4);

    const threeDim = compile(
      "\\clef treble \\time 4/4 c'4\\> d'4 e'4 f'4 | \\break g'4 a'4 b'4 c''4 | \\break d''4 e''4 f''4 g''4\\! |.",
      {}
    );
    const pairs3d = pairHairpinArms(
      threeDim.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    ).sort((a, b) => b.top.y1 - a.top.y1);
    expect(pairs3d).toHaveLength(3);
    expect(pairs3d[0]!.top.y1 - pairs3d[0]!.bot.y1).toBeCloseTo(1.0, 4);
    expect(pairs3d[0]!.top.y2 - pairs3d[0]!.bot.y2).toBeCloseTo(0.65, 4);
    expect(pairs3d[1]!.top.y1 - pairs3d[1]!.bot.y1).toBeCloseTo(0.65, 4);
    expect(pairs3d[1]!.top.y2 - pairs3d[1]!.bot.y2).toBeCloseTo(0.35, 4);
    expect(pairs3d[2]!.top.y1 - pairs3d[2]!.bot.y1).toBeCloseTo(0.35, 4);
    expect(pairs3d[2]!.top.y2 - pairs3d[2]!.bot.y2).toBeCloseTo(0.0, 4);

    // Fragment shorter than minFragSpan (0.6 sp) is omitted without inverting x0 < x1
    const shortEnd = compile(
      "\\clef treble \\time 4/4 c'4\\p\\< d'4 e'4 f'4 | \\break g'4\\f a'2. |.",
      {}
    );
    expect(shortEnd.diagnostics).toHaveLength(0);
    const shortLines = shortEnd.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
    );
    expect(shortLines).toHaveLength(2); // only outgoing fragment drawn; incoming omitted cleanly
    for (const l of shortLines) {
      expect(l.x2 - l.x1).toBeGreaterThanOrEqual(HAIRPIN_CONSTANTS.minFragSpan - 1e-6);
    }
  });

  it('clips interior \\sfz symmetrically with exact linear taper, enforces cap bounds on Roman numerals, GRAND-02, SYS-05, and emits round-cap SVG/HAST', () => {
    // Interior \sfz clipping with exact linear taper + Roman numerals + Grand Staff
    const clipRes = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\time 4/4 c'4\\p\\<_"I" d'4 e'4\\sfz f'4 | g'4 a'4 b'4 c''4\\f_"I" |. }
        \\staff { \\clef bass \\time 4/4 c1 | c1 |. }
      }`,
      {}
    );
    expect(clipRes.diagnostics).toHaveLength(0);
    const sfz = clipRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicSforzato'
    )!;
    const pDyn = clipRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicPiano'
    )!;
    const fDyn = clipRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicForte'
    )!;
    const hpLines = clipRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
    );
    const pairs = pairHairpinArms(hpLines);
    expect(pairs).toHaveLength(2);

    const leftSeg = pairs[0]!;
    const rightSeg = pairs[1]!;
    expect((leftSeg.top.x1 - CAP_R) - pDyn.bbox.maxX).toBeCloseTo(HAIRPIN_CONSTANTS.dynGap, 4);
    expect(sfz.bbox.minX - (leftSeg.top.x2 + CAP_R)).toBeCloseTo(HAIRPIN_CONSTANTS.dynGap, 4);
    expect((rightSeg.top.x1 - CAP_R) - sfz.bbox.maxX).toBeCloseTo(HAIRPIN_CONSTANTS.dynGap, 4);
    expect(fDyn.bbox.minX - (rightSeg.top.x2 + CAP_R)).toBeCloseTo(HAIRPIN_CONSTANTS.dynGap, 4);

    // Exact linear taper across the \sfz gap
    const origSpan = rightSeg.top.x2 - leftSeg.top.x1;
    const expectedLeftFrac2 = (leftSeg.top.x2 - leftSeg.top.x1) / origSpan;
    const expectedRightFrac1 = (rightSeg.top.x1 - leftSeg.top.x1) / origSpan;
    expect(leftSeg.top.y2 - leftSeg.bot.y2).toBeCloseTo(expectedLeftFrac2, 4);
    expect(rightSeg.top.y1 - rightSeg.bot.y1).toBeCloseTo(expectedRightFrac1, 4);

    // Roman numerals clear round-cap hairpin bottom (minY - r) by >= 0.65 sp
    const romans = clipRes.layout.items.filter(
      (i): i is TextBox => i.kind === 'text' && i.role === 'romanRoot'
    );
    expect(romans).toHaveLength(2);
    const hpMinInkY = Math.min(...hpLines.map((l) => Math.min(l.y1, l.y2) - l.thickness / 2));
    const romanMaxY = Math.max(...romans.map((r) => r.bbox.maxY));
    expect(hpMinInkY - romanMaxY).toBeGreaterThanOrEqual(0.65 - 1e-6);

    // Cap bounds expand LayoutTree.minY and SYS-05 inter-system spacing
    const sysHp = compile(
      "\\clef treble \\time 4/4 c2\\< d2\\! | \\break c'4^\\< d'4^\"dolce\" e'4 f'4\\! |.",
      {}
    );
    expect(sysHp.diagnostics).toHaveLength(0);
    const sysBounds = sysHp.layout.systems!;
    expect(sysBounds).toHaveLength(2);
    expect(sysBounds[0]!.minY - sysBounds[1]!.maxY).toBeGreaterThanOrEqual(3.5 - 1e-6);
    const allHp = sysHp.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
    );
    const minHpY = Math.min(...allHp.map((l) => Math.min(l.y1, l.y2) - l.thickness / 2));
    const maxHpY = Math.max(...allHp.map((l) => Math.max(l.y1, l.y2) + l.thickness / 2));
    expect(sysHp.layout.minY).toBeLessThanOrEqual(minHpY + 1e-6);
    expect(sysHp.layout.maxY).toBeGreaterThanOrEqual(maxHpY - 1e-6);

    // SVG & HAST parity (stroke-linecap: round, no data-event-id, highlight support)
    const hlRes = compile("\\clef treble \\time 4/4 \\hl red { c'4\\< d'4\\! } r2 |.", {});
    expect(hlRes.diagnostics).toHaveLength(0);

    const fontSvg = emitSvg(hlRes.layout, { standalone: false });
    expect(fontSvg).toContain('class="notula-hairpin"');
    expect(fontSvg).toContain('stroke-linecap="round"');
    expect(fontSvg).toContain('stroke="#dc2626"');
    expect(fontSvg).toContain('data-hl="red"');
    expect(fontSvg).not.toMatch(/<line class="notula-hairpin"[^>]*data-event-id=/);

    const standaloneSvg = renderToString("\\clef treble \\time 4/4 \\hl red { c'4\\< d'4\\! } r2 |.", {
      standalone: true,
    });
    expect(standaloneSvg).toContain('class="notula-hairpin"');
    expect(standaloneSvg).toContain('stroke-linecap="round"');
    expect(standaloneSvg).not.toMatch(/<line class="notula-hairpin"[^>]*data-event-id=/);

    const hast = emitSvgHast(hlRes.layout, { standalone: true });
    const linesGroup = hast.children.find(
      (c): c is HastElementNode =>
        c.type === 'element' && Array.isArray(c.properties.className) && c.properties.className.includes('notula-lines')
    )!;
    const hastHairpins = linesGroup.children.filter(
      (c): c is HastElementNode =>
        c.type === 'element' &&
        Array.isArray(c.properties.className) &&
        c.properties.className.includes('notula-hairpin')
    );
    expect(hastHairpins).toHaveLength(2);
    for (const h of hastHairpins) {
      expect(h.tagName).toBe('line');
      expect(h.properties.strokeLineCap).toBe('round');
      expect(h.properties.dataEventId).toBeUndefined();
      expect(h.properties.stroke).toBe('#dc2626');
      expect(h.properties.dataHl).toBe('red');
    }
  });

  it('fixes Cycle 5 review regressions: polyphony exit key/clef, justified inline preamble, v2 opening repeat, shared-onset voice gap, leading sfz seam aperture, and conflicting cross-voice hairpin sides', () => {
    // P1 #1: Deferred \key/\clef at end of polyphony applies cleanly to the bar after >>
    const polyExit = compile(
      "<< { c'4 \\key g \\major \\clef bass d'4 e'4 f'4 } \\\\ { c4 d4 e4 f4 } >> fis'1 |.",
      {}
    );
    expect(polyExit.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_KEY')).toBe(true);
    expect(polyExit.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_CLEF')).toBe(true);
    const mAfter = polyExit.ir.staves[0]!.measures[1]!;
    expect(mAfter.clef).toBe('bass');
    expect(mAfter.key.fifths).toBe(1);
    expect(mAfter.showClef).toBe(true);
    expect(mAfter.showKey).toBe(true);
    const fisAfter = mAfter.events[0]!;
    expect(fisAfter.kind === 'notes' && fisAfter.notes[0]!.displayedAccidental).toBeNull();

    // P1 #2: Justified targetWidth: 100 shifts inline cancellation natural cleanly past barline 0
    const justRes = compile(
      "\\clef treble \\key g \\major \\time 4/4 c'4 d'4 e'4 fis'4 | \\key c \\major c'4 d'4 e'4 f'4 |.",
      { targetWidth: 100 }
    );
    expect(justRes.diagnostics).toHaveLength(0);
    const cancelNat = justRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental' && i.glyphName === 'accidentalNatural'
    )!;
    const bar0Line = justRes.layout.items.find(
      (i): i is LineShape => i.kind === 'line' && i.role === 'barline' && i.x1 > 10 && i.x1 < 90
    )!;
    expect(cancelNat).toBeDefined();
    expect(bar0Line).toBeDefined();
    expect(cancelNat.bbox.minX).toBeGreaterThan(bar0Line.x1 + bar0Line.thickness / 2);

    // P1 #3: Opening |: in voice 2 survives merge and rejects hairpin crossing repeat
    const v2Rep = compile("<< { c'1\\< | d'1\\! | } \\\\ { c1 | |: d1 :| } >>", {});
    expect(v2Rep.ir.staves[0]!.measures[1]!.openingBarline).toBe('|:');
    expect(v2Rep.diagnostics.some((d) => d.code === 'IR_HAIRPIN_CROSSES_REPEAT')).toBe(true);
    expect(v2Rep.ir.staves[0]!.hairpins).toBeUndefined();

    // P1 #4: Glyphless shared-onset close/reopen across voices keeps >= 0.40 sp ink gap
    const sharedVoices = compile(
      "\\clef treble \\time 4/4 << { c'4\\< d'4\\! e'4 f'4 } \\\\ { c4 e'4\\> d4 e4\\! } >> |.",
      {}
    );
    expect(sharedVoices.diagnostics).toHaveLength(0);
    const svPairs = pairHairpinArms(
      sharedVoices.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    );
    expect(svPairs).toHaveLength(2);
    expect((svPairs[1]!.top.x1 - CAP_R) - (svPairs[0]!.top.x2 + CAP_R)).toBeCloseTo(
      HAIRPIN_CONSTANTS.sharedOnsetGap,
      4
    );

    // P2 #1: Leading \sfz at incoming system head preserves matched 0.500 sp seam aperture
    const seamSfz = compile(
      "\\clef treble \\time 4/4 c'4\\p\\< d'4 e'4 f'4 | \\break g'4\\sfz a'4 b'4 c''4\\f |.",
      {}
    );
    expect(seamSfz.diagnostics).toHaveLength(0);
    const seamPairs = pairHairpinArms(
      seamSfz.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    ).sort((a, b) => b.top.y1 - a.top.y1);
    expect(seamPairs).toHaveLength(2);
    const outAper = seamPairs[0]!.top.y2 - seamPairs[0]!.bot.y2;
    const inAper = seamPairs[1]!.top.y1 - seamPairs[1]!.bot.y1;
    expect(outAper).toBeCloseTo(0.5, 4);
    expect(inAper).toBeCloseTo(outAper, 4);

    // P2 #2: Conflicting explicit hairpin sides across voices emit IR_HAIRPIN_SIDE_CONFLICT
    const sideConflict = compile(
      "\\clef treble \\time 4/4 << { c'4^\\< d'4\\! e'2 } \\\\ { c4_\\< d4 e2 } >> |.",
      {}
    );
    expect(sideConflict.diagnostics.some((d) => d.code === 'IR_HAIRPIN_SIDE_CONFLICT')).toBe(true);
    expect(sideConflict.ir.staves[0]!.hairpins![0]!.placement).toBe('above');

    // Follow-up P1 #1: Uneven polyphony measures promote voice 1's deferred \key/\clef into voice 2's extra bar immediately
    const unevenPoly = compile(
      "<< { c'4 \\key g \\major \\clef bass d'4 e'4 f'4 | } \\\\ { c1 | fis1 | } >> fis'1 |.",
      {}
    );
    const uMeasures = unevenPoly.ir.staves[0]!.measures;
    expect(uMeasures).toHaveLength(3);
    expect(uMeasures[1]!.clef).toBe('bass');
    expect(uMeasures[1]!.key.fifths).toBe(1);
    expect(uMeasures[1]!.showClef).toBe(true);
    expect(uMeasures[1]!.showKey).toBe(true);
    expect(uMeasures[1]!.events[0]!.kind === 'notes' && uMeasures[1]!.events[0]!.notes[0]!.displayedAccidental).toBeNull();
    expect(uMeasures[2]!.showClef).toBe(false);
    expect(uMeasures[2]!.showKey).toBe(false);

    // Follow-up P1 #2: Terminal |: at end of voice 2 attaches to post-polyphony bar and rejects repeat-crossing hairpin
    const termRep = compile("<< { c'1\\< | } \\\\ { c1 | |: } >> d'1\\! :|", {});
    expect(termRep.ir.staves[0]!.measures[1]!.openingBarline).toBe('|:');
    expect(termRep.diagnostics.some((d) => d.code === 'IR_HAIRPIN_CROSSES_REPEAT')).toBe(true);
    expect(termRep.ir.staves[0]!.hairpins).toBeUndefined();

    // Follow-up P2 #1: Conflicting deferred keys at polyphony exit emit IR_POLYPHONY_SIGNATURE_CONFLICT
    const exitConflict = compile(
      "<< { c'4 \\key g \\major d'4 e'4 f'4 } \\\\ { c4 \\key f \\major d4 e4 f4 } >> fis'1 |.",
      {}
    );
    expect(exitConflict.diagnostics.some((d) => d.code === 'IR_POLYPHONY_SIGNATURE_CONFLICT')).toBe(true);
    expect(exitConflict.ir.staves[0]!.measures[1]!.key.fifths).toBe(1);

    // Final P1: Mid-measure deferred signature in an empty-measure v1 branch takes effect at measure 1, NOT measure 0
    const deferredZeroV1 = compile(
      "c'4 << { \\key g \\major \\clef bass } \\\\ { s4 d4 e4 fis4 } >> fis'1 |.",
      {}
    );
    expect(deferredZeroV1.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_KEY')).toBe(true);
    expect(deferredZeroV1.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_CLEF')).toBe(true);
    const dzM0 = deferredZeroV1.ir.staves[0]!.measures[0]!;
    const dzM1 = deferredZeroV1.ir.staves[0]!.measures[1]!;
    expect(dzM0.clef).toBe('treble');
    expect(dzM0.key.fifths).toBe(0);
    const fisInBar0 = dzM0.events[dzM0.events.length - 1]!;
    expect(fisInBar0.kind === 'notes' && fisInBar0.notes[0]!.displayedAccidental).toBe(1);
    expect(dzM1.clef).toBe('bass');
    expect(dzM1.key.fifths).toBe(1);
    expect(dzM1.showClef).toBe(true);
    expect(dzM1.showKey).toBe(true);
    expect(dzM1.events[0]!.kind === 'notes' && dzM1.events[0]!.notes[0]!.displayedAccidental).toBeNull();

    // Final P1 regression: uneven polyphony places shorter branch's trailing |: at its own bar index, not post-polyphony
    const unevenTerminalOpen = compile("<< { c'1\\< | |: } \\\\ { c1 | d1\\! | } >> e'1 :|", {});
    const utMeasures = unevenTerminalOpen.ir.staves[0]!.measures;
    expect(utMeasures).toHaveLength(3);
    expect(utMeasures[1]!.openingBarline).toBe('|:');
    expect(utMeasures[2]!.openingBarline).toBeUndefined();
    expect(unevenTerminalOpen.diagnostics.some((d) => d.code === 'IR_HAIRPIN_CROSSES_REPEAT')).toBe(true);

    // Final P2 regression: empty-branch polyphony at measure boundary propagates \key and \clef
    const emptyPolySig = compile("c1 | << { \\key g \\major \\clef bass } \\\\ { } >> fis'1 |.", {});
    const epMeasures = emptyPolySig.ir.staves[0]!.measures;
    expect(epMeasures).toHaveLength(2);
    expect(epMeasures[1]!.clef).toBe('bass');
    expect(epMeasures[1]!.key.fifths).toBe(1);
    expect(epMeasures[1]!.showClef).toBe(true);
    expect(epMeasures[1]!.showKey).toBe(true);
    expect(epMeasures[1]!.events[0]!.kind === 'notes' && epMeasures[1]!.events[0]!.notes[0]!.displayedAccidental).toBeNull();

    // P1 (task-2326): Polyphony exit carries voice-2 deferred signature when voice 1 is empty
    const emptyV1Exit = compile(
      "c1 | << { } \\\\ { c'4 \\key g \\major \\clef bass d'4 e'4 f'4 | } >> fis'1 |.",
      {}
    );
    expect(emptyV1Exit.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_KEY')).toBe(true);
    expect(emptyV1Exit.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_CLEF')).toBe(true);
    const ev1Measures = emptyV1Exit.ir.staves[0]!.measures;
    expect(ev1Measures).toHaveLength(3);
    expect(ev1Measures[2]!.clef).toBe('bass');
    expect(ev1Measures[2]!.key.fifths).toBe(1);
    expect(ev1Measures[2]!.showClef).toBe(true);
    expect(ev1Measures[2]!.showKey).toBe(true);
    expect(ev1Measures[2]!.events[0]!.kind === 'notes' && ev1Measures[2]!.events[0]!.notes[0]!.displayedAccidental).toBeNull();

    // P2 (task-2326): Explicit repeated clef preserves showClef: true (linear + empty-branch polyphony)
    const repeatedClef = compile("c1 | \\clef treble c1 |.", {});
    expect(repeatedClef.ir.staves[0]!.measures[1]!.clef).toBe('treble');
    expect(repeatedClef.ir.staves[0]!.measures[1]!.showClef).toBe(true);

    const repeatedPolyClef = compile("c1 | << { \\clef treble } \\\\ { } >> c1 |.", {});
    expect(repeatedPolyClef.ir.staves[0]!.measures[1]!.clef).toBe('treble');
    expect(repeatedPolyClef.ir.staves[0]!.measures[1]!.showClef).toBe(true);

    // P2 (task-2368): Repeated explicit clef at end of shorter v1 carries into v2's next measure
    const unevenTrailingClef = compile("c1 | << { c1 | \\clef treble } \\\\ { c1 | c1 | } >> c1 |.", {});
    const utcMeasures = unevenTrailingClef.ir.staves[0]!.measures;
    expect(utcMeasures).toHaveLength(4);
    expect(utcMeasures[2]!.showClef).toBe(true);
    expect(utcMeasures[3]!.showClef).toBe(false);

    // P2 #1 (task-2397): Trailing adjacent \sfz triggers padded forbidden-interval clipping (>= 0.45 sp ink clearance)
    const adjSfz = compile("\\cadenzaOn c'4\\< s16\\! c'16\\sfz f1 |.", {});
    const adjHpLines = adjSfz.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
    );
    const adjSfzGlyph = adjSfz.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
    )!;
    expect(adjHpLines.length).toBeGreaterThanOrEqual(2);
    for (const line of adjHpLines) {
      const capR = line.thickness / 2;
      const rightEdgeWithCap = Math.max(line.x1, line.x2) + capR;
      expect(adjSfzGlyph.bbox.minX - rightEdgeWithCap).toBeGreaterThanOrEqual(0.45 - 1e-6);
    }

    // P2 #2 (task-2397): Explicit repeated nonzero key signature displays again without cancellation naturals
    const repeatedKey = compile("\\key g \\major g1 | \\key g \\major g1 |.", {});
    const rkMeasures = repeatedKey.ir.staves[0]!.measures;
    expect(rkMeasures[1]!.showKey).toBe(true);
    expect(rkMeasures[1]!.previousKey).toBeUndefined();
    const keyGlyphs = repeatedKey.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental'
    );
    expect(keyGlyphs).toHaveLength(2);
    expect(keyGlyphs.every((g) => g.glyphName === 'accidentalSharp')).toBe(true);

    const repeatedCKey = compile("\\key c \\major c1 | \\key c \\major c1 |.", {});
    expect(repeatedCKey.ir.staves[0]!.measures[1]!.showKey).toBe(false);

    // P2 #1 (task-2448): Hairpin optical center offset derives dynamically from active metrics.glyphs
    const customMetrics = {
      ...BRAVURA_METRICS,
      glyphs: {
        ...BRAVURA_METRICS.glyphs,
        dynamicPiano: {
          ...BRAVURA_METRICS.glyphs.dynamicPiano,
          bBoxNE: [
            BRAVURA_METRICS.glyphs.dynamicPiano.bBoxNE[0],
            BRAVURA_METRICS.glyphs.dynamicPiano.bBoxNE[1] + 0.4,
          ] as const,
        },
      },
    };
    const customRes = compile("\\clef treble \\time 4/4 c'4\\p\\< d'4 e'4 f'4\\f |.", {
      metrics: customMetrics,
    });
    const customDynP = customRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
    )!;
    const customPair = pairHairpinArms(
      customRes.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')
    )[0]!;
    const customYCenter = (customPair.top.y1 + customPair.bot.y1) / 2;
    expect(customYCenter - customDynP.y).toBeCloseTo(0.524, 6);
  });
});
