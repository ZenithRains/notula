import { describe, expect, it } from 'vitest';
import {
  compile,
  type BBox,
  type BraceShape,
  type GlyphBox,
  type LineShape,
} from '../src/index.js';

function boxesOverlap2D(a: BBox, b: BBox, tol = 1e-4): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol
  );
}

describe('Phase 3: Same-Staff Polyphony & Grand Staff Engraving', () => {
  it('enforces opposite stem polarities and rational BeatSlice alignment for mixed rhythms', () => {
    const res = compile('\\clef treble \\time 2/4 << { c\'\'2 } \\\\ { e\'8 f\'8 g\'8 a\'8 } >>', {});
    expect(res.diagnostics).toHaveLength(0);

    const stems = res.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem',
    );
    const noteheads = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead')
      .sort((a, b) => a.x - b.x);

    expect(noteheads).toHaveLength(5);
    // Voice 1 c''2 and Voice 2 e'8 share beat 0 -> identical X origin
    expect(Math.abs(noteheads[0]!.x - noteheads[1]!.x)).toBeLessThan(1e-6);

    // c''2 stem (voice 1) points up despite sitting above middle line
    const v1Stem = stems.find((s) => s.sourceId === noteheads[0]!.sourceId || s.sourceId === noteheads[1]!.sourceId)!;
    // Actually verify at least 1 upward stem (y2 > y1) and 4 downward stems (y2 < y1)
    const upStems = stems.filter((s) => s.y2 > s.y1);
    const downStems = stems.filter((s) => s.y2 < s.y1);
    expect(upStems).toHaveLength(1);
    expect(downStems).toHaveLength(4);
    void v1Stem;
  });

  it('merges compatible unison noteheads and separates incompatible durations', () => {
    const merged = compile('\\clef treble \\time 4/4 << { c\'4 } \\\\ { c\'4 } >> r2.', {});
    expect(merged.diagnostics).toHaveLength(0);
    const mergedHeads = merged.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    const mergedStems = merged.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem',
    );
    expect(mergedHeads).toHaveLength(1);
    expect(mergedStems).toHaveLength(2);
    expect(mergedStems.some((s) => s.y2 > s.y1)).toBe(true);
    expect(mergedStems.some((s) => s.y2 < s.y1)).toBe(true);

    const split = compile('\\clef treble \\time 4/4 << { c\'2 r2 } \\\\ { c\'4 r4 r2 } >>', {});
    expect(split.diagnostics).toHaveLength(0);
    const splitHeads = split.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead')
      .sort((a, b) => a.x - b.x);
    expect(splitHeads).toHaveLength(2);
    expect(boxesOverlap2D(splitHeads[0]!.bbox, splitHeads[1]!.bbox)).toBe(false);
  });

  it('aligns standard 2nd stems collinearly and shifts crossed voices to clear stems', () => {
    const second = compile('\\clef treble << { e\'4 r4 r2 } \\\\ { d\'4 r4 r2 } >>', {});
    expect(second.diagnostics).toHaveLength(0);
    const stems = second.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem',
    );
    const heads = second.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead')
      .sort((a, b) => a.x - b.x);
    expect(stems).toHaveLength(2);
    expect(heads).toHaveLength(2);
    // Voice 2 d' shifted right so both stems share exact X coordinate (collinear stems)
    expect(Math.abs(stems[0]!.x1 - stems[1]!.x1)).toBeLessThan(0.01);
    expect(heads[1]!.x - heads[0]!.x).toBeGreaterThan(0.9);

    const crossed = compile('\\clef treble << { c\'4 r4 r2 } \\\\ { e\'4 r4 r2 } >>', {});
    expect(crossed.diagnostics).toHaveLength(0);
    const cHeads = crossed.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead')
      .sort((a, b) => a.x - b.x);
    const cStems = crossed.layout.items
      .filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem')
      .sort((a, b) => a.x1 - b.x1);
    expect(cHeads).toHaveLength(2);
    expect(cStems).toHaveLength(2);
    // Voice 2 (higher e', stem down) stays left; Voice 1 (lower c', stem up) shifts cleanly right
    expect(cHeads[0]!.y).toBeGreaterThan(cHeads[1]!.y);
    expect(cHeads[1]!.bbox.minX).toBeGreaterThan(cHeads[0]!.bbox.maxX);
  });

  it('prevents cross-voice accidental and rest collisions', () => {
    const acc = compile('\\clef treble << { fis\'4 r4 r2 } \\\\ { dis\'4 r4 r2 } >>', {});
    expect(acc.diagnostics).toHaveLength(0);
    const accidentals = acc.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental',
    );
    expect(accidentals).toHaveLength(2);
    expect(boxesOverlap2D(accidentals[0]!.bbox, accidentals[1]!.bbox)).toBe(false);

    const rests = compile('\\clef treble \\time 2/4 << { r4 e\'4 } \\\\ { c\'4 r4 } >>', {});
    expect(rests.diagnostics).toHaveLength(0);
    const restGlyphs = rests.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest')
      .sort((a, b) => a.x - b.x);
    expect(restGlyphs).toHaveLength(2);
    expect(restGlyphs[0]!.y).toBeGreaterThan(0.5);
    expect(restGlyphs[1]!.y).toBeLessThan(-0.5);
  });

  it('lays out Grand Staff with synchronized preamble, parametric brace, connected barlines, and dynamic inter-staff distance', () => {
    const gs = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\key g \\major \\time 3/4 |: d''4 g'2 :| }
        \\staff { \\clef bass \\key g \\major \\time 3/4 |: b2. :| }
      }`,
      {},
    );
    expect(gs.diagnostics).toHaveLength(0);

    const braces = gs.layout.items.filter((i): i is BraceShape => i.kind === 'brace');
    expect(braces).toHaveLength(1);
    expect(braces[0]!.bbox.minX).toBeGreaterThanOrEqual(0);
    expect(braces[0]!.bbox.maxY).toBeGreaterThan(1.5);
    expect(braces[0]!.bbox.minY).toBeLessThan(-11.5);

    const timeSigs = gs.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'timeSig',
    );
    expect(timeSigs).toHaveLength(4);
    // Treble & bass 3/4 centers share identical horizontal coordinate
    expect(Math.abs(timeSigs[0]!.x - timeSigs[2]!.x)).toBeLessThan(1e-6);

    const repeatDots = gs.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot',
    );
    // |: (2 dots per staff = 4) + :| (2 dots per staff = 4) = 8 repeat dots total
    expect(repeatDots).toHaveLength(8);

    // Connected barlines span full height from bottom staff to top staff
    const barlines = gs.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'barline',
    );
    expect(barlines.some((b) => b.y2 - b.y1 > 13.0)).toBe(true);

    // Dynamic inter-staff spacing expands past default 10.0 sp when opposing ledger lines face inward
    const wide = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\time 4/4 f1 }
        \\staff { \\clef bass \\time 4/4 g'1 }
      }`,
      {},
    );
    expect(wide.diagnostics).toHaveLength(0);
    const staffYs = wide.layout.systems![0]!.staffCenterYs;
    expect(staffYs[0]! - staffYs[1]!).toBeGreaterThan(10.5);
  });

  it('reconciles staff-wide beat-ordered accidentals across v1/v2 polyphony (cross-voice cancellation, simultaneous clash, ties, grace)', () => {
    // 1. Voice 1 fis'4 followed on beat 1 by Voice 2 f'4 -> natural sign displayed on f'4, MIDI 66 -> 65
    const v1ThenV2 = compile("<< { fis'4 r4 r2 } \\\\ { r4 f'4 r2 } >> |.", {});
    expect(v1ThenV2.diagnostics).toHaveLength(0);
    const v1v2M = v1ThenV2.ir.measures[0]!;
    const v1Ev = v1v2M.voices[0]!.events[0]!;
    const v2Ev = v1v2M.voices[1]!.events[1]!;
    expect(v1Ev.kind === 'notes' && v1Ev.notes[0]!.midi).toBe(66);
    expect(v1Ev.kind === 'notes' && v1Ev.notes[0]!.displayedAccidental).toBe(1);
    expect(v2Ev.kind === 'notes' && v2Ev.notes[0]!.midi).toBe(65);
    expect(v2Ev.kind === 'notes' && v2Ev.notes[0]!.displayedAccidental).toBe(0);

    // 2. Reverse order: Voice 2 fis'4 followed by Voice 1 f'4 -> natural sign displayed on Voice 1 f'4
    const v2ThenV1 = compile("<< { r4 f'4 r2 } \\\\ { fis'4 r4 r2 } >> |.", {});
    expect(v2ThenV1.diagnostics).toHaveLength(0);
    const revV1 = v2ThenV1.ir.measures[0]!.voices[0]!.events[1]!;
    expect(revV1.kind === 'notes' && revV1.notes[0]!.displayedAccidental).toBe(0);

    // 3. Same accidental across voices in the same bar -> Voice 2 suppresses redundant sharp
    const sameAcc = compile("<< { fis'4 r4 r2 } \\\\ { r4 fis'4 r2 } >> |.", {});
    const sameV2 = sameAcc.ir.measures[0]!.voices[1]!.events[1]!;
    expect(sameV2.kind === 'notes' && sameV2.notes[0]!.displayedAccidental).toBeNull();

    // 4. Simultaneous opposing alterations -> both voices show explicit signs and subsequent f'4 re-states natural
    const clash = compile("<< { fis'4 f'4 r2 } \\\\ { f'4 r4 r2 } >> |.", {});
    const clashM = clash.ir.measures[0]!;
    const cV1b0 = clashM.voices[0]!.events[0]!;
    const cV1b1 = clashM.voices[0]!.events[1]!;
    const cV2b0 = clashM.voices[1]!.events[0]!;
    expect(cV1b0.kind === 'notes' && cV1b0.notes[0]!.displayedAccidental).toBe(1);
    expect(cV2b0.kind === 'notes' && cV2b0.notes[0]!.displayedAccidental).toBe(0);
    expect(cV1b1.kind === 'notes' && cV1b1.notes[0]!.displayedAccidental).toBe(0);

    // 5. Same-bar tie vs cross-voice cancellation: tied note suppresses, later untied fis'4 re-states sharp
    const tieCancel = compile("<< { fis'4~ fis'4 fis'4 r4 } \\\\ { r4 f'4 r2 } >> |.", {});
    const tcV1 = tieCancel.ir.measures[0]!.voices[0]!.events;
    expect(tcV1[1]!.kind === 'notes' && tcV1[1]!.notes[0]!.displayedAccidental).toBeNull();
    expect(tcV1[2]!.kind === 'notes' && tcV1[2]!.notes[0]!.displayedAccidental).toBe(1);

    // 6. Cross-bar tie suppressed into bar 2 sets courtesy for other voice's natural f'4
    const crossTie = compile("<< { fis'2~ | fis'4 r4 r2 } \\\\ { r2 | r4 f'4 r2 } >> |.", {});
    const ctM1V2 = crossTie.ir.measures[1]!.voices[1]!.events[1]!;
    expect(ctM1V2.kind === 'notes' && ctM1V2.notes[0]!.displayedAccidental).toBe(0);
    expect(ctM1V2.kind === 'notes' && ctM1V2.notes[0]!.cautionary).toBe(true);

    // 7. Inline prefix fis'4 before polyphony with rest-only voice 2 -> natural sign displayed on f'4
    const prefixRestV2 = compile("fis'4 << { f'4 r2 } \\\\ { r1 } >> |.", {});
    expect(prefixRestV2.diagnostics).toHaveLength(0);
    const prV1 = prefixRestV2.ir.measures[0]!.voices[0]!.events;
    expect(prV1[0]!.kind === 'notes' && prV1[0]!.notes[0]!.midi).toBe(66);
    expect(prV1[1]!.kind === 'notes' && prV1[1]!.notes[0]!.midi).toBe(65);
    expect(prV1[1]!.kind === 'notes' && prV1[1]!.notes[0]!.displayedAccidental).toBe(0);

    // 8. Simultaneous polyphonic grace notes share grace step -> both keep sharp & clash marks conflict
    const simGrace = compile("<< { \\grace { fis'16 } d'4 r2. } \\\\ { \\grace { fis'16 } e'4 r2. } >> |.", {});
    expect(simGrace.diagnostics).toHaveLength(0);
    const sgM = simGrace.ir.measures[0]!;
    const sgG1 = sgM.voices[0]!.events[0]!;
    const sgG2 = sgM.voices[1]!.events[0]!;
    expect(sgG1.kind === 'notes' && sgG1.gracePrefix?.[0]!.notes[0]!.displayedAccidental).toBe(1);
    expect(sgG2.kind === 'notes' && sgG2.gracePrefix?.[0]!.notes[0]!.displayedAccidental).toBe(1);

    const clashGrace = compile("<< { \\grace { fis'16 } d'4 f'4 r2 } \\\\ { \\grace { f'16 } e'4 r4 r2 } >> |.", {});
    const cgM = clashGrace.ir.measures[0]!;
    const cgV1 = cgM.voices[0]!.events[0]!;
    const cgV2 = cgM.voices[1]!.events[0]!;
    const cgFollow = cgM.voices[0]!.events[1]!;
    expect(cgV1.kind === 'notes' && cgV1.gracePrefix?.[0]!.notes[0]!.displayedAccidental).toBe(1);
    expect(cgV2.kind === 'notes' && cgV2.gracePrefix?.[0]!.notes[0]!.displayedAccidental).toBe(0);
    expect(cgFollow.kind === 'notes' && cgFollow.notes[0]!.displayedAccidental).toBe(0);
  });
});
