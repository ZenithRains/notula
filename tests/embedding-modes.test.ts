import { describe, expect, it } from 'vitest';
import { PEDAGOGY_CONSTANTS, getItemBBox } from '../src/layout/annotations.js';
import {
  compile,
  compileMicro,
  renderMicroToString,
  renderToString,
  type GlyphBox,
  type LineShape,
  type PolygonShape,
  type TextBox,
} from '../src/index.js';

describe('3-Tier Embedding Modes (Display, Compact-Inline, Micro-Inline)', () => {
  it('compact mode hides time signature, suppresses trailing implicit barline, and shrinks width', () => {
    const dsl = '\\clef treble \\time 4/4 c\'4 d\'4 e\'4 f\'4 |';
    const displayRes = compile(dsl, { mode: 'display' });
    const compactRes = compile(dsl, { mode: 'compact' });

    const displayTimeSigs = displayRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'timeSig',
    );
    const compactTimeSigs = compactRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'timeSig',
    );
    const compactBarlines = compactRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'barline',
    );

    expect(displayTimeSigs.length).toBeGreaterThan(0);
    expect(compactTimeSigs).toHaveLength(0);
    expect(compactBarlines).toHaveLength(0);
    expect(compactRes.layout.width).toBeLessThan(displayRes.layout.width);

    // Explicit final barline |. is still preserved in compact mode
    const explicitEnd = compile('\\clef treble \\time 4/4 c\'4 d\'4 |.', { mode: 'compact' });
    const explicitBarlines = explicitEnd.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'barline',
    );
    expect(explicitBarlines.length).toBeGreaterThanOrEqual(2);
  });

  it('compact mode supports em sizing attributes when sizeUnit is "em"', () => {
    const svg = renderToString('\\clef treble <c\' e\' g\' b\'>4', {
      mode: 'compact',
      sizeUnit: 'em',
      emPerSp: 0.28,
    });
    expect(svg).toMatch(/width="[0-9.]+em"/);
    expect(svg).toMatch(/height="[0-9.]+em"/);
  });

  it('Micro-Inline renders pitch accidentals, isolated accidentals, notes, rests, Roman numerals, and figured bass within 1.2..1.6 em', () => {
    const cases = [
      'F#',
      'Bb',
      'bb',
      '#',
      '\\note 4.',
      '\\note 32',
      '\\rest 1',
      '\\rn "V^6_5/V"',
      '\\fig "#6/4/3"',
    ];

    for (const expr of cases) {
      const micro = compileMicro(expr);
      const staffLines = micro.tree.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'staffLine',
      );
      expect(staffLines).toHaveLength(0);
      expect(micro.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(micro.heightEm).toBeLessThanOrEqual(1.45);
      expect(micro.verticalAlignEm).toBeLessThan(0);
      expect(micro.widthEm).toBeGreaterThan(0);
      expect(micro.svg).toMatch(/width:[0-9.]+em;/);
      expect(micro.svg).toMatch(/height:[0-9.]+em;/);
      expect(micro.svg).toContain('vertical-align:');
      expect(renderMicroToString(expr)).toBe(micro.svg);
      expect(renderToString(expr, { mode: 'micro' })).toBe(micro.svg);
    }

    // Specific micro structure checks
    const fSharp = compileMicro('F#');
    expect(
      fSharp.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === 'F'),
    ).toBe(true);
    expect(
      fSharp.tree.items.some((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'accidentalSharp'),
    ).toBe(true);

    const dottedQuarter = compileMicro('\\note 4.');
    expect(
      dottedQuarter.tree.items.some(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'metNoteQuarterUp',
      ),
    ).toBe(true);
    expect(
      dottedQuarter.tree.items.some(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'metAugmentationDot',
      ),
    ).toBe(true);

    const rn = compileMicro('\\rn "V^6_5/V"');
    const figGlyphs = rn.tree.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass',
    );
    expect(figGlyphs.length).toBeGreaterThanOrEqual(2);
    const rnSorted = [...figGlyphs].sort((a, b) => a.bbox.minY - b.bbox.minY);
    expect(rnSorted[1]!.bbox.minY - rnSorted[0]!.bbox.maxY).toBeGreaterThanOrEqual(
      PEDAGOGY_CONSTANTS.figStackMinGap - 1e-6,
    );

    for (const figExpr of ['\\fig "#6/4/3"', '\\fig "b7/n5/3"']) {
      const microFig = compileMicro(figExpr);
      expect(microFig.heightEm).toBeLessThanOrEqual(1.45);
      const figs = microFig.tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass',
      );
      const rowsByY: Array<{ minY: number; maxY: number }> = [];
      for (const g of figs) {
        const hit = rowsByY.find((r) => Math.abs(r.minY - g.bbox.minY) < 0.25);
        if (hit) {
          hit.minY = Math.min(hit.minY, g.bbox.minY);
          hit.maxY = Math.max(hit.maxY, g.bbox.maxY);
        } else {
          rowsByY.push({ minY: g.bbox.minY, maxY: g.bbox.maxY });
        }
      }
      rowsByY.sort((a, b) => a.minY - b.minY);
      expect(rowsByY).toHaveLength(3);
      for (let r = 1; r < rowsByY.length; r++) {
        expect(rowsByY[r]!.minY - rowsByY[r - 1]!.maxY).toBeGreaterThanOrEqual(
          PEDAGOGY_CONSTANTS.figStackMinGap - 1e-6,
        );
      }
    }

    // Sanitize heightEm against NaN/Infinity/nonpositive/out-of-range
    const nanMicro = compileMicro('\\rn "V^6_5/V"', { heightEm: Number.NaN });
    expect(nanMicro.heightEm).toBeGreaterThanOrEqual(1.2);
    expect(nanMicro.heightEm).toBeLessThanOrEqual(1.45);
    expect(nanMicro.svg).not.toContain('NaN');

    const infMicro = compileMicro('F#', { heightEm: Number.POSITIVE_INFINITY });
    expect(infMicro.heightEm).toBeGreaterThanOrEqual(1.2);
    expect(infMicro.heightEm).toBeLessThanOrEqual(1.45);
    expect(infMicro.svg).not.toContain('Infinity');

    for (const expr of ['\\clef{treble_8}', '\\time 6/8', '\\fermata \\mf \\caesura']) {
      const def = compileMicro(expr);
      for (const badH of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        const res = compileMicro(expr, { heightEm: badH });
        expect(res.heightEm).toBeCloseTo(def.heightEm, 6);
        expect(res.widthEm).toBeCloseTo(def.widthEm, 6);
        expect(res.svg).toBe(def.svg);
      }
      const low = compileMicro(expr, { heightEm: 1.2 });
      const high = compileMicro(expr, { heightEm: 1.6 });
      expect(low.heightEm).toBeCloseTo(def.heightEm * (1.2 / 1.45), 6);
      expect(high.heightEm).toBeCloseTo(def.heightEm * (1.6 / 1.45), 6);
      expect(low.heightEm).toBeLessThan(def.heightEm);
      expect(high.heightEm).toBeGreaterThan(def.heightEm);
      expect(high.heightEm).toBeLessThanOrEqual(1.6 + 1e-6);
    }
  });

  it('MICRO-02 renders lead-sheet/slash chords without breaking plain English words', () => {
    const chords = ['F#m7', 'Bbmaj7/D', 'Abm7b5', 'C#dim7', 'G7#11', 'Eb7/G', 'F#7/C#'];
    for (const expr of chords) {
      const fontRes = compileMicro(expr, { standalone: false });
      const pathRes = compileMicro(expr, { standalone: true });
      expect(fontRes.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(fontRes.heightEm).toBeLessThanOrEqual(1.45);
      expect(pathRes.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(pathRes.heightEm).toBeLessThanOrEqual(1.45);
      const accGlyphs = fontRes.tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental',
      );
      expect(accGlyphs.length).toBeGreaterThan(0);
      expect(pathRes.svg).toContain('<path ');
      expect(pathRes.svg).toContain('notula-accidental');
    }

    const bbmaj7D = compileMicro('Bbmaj7/D');
    expect(bbmaj7D.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === 'B')).toBe(true);
    expect(bbmaj7D.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === 'maj7')).toBe(true);
    expect(bbmaj7D.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === '/')).toBe(true);
    expect(bbmaj7D.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === 'D')).toBe(true);
    expect(
      bbmaj7D.tree.items.some((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'accidentalFlat'),
    ).toBe(true);

    const g7Sharp11 = compileMicro('G7#11');
    expect(g7Sharp11.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === '7')).toBe(true);
    expect(g7Sharp11.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === '11')).toBe(true);
    expect(
      g7Sharp11.tree.items.some((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'accidentalSharp'),
    ).toBe(true);

    for (const prose of ['And', 'At', 'Be', 'By', 'Do', 'For', 'Go', 'Bar', 'Flat', 'In']) {
      const res = compileMicro(prose);
      const glyphs = res.tree.items.filter((i): i is GlyphBox => i.kind === 'glyph');
      expect(glyphs).toHaveLength(0);
      expect(res.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === prose)).toBe(true);
    }
  });

  it('MICRO-02 renders inline clefs, time signatures, dynamics, ornaments, and phrasing badges cleanly', () => {
    const glyphChecks: Array<[string, string, string]> = [
      ['\\clef treble', 'gClef', 'notula-clef'],
      ['\\clef treble_8', 'gClef8vb', 'notula-clef'],
      ['\\clef treble^8', 'gClef8va', 'notula-clef'],
      ['\\clef bass', 'fClef', 'notula-clef'],
      ['\\clef bass_8', 'fClef8vb', 'notula-clef'],
      ['\\clef bass^8', 'fClef8va', 'notula-clef'],
      ['\\clef alto', 'cClef', 'notula-clef'],
      ['\\clef tenor', 'cClef', 'notula-clef'],
      ['\\clef{treble_8}', 'gClef8vb', 'notula-clef'],
      ['\\clef "bass^8"', 'fClef8va', 'notula-clef'],
      ['\\time C', 'timeSigCommon', 'notula-timeSig'],
      ['\\time C|', 'timeSigCutCommon', 'notula-timeSig'],
      ['\\fermata', 'fermataAbove', 'notula-articulation'],
      ['\\trill', 'ornamentTrill', 'notula-ornament'],
      ['\\prall', 'ornamentShortTrill', 'notula-ornament'],
      ['\\mordent', 'ornamentMordent', 'notula-ornament'],
      ['\\turn', 'ornamentTurn', 'notula-ornament'],
      ['\\ppp', 'dynamicPPP', 'notula-dynamic'],
      ['\\pp', 'dynamicPP', 'notula-dynamic'],
      ['\\p', 'dynamicPiano', 'notula-dynamic'],
      ['\\mp', 'dynamicMP', 'notula-dynamic'],
      ['\\mf', 'dynamicMF', 'notula-dynamic'],
      ['\\f', 'dynamicForte', 'notula-dynamic'],
      ['\\ff', 'dynamicFF', 'notula-dynamic'],
      ['\\fff', 'dynamicFFF', 'notula-dynamic'],
      ['\\sfz', 'dynamicSforzato', 'notula-dynamic'],
      ['\\fp', 'dynamicFortePiano', 'notula-dynamic'],
      ['\\breathe', 'breathMarkComma', 'notula-breath-mark'],
      ['\\caesura', 'caesura', 'notula-breath-mark'],
    ];

    for (const [expr, glyphName, cssClass] of glyphChecks) {
      const fontRes = compileMicro(expr, { standalone: false });
      const pathRes = compileMicro(expr, { standalone: true });
      expect(fontRes.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(fontRes.heightEm).toBeLessThanOrEqual(1.45);
      expect(pathRes.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(pathRes.heightEm).toBeLessThanOrEqual(1.45);
      expect(
        fontRes.tree.items.some((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === glyphName),
      ).toBe(true);
      expect(fontRes.svg).toContain(cssClass);
      expect(fontRes.svg).toContain(`data-glyph="${glyphName}"`);
      expect(pathRes.svg).toContain(cssClass);
      expect(pathRes.svg).toContain(`data-glyph="${glyphName}"`);
      expect(pathRes.svg).toContain('<path ');
    }

    for (const timeExpr of ['\\time 3/4', '\\time 6/8', '\\time 12/8']) {
      const res = compileMicro(timeExpr);
      expect(res.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(res.heightEm).toBeLessThanOrEqual(1.45);
      expect(res.svg).toContain('notula-timeSig');
      const digits = res.tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'timeSig',
      );
      const upper = digits.filter((d) => d.y > 1.0);
      const lower = digits.filter((d) => d.y < 1.0);
      expect(upper.length).toBeGreaterThan(0);
      expect(lower.length).toBeGreaterThan(0);
      const numBottom = Math.min(...upper.map((d) => d.bbox.minY));
      const denTop = Math.max(...lower.map((d) => d.bbox.maxY));
      expect(numBottom - denTop).toBeGreaterThan(0.08);
    }

    // Invalid clef arg falls back cleanly to text
    const badClef = compileMicro('\\clef invalid');
    expect(badClef.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === '\\clef invalid')).toBe(true);

    // Zero-arg commands must not swallow following tokens
    const seq = compileMicro('\\fermata F# \\mf \\caesura');
    expect(seq.heightEm).toBeGreaterThanOrEqual(1.2);
    expect(seq.heightEm).toBeLessThanOrEqual(1.45);
    const fermataItem = seq.tree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'fermataAbove');
    const fTextItem = seq.tree.items.find((i): i is TextBox => i.kind === 'text' && i.text === 'F');
    const sharpItem = seq.tree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'accidentalSharp');
    const mfItem = seq.tree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicMF');
    const caesuraItem = seq.tree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'caesura');
    expect(fermataItem).toBeDefined();
    expect(fTextItem).toBeDefined();
    expect(sharpItem).toBeDefined();
    expect(mfItem).toBeDefined();
    expect(caesuraItem).toBeDefined();
    expect(fermataItem!.bbox.maxX).toBeLessThan(fTextItem!.bbox.minX);
    expect(sharpItem!.bbox.maxX).toBeLessThan(mfItem!.bbox.minX);
    expect(mfItem!.bbox.maxX).toBeLessThan(caesuraItem!.bbox.minX);
  });

  it('Micro-Inline renders scale degrees \\deg{3}, \\deg{#4}, \\deg{b6} with degreeCaret polygons within 1.2..1.45 em', () => {
    for (const expr of ['\\deg{3}', '\\deg{#4}', '\\deg{b6}', '\\deg "n7"']) {
      const fontRes = compileMicro(expr, { standalone: false });
      const pathRes = compileMicro(expr, { standalone: true });
      expect(fontRes.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(fontRes.heightEm).toBeLessThanOrEqual(1.45);
      expect(pathRes.heightEm).toBeGreaterThanOrEqual(1.2);
      expect(pathRes.heightEm).toBeLessThanOrEqual(1.45);

      const figs = fontRes.tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass',
      );
      const digit = figs[figs.length - 1]!;
      const caret = fontRes.tree.items.find(
        (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'degreeCaret',
      )!;
      expect(caret).toBeDefined();

      const digitCenter = (digit.bbox.minX + digit.bbox.maxX) / 2;
      expect(Math.abs(caret.points[1]!.x - digitCenter)).toBeLessThan(0.001);
      expect(getItemBBox(caret).minY).toBeGreaterThan(digit.bbox.maxY);

      expect(fontRes.svg).toContain('<polygon class="notula-degreeCaret"');
      expect(pathRes.svg).toContain('<polygon class="notula-degreeCaret"');
      expect(pathRes.svg).toContain('<path ');
    }

    // Invalid arg falls back to microText cleanly
    const badDeg = compileMicro('\\deg{9}');
    expect(badDeg.heightEm).toBeGreaterThanOrEqual(1.2);
    expect(badDeg.heightEm).toBeLessThanOrEqual(1.45);
    expect(badDeg.tree.items.some((i): i is TextBox => i.kind === 'text' && i.text === '\\deg 9')).toBe(true);

    // Brace args also work with other ARG_COMMANDS in sequence
    const seq = compileMicro('\\rn{V^6_5/V} \\deg{#4}');
    expect(seq.heightEm).toBeLessThanOrEqual(1.45);
    expect(seq.tree.items.some((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'degreeCaret')).toBe(true);

    // Unterminated brace/quote arguments must fall back to literal text, never render a caret
    for (const unclosed of ['\\deg{3', '\\deg "3']) {
      const res = compileMicro(unclosed);
      expect(res.tree.items.some((i) => i.role === 'degreeCaret')).toBe(false);
      expect(res.tree.items.some((i): i is TextBox => i.kind === 'text')).toBe(true);
    }
  });

  it('CHORD-SYM-01 & MICRO-02 share identical chord accidental glyphs between Compact and Micro-Inline', () => {
    const chords = ['Bbmaj7/D', 'F#m7', 'G7#11', 'C##7/En', 'Abb6'];
    for (const ch of chords) {
      const micro = compileMicro(ch, { standalone: true });
      const compact = compile(`\\clef treble c'4\\ch "${ch}"`, { mode: 'compact', standalone: true });
      const microGlyphs = micro.tree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .map((g) => g.glyphName);
      const compactGlyphs = compact.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .map((g) => g.glyphName);
      expect(compactGlyphs).toEqual(microGlyphs);
      expect(compact.layout.items.some((i): i is TextBox => i.kind === 'text' && i.role === 'chordSymbol')).toBe(true);
    }
  });
});
