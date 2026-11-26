import { describe, expect, it } from 'vitest';
import { PEDAGOGY_CONSTANTS } from '../src/layout/annotations.js';
import {
  compile,
  compileMicro,
  renderMicroToString,
  renderToString,
  type GlyphBox,
  type LineShape,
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

    // Sanitize heightEm against NaN/Infinity/out-of-range
    const nanMicro = compileMicro('\\rn "V^6_5/V"', { heightEm: Number.NaN });
    expect(nanMicro.heightEm).toBeGreaterThanOrEqual(1.2);
    expect(nanMicro.heightEm).toBeLessThanOrEqual(1.45);
    expect(nanMicro.svg).not.toContain('NaN');

    const infMicro = compileMicro('F#', { heightEm: Number.POSITIVE_INFINITY });
    expect(infMicro.heightEm).toBeGreaterThanOrEqual(1.2);
    expect(infMicro.heightEm).toBeLessThanOrEqual(1.45);
    expect(infMicro.svg).not.toContain('Infinity');
  });
});
