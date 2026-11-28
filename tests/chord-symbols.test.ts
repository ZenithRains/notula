import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  buildPlaybackTimeline,
  compile,
  compileMicro,
  parse,
  renderToHast,
  renderToString,
  type GlyphBox,
  type LineShape,
  type TextBox,
} from '../src/index.js';
import { parseLeadSheetChordText } from '../src/dsl/ast.js';
import { getItemBBox, PEDAGOGY_CONSTANTS } from '../src/layout/annotations.js';

function groupChordBoxes(items: readonly ReturnType<typeof compile>['layout']['items'][number][]) {
  const chordItems = items.filter(
    (it) =>
      (it.kind === 'text' && it.role === 'chordSymbol') ||
      (it.kind === 'glyph' && it.role === 'accidental' && it.bbox.minY > 2.0)
  );
  const groups: Array<{ minX: number; maxX: number; minY: number; maxY: number }> = [];
  const sorted = [...chordItems].sort((a, b) => getItemBBox(a).minX - getItemBBox(b).minX);
  for (const it of sorted) {
    const b = getItemBBox(it);
    const last = groups[groups.length - 1];
    if (!last || b.minX - last.maxX > 0.35) {
      groups.push({ ...b });
    } else {
      last.minX = Math.min(last.minX, b.minX);
      last.maxX = Math.max(last.maxX, b.maxX);
      last.minY = Math.min(last.minY, b.minY);
      last.maxY = Math.max(last.maxY, b.maxY);
    }
  }
  return groups;
}

