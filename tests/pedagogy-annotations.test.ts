import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PALETTE,
  compile,
  type BBox,
  type BezierCurveShape,
  type GlyphBox,
  type LineShape,
  type PolygonShape,
  type TextBox,
} from '../src/index.js';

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
});
