import { describe, expect, it } from 'vitest';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import {
  ACCIDENTAL_CONSTANTS,
  buildAccidentalCutoutRects,
} from '../src/layout/accidentals.js';
import type { BBox, GlyphBox, LineShape } from '../src/layout/types.js';

function rectsOverlap(a: BBox, b: BBox): boolean {
  return a.minX < b.maxX - 1e-6 && a.maxX > b.minX + 1e-6 && a.minY < b.maxY - 1e-6 && a.maxY > b.minY + 1e-6;
}

function rectsOverlapWithPad(a: BBox, b: BBox, padX: number, padY: number): boolean {
  return (
    a.minX < b.maxX + padX - 1e-6 &&
    a.maxX + padX > b.minX + 1e-6 &&
    a.minY < b.maxY + padY - 1e-6 &&
    a.maxY + padY > b.minY + 1e-6
  );
}

describe('Accidentals and Ledger Lines (ACC-01..03, STAFF-06)', () => {
  it('clears ledger lines so cis\'4 sharp never overlaps lower ledger line (ACC-01)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble cis'4")), { metrics: BRAVURA_METRICS });
    const ledgers = tree.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine'
    );
    const accs = tree.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
    );
    expect(ledgers).toHaveLength(1);
    expect(accs).toHaveLength(1);

    const ledgerBox: BBox = {
      minX: ledgers[0]!.x1,
      maxX: ledgers[0]!.x2,
      minY: ledgers[0]!.y1 - ledgers[0]!.thickness / 2,
      maxY: ledgers[0]!.y2 + ledgers[0]!.thickness / 2,
    };
    expect(rectsOverlap(accs[0]!.bbox, ledgerBox)).toBe(false);
    expect(accs[0]!.bbox.maxX).toBeLessThanOrEqual(ledgerBox.minX - 0.28 + 1e-3);
  });

  it('stacks 4 sharps right-to-left with top & bottom sharing column 0 (ACC-02, ACC-03)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble <cis' eis' gis' bis'>4")), {
      metrics: BRAVURA_METRICS,
    });
    const accs = tree.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
      .sort((a, b) => a.y - b.y); // cis', eis', gis', bis'
    expect(accs).toHaveLength(4);

    // Top (bis') and bottom (cis') are 6 steps apart (seventh) -> share rightmost column 0
    expect(accs[0]!.bbox.maxX).toBeCloseTo(accs[3]!.bbox.maxX, 3);
    // Middle sharps (gis' in col 1, eis' in col 2) are staggered left per Top-Bottom Alternating order
    expect(accs[2]!.bbox.maxX).toBeLessThan(accs[0]!.bbox.minX - 0.17);
    expect(accs[1]!.bbox.maxX).toBeLessThan(accs[2]!.bbox.minX - 0.17);

    // Zero pairwise overlap
    for (let i = 0; i < accs.length; i++) {
      for (let j = i + 1; j < accs.length; j++) {
        expect(rectsOverlap(accs[i]!.bbox, accs[j]!.bbox)).toBe(false);
      }
    }
  });

  it('places all chord accidentals left of down-stem displaced noteheads (ACC-01)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble <ais' b'>4")), { metrics: BRAVURA_METRICS });
    const heads = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead');
    const accs = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental');
    const minHeadX = Math.min(...heads.map((h) => h.bbox.minX));
    expect(accs).toHaveLength(1);
    expect(accs[0]!.bbox.maxX).toBeLessThanOrEqual(minHeadX - 0.28 + 1e-3);
  });

  it('interlocks <beses fes\'>4 via cutOutNE, reducing horizontal span below 2.30 sp (ACC-04)', () => {
    const tree = layoutScore(analyze(parse("\\clef treble <beses fes'>4")), { metrics: BRAVURA_METRICS });
    const accs = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental');
    expect(accs).toHaveLength(2);
    const minX = Math.min(...accs.map((a) => a.bbox.minX));
    const maxX = Math.max(...accs.map((a) => a.bbox.maxX));
    const span = maxX - minX;
    // Naive non-cutout span = 0.904 (flat) + 0.18 (colGap) + 1.644 (doubleFlat) = 2.728 sp
    expect(span).toBeLessThan(2.30);
    expect(span).toBeGreaterThan(1.90);

    // Cutout sub-boxes must have zero overlap with (colGap, verticalPad)
    const rectGroups = accs.map((a) => {
      const rightEdge = a.x + BRAVURA_METRICS.glyphs[a.glyphName].bBoxNE[0];
      return buildAccidentalCutoutRects(a.glyphName, a.y, BRAVURA_METRICS, a.scale, false).map((r) => ({
        minX: r.minX + rightEdge,
        maxX: r.maxX + rightEdge,
        minY: r.minY,
        maxY: r.maxY,
      }));
    });
    for (const r0 of rectGroups[0]!) {
      for (const r1 of rectGroups[1]!) {
        expect(
          rectsOverlapWithPad(r0, r1, ACCIDENTAL_CONSTANTS.columnGap, ACCIDENTAL_CONSTANTS.verticalPad)
        ).toBe(false);
      }
    }
  });

  it('tucks ees\' / aes\' left of col0 by strictly less than full flat width via cutOutSE/cutOutNE (ACC-04)', () => {
    for (const dsl of ["\\clef treble <ees' bes'>4", "\\clef treble <bes aes' ees''>4"]) {
      const tree = layoutScore(analyze(parse(dsl)), { metrics: BRAVURA_METRICS });
      const accs = tree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .sort((a, b) => a.y - b.y);
      const col0Right = accs[accs.length - 1]!.bbox.maxX;
      const tucked = accs.length === 2 ? accs[0]! : accs[1]!;
      // Naive step-left = 0.904 + 0.18 = 1.084 sp; cutout tucking gives < 1.0 sp
      expect(col0Right - tucked.bbox.maxX).toBeLessThan(1.0);
      expect(col0Right - tucked.bbox.maxX).toBeGreaterThan(0.3);
    }
  });

  it('guarantees zero overlapping cutout sub-boxes on dense chords and natural 5ths/6ths (ACC-04)', () => {
    const snippets = [
      "\\clef treble <bes ees' bes'>4",
      "\\clef treble <f'! b'! c''!>4",
      "\\clef treble <ces' ees' ges' bes'>4",
      "\\clef treble <c'! g'!>4",
      "\\clef treble <c'! a'!>4",
    ];
    for (const dsl of snippets) {
      const tree = layoutScore(analyze(parse(dsl)), { metrics: BRAVURA_METRICS });
      const accs = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental');
      expect(accs.length).toBeGreaterThanOrEqual(2);
      const groups = accs.map((a) => {
        const rightEdge = a.x + BRAVURA_METRICS.glyphs[a.glyphName].bBoxNE[0];
        return buildAccidentalCutoutRects(a.glyphName, a.y, BRAVURA_METRICS, a.scale, false).map((r) => ({
          minX: r.minX + rightEdge,
          maxX: r.maxX + rightEdge,
          minY: r.minY,
          maxY: r.maxY,
        }));
      });
      for (let i = 0; i < groups.length; i++) {
        for (let j = i + 1; j < groups.length; j++) {
          for (const ra of groups[i]!) {
            for (const rb of groups[j]!) {
              expect(
                rectsOverlapWithPad(ra, rb, ACCIDENTAL_CONSTANTS.columnGap, ACCIDENTAL_CONSTANTS.verticalPad)
              ).toBe(false);
            }
          }
        }
      }
    }
  });

  it('keeps parenthesized cautionary accidentals as uncarved atomic triples clearing neighbors (ACC-04, ACC-07)', () => {
    const rects = buildAccidentalCutoutRects('accidentalDoubleFlat', 0, BRAVURA_METRICS, 1, true);
    expect(rects).toHaveLength(1);
    expect(rects[0]!.maxX).toBe(0);

    const tree = layoutScore(analyze(parse("\\clef treble <beses? fes'>4")), { metrics: BRAVURA_METRICS });
    const accs = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental');
    // beses? -> 3 glyphs (lp, doubleFlat, rp) + fes' -> 1 glyph = 4 glyphs
    expect(accs).toHaveLength(4);
    const lp = accs.find((a) => a.glyphName === 'accidentalParensLeft')!;
    const rp = accs.find((a) => a.glyphName === 'accidentalParensRight')!;
    const fes = accs.find((a) => a.glyphName === 'accidentalFlat')!;
    // Uncarved atomic triple must clear fes' completely to the left by at least columnGap
    expect(rp.bbox.maxX).toBeLessThanOrEqual(fes.bbox.minX - ACCIDENTAL_CONSTANTS.columnGap + 1e-4);
    expect(lp.bbox.maxX).toBeLessThan(rp.bbox.minX);
  });
});
