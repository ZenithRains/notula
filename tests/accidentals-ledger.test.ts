import { describe, expect, it } from 'vitest';
import { analyze, BRAVURA_METRICS, layoutScore, parse } from '../src/index.js';
import type { BBox, GlyphBox, LineShape } from '../src/layout/types.js';

function rectsOverlap(a: BBox, b: BBox): boolean {
  return a.minX < b.maxX - 1e-6 && a.maxX > b.minX + 1e-6 && a.minY < b.maxY - 1e-6 && a.maxY > b.minY + 1e-6;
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
});
