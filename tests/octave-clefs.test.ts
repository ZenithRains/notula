import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  buildPlaybackTimeline,
  compile,
  layoutScore,
  parse,
  renderToString,
  type GlyphBox,
  type LineShape,
  type PolygonShape,
} from '../src/index.js';
import {
  buildKeySignatureGlyphSequence,
  CLEF_SPECS,
  KEY_FLAT_STEPS,
  KEY_SHARP_STEPS,
} from '../src/layout/staff.js';

function staffStepOf(y: number): number {
  return Math.round(y * 2);
}

describe('Octave-Transposing Clefs: CLEF-04', () => {
  it('parses unquoted and quoted octave clefs and rejects malformed or spaced forms without affecting postfixes', () => {
    for (const clef of ['treble_8', 'treble^8', 'bass_8', 'bass^8'] as const) {
      const unquoted = parse(`\\clef ${clef} c'4`);
      expect(unquoted.diagnostics).toHaveLength(0);
      expect(unquoted.statements[0]).toMatchObject({ kind: 'clef', clef });

      const quoted = parse(`\\clef "${clef}" c'4`);
      expect(quoted.diagnostics).toHaveLength(0);
      expect(quoted.statements[0]).toMatchObject({ kind: 'clef', clef });
    }

    for (const bad of [
      '\\clef alto_8 c\'4',
      '\\clef alto^8 c\'4',
      '\\clef tenor_8 c\'4',
      '\\clef tenor^8 c\'4',
      '\\clef treble_15 c\'4',
      '\\clef bass^15 c\'4',
      '\\clef treble_08 c\'4',
      '\\clef treble_ c\'4',
      '\\clef treble^ c\'4',
      '\\clef bass_ c\'4',
      '\\clef bass^ c\'4',
      '\\clef treble_ 8 c\'4',
      '\\clef treble^ 8 c\'4',
      '\\clef "alto_8" c\'4',
      '\\clef "treble_15" c\'4',
    ]) {
      const ast = parse(bad);
      expect(ast.diagnostics.some((d) => d.code === 'PARSE_UNKNOWN_CLEF')).toBe(true);
    }

    // Whitespace between base clef and _/^ leaves _/^ unconsumed for following tokens
    const spacedUnderscore = parse("\\clef treble _8 c'4");
    expect(spacedUnderscore.statements[0]).toMatchObject({ kind: 'clef', clef: 'treble' });
    expect(spacedUnderscore.diagnostics.some((d) => d.code === 'PARSE_UNEXPECTED_TOKEN')).toBe(true);

    const spacedCaret = parse("\\clef bass ^8 c'4");
    expect(spacedCaret.statements[0]).toMatchObject({ kind: 'clef', clef: 'bass' });
    expect(spacedCaret.diagnostics.some((d) => d.code === 'PARSE_UNEXPECTED_TOKEN')).toBe(true);

    // Note postfix ^3, _3, ^\deg "3" must remain unaffected
    const postfixAst = parse('\\clef treble_8 c\'4^3 d\'4_3 e\'4^\\deg "3" f\'4_\\deg "b6" |.');
    expect(postfixAst.diagnostics).toHaveLength(0);
    expect(postfixAst.statements[0]).toMatchObject({ kind: 'clef', clef: 'treble_8' });
    expect(postfixAst.statements[1]).toMatchObject({
      kind: 'note',
      fingerings: [{ digit: 3, placement: 'above' }],
    });
    expect(postfixAst.statements[2]).toMatchObject({
      kind: 'note',
      fingerings: [{ digit: 3, placement: 'below' }],
    });
    expect(postfixAst.statements[3]).toMatchObject({
      kind: 'note',
      scaleDegrees: [{ degree: 3, placement: 'above' }],
    });
    expect(postfixAst.statements[4]).toMatchObject({
      kind: 'note',
      scaleDegrees: [{ degree: 6, accidental: 'b', placement: 'below' }],
    });
  });

  it('computes exact LayoutTree staff steps across single notes, chords, grace notes, and beams', () => {
    const expectedSingle: Array<
      [
        'treble_8' | 'treble^8' | 'bass_8' | 'bass^8',
        string,
        number,
        number,
        string,
        number,
      ]
    > = [
      // [clef, dslPitch, expectedStaffStep, expectedLedgerCount, expectedGlyph, expectedClefY]
      ['treble_8', "c'4", 1, 0, 'gClef8vb', -1.0],
      ['treble_8', 'g4', -2, 0, 'gClef8vb', -1.0],
      ['treble_8', 'c4', -6, 1, 'gClef8vb', -1.0],
      ['treble^8', "c'''4", 1, 0, 'gClef8va', -1.0],
      ['treble^8', "g''4", -2, 0, 'gClef8va', -1.0],
      ['treble^8', "c''4", -6, 1, 'gClef8va', -1.0],
      ['bass_8', 'c,4', -1, 0, 'fClef8vb', 1.0],
      ['bass_8', 'f,4', 2, 0, 'fClef8vb', 1.0],
      ['bass_8', 'e,,4', -6, 1, 'fClef8vb', 1.0],
      ['bass^8', "c'4", -1, 0, 'fClef8va', 1.0],
      ['bass^8', "f'4", 2, 0, 'fClef8va', 1.0],
      ['bass^8', "c''4", 6, 1, 'fClef8va', 1.0],
    ];

    for (const [clef, pitch, expectedStep, expectedLedgers, glyphName, clefY] of expectedSingle) {
      const res = compile(`\\clef ${clef} \\time 4/4 ${pitch} r2. |.`)
      expect(res.diagnostics).toHaveLength(0);
      const clefs = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'clef',
      );
      expect(clefs).toHaveLength(1);
      expect(clefs[0]!.glyphName).toBe(glyphName);
      expect(clefs[0]!.y).toBeCloseTo(clefY, 3);

      const heads = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
      );
      expect(heads).toHaveLength(1);
      expect(staffStepOf(heads[0]!.y)).toBe(expectedStep);
      expect(heads[0]!.y).toBeCloseTo(expectedStep * 0.5, 3);

      const ledgers = res.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine',
      );
      expect(ledgers).toHaveLength(expectedLedgers);
    }

    // Chords & grace notes in treble_8 and bass^8
    const chordGraceRes = compile(
      "\\clef treble_8 \\time 4/4 \\grace { d'16 e'16 } <c' e' g'>4 r2. | \\clef bass^8 \\acciaccatura { b8 } <c' e' g'>4 r2. |.",
    );
    expect(chordGraceRes.diagnostics).toHaveLength(0);
    const cgHeads = chordGraceRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    // m0: 2 grace (d'=2, e'=3) + 3 chord (c'=1, e'=3, g'=5)
    // m1: 1 grace (b=-2) + 3 chord (c'=-1, e'=1, g'=3)
    expect(cgHeads.map((h) => staffStepOf(h.y))).toEqual([2, 3, 1, 3, 5, -2, -1, 1, 3]);

    // Beams: in treble_8, a8 b8 c'8 d'8 sits at steps [-1, 0, 1, 2] (avg > 0 -> stems down!)
    const beamOctave = compile('\\clef treble_8 \\time 4/4 a8 b8 c\'8 d\'8 r2 |.');
    const beamStd = compile('\\clef treble \\time 4/4 a8 b8 c\'8 d\'8 r2 |.');
    const beamsOct = beamOctave.layout.items.filter(
      (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam',
    );
    expect(beamsOct.length).toBeGreaterThanOrEqual(1);
    const octHeads = beamOctave.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    const stdHeads = beamStd.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    expect(octHeads.map((h) => staffStepOf(h.y))).toEqual([-1, 0, 1, 2]);
    expect(stdHeads.map((h) => staffStepOf(h.y))).toEqual([-8, -7, -6, -5]);
    // Down-stem beam lies below noteheads; up-stem beam lies above noteheads
    const octBeamY = beamsOct[0]!.points[0]!.y;
    const stdBeamY = beamStd.layout.items.find(
      (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam',
    )!.points[0]!.y;
    expect(octBeamY).toBeLessThan(octHeads[0]!.y);
    expect(stdBeamY).toBeGreaterThan(stdHeads[0]!.y);
  });

  it('renders inline clef changes, wrapped system courtesy clefs, synchronized \\grandStaff, and \\ottava composition', () => {
    // 1. Inline clef change
    const inlineRes = compile(
      "\\clef treble \\time 4/4 c'1 | \\clef treble_8 c'1 | \\clef bass^8 c'1 |.",
    );
    expect(inlineRes.diagnostics).toHaveLength(0);
    const inlineClefs = inlineRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'clef',
    );
    expect(inlineClefs.map((c) => c.glyphName)).toEqual(['gClef', 'gClef8vb', 'fClef8va']);
    const inlineHeads = inlineRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    expect(inlineHeads.map((h) => staffStepOf(h.y))).toEqual([-6, 1, -1]);

    // 2. Wrapped system courtesy clefs for all 4 octave clefs
    for (const [clef, glyphName] of [
      ['treble_8', 'gClef8vb'],
      ['treble^8', 'gClef8va'],
      ['bass_8', 'fClef8vb'],
      ['bass^8', 'fClef8va'],
    ] as const) {
      const wrapped = compile(
        `\\clef ${clef} \\time 4/4 c'4 d' e' f' | g'4 a' b' c'' | d''4 e'' f'' g'' |.`,
        { maxWidth: 32 },
      );
      expect(wrapped.layout.systems?.length).toBeGreaterThanOrEqual(2);
      const sysClefs = wrapped.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'clef',
      );
      expect(sysClefs.length).toBe(wrapped.layout.systems!.length);
      expect(sysClefs.every((c) => c.glyphName === glyphName)).toBe(true);
    }

    // 3. Synchronized \grandStaff
    const gs = compile(`
      \\grandStaff {
        \\staff { \\clef treble_8 \\key d \\major \\time 4/4 c'1 |. }
        \\staff { \\clef bass_8 \\key d \\major \\time 4/4 d,1 |. }
      }
    `);
    expect(gs.diagnostics).toHaveLength(0);
    const gsClefs = gs.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'clef',
    );
    expect(gsClefs.map((c) => c.glyphName)).toEqual(['gClef8vb', 'fClef8vb']);
    expect(gsClefs[0]!.bbox.minX).toBeCloseTo(gsClefs[1]!.bbox.minX, 3);

    const gsHeads = gs.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    expect(gsHeads).toHaveLength(2);
    const staffYs = gs.layout.systems![0]!.staffCenterYs;
    expect(staffStepOf(gsHeads[0]!.y - staffYs[0]!)).toBe(1); // c' in treble_8
    expect(staffStepOf(gsHeads[1]!.y - staffYs[1]!)).toBe(0); // d, in bass_8

    // 4. \ottava composition: treble_8 + \ottava 1 cancels shift visually on c''4 -> staffStep = +1
    const ottavaComp = compile(
      "\\clef treble_8 \\time 4/4 \\ottava 1 c''4 \\ottava 0 c'4 \\ottava -1 c4 r4 | \\clef bass^8 \\ottava -1 c4 r2. |.",
    );
    expect(ottavaComp.diagnostics).toHaveLength(0);
    const ottHeads = ottavaComp.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead',
    );
    expect(ottHeads.map((h) => staffStepOf(h.y))).toEqual([1, 1, 1, -1]);
  });

  it('inherits key signatures and key cancellations from baseClef identically', () => {
    const pairs: Array<['treble_8' | 'treble^8' | 'bass_8' | 'bass^8', 'treble' | 'bass']> = [
      ['treble_8', 'treble'],
      ['treble^8', 'treble'],
      ['bass_8', 'bass'],
      ['bass^8', 'bass'],
    ];

    for (const [octClef, baseClef] of pairs) {
      expect(CLEF_SPECS[octClef].baseClef).toBe(baseClef);

      const sharpTree = layoutScore(analyze(parse(`\\clef ${octClef} \\key cis \\major c'1`)), {
        metrics: BRAVURA_METRICS,
      });
      const sharpSteps = sharpTree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental')
        .map((g) => staffStepOf(g.y));
      expect(sharpSteps).toEqual([...KEY_SHARP_STEPS[baseClef]]);

      const flatTree = layoutScore(analyze(parse(`\\clef ${octClef} \\key ces \\major c'1`)), {
        metrics: BRAVURA_METRICS,
      });
      const flatSteps = flatTree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'keyAccidental')
        .map((g) => staffStepOf(g.y));
      expect(flatSteps).toEqual([...KEY_FLAT_STEPS[baseClef]]);

      // Key cancellation sequence (E major -> G major, and D major -> Bb major) matches baseClef
      expect(
        buildKeySignatureGlyphSequence(
          octClef,
          { fifths: 1, mode: 'major' },
          { fifths: 4, mode: 'major' },
          BRAVURA_METRICS,
        ),
      ).toEqual(
        buildKeySignatureGlyphSequence(
          baseClef,
          { fifths: 1, mode: 'major' },
          { fifths: 4, mode: 'major' },
          BRAVURA_METRICS,
        ),
      );
      expect(
        buildKeySignatureGlyphSequence(
          octClef,
          { fifths: -2, mode: 'major' },
          { fifths: 2, mode: 'major' },
          BRAVURA_METRICS,
        ),
      ).toEqual(
        buildKeySignatureGlyphSequence(
          baseClef,
          { fifths: -2, mode: 'major' },
          { fifths: 2, mode: 'major' },
          BRAVURA_METRICS,
        ),
      );
    }
  });

  it('emits Font and Standalone SVG with data-glyph for gClef8vb, gClef8va, fClef8vb, fClef8va', () => {
    const cases: Array<['treble_8' | 'treble^8' | 'bass_8' | 'bass^8', string]> = [
      ['treble_8', 'gClef8vb'],
      ['treble^8', 'gClef8va'],
      ['bass_8', 'fClef8vb'],
      ['bass^8', 'fClef8va'],
    ];

    for (const [clef, glyph] of cases) {
      const dsl = `\\clef ${clef} \\time 4/4 c'1 |.`;
      const fontSvg = renderToString(dsl, { standalone: false });
      const pathSvg = renderToString(dsl, { standalone: true });
      expect(fontSvg).toContain(`data-glyph="${glyph}"`);
      expect(pathSvg).toContain(`data-glyph="${glyph}"`);
      expect(pathSvg).toContain('<path ');
      expect(pathSvg).toMatch(new RegExp(`<path[^>]*data-glyph="${glyph}"[^>]*d="M`));
    }

    // Audio invariance quick sanity across all 8 clefs
    const refEvents = buildPlaybackTimeline(analyze(parse("\\clef treble c'4 d'4 e'4 f'4 |."))).events;
    for (const clef of ['treble_8', 'treble^8', 'bass', 'bass_8', 'bass^8', 'alto', 'tenor'] as const) {
      const evs = buildPlaybackTimeline(analyze(parse(`\\clef ${clef} c'4 d'4 e'4 f'4 |.`))).events;
      expect(evs.map((e) => [e.midi, e.frequencyHz, e.startSec, e.durationSec])).toEqual(
        refEvents.map((e) => [e.midi, e.frequencyHz, e.startSec, e.durationSec]),
      );
    }
  });
});
