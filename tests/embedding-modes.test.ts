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

  it('keeps the compact staff horizon and height stable across chords, slurs, and ledger lines', () => {
    const sources = ["\\clef treble <f' b'>4 <e' c''>4", "\\clef bass c,4 e, g, c", "d'8( g' b' a')", "c'''4 d'''4"];
    for (const source of sources) {
      const { svg, layout } = compile(source, { mode: 'compact', sizeUnit: 'em' });
      const heightEm = Number(/height="([\d.]+)em"/.exec(svg)![1]);
      const svgHeight = Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg)![1]);
      const baselineShift = Number(/vertical-align:([-\d.]+)em/.exec(svg)![1]);
      const lines = layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'staffLine');
      expect(lines.map(i => i.y1)).toContain(0);
      // The staff group contains its five rects in top-to-bottom order.
      const staffRects = [...svg.matchAll(/<rect class="notula-staffLine"[^>]* y="([\d.]+)" [^>]*height="([\d.]+)"/g)];
      const [, top, thickness] = staffRects[2]!;
      const middleY = Number(top) + Number(thickness) / 2;
      expect(heightEm).toBeCloseTo(1.875, 3);
      expect(baselineShift).toBeCloseTo(-heightEm * (1 - middleY / svgHeight), 3);
      expect(baselineShift).toBeCloseTo(-0.9375, 3);
    }
    const { layout } = compile(sources[0]!, { mode: 'compact' });
    const staff = layout.items.find((i): i is LineShape => i.kind === 'line' && i.role === 'staffLine')!;
    const heads = layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead');
    expect(staff.x2 - Math.max(...heads.map(i => i.bbox.maxX))).toBeCloseTo(1.3, 3);
  });

  it('uses one text scale and baseline for plain, superscript, and stacked Roman numerals', () => {
    for (const numerals of [['V7', 'V6/5/V', 'V4/3', 'V4/2'], ['I', 'I6', 'I6/4']]) {
      const geometry = numerals.map(numeral => {
        const { tree, heightEm, verticalAlignEm } = compileMicro('\\rn ' + numeral);
        const root = tree.items[0] as TextBox;
        const emPerSp = heightEm / (tree.maxY - tree.minY);
        return {
          ascent: (root.bbox.maxY - root.y) * emPerSp,
          baseline: verticalAlignEm + (root.y - tree.minY) * emPerSp,
        };
      });
      for (const { ascent, baseline } of geometry) {
        expect(ascent).toBeCloseTo(geometry[0]!.ascent, 6);
        expect(baseline).toBeCloseTo(0, 6);
      }
    }
  });

  it('raises single Roman figures and sets augmented-sixth plus signs next to the figure', () => {
    for (const numeral of ['V7', 'ii7', 'I6', 'V9', 'vii°7', 'viiø7', 'Ger+6', 'Fr+6']) {
      const { tree } = compileMicro('\\rn ' + numeral);
      const root = tree.items[0] as TextBox;
      const fig = tree.items.find((item): item is GlyphBox => item.kind === 'glyph' && item.role === 'figbass')!;
      const capHeight = root.fontSizeSp * 0.7;
      const figureRatio = (fig.bbox.maxY - fig.bbox.minY) / capHeight;
      expect(figureRatio).toBeGreaterThanOrEqual(0.66);
      expect(figureRatio).toBeLessThanOrEqual(0.72);
      expect(fig.bbox.minY).toBeGreaterThan(root.y + 0.7);
      if (numeral.includes('+')) {
        const plus = tree.items[1] as TextBox;
        expect(root.text).toBe(numeral.slice(0, -2));
        expect(plus.text).toBe('+');
        expect(plus.fontSizeSp).toBeLessThan(root.fontSizeSp);
        expect(plus.y).toBeGreaterThan(root.y);
        expect(fig.bbox.minX - plus.bbox.maxX).toBeCloseTo(0.04, 3);
      }
    }
  });

  it.each([
    ['fis', 'F', 'accidentalSharp'], ['bes', 'B', 'accidentalFlat'],
    ['cisis', 'C', 'accidentalDoubleSharp'], ['ees', 'E', 'accidentalFlat'],
    ['es', 'E', 'accidentalFlat'], ['as', 'A', 'accidentalFlat'],
    ['eses', 'E', 'accidentalDoubleFlat'], ['ases', 'A', 'accidentalDoubleFlat'],
    ['c', 'C', undefined],
  ])('renders the pitch spelling %s', (name, letter, accidental) => {
    const { tree } = compileMicro('\\pitch ' + name);
    expect(tree.items[0]).toMatchObject({ kind: 'text', text: letter });
    expect(tree.items[1]?.kind === 'glyph' && tree.items[1].glyphName || undefined).toBe(accidental);
  });

  it.each(['', '   ', '\\foo', 'F# \\foo bar', '\\note', '\\rest 3', '\\rn ""', '\\fig 6//4',
    '\\clef invalid', '\\time x', '\\pitch invalid', '\\deg{9}', '\\deg{3', '\\deg "3',
  ])('rejects malformed micro input %j', (source) => {
    expect(compileMicro(source).tree.items).toHaveLength(0);
  });

  it('leaves room around altered chord tones and degree carets and keeps figured bass legible', () => {
    const chord = compileMicro('F#m7b5').tree.items.slice(-3);
    const [quality, flat, five] = chord.map(getItemBBox);
    expect(flat!.minX - quality!.maxX).toBeCloseTo(0.16, 3);
    expect(five!.minX - flat!.maxX).toBeCloseTo(0.16, 3);
    expect((flat!.minY + flat!.maxY) / 2).toBeCloseTo(0.79, 2);
    for (const source of ['\\deg #4', '\\deg b7']) {
      const boxes = compileMicro(source).tree.items.map(getItemBBox);
      const caret = boxes.pop()!;
      expect(caret.minY - Math.max(...boxes.map(i => i.maxY))).toBeCloseTo(0.242, 3);
    }
    for (const source of ['\\fig #6/4/3', '\\fig 6/4']) {
      const { tree, heightEm } = compileMicro(source);
      const numeral = tree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'figbass6')!;
      const glyphHeightEm = (numeral.bbox.maxY - numeral.bbox.minY) * heightEm / (tree.maxY - tree.minY);
      expect(glyphHeightEm).toBeGreaterThan(0.37);
    }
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
        const hit = rowsByY.find(r => r.minY <= g.bbox.maxY && g.bbox.minY <= r.maxY);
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

    // Brace args also work with other ARG_COMMANDS in sequence
    const seq = compileMicro('\\rn{V^6_5/V} \\deg{#4}');
    expect(seq.heightEm).toBeLessThanOrEqual(1.45);
    expect(seq.tree.items.some((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'degreeCaret')).toBe(true);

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