describe('CHORD-SYM-01: Lead-Sheet & Slash Chord Symbols (\\ch / ^\\ch)', () => {
  it('shares identical grammar between parseLeadSheetChordText and MICRO-02', () => {
    expect(parseLeadSheetChordText('Bbmaj7/D')).toEqual({
      root: 'B',
      rootAccidental: 'b',
      quality: 'maj7',
      bass: 'D',
    });
    expect(parseLeadSheetChordText('G7#11')).toEqual({
      root: 'G',
      quality: '7#11',
    });
    expect(parseLeadSheetChordText('F#7/C#')).toEqual({
      root: 'F',
      rootAccidental: '#',
      quality: '7',
      bass: 'C',
      bassAccidental: '#',
    });
    expect(parseLeadSheetChordText('C##m7b5/Bn')).toEqual({
      root: 'C',
      rootAccidental: '##',
      quality: 'm7b5',
      bass: 'B',
      bassAccidental: 'n',
    });
    expect(parseLeadSheetChordText('Cx7/Ebb')).toEqual({
      root: 'C',
      rootAccidental: 'x',
      quality: '7',
      bass: 'E',
      bassAccidental: 'bb',
    });

    for (const invalid of ['', '   ', 'H9', 'C m7', 'C/', 'C/D/E', '123', 'Flat']) {
      expect(parseLeadSheetChordText(invalid)).toBeNull();
    }
  });

  it('validates \\ch and ^\\ch postfixes, rejects _\\ch/-\\ch/invalid/rest/spacer/orphan, and warns on duplicates', () => {
    const valid = parse('c\'4\\ch "Bbmaj7/D" d\'4^\\ch "G7#11" <e\' g\' b\'>2\\ch "Em7"');
    expect(valid.diagnostics).toHaveLength(0);
    expect(valid.statements[0]).toMatchObject({
      kind: 'note',
      chordSymbol: { text: 'Bbmaj7/D' },
    });
    expect(valid.statements[1]).toMatchObject({
      kind: 'note',
      chordSymbol: { text: 'G7#11' },
    });
    expect(valid.statements[2]).toMatchObject({
      kind: 'chord',
      chordSymbol: { text: 'Em7' },
    });

    // _\ch and -\ch emit PARSE_INVALID_CHORD_PLACEMENT and cleanly consume string so following notes parse
    const belowDoc = parse('c\'4_\\ch "Cm7" d\'4-\\ch "F7" e\'2');
    expect(belowDoc.diagnostics.map((d) => d.code)).toEqual([
      'PARSE_INVALID_CHORD_PLACEMENT',
      'PARSE_INVALID_CHORD_PLACEMENT',
    ]);
    expect(belowDoc.statements).toHaveLength(3);
    expect(belowDoc.statements[2]).toMatchObject({ kind: 'note', pitch: { letter: 'e' } });

    // Invalid chord values, bare/non-string/unclosed
    expect(parse('c\'4\\ch "H9"').diagnostics.map((d) => d.code)).toEqual(['PARSE_INVALID_CHORD']);
    expect(parse('c\'4\\ch "C m7"').diagnostics.map((d) => d.code)).toEqual(['PARSE_INVALID_CHORD']);
    expect(parse('c\'4\\ch ""').diagnostics.map((d) => d.code)).toEqual(['PARSE_INVALID_CHORD']);
    expect(parse('c\'4\\ch').diagnostics.map((d) => d.code)).toEqual(['PARSE_INVALID_CHORD']);
    expect(parse('c\'4\\ch 123').diagnostics[0]?.code).toBe('PARSE_INVALID_CHORD');
    const unclosed = parse('c\'4\\ch "Cm7');
    expect(unclosed.diagnostics.some((d) => d.code === 'PARSE_INVALID_CHORD')).toBe(true);

    // Invalid host (rest / spacer) & orphan
    expect(parse('r4\\ch "Cm7"').diagnostics.map((d) => d.code)).toEqual(['PARSE_REST_POSTFIX']);
    expect(parse('s4\\ch "Cm7"').diagnostics.map((d) => d.code)).toEqual(['PARSE_SPACER_POSTFIX']);
    const orphan = parse('\\ch "Cm7" c\'4');
    expect(orphan.diagnostics.map((d) => d.code)).toEqual(['PARSE_ORPHAN_POSTFIX']);
    expect(orphan.statements).toHaveLength(1);

    // Duplicate \ch keeps first and warns
    const dup = parse('c\'4\\ch "Cm7" ^\\ch "G7"');
    expect(dup.diagnostics.map((d) => d.code)).toEqual(['PARSE_DUPLICATE_CHORD']);
    expect(dup.statements[0]).toMatchObject({
      kind: 'note',
      chordSymbol: { text: 'Cm7' },
    });
  });

  it('ignores \\ch inside grace/acciaccatura with IR_UNSUPPORTED_GRACE_MARK and handles polyphony coalescing/conflicts', () => {
    const graceIr = analyze(parse('\\grace { d\'8\\ch "Dm7" } c\'4\\ch "C"'));
    expect(graceIr.diagnostics.map((d) => d.code)).toEqual(['IR_UNSUPPORTED_GRACE_MARK']);
    const graceHost = graceIr.measures[0]!.events[0]!;
    expect(graceHost.kind).toBe('notes');
    if (graceHost.kind === 'notes') {
      expect(graceHost.gracePrefix).toHaveLength(1);
      expect(graceHost.annotations?.chordSymbol?.raw).toBe('C');
    }

    // Identical chord on v1 & v2 coalesces cleanly onto v1
    const samePolyIr = analyze(parse('<< { e\'\'4\\ch "Cmaj7" d\'\'4 } \\\\ { c\'4\\ch "Cmaj7" g4 } >>'));
    expect(samePolyIr.diagnostics).toHaveLength(0);
    const sameV1 = samePolyIr.measures[0]!.voices[0]!.events[0]!;
    const sameV2 = samePolyIr.measures[0]!.voices[1]!.events[0]!;
    expect(sameV1.kind === 'notes' ? sameV1.annotations?.chordSymbol?.raw : undefined).toBe('Cmaj7');
    expect(sameV2.kind === 'notes' ? sameV2.annotations?.chordSymbol : undefined).toBeUndefined();

    // Conflicting chord on v1 & v2 emits IR_CONFLICTING_CHORD_SYMBOL and keeps v1
    const diffPolyIr = analyze(parse('<< { e\'\'4\\ch "Cmaj7" } \\\\ { c\'4\\ch "Am7" } >>'));
    expect(diffPolyIr.diagnostics.map((d) => d.code)).toEqual(['IR_CONFLICTING_CHORD_SYMBOL']);
    const diffV1 = diffPolyIr.measures[0]!.voices[0]!.events[0]!;
    const diffV2 = diffPolyIr.measures[0]!.voices[1]!.events[0]!;
    expect(diffV1.kind === 'notes' ? diffV1.annotations?.chordSymbol?.raw : undefined).toBe('Cmaj7');
    expect(diffV2.kind === 'notes' ? diffV2.annotations?.chordSymbol : undefined).toBeUndefined();

    // Only v2 has chordSymbol -> renders cleanly once above staff
    const v2Only = compile('<< { c\'\'4 } \\\\ { b\'4\\ch "G7" } >>');
    expect(v2Only.ir.diagnostics).toHaveLength(0);
    const chTexts = v2Only.layout.items.filter(
      (it): it is TextBox => it.kind === 'text' && it.role === 'chordSymbol'
    );
    expect(chTexts.map((t) => t.text)).toEqual(['G', '7']);
    // Aligned to resolved v2 notehead center (2nd collision shifted v2 head right of v1)
    const v2Col = v2Only.layout.debug.columns.find((c) => c.eventId === 'ev-2')!;
    const v1Col = v2Only.layout.debug.columns.find((c) => c.eventId === 'ev-1')!;
    expect(v2Col.rodRight).toBeGreaterThan(v1Col.rodRight);
    expect(chTexts[0]!.bbox.minX).toBeGreaterThan(v1Col.x + 1.0);
  });

  it('enforces horizontal rod across adjacent beats, unlabeled beats, barlines, and reserves final overhang', () => {
    const dense = compile(
      '\\clef treble \\time 4/4 c\'4\\ch "Bbmaj7/D" d\'4\\ch "G7#11" e\'4\\ch "Cm7" f\'4\\ch "F7b9" |.'
    );
    expect(dense.ir.diagnostics).toHaveLength(0);

    const groups = groupChordBoxes(dense.layout.items);
    expect(groups).toHaveLength(4);
    for (let i = 1; i < groups.length; i++) {
      expect(groups[i]!.minX - groups[i - 1]!.maxX).toBeGreaterThanOrEqual(
        PEDAGOGY_CONSTANTS.textColumnGap - 1e-6
      );
    }

    // Unlabeled intermediate beats + cross-barline rod
    const skippedAndCrossBar = compile(
      '\\clef treble \\time 4/4 c\'4\\ch "Bbmaj7/D" d\'4 e\'4\\ch "G7#11" f\'4\\ch "Bbmaj7/D" | g\'4\\ch "G7#11" a\'4 b\'4 c\'\'4 |.'
    );
    const barlines = skippedAndCrossBar.layout.items.filter(
      (it): it is LineShape => it.kind === 'line' && it.role === 'barline'
    );
    const firstCloseBarX = Math.min(
      ...barlines.filter((b) => b.x1 > 5 && b.x1 < skippedAndCrossBar.layout.width - 2).map((b) => b.x1)
    );
    const chordGroups = groupChordBoxes(skippedAndCrossBar.layout.items);
    expect(chordGroups).toHaveLength(4);
    // Final chord before barline 1 ("Bbmaj7/D") must not cross barline 1
    expect(chordGroups[2]!.maxX).toBeLessThan(firstCloseBarX);
    // Cross-barline clearance between bar1 last chord and bar2 first chord
    expect(chordGroups[3]!.minX - chordGroups[2]!.maxX).toBeGreaterThanOrEqual(
      PEDAGOGY_CONSTANTS.textColumnGap - 1e-6
    );
  });

  it('reflows cleanly under maxWidth and avoids overflow on wide chord symbols', () => {
    const dsl =
      '\\clef treble \\time 4/4 c\'4\\ch "Bbmaj7/D" d\'4\\ch "G7#11" e\'4\\ch "Cm7" f\'4\\ch "F7b9" | ' +
      'd\'4\\ch "Dm7b5" g\'4\\ch "G7alt" c\'4\\ch "Cmaj7" a\'4\\ch "A7#9" | ' +
      'd\'2\\ch "Dm9" g\'2\\ch "G13" | c\'1\\ch "Cmaj9" |.';
    const res = compile(dsl, { maxWidth: 42 });
    expect(res.ir.diagnostics).toHaveLength(0);
    expect(res.layout.overflowed).toBe(false);
    expect(res.layout.systems!.length).toBeGreaterThanOrEqual(2);
    for (const sys of res.layout.systems!) {
      expect(sys.width).toBeLessThanOrEqual(42 + 1e-6);
    }

    // Top staff-line stroke clearance (>= 0.65 sp above line 5 top ink 2.065 sp), bold quality/slash,
    // long digit-heavy chord ("C111111111111") closing barline clearance, and Safari 14 Object.hasOwn fallback.
    const topClearanceRes = compile('\\clef treble \\time 4/4 c\'4\\ch "C" d\'4\\ch "Bbmaj7/D" e\'2\\ch "C111111111111" |.');
    expect(topClearanceRes.ir.diagnostics).toHaveLength(0);
    const chItems = topClearanceRes.layout.items.filter(
      (it): it is TextBox => it.kind === 'text' && it.role === 'chordSymbol'
    );
    expect(chItems.length).toBeGreaterThanOrEqual(5);
    expect(chItems.every((it) => it.bold === true)).toBe(true);
    const staffTopInkY = 2.0 + BRAVURA_METRICS.engravingDefaults.staffLineThickness / 2;
    for (const it of chItems) {
      expect(it.bbox.minY).toBeGreaterThanOrEqual(staffTopInkY + PEDAGOGY_CONSTANTS.aboveGap - 1e-6);
    }
    const endBar = topClearanceRes.layout.items.find(
      (it): it is LineShape => it.kind === 'line' && it.role === 'barline' && it.x1 > 5
    )!;
    const chGroups = groupChordBoxes(topClearanceRes.layout.items);
    expect(chGroups[2]!.maxX).toBeLessThan(endBar.x1);

    const origHasOwn = Reflect.get(Object, 'hasOwn');
    try {
      Object.defineProperty(Object, 'hasOwn', { value: undefined, configurable: true });
      expect(() => renderToString('c\'4\\ch "F#7"', { mode: 'compact', standalone: true })).not.toThrow();
    } finally {
      Object.defineProperty(Object, 'hasOwn', { value: origHasOwn, configurable: true });
    }
  });

  it('clears stems, beams, slurs, fingerings, ornaments, ottava, above labels, voltas, and tempos vertically', () => {
    const complex = compile(
      '\\clef treble \\time 4/4 \\tempo "Swing" 4 = 120 |: ' +
      '\\ottava 1 c\'\'\'4\\ch "Am7" ^5 \\trill \\ottava 0 ' +
      'e\'\'8[\\ch "Fmaj7" f\'\'8] ' +
      'c\'\'4(\\ch "G7" ^"top" d\'\'4) | ' +
      '\\volta 1 c\'1\\ch "Cmaj7" :| \\volta 2 c\'1\\ch "C6" |.'
    );
    expect(complex.ir.diagnostics).toHaveLength(0);

    const chords = complex.layout.items.filter(
      (it): it is TextBox => it.kind === 'text' && it.role === 'chordSymbol'
    );
    expect(chords.length).toBeGreaterThan(0);

    const obstacles = complex.layout.items.filter((it) => {
      if (it.kind === 'line' && (it.role === 'staffLine' || it.role === 'voltaBracket')) return false;
      if (it.kind === 'text' && (it.role === 'chordSymbol' || it.role === 'tempoText' || it.role === 'voltaLabel')) return false;
      if (it.kind === 'glyph' && it.role === 'tempoGlyph') return false;
      return true;
    });

    for (const ch of chords) {
      for (const obs of obstacles) {
        const ob = getItemBBox(obs);
        if (ob.maxX >= ch.bbox.minX - 0.1 && ob.minX <= ch.bbox.maxX + 0.1) {
          if (ob.maxY > 0 && ob.minY < ch.bbox.maxY) {
            expect(ch.bbox.minY).toBeGreaterThanOrEqual(ob.maxY - 1e-6);
          }
        }
      }
    }

    // Voltas and tempo marks must sit strictly above overlapping chord symbols
    const tempos = complex.layout.items.filter(
      (it): it is TextBox => it.kind === 'text' && it.role === 'tempoText'
    );
    const voltas = complex.layout.items.filter(
      (it): it is LineShape => it.kind === 'line' && it.role === 'voltaBracket'
    );
    expect(tempos.length).toBeGreaterThan(0);
    expect(voltas.length).toBeGreaterThan(0);

    for (const t of tempos) {
      for (const ch of chords) {
        if (t.bbox.maxX >= ch.bbox.minX && t.bbox.minX <= ch.bbox.maxX) {
          expect(t.bbox.minY).toBeGreaterThan(ch.bbox.maxY);
        }
      }
    }
    for (const v of voltas) {
      const vb = getItemBBox(v);
      for (const ch of chords) {
        if (vb.maxX >= ch.bbox.minX && vb.minX <= ch.bbox.maxX) {
          expect(vb.maxY).toBeGreaterThan(ch.bbox.maxY);
        }
      }
    }

    // layout.maxY encompasses highest chord symbol
    const maxChordY = Math.max(...chords.map((c) => c.bbox.maxY));
    expect(complex.layout.maxY).toBeGreaterThanOrEqual(maxChordY - 1e-6);
  });

  it('emits Display & Compact SVG, HAST, and Standalone vector paths without data-event-id on chord glyphs', () => {
    const dsl = '\\clef treble \\time 4/4 c\'4\\ch "Bbmaj7/D" d\'4\\ch "F#m7" e\'2\\ch "G7#11"';

    const displayFontSvg = renderToString(dsl, { mode: 'display', standalone: false });
    expect(displayFontSvg).toContain('font-family="&apos;Helvetica Neue&apos;, Arial, sans-serif"');
    expect(displayFontSvg).toContain('class="notula-text notula-chordSymbol"');
    expect(displayFontSvg).toContain('font-weight="700"');

    const displayStandaloneSvg = renderToString(dsl, { mode: 'display', standalone: true });
    expect(displayStandaloneSvg).toContain('<path class="notula-glyph notula-accidental" data-glyph="accidentalFlat"');
    expect(displayStandaloneSvg).toContain('<path class="notula-glyph notula-accidental" data-glyph="accidentalSharp"');
    // Chord symbol accidentals must not carry data-event-id
    const accPathMatches = displayStandaloneSvg.match(/<path class="notula-glyph notula-accidental"[^>]*>/g) ?? [];
    expect(accPathMatches.length).toBeGreaterThanOrEqual(3);
    for (const p of accPathMatches) {
      expect(p).not.toContain('data-event-id');
    }

    const compactRes = compile(dsl, { mode: 'compact' });
    expect(compactRes.layout.mode).toBe('compact');
    expect(compactRes.layout.items.some((it) => it.kind === 'text' && it.role === 'chordSymbol')).toBe(true);
    expect(compactRes.layout.items.some((it) => it.kind === 'glyph' && it.role === 'timeSig')).toBe(false);

    const hast = renderToHast(dsl, { mode: 'compact', standalone: true });
    const flatNodes: Array<{ tagName: string; properties: Record<string, unknown> }> = [];
    const walk = (n: { type: string; tagName?: string; properties?: Record<string, unknown>; children?: unknown[] }) => {
      if (n.type === 'element' && n.tagName) {
        flatNodes.push({ tagName: n.tagName, properties: n.properties ?? {} });
      }
      if (Array.isArray(n.children)) {
        for (const c of n.children) walk(c as typeof n);
      }
    };
    walk(hast);
    const chHast = flatNodes.find(
      (n) =>
        n.tagName === 'text' &&
        Array.isArray(n.properties.className) &&
        n.properties.className.includes('notula-chordSymbol')
    );
    expect(chHast).toBeDefined();
    expect(chHast!.properties.fontFamily).toBe("'Helvetica Neue', Arial, sans-serif");
    expect(chHast!.properties.fontWeight).toBe('700');

    const microRes = compileMicro('Bbmaj7/D', { standalone: true });
    expect(microRes.svg).toContain('data-glyph="accidentalFlat"');
  });

  it('remains 100% audio-neutral for buildPlaybackTimeline', () => {
    const plain = '\\clef treble \\time 4/4 c\'4 d\'4 e\'4 f\'4 | << { g\'2 } \\\\ { b4 c\'4 } >> |.';
    const withChords =
      '\\clef treble \\time 4/4 c\'4\\ch "Cmaj7" d\'4^\\ch "Dm7" e\'4\\ch "Em7" f\'4\\ch "Fmaj7/A" | ' +
      '<< { g\'2\\ch "G7#11" } \\\\ { b4 c\'4\\ch "C6" } >> |.';
    expect(buildPlaybackTimeline(analyze(parse(withChords)))).toEqual(
      buildPlaybackTimeline(analyze(parse(plain)))
    );
  });
});
