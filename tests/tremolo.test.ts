import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  compile,
  layoutScore,
  parse,
  renderToHast,
  renderToString,
  type BBox,
  type BezierCurveShape,
  type GlyphBox,
  type HastElementNode,
  type HastNode,
  type LineShape,
  type PolygonShape,
} from '../src/index.js';
import { TREMOLO_CONSTANTS } from '../src/layout/stems-chords.js';

function boxesOverlap2D(a: BBox, b: BBox, tol = 1e-4): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol
  );
}

function polygonBBox(poly: PolygonShape): BBox {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of poly.points) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }
  return { minX, maxX, minY, maxY };
}

function collectHastElements(node: HastNode): HastElementNode[] {
  const out: HastElementNode[] = [];
  if (node.type === 'element' && node.tagName) {
    out.push(node as HastElementNode);
  }
  for (const child of node.children ?? []) {
    out.push(...collectHastElements(child));
  }
  return out;
}

describe('Tremolos (TREM-01 & TREM-02)', () => {
  it('selects correct SMuFL glyph stroke counts including beam/flag stroke reduction', () => {
    const cases: Array<{ dsl: string; expected: Array<'tremolo1' | 'tremolo2' | 'tremolo3'> }> = [
      {
        dsl: '\\clef treble \\time 4/4 c\'1\\tremolo 8 | c\'1\\tremolo 16 | c\'1\\tremolo 32 |.',
        expected: ['tremolo1', 'tremolo2', 'tremolo3'],
      },
      {
        dsl: '\\clef treble \\time 4/4 c\'2\\tremolo 8 c\'2\\tremolo 16 | c\'2\\tremolo 32 r2 |.',
        expected: ['tremolo1', 'tremolo2', 'tremolo3'],
      },
      {
        dsl: '\\clef treble \\time 4/4 c\'4\\tremolo 8 c\'4\\tremolo 16 c\'4\\tremolo 32 r4 |.',
        expected: ['tremolo1', 'tremolo2', 'tremolo3'],
      },
      {
        // Un-beamed 8th/16th stroke reduction: 8 + \tremolo 16 -> 1 stroke; 8 + \tremolo 32 -> 2 strokes; 16 + \tremolo 32 -> 1 stroke
        dsl: '\\clef treble \\time 4/4 c\'8\\tremolo 16 r8 c\'8\\tremolo 32 r8 c\'16\\tremolo 32 r16 r8 r4 |.',
        expected: ['tremolo1', 'tremolo2', 'tremolo1'],
      },
    ];

    for (const c of cases) {
      const res = compile(c.dsl, {});
      expect(res.diagnostics).toHaveLength(0);
      const trems = res.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tremolo')
        .sort((a, b) => a.x - b.x);
      expect(trems.map((t) => t.glyphName)).toEqual(c.expected);
    }
  });

  it('centers stem tremolos on up/down stems, extends short stems, shifts flags, and clears heads', () => {
    const dsl = '\\clef treble \\time 4/4 c\'4\\tremolo 32 c\'\'4\\tremolo 32 c\'8\\tremolo 32 r8 d\'\'8\\tremolo 32 r8 |.';
    const res = compile(dsl, {});
    expect(res.diagnostics).toHaveLength(0);

    const trems = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tremolo')
      .sort((a, b) => a.x - b.x);
    const stems = res.layout.items
      .filter((i): i is LineShape => i.kind === 'line' && i.role === 'stem')
      .sort((a, b) => a.x1 - b.x1);
    const heads = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead')
      .sort((a, b) => a.x - b.x);
    const flags = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'flag')
      .sort((a, b) => a.x - b.x);

    expect(trems).toHaveLength(4);
    expect(stems).toHaveLength(4);
    expect(heads).toHaveLength(4);
    expect(flags).toHaveLength(2);

    const trem3H = BRAVURA_METRICS.glyphs.tremolo3.height * TREMOLO_CONSTANTS.scale;
    const trem2H = BRAVURA_METRICS.glyphs.tremolo2.height * TREMOLO_CONSTANTS.scale;

    // Every tremolo is centered horizontally on its corresponding stem and clears its notehead
    for (let i = 0; i < 4; i++) {
      const tr = trems[i]!;
      const st = stems[i]!;
      const hd = heads[i]!;
      expect(tr.x).toBeCloseTo(st.x1, 5);
      expect(tr.sourceId).toBe(st.sourceId);
      expect(boxesOverlap2D(tr.bbox, hd.bbox)).toBe(false);
    }

    // Quarter note tremolos extend stems >= headPad + trem3H + stemTipPad
    const qUpStem = stems[0]!;
    expect(qUpStem.y2 - (heads[0]!.y + 0.5)).toBeGreaterThanOrEqual(
      trem3H + TREMOLO_CONSTANTS.headPad + TREMOLO_CONSTANTS.stemTipPad - 1e-6
    );
    const qDownStem = stems[1]!;
    expect(heads[1]!.y - 0.5 - qDownStem.y2).toBeGreaterThanOrEqual(
      trem3H + TREMOLO_CONSTANTS.headPad + TREMOLO_CONSTANTS.stemTipPad - 1e-6
    );

    // Flagged 8th tremolos extend stem with flagStemExtra and shift flag cleanly to stem tip
    const fUpStem = stems[2]!;
    expect(fUpStem.y2 - (heads[2]!.y + 0.5)).toBeGreaterThanOrEqual(
      trem2H + TREMOLO_CONSTANTS.headPad + TREMOLO_CONSTANTS.stemTipPad + TREMOLO_CONSTANTS.flagStemExtra - 1e-6
    );
    const fDownStem = stems[3]!;
    expect(heads[3]!.y - 0.5 - fDownStem.y2).toBeGreaterThanOrEqual(
      trem2H + TREMOLO_CONSTANTS.headPad + TREMOLO_CONSTANTS.stemTipPad + TREMOLO_CONSTANTS.flagStemExtra - 1e-6
    );
    // Flag stem anchor remains attached to extended stem tip
    expect(flags[0]!.bbox.maxY).toBeGreaterThanOrEqual(fUpStem.y2 - 0.05);
    expect(flags[1]!.bbox.minY).toBeLessThanOrEqual(fDownStem.y2 + 0.05);
  });

  it('positions whole-note and chord tremolos cleanly without notehead or ledger collisions', () => {
    const dsl = '\\clef treble \\time 4/4 c\'1\\tremolo 16 | a\'\'1\\tremolo 32 | <c\' e\' g\'>1\\tremolo 16 | <d\'\' f\'\'>4\\tremolo 32 r2. |.';
    const res = compile(dsl, {});
    expect(res.diagnostics).toHaveLength(0);

    const trems = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tremolo')
      .sort((a, b) => a.x - b.x);
    const heads = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    const ledgers = res.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine'
    );

    expect(trems).toHaveLength(4);
    // c'1 (low) -> above notehead; a''1 (high) -> below notehead
    const c1Head = heads.find((h) => h.sourceId === trems[0]!.sourceId)!;
    const a5Head = heads.find((h) => h.sourceId === trems[1]!.sourceId)!;
    const trem2TopOffset = BRAVURA_METRICS.glyphs.tremolo2.height / 2 + BRAVURA_METRICS.glyphs.tremolo2.bBoxSW[1];
    const trem3TopOffset = BRAVURA_METRICS.glyphs.tremolo3.height / 2 - BRAVURA_METRICS.glyphs.tremolo3.bBoxNE[1];
    expect(trems[0]!.x).toBeCloseTo((c1Head.bbox.minX + c1Head.bbox.maxX) / 2, 5);
    expect(trems[0]!.bbox.minY).toBeCloseTo(c1Head.y + 0.5 + TREMOLO_CONSTANTS.wholeNoteGap + trem2TopOffset, 5);
    expect(trems[1]!.x).toBeCloseTo((a5Head.bbox.minX + a5Head.bbox.maxX) / 2, 5);
    expect(trems[1]!.bbox.maxY).toBeCloseTo(a5Head.y - 0.5 - TREMOLO_CONSTANTS.wholeNoteGap - trem3TopOffset, 5);

    for (const tr of trems) {
      for (const hd of heads) {
        expect(boxesOverlap2D(tr.bbox, hd.bbox)).toBe(false);
      }
      for (const ll of ledgers) {
        const llBox: BBox = {
          minX: Math.min(ll.x1, ll.x2),
          maxX: Math.max(ll.x1, ll.x2),
          minY: Math.min(ll.y1, ll.y2) - ll.thickness / 2,
          maxY: Math.max(ll.y1, ll.y2) + ll.thickness / 2,
        };
        expect(boxesOverlap2D(tr.bbox, llBox)).toBe(false);
      }
    }
  });

  it('centers beamed 8th/16th and chord tremolos on beamed stems without beam or notehead overlap', () => {
    const dsl =
      '\\clef treble \\time 4/4 c\'8\\tremolo 32 d\'8\\tremolo 16 e\'16\\tremolo 32 f\'16 g\'8\\tremolo 32 <a\' c\'\'>8\\tremolo 16 r4. |.';
    const res = compile(dsl, {});
    expect(res.diagnostics).toHaveLength(0);

    const trems = res.layout.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tremolo')
      .sort((a, b) => a.x - b.x);
    const stems = res.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'stem'
    );
    const beams = res.layout.items.filter(
      (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam'
    );
    const heads = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );

    expect(trems).toHaveLength(5);
    expect(trems.map((t) => t.glyphName)).toEqual([
      'tremolo2',
      'tremolo1',
      'tremolo1',
      'tremolo2',
      'tremolo1',
    ]);

    for (const tr of trems) {
      const st = stems.find((s) => s.sourceId === tr.sourceId)!;
      expect(st).toBeDefined();
      expect(tr.x).toBeCloseTo(st.x1, 5);
      for (const hd of heads) {
        expect(boxesOverlap2D(tr.bbox, hd.bbox)).toBe(false);
      }
      for (const b of beams) {
        expect(boxesOverlap2D(tr.bbox, polygonBBox(b))).toBe(false);
      }
    }
  });

  it('handles polyphonic tremolos and clears slurs over whole-note tremolos', () => {
    const poly = compile('\\clef treble \\time 4/4 << { g\'4\\tremolo 16 r2. } \\\\ { c\'4\\tremolo 16 r2. } >> |.', {});
    expect(poly.diagnostics).toHaveLength(0);
    const polyTrems = poly.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tremolo'
    );
    expect(polyTrems).toHaveLength(2);
    expect(boxesOverlap2D(polyTrems[0]!.bbox, polyTrems[1]!.bbox)).toBe(false);

    // Whole-note tremolo slur clearance
    const slurTree = layoutScore(analyze(parse('\\clef treble \\time 4/4 c\'1\\tremolo 16( | d\'1) |.')), {
      metrics: BRAVURA_METRICS,
    });
    const wholeTrem = slurTree.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'tremolo'
    )!;
    const slur = slurTree.items.find(
      (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'slur'
    )!;
    expect(wholeTrem).toBeDefined();
    expect(slur).toBeDefined();
    expect(slur.inner[0].y).toBeGreaterThanOrEqual(wholeTrem.bbox.maxY + 0.2);
  });

  it('reports all TREM-01 parse and IR diagnostics deterministically', () => {
    const checkCode = (dsl: string, code: string) => {
      const res = compile(dsl, {});
      expect(res.diagnostics.some((d) => d.code === code)).toBe(true);
    };

    checkCode('c\'4\\tremolo 4', 'PARSE_INVALID_TREMOLO');
    checkCode('c\'4\\tremolo 64', 'PARSE_INVALID_TREMOLO');
    checkCode('c\'4\\tremolo', 'PARSE_INVALID_TREMOLO');
    checkCode('c\'4^\\tremolo 16', 'PARSE_INVALID_TREMOLO_PLACEMENT');
    checkCode('c\'4_\\tremolo 16', 'PARSE_INVALID_TREMOLO_PLACEMENT');
    checkCode('r4\\tremolo 16', 'PARSE_REST_POSTFIX');
    checkCode('\\tremolo 16', 'PARSE_ORPHAN_POSTFIX');
    checkCode('c\'4\\tremolo 8\\tremolo 16', 'IR_CONFLICTING_TREMOLO');
    checkCode('c\'8\\tremolo 8', 'IR_TREMOLO_TOO_COARSE');
    checkCode('c\'16\\tremolo 8', 'IR_TREMOLO_TOO_COARSE');
    checkCode('c\'16\\tremolo 16', 'IR_TREMOLO_TOO_COARSE');
    checkCode('c\'32\\tremolo 32', 'IR_TREMOLO_TOO_COARSE');
    checkCode('\\grace { d\'8\\tremolo 16 } c\'4', 'IR_UNSUPPORTED_GRACE_MARK');
  });

  it('emits notula-tremolo with data-event-id and highlight attrs in Font SVG, Standalone Path SVG, and HAST', () => {
    const dsl = '\\clef treble \\time 4/4 \\hl leading { c\'4\\tremolo 16 d\'8\\tremolo 32 e\'8\\tremolo 16 } c\'1\\tremolo 8 |.';

    for (const standalone of [false, true]) {
      const svg = renderToString(dsl, { standalone });
      const tag = standalone ? 'path' : 'text';
      expect(svg).toMatch(
        new RegExp(`<${tag}\\b[^>]*class="notula-glyph notula-tremolo"[^>]*data-event-id="ev-\\d+"`)
      );
      expect(svg).toContain('data-hl="leading"');
      expect(svg).toContain('fill="#dc2626"');

      const hast = renderToHast(dsl, { standalone });
      const trems = collectHastElements(hast).filter(
        (el) =>
          el.tagName === tag &&
          Array.isArray(el.properties.className) &&
          el.properties.className.includes('notula-tremolo')
      );
      expect(trems).toHaveLength(4);
      for (const el of trems) {
        expect(typeof el.properties.dataEventId).toBe('string');
        expect((el.properties.dataEventId as string).length).toBeGreaterThan(0);
      }
      expect(trems.filter((el) => el.properties.dataHl === 'leading')).toHaveLength(3);
      expect(trems.filter((el) => el.properties.dataHl === undefined)).toHaveLength(1);
    }
  });
});
