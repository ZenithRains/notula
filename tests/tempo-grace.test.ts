import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  buildPlaybackTimeline,
  compile,
  compileMicro,
  emitSvg,
  emitSvgHast,
  layoutScore,
  parse,
  renderToString,
  type BezierCurveShape,
  type GlyphBox,
  type HastElementNode,
  type LineShape,
  type PolygonShape,
  type TextBox,
} from '../src/index.js';
import { GRACE_CONSTANTS } from '../src/layout/grace.js';
import { buildTempoMarkLocalItems, layoutTempoMarks } from '../src/layout/annotations.js';
import type { TempoMarkIR } from '../src/ir/types.js';
import { rational } from '../src/core/rational.js';

function collectHastElements(node: HastElementNode): HastElementNode[] {
  const out: HastElementNode[] = [node];
  for (const child of node.children) {
    if (child.type === 'element') {
      out.push(...collectHastElements(child));
    }
  }
  return out;
}

describe('Cycle 6: Grace-Group Engraving & Discrete Tempo Markings', () => {
  it('engraves mixed grace durations, dots, manual [ ] splits, and host accidental clearance (GRC-02, GRC-03)', () => {
    // 1. Mixed 8th + two 16ths -> 1 primary beam + 1 secondary beam over 16th pair only
    const mixed816 = compile("\\clef treble \\time 4/4 \\grace { c'8 d'16 e'16 } f'1 |.", {});
    expect(mixed816.diagnostics).toHaveLength(0);
    const beams816 = mixed816.layout.items.filter(
      (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam'
    );
    expect(beams816).toHaveLength(2);
    const secXs = beams816[1]!.points.map((p) => p.x);
    const secMinX = Math.min(...secXs);
    const secMaxX = Math.max(...secXs);
    const graceStems = mixed816.layout.items
      .filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem' && Boolean(i.sourceId?.startsWith('grc-')))
      .sort((a, b) => a.x1 - b.x1);
    expect(graceStems).toHaveLength(3);
    expect(secMinX).toBeGreaterThan(graceStems[0]!.x1 + 0.05);
    expect(secMaxX).toBeCloseTo(graceStems[2]!.x1, 3);

    // 2. Mixed quarter + 8th -> NO beam; quarter has stem + no flag, 8th has stem + flag8thUp
    const quarterEighth = compile("\\clef treble \\time 4/4 \\grace { c'4 d'8 } e'1 |.", {});
    expect(quarterEighth.diagnostics).toHaveLength(0);
    expect(quarterEighth.layout.items.some((i) => i.kind === 'polygon' && i.role === 'beam')).toBe(false);
    const qeFlags = quarterEighth.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'flag'
    );
    expect(qeFlags).toHaveLength(1);
    expect(qeFlags[0]!.glyphName).toBe('flag8thUp');
    expect(qeFlags[0]!.scale).toBeCloseTo(GRACE_CONSTANTS.scale, 6);
    const qeStems = quarterEighth.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem' && Boolean(i.sourceId?.startsWith('grc-'))
    );
    expect(qeStems).toHaveLength(2);

    // 3. Whole + half grace -> whole has 0 stems, half has 1 stem & 0 flags
    const wholeHalf = compile("\\clef treble \\time 4/4 \\grace { c'1 d'2 } e'1 |.", {});
    expect(wholeHalf.diagnostics).toHaveLength(0);
    const whHeads = wholeHalf.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
    );
    expect(whHeads.map((h) => h.glyphName)).toEqual(['noteheadWhole', 'noteheadHalf']);
    const whStems = wholeHalf.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem' && Boolean(i.sourceId?.startsWith('grc-'))
    );
    expect(whStems).toHaveLength(1);

    // 4. Dotted grace -> scaled augmentationDot avoiding staff lines and clearing subsequent notehead
    const dottedGrace = compile("\\clef treble \\time 4/4 \\grace { b'8. c''16 } d''1 |.", {});
    expect(dottedGrace.diagnostics).toHaveLength(0);
    const gDots = dottedGrace.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dot' && Boolean(i.sourceId?.startsWith('grc-'))
    );
    expect(gDots).toHaveLength(1);
    expect(gDots[0]!.scale).toBeCloseTo(GRACE_CONSTANTS.scale, 6);
    // b4 sits on middle line (y = 0); DOT-01 lifts dot to y = +0.5 sp off the staff line
    expect(gDots[0]!.y).toBeCloseTo(0.5, 6);
    const dgHeads = dottedGrace.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1)
      .sort((a, b) => a.bbox.minX - b.bbox.minX);
    expect(gDots[0]!.bbox.maxX).toBeLessThan(dgHeads[1]!.bbox.minX);

    // 5. Manual [ ] split + true \hl duration/bracket inheritance (within one block) vs two blocks on ONE host
    const splitRes = compile(
      "\\clef treble \\time 4/4 \\grace { \\hl red { e'16[ f' } g'] a' } b'4 \\grace { c'8 } d'4 r2 |.",
      {}
    );
    expect(splitRes.diagnostics).toHaveLength(0);
    const hostB4 = splitRes.ir.measures[0]!.events[0]!;
    if (hostB4.kind !== 'notes') throw new Error('expected note');
    expect(hostB4.gracePrefix).toHaveLength(4);
    expect(hostB4.gracePrefix!.map((g) => g.baseDen)).toEqual([16, 16, 16, 16]);
    expect(hostB4.gracePrefix![0]!.highlight).toBe('red');
    expect(hostB4.gracePrefix![1]!.highlight).toBe('red');
    expect(hostB4.gracePrefix![2]!.highlight).toBeUndefined();
    expect(hostB4.gracePrefix![1]!.graceBeamGroup).toBe(hostB4.gracePrefix![0]!.graceBeamGroup);
    expect(hostB4.gracePrefix![2]!.graceBeamGroup).toBe(hostB4.gracePrefix![0]!.graceBeamGroup);
    expect(hostB4.gracePrefix![3]!.graceBeamGroup).toBeUndefined();
    const a16Flag = splitRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'flag' && i.sourceId === hostB4.gracePrefix![3]!.id
    );
    expect(a16Flag?.glyphName).toBe('flag16thUp');

    // Two consecutive grace blocks sharing ONE host reset duration/blockId and keep separate beams
    const twoBlocksOneHost = analyze(
      parse("\\clef treble \\time 4/4 \\grace { c'4 } \\grace { d' } e'4 \\grace { c'16 d'16 } \\grace { e'16 f'16 } g'4 r2 |.")
    );
    const hostE4 = twoBlocksOneHost.measures[0]!.events[0]!;
    const hostG4 = twoBlocksOneHost.measures[0]!.events[1]!;
    if (hostE4.kind !== 'notes' || hostG4.kind !== 'notes') throw new Error('expected notes');
    expect(hostE4.gracePrefix![0]!.baseDen).toBe(4);
    expect(hostE4.gracePrefix![1]!.baseDen).toBe(8);
    expect(hostE4.gracePrefix![1]!.graceBlockId).not.toBe(hostE4.gracePrefix![0]!.graceBlockId);
    expect(hostG4.gracePrefix![0]!.graceBeamGroup).not.toBe(hostG4.gracePrefix![2]!.graceBeamGroup);

    // P2 #3 & P2 #4: Metric-derived stemThickness*0.75, 3.5*0.65 rise for 32nd, beam-centerline clip, and legacy IR auto-beam
    const customStemMetrics = {
      ...BRAVURA_METRICS,
      engravingDefaults: { ...BRAVURA_METRICS.engravingDefaults, stemThickness: 0.2 },
    };
    const cmRes = compile("\\clef treble \\time 4/4 \\grace { c'8 d'16 } e'4 \\grace { g''32 } a''4 r2 |.", {
      metrics: customStemMetrics,
    });
    const cmStems = cmRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem' && Boolean(i.sourceId?.startsWith('grc-'))
    );
    expect(cmStems.every((s) => Math.abs(s.thickness - 0.15) < 1e-6)).toBe(true);
    const high32Head = cmRes.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.sourceId === 'grc-3'
    )!;
    expect(cmStems[2]!.y2 - high32Head.y).toBeCloseTo(2.275, 3);
    const firstBeam = cmRes.layout.items.find((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam')!;
    expect(cmStems[0]!.y2).toBeCloseTo((firstBeam.points[0]!.y + firstBeam.points[3]!.y) / 2, 5);

    const legacyIr = analyze(parse("\\clef treble \\time 4/4 \\grace { c'8 d'8 } e'1 |."));
    const legacyHost = legacyIr.measures[0]!.events[0]!;
    if (legacyHost.kind !== 'notes') throw new Error('expected note');
    const strippedIr = {
      ...legacyIr,
      staves: [
        {
          ...legacyIr.staves[0]!,
          measures: [
            {
              ...legacyIr.measures[0]!,
              voices: [
                {
                  ...legacyIr.measures[0]!.voices[0]!,
                  events: [
                    {
                      ...legacyHost,
                      gracePrefix: legacyHost.gracePrefix!.map(({ graceBlockId: _b, graceBeamGroup: _g, ...rest }) => rest),
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const legacyTree = layoutScore(strippedIr, {});
    expect(legacyTree.items.some((i) => i.kind === 'polygon' && i.role === 'beam')).toBe(true);

    // Invalid manual beam diagnostics inside grace blocks
    expect(analyze(parse("\\grace { c'8[[ d'8] } e'1")).diagnostics.some((d) => d.code === 'IR_NESTED_BEAM')).toBe(true);
    expect(analyze(parse("\\grace { c'8] d'8 } e'1")).diagnostics.some((d) => d.code === 'IR_UNMATCHED_BEAM_CLOSE')).toBe(true);
    expect(analyze(parse("\\grace { c'8[ d'8 } e'1")).diagnostics.some((d) => d.code === 'IR_UNCLOSED_BEAM')).toBe(true);
    expect(analyze(parse("\\grace { c'4[ d'8] } e'1")).diagnostics.some((d) => d.code === 'IR_BEAM_INVALID_START')).toBe(true);

    // 6. Acciaccatura slashes (1 per block) & >= 0.45 sp clearance from host chromatic accidental (fis')
    const accMulti = compile(
      "\\clef treble \\time 4/4 \\acciaccatura { g'8. a'16 } fis'1 |.",
      {}
    );
    expect(accMulti.diagnostics).toHaveLength(0);
    const slashes = accMulti.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'graceSlash'
    );
    expect(slashes).toHaveLength(1);
    const hostAcc = accMulti.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
    )!;
    const allGraceItems = accMulti.layout.items.filter(
      (i) =>
        (i.kind === 'glyph' && (i.sourceId?.startsWith('grc-') || (i.role === 'notehead' && i.scale < 1))) ||
        (i.kind === 'line' && (i.role === 'graceSlash' || i.sourceId?.startsWith('grc-'))) ||
        (i.kind === 'polygon' && i.role === 'beam')
    );
    let maxGraceRightInk = -Infinity;
    for (const item of allGraceItems) {
      if (item.kind === 'glyph') maxGraceRightInk = Math.max(maxGraceRightInk, item.bbox.maxX);
      else if (item.kind === 'line') {
        maxGraceRightInk = Math.max(maxGraceRightInk, item.x1 + item.thickness / 2, item.x2 + item.thickness / 2);
      } else if (item.kind === 'polygon') {
        for (const p of item.points) maxGraceRightInk = Math.max(maxGraceRightInk, p.x);
      }
    }
    expect(hostAcc.bbox.minX - maxGraceRightInk).toBeGreaterThanOrEqual(GRACE_CONSTANTS.toHostGap - 1e-6);

    const accSingle16 = compile("\\clef treble \\time 4/4 \\acciaccatura { g'16 } fis'1 |.", {});
    expect(accSingle16.layout.items.filter((i) => i.kind === 'line' && i.role === 'graceSlash')).toHaveLength(1);
  });

  it('parses and validates \\tempo marks with recovery and IR scoping rules (TEMPO-01)', () => {
    const okIr = analyze(
      parse(
        "\\clef treble \\time 4/4 \\tempo \"Allegro\" 4 = 120 c'8 \\tempo \"Meno mosso\" 4. = 66 d'8 e'4 f'2 | \\tempo \"Andante\" g'1 |."
      )
    );
    expect(okIr.diagnostics).toHaveLength(0);
    // \tempo does not disturb note duration inheritance (c'8 -> d'8)
    expect(okIr.measures[0]!.events[0]!.duration.den).toBe(8);
    expect(okIr.measures[0]!.events[1]!.duration.den).toBe(8);
    expect(okIr.tempos).toHaveLength(3);
    expect(okIr.tempos![0]!).toMatchObject({
      measureIndex: 0,
      text: 'Allegro',
      beatUnit: 4,
      beatDots: 0,
      bpm: 120,
      quarterBpm: 120,
    });
    expect(okIr.tempos![1]!).toMatchObject({
      measureIndex: 0,
      text: 'Meno mosso',
      beatUnit: 4,
      beatDots: 1,
      bpm: 66,
      quarterBpm: 99,
    });
    expect(okIr.tempos![2]!).toMatchObject({
      measureIndex: 1,
      text: 'Andante',
    });
    expect(okIr.tempos![2]!.quarterBpm).toBeUndefined();

    // Lexer newline, CR, CRLF & trailing backslash recovery on unterminated tempo string keeps following line playable & emits NO tempo
    for (const unclosed of [
      "\\clef treble \\time 4/4 \\tempo \"Allegro\nc'4 d'4 e'4 f'4 |.",
      "\\clef treble \\time 4/4 \\tempo \"Allegro\rc'4 d'4 e'4 f'4 |.",
      "\\clef treble \\time 4/4 \\tempo \"Adagio\\\nc'4 d'4 e'4 f'4 |.",
      "\\clef treble \\time 4/4 \\tempo \"Adagio\\\r\nc'4 d'4 e'4 f'4 |.",
    ]) {
      const uRes = compile(unclosed, {});
      expect(uRes.diagnostics.some((d) => d.code === 'LEX_UNCLOSED_STRING')).toBe(true);
      expect(uRes.diagnostics.some((d) => d.code === 'PARSE_INVALID_TEMPO')).toBe(true);
      expect(uRes.ir.tempos).toBeUndefined();
      expect(uRes.ir.measures[0]!.events).toHaveLength(4);
    }

    // Malformed metronome forms & stray illegal characters fail loudly (no text-only fallback & no trailing .5/+ install) and preserve next note
    for (const bad of [
      "\\tempo \"Allegro\" 4 = c'4 d'4 e'4 f'4 |.",
      "\\tempo \"Allegro\" 3 = 120 c'4 d'4 e'4 f'4 |.",
      "\\tempo \"Adagio\" 4 = 120.5 c'4 d'4 e'4 f'4 |.",
      "\\tempo \"Adagio\" 4 = 120+ c'4 d'4 e'4 f'4 |.",
      "\\tempo \"Adagio\" + c'4 d'4 e'4 f'4 |.",
      "\\tempo \"Adagio\" / 4 = 120 c'4 d'4 e'4 f'4 |.",
      "\\tempo 4.. = 120 c'4 d'4 e'4 f'4 |.",
      "\\tempo \"\" c'4 d'4 e'4 f'4 |.",
      "\\tempo c'4 d'4 e'4 f'4 |.",
    ]) {
      const res = compile(bad, {});
      expect(res.diagnostics.some((d) => d.code === 'PARSE_INVALID_TEMPO')).toBe(true);
      expect(res.ir.tempos).toBeUndefined();
      expect(res.ir.measures[0]!.events).toHaveLength(4);
    }
    const plusBad = compile("\\tempo \"Adagio\" 4 = 120+ c'4 d'4 e'4 f'4 |.", {});
    expect(plusBad.diagnostics.some((d) => d.code === 'LEX_UNEXPECTED_CHAR')).toBe(true);

    // P2 #1 (task-2881): Preceding \grace prefix survives across \tempo and attaches cleanly to the following host note
    const graceBeforeTempo = analyze(parse("\\clef treble \\time 4/4 \\grace { c'8 } \\tempo 4 = 120 d'1 |."));
    expect(graceBeforeTempo.diagnostics).toHaveLength(0);
    expect(graceBeforeTempo.tempos).toHaveLength(1);
    const gbHost = graceBeforeTempo.measures[0]!.events[0]!;
    if (gbHost.kind !== 'notes') throw new Error('expected note');
    expect(gbHost.gracePrefix).toHaveLength(1);

    // P2 #2 (task-2757): Zero-duration \tempo before | on full measure preserves explicit barline (no IR_STRAY_BARLINE)
    const zeroDurBarTempo = analyze(parse("\\clef treble \\time 2/4 c'2 \\tempo 4 = 120 | d'2 |."));
    expect(zeroDurBarTempo.diagnostics).toHaveLength(0);
    expect(zeroDurBarTempo.measures[0]!.explicitBarline).toBe(true);
    expect(zeroDurBarTempo.tempos).toHaveLength(1);
    expect(zeroDurBarTempo.tempos![0]!.measureIndex).toBe(1);
    expect(zeroDurBarTempo.tempos![0]!.beatStart).toEqual(rational(0, 1));

    // P1 #2 (task-2757): Synchronized staves check prevents false IR_STRAY_TEMPO in Grand Staff
    const gsCrossTempo = analyze(
      parse("\\grandStaff { \\staff { \\cadenzaOn c'2 \\tempo 4 = 60 |. } \\staff { \\clef bass c2 d2 |. } }")
    );
    expect(gsCrossTempo.diagnostics.some((d) => d.code === 'IR_STRAY_TEMPO')).toBe(false);
    expect(gsCrossTempo.tempos).toHaveLength(1);
    const gsTl = buildPlaybackTimeline(gsCrossTempo);
    expect(gsTl.events.find((e) => e.midi === 50)!.durationSec).toBeCloseTo(2.0, 6);

    // IR context guards: non-top-staff, polyphony, tuplet, grace, conflict, stray EOF
    const nonTop = analyze(
      parse("\\grandStaff { \\staff { c'1 |. } \\staff { \\clef bass \\tempo 4 = 100 c1 |. } }")
    );
    expect(nonTop.diagnostics.some((d) => d.code === 'IR_TEMPO_NON_TOP_STAFF')).toBe(true);
    expect(nonTop.tempos).toBeUndefined();

    expect(
      analyze(parse("<< { \\tempo 4 = 120 c'1 } \\\\ { c1 } >> |.")).diagnostics.some(
        (d) => d.code === 'IR_TEMPO_INVALID_CONTEXT'
      )
    ).toBe(true);
    expect(
      analyze(parse("\\tuplet 3/2 { \\tempo 4 = 120 c'8 d'8 e'8 } r4 r2 |.")).diagnostics.some(
        (d) => d.code === 'IR_TEMPO_INVALID_CONTEXT'
      )
    ).toBe(true);
    expect(
      analyze(parse("\\grace { \\tempo 4 = 120 c'8 } d'1 |.")).diagnostics.some(
        (d) => d.code === 'IR_TEMPO_INVALID_CONTEXT'
      )
    ).toBe(true);

    const conflict = analyze(parse("\\tempo 4 = 120 \\tempo \"Presto\" 4 = 160 c'1 |."));
    expect(conflict.diagnostics.some((d) => d.code === 'IR_TEMPO_CONFLICT')).toBe(true);
    expect(conflict.tempos).toHaveLength(1);
    expect(conflict.tempos![0]!.bpm).toBe(120);

    const stray = analyze(parse("c'1 |. \\tempo 4 = 120"));
    expect(stray.diagnostics.some((d) => d.code === 'IR_STRAY_TEMPO')).toBe(true);
    expect(stray.tempos).toBeUndefined();
  });

  it('lays out tempo marks with exact SMuFL metNote anchors, collision clearance, wrap anchoring, and compact suppression (TEMPO-02, TEMPO-03)', () => {
    // 1. Measure 0 beat 0 anchors at timeSigMinX; mid-measure and wrapped marks clear slur/fermata/annotation
    const score =
      "\\clef treble \\time 4/4 \\tempo \"Allegro <rit.> & \" 4 = 120 c''4(\\fermata^\"marc.\" d''4 e''4 f''4) | \\break \\tempo 4. = 66 g''4 a''4 b''4 c'''4 |.";
    const res = compile(score, { metrics: BRAVURA_METRICS });
    expect(res.diagnostics).toHaveLength(0);

    const tree = res.layout;
    const tempoTexts = tree.items.filter(
      (i): i is TextBox => i.kind === 'text' && i.role === 'tempoText'
    );
    const tempoGlyphs = tree.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tempoGlyph'
    );
    expect(tempoTexts.length).toBeGreaterThanOrEqual(3);
    expect(tempoGlyphs.some((g) => g.glyphName === 'metNoteQuarterUp')).toBe(true);
    expect(tempoGlyphs.some((g) => g.glyphName === 'metAugmentationDot')).toBe(true);

    const bar0TimeSig = tree.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'timeSig'
    );
    const timeSigMinX = Math.min(...bar0TimeSig.map((g) => g.bbox.minX));
    expect(tempoTexts[0]!.x).toBeCloseTo(timeSigMinX, 4);
    expect(tempoTexts[0]!.bold).toBe(true);

    // Tempo 0 sits >= 0.85 sp above highest fermata / annotation on bar 0 AND >= 3.2 sp floor
    const fermata = tree.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation' && i.glyphName === 'fermataAbove'
    )!;
    const aboveAnn = tree.items.find(
      (i): i is TextBox => i.kind === 'text' && i.role === 'analysisAbove'
    )!;
    const bar0TempoMinY = Math.min(tempoTexts[0]!.bbox.minY, tempoTexts[1]!.bbox.minY);
    expect(bar0TempoMinY).toBeGreaterThanOrEqual(3.2 - 1e-6);
    expect(bar0TempoMinY - fermata.bbox.maxY).toBeGreaterThanOrEqual(0.85 - 1e-6);
    expect(bar0TempoMinY - aboveAnn.bbox.maxY).toBeGreaterThanOrEqual(0.85 - 1e-6);
    expect(tree.maxY).toBeGreaterThanOrEqual(tempoTexts[0]!.bbox.maxY - 1e-6);

    // 2. Omitted in compact & micro modes
    const compactRes = compile("\\tempo \"Allegro\" 4 = 120 c'4 d'4 |", { mode: 'compact' });
    expect(compactRes.layout.items.some((i) => i.role === 'tempoText' || i.role === 'tempoGlyph')).toBe(false);
    expect(compileMicro("\\note 4 = 120").tree.items.length).toBeGreaterThan(0);

    // 3. Consecutive tempos reserve horizontal gap in compile(), while overlapping anchors force vertical stagger
    const crowded = compile("\\clef treble \\time 4/4 \\tempo \"Allegro molto\" 4 = 140 c'16 \\tempo \"Adagio\" 4 = 52 d'16 e'8 r2. |.", {});
    const tBoxes = crowded.layout.items.filter(
      (i): i is TextBox => i.kind === 'text' && i.role === 'tempoText'
    );
    const t1MaxX = Math.max(tBoxes[0]!.bbox.maxX, tBoxes[1]!.bbox.maxX);
    expect(tBoxes[2]!.bbox.minX).toBeGreaterThanOrEqual(t1MaxX + 0.75 - 1e-6);

    const overlapIr = analyze(parse("\\clef treble \\time 4/4 \\tempo \"Allegro molto\" 4 = 140 c'4 \\tempo \"Adagio\" 4 = 52 d'4 e'2 |."));
    const [ov1, ov2] = overlapIr.tempos!;
    const staggered = layoutTempoMarks(
      [
        { tempo: ov1!, anchorX: 6, local: buildTempoMarkLocalItems(ov1!, BRAVURA_METRICS) },
        { tempo: ov2!, anchorX: 8, local: buildTempoMarkLocalItems(ov2!, BRAVURA_METRICS) },
      ],
      [],
      BRAVURA_METRICS
    );
    const stText = staggered.filter((i): i is TextBox => i.kind === 'text');
    const ov1MaxY = Math.max(stText[0]!.bbox.maxY, stText[1]!.bbox.maxY);
    expect(stText[2]!.bbox.minX).toBeLessThan(Math.max(stText[0]!.bbox.maxX, stText[1]!.bbox.maxX));
    expect(stText[2]!.bbox.minY).toBeGreaterThanOrEqual(ov1MaxY + 0.85 - 1e-6);

    // P2 #1 (task-2757): True cubic slur extremum maintains >= 0.85 sp clearance
    const slurTempo = compile("\\clef treble \\time 4/4 \\tempo \"Allegro molto\" c'4( f''4 g'4) r4 |.", {});
    const stBox = slurTempo.layout.items.find(
      (i): i is TextBox => i.kind === 'text' && i.role === 'tempoText'
    )!;
    const slurCurve = slurTempo.layout.items.find(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    )!;
    let slurMaxY = -Infinity;
    for (let s = 0; s <= 2000; s++) {
      const t = s / 2000;
      const u = 1 - t;
      const p = slurCurve.outer;
      const sy = u * u * u * p[0].y + 3 * u * u * t * p[1].y + 3 * u * t * t * p[2].y + t * t * t * p[3].y;
      if (sy > slurMaxY) slurMaxY = sy;
    }
    expect(stBox.bbox.minY - slurMaxY).toBeGreaterThanOrEqual(0.85 - 1e-6);

    // P1 #3 (task-2757) & P1 #2 (task-2881): Trailing tempo in cadenza anchors at closing barline AND counts toward system width/overflow
    const cadenzaEndTempo = compile("\\clef treble \\cadenzaOn c'4 \\tempo 4 = 60 | \\break d'4 |.", {});
    const cetHead = cadenzaEndTempo.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.sourceId === 'ev-1'
    )!;
    const cetGlyph = cadenzaEndTempo.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tempoGlyph'
    )!;
    expect(cetGlyph.bbox.minX).toBeGreaterThan(cetHead.bbox.maxX + 0.5);

    const trailingOverflow = compile(
      "\\clef treble \\cadenzaOn c'4 \\tempo \"Allegro molto assai\" | \\break d'4 |.",
      { maxWidth: 20, targetWidth: 20 }
    );
    const toBar0 = trailingOverflow.layout.items
      .filter((i): i is LineShape => i.kind === 'line' && i.role === 'barline' && i.y1 >= -2.5 && i.x1 > 5)
      .sort((a, b) => a.x1 - b.x1)[0]!;
    const toText = trailingOverflow.layout.items.find(
      (i): i is TextBox => i.kind === 'text' && i.role === 'tempoText'
    )!;
    expect(toText.x).toBeCloseTo(toBar0.x1 - toBar0.thickness / 2, 4);
    expect(trailingOverflow.layout.systems![0]!.width).toBeGreaterThanOrEqual(23);
    expect(trailingOverflow.layout.overflowed).toBe(true);

    // Width-driven wrapping (WITHOUT \break) re-anchors system-2 beat-0 tempo to system-2 slice
    const autoWrapTempo = compile(
      "\\clef treble \\time 4/4 c'4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 | \\tempo 4 = 120 d''4 e''4 f''4 g''4 |.",
      { maxWidth: 36 }
    );
    expect(autoWrapTempo.layout.systems!.length).toBeGreaterThanOrEqual(2);
    const awTempoGlyph = autoWrapTempo.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tempoGlyph'
    )!;
    const awTargetHead = autoWrapTempo.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.sourceId === 'ev-9'
    )!;
    expect(awTempoGlyph.x).toBeCloseTo(awTargetHead.bbox.minX, 3);

    // 4. SVG, Standalone Paths & HAST parity (escaping, bold 700, zero data-event-id)
    const fontSvg = renderToString(score, { standalone: false });
    const standaloneSvg = renderToString(score, { standalone: true });
    expect(fontSvg).toContain('notula-tempoText');
    expect(fontSvg).toContain('font-weight="700"');
    expect(fontSvg).toContain('Allegro &lt;rit.&gt; &amp;');
    expect(fontSvg).not.toContain('&amp;lt;');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-tempoGlyph"');
    expect(standaloneSvg).not.toMatch(/notula-tempo(?:Text|Glyph)[^>]*data-event-id=/);

    const hast = emitSvgHast(layoutScore(analyze(parse(score)), {}), { standalone: true });
    const els = collectHastElements(hast);
    const hasCls = (e: HastElementNode, cls: string): boolean => {
      const c = e.properties.className;
      return Array.isArray(c) ? c.includes(cls) : typeof c === 'string' && c.includes(cls);
    };
    const tempoTextEl = els.find((e) => hasCls(e, 'notula-tempoText'))!;
    expect(tempoTextEl.properties.fontWeight).toBe('700');
    expect(tempoTextEl.properties.dataEventId).toBeUndefined();
    expect(tempoTextEl.children[0]).toEqual({ type: 'text', value: 'Allegro <rit.> & (' });
    const tempoPathEl = els.find((e) => hasCls(e, 'notula-tempoGlyph'))!;
    expect(tempoPathEl.tagName).toBe('path');
    expect(tempoPathEl.properties.dataEventId).toBeUndefined();
    expect(emitSvg(tree, { standalone: true })).toContain('notula-tempoGlyph');

    // Wrapped second-system tempo anchors to wrapped measure-1 beat-0 column (not bar-0 pre-wrap column)
    const wrapSys1G = tree.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.sourceId === 'ev-5'
    )!;
    const wrapMetNote = tempoGlyphs.filter((g) => g.glyphName === 'metNoteQuarterUp').pop()!;
    expect(wrapMetNote.x).toBeCloseTo(wrapSys1G.bbox.minX, 3);
  });

  it('drives Web Audio playback with a piecewise-constant tempo clock, repeat restore, fermatas, hairpins, and BPM override (AUD-06)', () => {
    // 1. Golden test: quarter = 60 -> 1.0 s, quarter = 120 -> 0.5 s
    const golden1Ir = analyze(parse("\\clef treble \\time 4/4 \\tempo 4 = 60 c'4 \\tempo 4 = 120 d'4 e'4 f'4 |."));
    const tl1 = buildPlaybackTimeline(golden1Ir);
    expect(tl1.bpm).toBe(60);
    expect(tl1.events.map((e) => [e.startSec, e.durationSec])).toEqual([
      [0, 1.0],
      [1.0, 0.5],
      [1.5, 0.5],
      [2.0, 0.5],
    ]);
    expect(tl1.totalDurationSec).toBeCloseTo(2.5, 6);

    // 2. Golden test: 4. = 66 equals 99 quarter BPM
    const golden2Ir = analyze(parse("\\clef treble \\time 4/4 \\tempo 4. = 66 c'4 d'4 |."));
    const tl2 = buildPlaybackTimeline(golden2Ir);
    expect(tl2.bpm).toBe(99);
    expect(tl2.events[0]!.durationSec).toBeCloseTo(60 / 99, 6);
    expect(tl2.events[1]!.startSec).toBeCloseTo(60 / 99, 6);

    // 3. Text-only leaves active tempo in force; repeat restores pre-repeat tempo cleanly before pass 2 beat-0 mark
    const repIr = analyze(
      parse(
        "\\clef treble \\time 2/4 \\tempo \"Allegro\" 4 = 60 c'2 |: \\tempo \"Piu\" 4 = 120 d'2 | \\tempo \"text\" e'2 :|"
      )
    );
    const tlRep = buildPlaybackTimeline(repIr, { expandRepeats: true });
    // bar 0 (60 BPM): 2.0 s; bar 1 pass 1 (120 BPM): 1.0 s; bar 2 pass 1 (120 BPM): 1.0 s; bar 1 pass 2 restores 60 then applies 120 BPM -> 1.0 s; bar 2 pass 2 -> 1.0 s
    expect(tlRep.events.map((e) => e.durationSec)).toEqual([2.0, 1.0, 1.0, 1.0, 1.0]);

    const repRestoreNoB0Ir = analyze(
      parse("\\clef treble \\time 2/4 \\tempo 4 = 60 c'2 |: d'2 | \\tempo 4 = 120 e'2 :|")
    );
    const tlRepNoB0 = buildPlaybackTimeline(repRestoreNoB0Ir, { expandRepeats: true });
    // bar 0 c'2 = 2.0 s, pass 1 d'2 = 2.0 s (60 BPM), pass 1 e'2 = 1.0 s (120 BPM), pass 2 d'2 = 2.0 s (restored 60 BPM), pass 2 e'2 = 1.0 s
    expect(tlRepNoB0.events.map((e) => e.durationSec)).toEqual([2.0, 2.0, 1.0, 2.0, 1.0]);

    // 4. Fermata integrates across piecewise-constant tempo change before +0.5x hold, and hairpin/highlight sync
    const fermHpIr = analyze(
      parse("\\clef treble \\time 4/4 \\tempo 4 = 60 c'4\\p\\<\\fermata \\tempo 4 = 120 d'4 e'4 f'4\\f |.")
    );
    const tlFermHp = buildPlaybackTimeline(fermHpIr);
    // c'4 at 60 BPM: written 1.0 s + 0.5 s fermata hold -> 1.5 s sounding & released at 1.5 s; d'4 starts at 1.5 s with 0.5 s dur
    expect(tlFermHp.events[0]!.startSec).toBeCloseTo(0, 6);
    expect(tlFermHp.events[0]!.durationSec).toBeCloseTo(1.5, 6);
    expect(tlFermHp.events[1]!.startSec).toBeCloseTo(1.5, 6);
    expect(tlFermHp.events[1]!.durationSec).toBeCloseTo(0.5, 6);
    expect(tlFermHp.events[0]!.gainContour).toBeDefined();
    expect(tlFermHp.visualSpans[1]!.startSec).toBeCloseTo(1.5, 6);

    // Lower-staff fermata half note spanning a top-staff tempo change integrates across BOTH rates before +0.5x hold
    const crossStaffFerm = buildPlaybackTimeline(
      analyze(
        parse("\\grandStaff { \\staff { \\tempo 4 = 60 c'4 \\tempo 4 = 120 d'4 e'2 |. } \\staff { \\clef bass c2\\fermata g2 |. } }")
      )
    );
    const bassFerm = crossStaffFerm.events.find((e) => e.midi === 48)!;
    const bassSecond = crossStaffFerm.events.find((e) => e.midi === 55)!;
    expect(bassFerm.startSec).toBeCloseTo(0, 6);
    // written [0, 1/2]: [0, 1/4] at 60 BPM (1.0s) + [1/4, 1/2] at 120 BPM (0.5s) = 1.5s; hold = 0.75s -> sounding 2.25s, g2 at 2.25s!
    expect(bassFerm.durationSec).toBeCloseTo(2.25, 6);
    expect(bassSecond.startSec).toBeCloseTo(2.25, 6);
    expect(crossStaffFerm.totalDurationSec).toBeCloseTo(3.25, 6);

    // 5. Explicit options.bpm overrides piecewise score tempo uniformly
    const tlOverride = buildPlaybackTimeline(golden1Ir, { bpm: 120 });
    expect(tlOverride.bpm).toBe(120);
    expect(tlOverride.events.every((e) => Math.abs(e.durationSec - 0.5) < 1e-6)).toBe(true);
    // Avoid unused type import lint if TempoMarkIR unused
    const _tCheck: TempoMarkIR | undefined = golden1Ir.tempos?.[0];
    expect(_tCheck).toBeDefined();
  });
});
