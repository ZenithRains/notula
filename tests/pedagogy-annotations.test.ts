import { describe, expect, it } from 'vitest';
import {
  BRAVURA_METRICS,
  DEFAULT_PALETTE,
  compile,
  resolveHighlightColor,
  type BBox,
  type BezierCurveShape,
  type GlyphBox,
  type LineShape,
  type PolygonShape,
  type TextBox,
} from '../src/index.js';
import {
  PEDAGOGY_CONSTANTS,
  buildFiguredBassStack,
  buildRomanNumeralItems,
} from '../src/layout/annotations.js';

function bboxesOverlap(a: BBox, b: BBox, tol = 1e-4): boolean {
  return a.minX < b.maxX - tol && a.maxX > b.minX + tol && a.minY < b.maxY - tol && a.maxY > b.minY + tol;
}

describe('Pedagogy highlights, annotations, and fingerings (Phase 2)', () => {
  it('applies partial chord pitch coloring without coloring sibling noteheads or shared stem', () => {
    const res = compile('<c\' e\' g\'@red>4', {});
    expect(res.diagnostics).toHaveLength(0);

    const noteheads = res.layout.items.filter(
      (item): item is GlyphBox => item.kind === 'glyph' && item.role === 'notehead',
    );
    const stems = res.layout.items.filter(
      (item): item is LineShape => item.kind === 'line' && item.role === 'stem',
    );

    expect(noteheads).toHaveLength(3);
    const coloredHeads = noteheads.filter((n) => n.color !== undefined);
    const uncoloredHeads = noteheads.filter((n) => n.color === undefined);
    expect(coloredHeads).toHaveLength(1);
    expect(uncoloredHeads).toHaveLength(2);
    expect(coloredHeads[0]!.color).toBe('#dc2626');
    expect(coloredHeads[0]!.highlightTag).toBe('red');
    expect(stems).toHaveLength(1);
    expect(stems[0]!.color).toBeUndefined();
  });

  it('propagates \\hl scope across noteheads, stems, and uniform beams', () => {
    const res = compile('\\clef treble \\time 2/4 \\hl leading { b\'8 c\'\'8 } \\hl leading { b\'8 } c\'\'8 |', {});
    expect(res.diagnostics).toHaveLength(0);

    const beams = res.layout.items.filter(
      (item): item is PolygonShape => item.kind === 'polygon' && item.role === 'beam',
    );
    const noteheads = res.layout.items.filter(
      (item): item is GlyphBox => item.kind === 'glyph' && item.role === 'notehead',
    );
    const stems = res.layout.items.filter(
      (item): item is LineShape => item.kind === 'line' && item.role === 'stem',
    );

    expect(beams).toHaveLength(2);
    // First beam group has uniform leading highlight on all notes
    expect(beams[0]!.color).toBe(DEFAULT_PALETTE.leading);
    expect(beams[0]!.highlightTag).toBe('leading');
    // Second beam group is mixed (leading + unhighlighted), so beam stays neutral
    expect(beams[1]!.color).toBeUndefined();

    expect(noteheads.slice(0, 3).every((n) => n.color === DEFAULT_PALETTE.leading)).toBe(true);
    expect(noteheads[3]!.color).toBeUndefined();
    expect(stems.slice(0, 3).every((s) => s.color === DEFAULT_PALETTE.leading)).toBe(true);
    expect(stems[3]!.color).toBeUndefined();
  });

  it('separates non-adjacent and cross-bar below labels with horizontal rods', () => {
    const res = compile(
      '\\clef treble \\time 4/4 c\'4_"VeryLongHarmonicDescription" d\'4 e\'4_"II" f\'4 | c\'4_"AnotherLongLabelAcrossBar" d\'4_"V" e\'2 |.',
      {},
    );
    expect(res.diagnostics).toHaveLength(0);

    const belowLabels = res.layout.items
      .filter(
        (item): item is TextBox =>
          item.kind === 'text' && (item.role === 'romanRoot' || item.role === 'analysisBelow'),
      )
      .sort((a, b) => a.bbox.minX - b.bbox.minX);

    expect(belowLabels.length).toBe(4);
    for (let i = 1; i < belowLabels.length; i += 1) {
      const prev = belowLabels[i - 1]!;
      const curr = belowLabels[i]!;
      expect(curr.bbox.minX - prev.bbox.maxX).toBeGreaterThanOrEqual(0.45 - 1e-6);
    }
  });

  it('aligns Roman numeral baselines system-wide below downward slurs, grace notes, and below fingerings', () => {
    const res = compile(
      '\\clef treble \\time 4/4 \\acciaccatura { b\'8 } c\'\'4-1_"I" g4_3( f4) <g\' b\' d\'\'>4_"V^6_5" |.',
      {},
    );
    expect(res.diagnostics).toHaveLength(0);

    const romanRoots = res.layout.items.filter(
      (item): item is TextBox => item.kind === 'text' && item.role === 'romanRoot',
    );
    const belowFingerings = res.layout.items.filter(
      (item): item is GlyphBox => item.kind === 'glyph' && item.role === 'fingering' && item.y < -1,
    );
    const downwardSlurs = res.layout.items.filter(
      (item): item is BezierCurveShape =>
        item.kind === 'bezierPath' &&
        item.role === 'slur' &&
        Math.min(...item.outer.map((p) => p.y), ...item.inner.map((p) => p.y)) < -2,
    );

    expect(romanRoots).toHaveLength(2);
    expect(Math.abs(romanRoots[0]!.y - romanRoots[1]!.y)).toBeLessThan(1e-6);

    const romanMaxY = Math.max(...romanRoots.map((r) => r.bbox.maxY));
    if (belowFingerings.length > 0) {
      const minFingY = Math.min(...belowFingerings.map((f) => f.bbox.minY));
      expect(romanMaxY).toBeLessThan(minFingY);
    }
    if (downwardSlurs.length > 0) {
      const minSlurY = Math.min(
        ...downwardSlurs.flatMap((s) => [...s.outer, ...s.inner].map((p) => p.y)),
      );
      expect(romanMaxY).toBeLessThan(minSlurY);
    }
  });

  it('staggers adjacent overlapping above-labels without 2D bounding-box collisions', () => {
    const res = compile(
      '\\clef treble c\'4^"VeryLongAnnotationOne" d\'4^"VeryLongAnnotationTwo" e\'4^"VeryLongAnnotationThree" f\'4 |.',
      {},
    );
    expect(res.diagnostics).toHaveLength(0);

    const above = res.layout.items.filter(
      (item): item is TextBox => item.kind === 'text' && item.role === 'analysisAbove',
    );
    expect(above).toHaveLength(3);

    for (let i = 0; i < above.length; i += 1) {
      for (let j = i + 1; j < above.length; j += 1) {
        expect(bboxesOverlap(above[i]!.bbox, above[j]!.bbox)).toBe(false);
      }
    }
  });

  it('validates out-of-range fingerings and parses combined @tag + label / fingering postfixes', () => {
    const invalid = compile('c\'4-12', {});
    expect(invalid.diagnostics.some((d) => d.code === 'PARSE_INVALID_FINGERING')).toBe(true);

    const combined = compile('c\'4@primary_"I" d\'4@red-1', {});
    expect(combined.diagnostics).toHaveLength(0);

    const noteheads = combined.layout.items.filter(
      (item): item is GlyphBox => item.kind === 'glyph' && item.role === 'notehead',
    );
    const romanRoots = combined.layout.items.filter(
      (item): item is TextBox => item.kind === 'text' && item.role === 'romanRoot',
    );
    const fingerings = combined.layout.items.filter(
      (item): item is GlyphBox => item.kind === 'glyph' && item.role === 'fingering',
    );

    expect(noteheads).toHaveLength(2);
    expect(noteheads[0]!.color).toBe(DEFAULT_PALETTE.primary);
    expect(noteheads[1]!.color).toBe('#dc2626');
    expect(romanRoots).toHaveLength(1);
    expect(romanRoots[0]!.text).toBe('I');
    expect(fingerings).toHaveLength(1);
    expect(fingerings[0]!.glyphName).toBe('fingering1');
  });

  it('guards resolveHighlightColor against prototype keys in \\hl and custom palettes', () => {
    expect(resolveHighlightColor('toString')).toBe(DEFAULT_PALETTE.primary);
    expect(resolveHighlightColor('constructor')).toBe(DEFAULT_PALETTE.primary);
    expect(resolveHighlightColor('__proto__')).toBe(DEFAULT_PALETTE.primary);

    const poisonedPalette = { toString: (() => '#000') as unknown as string, primary: '   ' };
    expect(resolveHighlightColor('toString', poisonedPalette)).toBe(DEFAULT_PALETTE.primary);
    expect(resolveHighlightColor('primary', poisonedPalette)).toBe(DEFAULT_PALETTE.primary);

    const res = compile('\\clef treble \\hl toString { c\'4 } \\hl constructor { d\'4 }', {});
    expect(res.diagnostics).toHaveLength(0);
    const heads = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    expect(heads).toHaveLength(2);
    expect(heads[0]!.color).toBe(DEFAULT_PALETTE.primary);
    expect(heads[1]!.color).toBe(DEFAULT_PALETTE.primary);
  });

  it('enforces >= 0.18 sp vertical ink clearance in figured bass stacks across Display and Compact', () => {
    const stack1 = buildFiguredBassStack(['6'], 1.044, BRAVURA_METRICS, PEDAGOGY_CONSTANTS.figScale);
    expect(stack1.minY).toBeCloseTo(0.35, 5);

    const stack2 = buildFiguredBassStack(
      ['#6', '4', '3'],
      1.044,
      BRAVURA_METRICS,
      PEDAGOGY_CONSTANTS.figScale * 0.88
    );
    expect(stack2.minY).toBeCloseTo(-0.05, 5);

    const rn = buildRomanNumeralItems('V^6_5/V', PEDAGOGY_CONSTANTS.belowFontSizeSp, BRAVURA_METRICS);
    const rnFigs = rn.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass')
      .sort((a, b) => a.bbox.minY - b.bbox.minY);
    const rnTexts = rn.items.filter((i): i is TextBox => i.kind === 'text');
    expect(rnFigs).toHaveLength(2);
    expect(rnTexts).toHaveLength(2);
    expect(rnFigs[1]!.bbox.minY - rnFigs[0]!.bbox.maxY).toBeGreaterThanOrEqual(
      PEDAGOGY_CONSTANTS.figStackMinGap - 1e-6
    );
    // Root -> figures gap 0.08 sp and figures -> /V gap >= 0.08 sp
    const figMinX = Math.min(...rnFigs.map((g) => g.bbox.minX));
    const figMaxX = Math.max(...rnFigs.map((g) => g.bbox.maxX));
    expect(figMinX - rnTexts[0]!.bbox.maxX).toBeCloseTo(0.08, 5);
    expect(rnTexts[1]!.bbox.minX - figMaxX).toBeGreaterThanOrEqual(0.08 - 1e-6);

    for (const mode of ['display', 'compact'] as const) {
      const compiled = compile(
        '\\clef treble \\time 4/4 <g\' b\' d\'\' f\'\'>4_"V^#6_4_3" <c\' e\' g\'>4_"V^b6_5/V" r2 |.',
        { mode }
      );
      expect(compiled.diagnostics).toHaveLength(0);
      const figs = compiled.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass'
      );
      expect(figs.length).toBeGreaterThanOrEqual(6);

      // Group figbass glyphs by chord (left vs right half) and check consecutive row ink clearances
      const midX =
        (Math.min(...figs.map((g) => g.x)) + Math.max(...figs.map((g) => g.x))) / 2;
      for (const group of [figs.filter((g) => g.x < midX), figs.filter((g) => g.x >= midX)]) {
        const rowsByMinY: Array<{ minY: number; maxY: number }> = [];
        for (const g of group) {
          const existing = rowsByMinY.find((r) => Math.abs(r.minY - g.bbox.minY) < 0.25);
          if (existing) {
            existing.minY = Math.min(existing.minY, g.bbox.minY);
            existing.maxY = Math.max(existing.maxY, g.bbox.maxY);
          } else {
            rowsByMinY.push({ minY: g.bbox.minY, maxY: g.bbox.maxY });
          }
        }
        rowsByMinY.sort((a, b) => a.minY - b.minY);
        expect(rowsByMinY.length).toBeGreaterThanOrEqual(2);
        for (let r = 1; r < rowsByMinY.length; r++) {
          expect(rowsByMinY[r]!.minY - rowsByMinY[r - 1]!.maxY).toBeGreaterThanOrEqual(
            PEDAGOGY_CONSTANTS.figStackMinGap - 1e-6
          );
        }
      }
    }
  });

  it('prevents vertical overlap between multiple below-staff Roman numeral labels on the same chord', () => {
    const compiled = compile(
      '\\clef treble \\time 4/4 <c\' e\' g\'>1_"V^6"_"V^6_6_6" |.',
      { mode: 'display' }
    );
    expect(compiled.diagnostics).toHaveLength(0);
    // Group items belonging to row 0 (top label V^6) vs row 1 (bottom label V^6_6_6)
    const texts = compiled.layout.items.filter(
      (i): i is TextBox => i.kind === 'text' && i.role === 'romanRoot'
    );
    expect(texts).toHaveLength(2);
    const topLabelMaxY = Math.max(...texts.map((t) => t.bbox.maxY));
    const botLabelText = texts.sort((a, b) => a.bbox.minY - b.bbox.minY)[0]!;
    const botLabelFigs = compiled.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'figbass' && i.bbox.maxY <= topLabelMaxY
    );
    // The 3-tier 6_6_6 stack's top glyph maxY must stay strictly below the top label V^6's bottom minY
    const topRowTexts = texts.sort((a, b) => b.bbox.minY - a.bbox.minY)[0]!;
    const lowerGroupItems = [
      botLabelText,
      ...botLabelFigs.filter((f) => Math.abs(f.y - botLabelText.y) < 3.5 && f.bbox.maxY < topRowTexts.bbox.minY + 0.5),
    ];
    const lowerGroupMaxY = Math.max(...lowerGroupItems.map((i) => i.bbox.maxY));
    expect(topRowTexts.bbox.minY - lowerGroupMaxY).toBeGreaterThanOrEqual(0.35 - 1e-6);
  });
});
