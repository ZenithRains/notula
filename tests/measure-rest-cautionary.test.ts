import { describe, expect, it } from 'vitest';
import {
  BRAVURA_METRICS,
  analyze,
  buildPlaybackTimeline,
  compile,
  createRehypeNotulaPlugin,
  emitSvg,
  emitSvgHast,
  layoutScore,
  parse,
  renderToHast,
  renderToString,
  type BBox,
  type BezierCurveShape,
  type GlyphBox,
  type HastNode,
  type LayoutItem,
  type LayoutTree,
  type LineShape,
  type NoteOrChordEventIR,
  type PolygonShape,
  type RestEventIR,
  type SmuflMetrics,
} from '../src/index.js';
import { ACCIDENTAL_CONSTANTS } from '../src/layout/accidentals.js';
import { GRACE_CONSTANTS } from '../src/layout/grace.js';
import { parseFenceParams } from '../src/integrations/markdown.js';

function boxesOverlap2D(a: BBox, b: BBox, tol = 1e-4): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol
  );
}

function collectHastNodes(node: HastNode): HastNode[] {
  const out: HastNode[] = [];
  const stack: HastNode[] = [node];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    out.push(cur);
    if (cur.children) {
      for (let i = cur.children.length - 1; i >= 0; i -= 1) {
        stack.push(cur.children[i]!);
      }
    }
  }
  return out;
}

function getSystemSliceY(tree: LayoutTree, systemIdx: number): { minY: number; maxY: number } {
  const sys = tree.systems?.[systemIdx];
  if (!sys) return { minY: -Infinity, maxY: Infinity };
  return { minY: sys.minY - 0.5, maxY: sys.maxY + 0.5 };
}

function isItemInVerticalBand(item: LayoutItem, minY: number, maxY: number): boolean {
  if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
    return item.bbox.maxY >= minY && item.bbox.minY <= maxY;
  }
  if (item.kind === 'line') {
    return (
      Math.max(item.y1, item.y2) >= minY &&
      Math.min(item.y1, item.y2) <= maxY
    );
  }
  if (item.kind === 'polygon') {
    const ys = item.points.map((pt) => pt.y);
    return Math.max(...ys) >= minY && Math.min(...ys) <= maxY;
  }
  const ys = item.outer.map((pt) => pt.y);
  return Math.max(...ys) >= minY && Math.min(...ys) <= maxY;
}

/**
 * Measure exact horizontal clearance bounds [leftBoundX, rightBoundX] around a single-bar
 * or multi-bar LayoutTree system containing restWhole glyphs.
 */
function findRestWholeBounds(
  tree: LayoutTree,
  rest: GlyphBox,
  options: { staffMinY?: number; staffMaxY?: number; virtualRightX?: number } = {}
): { leftBoundX: number; rightBoundX: number; midpoint: number } {
  const sysForRest = tree.systems?.find((s) => rest.y >= s.minY - 1 && rest.y <= s.maxY + 1);
  const minY = options.staffMinY ?? sysForRest?.minY ?? rest.y - 3.5;
  const maxY = options.staffMaxY ?? sysForRest?.maxY ?? rest.y + 3.5;
  const restMid = (rest.bbox.minX + rest.bbox.maxX) / 2;

  const staffLines = tree.items.filter(
    (it): it is LineShape =>
      it.kind === 'line' &&
      it.role === 'staffLine' &&
      it.y1 >= minY &&
      it.y1 <= maxY
  );
  const staffLeftX = Math.min(...staffLines.map((l) => Math.min(l.x1, l.x2)));
  const staffRightX = Math.max(...staffLines.map((l) => Math.max(l.x1, l.x2)));

  let leftBoundX = staffLeftX;
  for (const it of tree.items) {
    if (!isItemInVerticalBand(it, minY - 2, maxY + 2)) continue;
    if (it.kind === 'glyph') {
      if (
        (it.role === 'clef' ||
          it.role === 'keyAccidental' ||
          it.role === 'timeSig' ||
          it.role === 'repeatDot') &&
        it.bbox.maxX < restMid
      ) {
        leftBoundX = Math.max(leftBoundX, it.bbox.maxX);
      }
    } else if (it.kind === 'line' && it.role === 'barline') {
      const rightEdge = Math.max(it.x1, it.x2) + it.thickness / 2;
      if (rightEdge < restMid) {
        leftBoundX = Math.max(leftBoundX, rightEdge);
      }
    }
  }

  let rightBoundX = options.virtualRightX ?? staffRightX;
  for (const it of tree.items) {
    if (!isItemInVerticalBand(it, minY - 2, maxY + 2)) continue;
    if (it.kind === 'glyph' && it.role === 'repeatDot' && it.bbox.minX > restMid) {
      rightBoundX = Math.min(rightBoundX, it.bbox.minX);
    } else if (it.kind === 'line' && it.role === 'barline') {
      const leftEdge = Math.min(it.x1, it.x2) - it.thickness / 2;
      if (leftEdge > restMid) {
        rightBoundX = Math.min(rightBoundX, leftEdge);
      }
    }
  }

  return { leftBoundX, rightBoundX, midpoint: (leftBoundX + rightBoundX) / 2 };
}

describe('Cycle 7: P0 Fixes, Centered \\measureRest & Cautionary Accidentals', () => {
  describe('P0 #1: Shared Unison Beams, Ties, Dual sourceIds & Cautionary Merge Guard', () => {
    it('draws beams for BOTH voices on shared unison auto-beamed and manual-beamed pairs', () => {
      for (const dsl of [
        "\\clef treble \\time 4/4 << { c'8 d'8 r2. } \\\\ { c'8 d'8 r2. } >> |.",
        "\\clef treble \\time 4/4 << { c'8[ d'8] r2. } \\\\ { c'8[ d'8] r2. } >> |.",
      ]) {
        const res = compile(dsl, {});
        expect(res.diagnostics).toHaveLength(0);

        const beams = res.layout.items.filter(
          (i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam'
        );
        expect(beams).toHaveLength(2);
        const beamYs = beams.map((b) => b.points.reduce((s, p) => s + p.y, 0) / b.points.length);
        expect(Math.max(...beamYs)).toBeGreaterThan(0);
        expect(Math.min(...beamYs)).toBeLessThan(0);

        const heads = res.layout.items.filter(
          (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
        );
        // 2 merged unisons -> 2 noteheads total, each carrying dual sourceIds
        expect(heads).toHaveLength(2);
        for (const h of heads) {
          expect(h.sourceIds).toHaveLength(2);
        }

        const stems = res.layout.items.filter(
          (i): i is LineShape => i.kind === 'line' && i.role === 'stem'
        );
        expect(stems).toHaveLength(4);
        expect(stems.filter((s) => s.y2 > s.y1)).toHaveLength(2);
        expect(stems.filter((s) => s.y2 < s.y1)).toHaveLength(2);
        for (const s of stems) {
          expect(s.sourceId).toBeTruthy();
          expect(s.sourceIds).toBeUndefined();
        }
      }
    });

    it('draws ties for BOTH voices on same-system and cross-system shared unisons', () => {
      const sameSys = compile(
        "\\clef treble \\time 4/4 << { c'4~ c'4 r2 } \\\\ { c'4~ c'4 r2 } >> |.",
        {}
      );
      expect(sameSys.diagnostics).toHaveLength(0);
      const sameTies = sameSys.layout.items.filter(
        (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
      );
      expect(sameTies).toHaveLength(2);
      const midYs = sameTies.map((t) => (t.outer[1].y + t.outer[2].y) / 2);
      // c'4 sits at y = -3.0 sp: v1 tie arcs above -3.0, v2 tie arcs below -3.0
      expect(midYs.some((y) => y > -3.0)).toBe(true);
      expect(midYs.some((y) => y < -3.0)).toBe(true);

      const crossSys = compile(
        "\\clef treble \\time 4/4 << { c'2 c'2~ | c'2 r2 } \\\\ { c'2 c'2~ | c'2 r2 } >> |.",
        { maxWidth: 24 }
      );
      expect(crossSys.diagnostics).toHaveLength(0);
      expect(crossSys.layout.systems?.length ?? 1).toBeGreaterThanOrEqual(2);
      const sys0Band = getSystemSliceY(crossSys.layout, 0);
      const sys1Band = getSystemSliceY(crossSys.layout, 1);
      const ties = crossSys.layout.items.filter(
        (i): i is BezierCurveShape => i.kind === 'bezierPath' && i.role === 'tie'
      );
      const sys0Ties = ties.filter((t) => isItemInVerticalBand(t, sys0Band.minY, sys0Band.maxY));
      const sys1Ties = ties.filter((t) => isItemInVerticalBand(t, sys1Band.minY, sys1Band.maxY));
      expect(sys0Ties).toHaveLength(2);
      expect(sys1Ties).toHaveLength(2);
    });

    it('transfers sole v2 cautionary accidental onto v1 with dual sourceIds and grace clearance', () => {
      const res = compile(
        "\\clef treble \\time 4/4 << { \\grace { d'8 } c'4 r2. } \\\\ { c'?4 r2. } >> |.",
        {}
      );
      expect(res.diagnostics).toHaveLength(0);

      const accs = res.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .sort((a, b) => a.x - b.x);
      expect(accs).toHaveLength(3);
      expect(accs.map((a) => a.glyphName)).toEqual([
        'accidentalParensLeft',
        'accidentalNatural',
        'accidentalParensRight',
      ]);
      for (const a of accs) {
        expect(a.sourceIds).toHaveLength(2);
      }

      const graceHeads = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.scale < 1
      );
      expect(graceHeads).toHaveLength(1);
      const graceItems = res.layout.items.filter(
        (i): i is GlyphBox | LineShape =>
          (i.kind === 'glyph' && i.scale < 1) ||
          (i.kind === 'line' && (i.role === 'graceSlash' || (i.role === 'stem' && i.thickness < 0.11)))
      );
      const maxGraceRight = Math.max(
        ...graceItems.map((it) =>
          it.kind === 'glyph' ? it.bbox.maxX : Math.max(it.x1, it.x2) + it.thickness / 2
        )
      );
      const leftParenMinX = accs[0]!.bbox.minX;
      expect(leftParenMinX - maxGraceRight).toBeGreaterThanOrEqual(GRACE_CONSTANTS.toHostGap - 1e-3);

      // SVG data-event-id carries both owner IDs on transferred cautionary accidental glyphs
      expect(res.svg).toMatch(/data-event-id="ev-\d+ ev-\d+"/);
    });

    it('declines unison merge when one voice uses plain ! and the other uses cautionary ?', () => {
      for (const dsl of [
        "\\clef treble \\time 4/4 << { cis'!4 r2. } \\\\ { cis'?4 r2. } >> |.",
        "\\clef treble \\time 4/4 << { c'!4 r2. } \\\\ { c'?4 r2. } >> |.",
      ]) {
        const res = compile(dsl, {});
        expect(res.diagnostics).toHaveLength(0);
        const heads = res.layout.items.filter(
          (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
        );
        expect(heads).toHaveLength(2);
        expect(boxesOverlap2D(heads[0]!.bbox, heads[1]!.bbox)).toBe(false);
        const accs = res.layout.items.filter(
          (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
        );
        // 1 normal accidental + 3 paren-cautionary glyphs = 4
        expect(accs).toHaveLength(4);
      }
    });
  });

  describe('P0 #2: Tuplet Polyphony, Time Signature Mismatch & Directive-Only Propagation', () => {
    it('warns IR_POLYPHONY_IN_TUPLET when << ... >> appears inside \\tuplet', () => {
      const ir = analyze(parse("\\clef treble \\time 4/4 \\tuplet 3/2 { << { c'8 d'8 e'8 } \\\\ { a8 b8 c'8 } >> } r2."));
      expect(ir.diagnostics.some((d) => d.code === 'IR_POLYPHONY_IN_TUPLET' && d.severity === 'warning')).toBe(
        true
      );
    });

    it('warns IR_POLYPHONY_TIME_MISMATCH on 6/8 vs 3/4 and keeps Voice 1', () => {
      const ir = analyze(
        parse("\\clef treble << { \\time 6/8 c'8 d' e' f' g' a' } \\\\ { \\time 3/4 c'4 d' e' } >>")
      );
      expect(ir.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);
      expect(ir.measures[0]!.time.numerator).toBe(6);
      expect(ir.measures[0]!.time.denominator).toBe(8);

      const dirConflict = analyze(
        parse("\\clef treble << { \\time 6/8 } \\\\ { \\time 3/4 } >> c'8 d' e' f' g' a' |.")
      );
      expect(dirConflict.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);
      expect(dirConflict.measures[0]!.time.numerator).toBe(6);
      expect(dirConflict.measures[0]!.time.denominator).toBe(8);
    });

    it('warns IR_STAFF_TIME_MISMATCH when staves disagree on time signature', () => {
      const ir = analyze(
        parse(`
          \\grandStaff {
            \\staff { \\clef treble \\time 3/4 c'2. |. }
            \\staff { \\clef bass \\time 4/4 c1 |. }
          }
        `)
      );
      expect(ir.diagnostics.some((d) => d.code === 'IR_STAFF_TIME_MISMATCH')).toBe(true);
    });

    it('propagates directive-only << { \\time 3/4 } \\\\ { \\time 3/4 } >> cleanly', () => {
      const res = compile("\\clef treble << { \\time 3/4 } \\\\ { \\time 3/4 } >> c'4 d' e' |.", {});
      expect(res.diagnostics).toHaveLength(0);
      expect(res.ir.measures).toHaveLength(1);
      expect(res.ir.measures[0]!.time.numerator).toBe(3);
      expect(res.ir.measures[0]!.time.denominator).toBe(4);
      expect(res.ir.measures[0]!.showTime).toBe(true);
    });
  });

  describe('P2: XML Control Character Sanitization & Iterative HAST Traversal', () => {
    it('strips illegal XML control chars and unpaired surrogates identically in SVG & HAST while keeping valid surrogates/newlines', () => {
      const dirtyText = `A\u0000B\u0001C\uD800D\uD834\uDD1E\nE`;
      const tree: LayoutTree = {
        mode: 'display',
        width: 12,
        minY: -2,
        maxY: 3,
        overflowed: false,
        items: [
          {
            kind: 'text',
            role: 'analysisAbove',
            text: dirtyText,
            x: 3,
            y: 2.5,
            fontSizeSp: 1.35,
            align: 'center',
            bbox: { minX: 2, minY: 2, maxX: 4, maxY: 3 },
            highlightTag: `tag\u0000\u0001\uD800\uD834\uDD1E`,
          },
        ],
        debug: { anchors: [], columns: [] },
      };

      const svg = emitSvg(tree, { standalone: false });
      expect(svg).not.toContain('\u0000');
      expect(svg).not.toContain('\u0001');
      expect(svg).not.toContain('\uD800');
      expect(svg).toContain('ABCDE'.replace('D', 'D\uD834\uDD1E\n'));
      expect(svg).toContain('data-hl="tag\uD834\uDD1E"');

      const hast = emitSvgHast(tree, { standalone: false });
      const textNode = collectHastNodes(hast).find(
        (n) => n.type === 'text' && (n.value ?? '').includes('ABCD')
      );
      expect(textNode?.value).toBe('ABCD\uD834\uDD1E\nE');
      const elWithHl = collectHastNodes(hast).find((n) => n.properties?.dataHl !== undefined);
      expect(elWithHl?.properties?.dataHl).toBe('tag\uD834\uDD1E');

      const compiledDsl = `\\clef treble c'4^"${dirtyText}" r2. |.`;
      const renderedSvg = renderToString(compiledDsl, { standalone: true });
      const renderedHast = renderToHast(compiledDsl, { standalone: true });
      expect(renderedSvg).not.toContain('\u0000');
      expect(renderedSvg).not.toContain('\u0001');
      expect(renderedSvg).not.toContain('\uD800');
      const renderedNodes = collectHastNodes(renderedHast);
      for (const n of renderedNodes) {
        if (n.type === 'text' && n.value) {
          expect(n.value).not.toContain('\u0000');
          expect(n.value).not.toContain('\u0001');
          expect(n.value).not.toContain('\uD800');
        }
      }
    });

    it('transforms a 10,000-level deep HAST tree iteratively without stack overflow', () => {
      let leaf: HastNode = {
        type: 'element',
        tagName: 'code',
        children: [{ type: 'text', value: 'notula:F#' }],
      };
      for (let depth = 0; depth < 10_000; depth += 1) {
        leaf = {
          type: 'element',
          tagName: 'div',
          children: [leaf],
        };
      }
      const root: HastNode = { type: 'root', children: [leaf] };
      const plugin = createRehypeNotulaPlugin({ standalone: true });
      const transformed = plugin()(root);

      // Walk down iteratively to confirm the leaf code became a micro SVG wrap
      let cur: HastNode = transformed;
      let depthCount = 0;
      while (cur.children && cur.children.length === 1 && cur.tagName !== 'span') {
        cur = cur.children[0]!;
        depthCount += 1;
      }
      expect(depthCount).toBe(10_001);
      expect(cur.tagName).toBe('span');
      expect(cur.properties?.className).toEqual(['notula-inline', 'notula-micro-wrap']);
      expect(cur.children?.[0]?.tagName).toBe('svg');
    });
  });

  describe('Deliverable 1: Centered \\measureRest (REST-02)', () => {
    it('centers restWhole within 0.001 sp across 3/4, 6/8, C|, and targetWidth justification', () => {
      for (const [dsl, opts] of [
        ['\\clef treble \\time 3/4 \\measureRest |.', {}],
        ['\\clef treble \\time 6/8 \\measureRest |.', {}],
        ['\\clef treble \\time C| \\measureRest |.', {}],
        ['\\clef treble \\time 3/4 \\measureRest |.', { targetWidth: 42 }],
      ] as const) {
        const res = compile(dsl, opts);
        expect(res.diagnostics).toHaveLength(0);
        const rests = res.layout.items.filter(
          (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
        );
        expect(rests).toHaveLength(1);
        const rest = rests[0]!;
        expect(rest.glyphName).toBe('restWhole');
        expect(rest.y).toBeCloseTo(1.0, 6);

        const bounds = findRestWholeBounds(res.layout, rest);
        const restMid = (rest.bbox.minX + rest.bbox.maxX) / 2;
        expect(Math.abs(restMid - bounds.midpoint)).toBeLessThanOrEqual(0.001);
      }
    });

    it('centers \\measureRest across explicit \\break, automatic maxWidth wrapping, and |: / :| repeat dots', () => {
      const explicitBreak = compile(
        "\\clef treble \\time 3/4 \\measureRest | \\break \\measureRest |.",
        {}
      );
      expect(explicitBreak.diagnostics).toHaveLength(0);
      expect(explicitBreak.layout.systems).toHaveLength(2);
      const ebRests = explicitBreak.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest')
        .sort((a, b) => b.y - a.y);
      expect(ebRests).toHaveLength(2);
      for (let sIdx = 0; sIdx < 2; sIdx += 1) {
        const rest = ebRests[sIdx]!;
        const band = getSystemSliceY(explicitBreak.layout, sIdx);
        const bounds = findRestWholeBounds(explicitBreak.layout, rest, {
          staffMinY: band.minY,
          staffMaxY: band.maxY,
        });
        expect(Math.abs((rest.bbox.minX + rest.bbox.maxX) / 2 - bounds.midpoint)).toBeLessThanOrEqual(
          0.001
        );
      }

      const autoWrap = compile(
        "\\clef treble \\time 3/4 c'4 d'4 e'4 | \\measureRest | f'4 g'4 a'4 | \\measureRest |.",
        { maxWidth: 26 }
      );
      expect(autoWrap.diagnostics).toHaveLength(0);
      expect(autoWrap.layout.systems?.length ?? 1).toBeGreaterThanOrEqual(2);
      const wrapRests = autoWrap.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest' && i.glyphName === 'restWhole'
      );
      expect(wrapRests).toHaveLength(2);
      for (const rest of wrapRests) {
        const bounds = findRestWholeBounds(autoWrap.layout, rest);
        expect(Math.abs((rest.bbox.minX + rest.bbox.maxX) / 2 - bounds.midpoint)).toBeLessThanOrEqual(
          0.001
        );
      }

      const repeatBar = compile("\\clef treble \\time 3/4 |: \\measureRest :|", {});
      expect(repeatBar.diagnostics).toHaveLength(0);
      const repRest = repeatBar.layout.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
      )!;
      expect(repRest.glyphName).toBe('restWhole');
      const repDots = repeatBar.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'repeatDot')
        .sort((a, b) => a.x - b.x);
      expect(repDots).toHaveLength(4);
      const repBounds = findRestWholeBounds(repeatBar.layout, repRest);
      expect(repBounds.rightBoundX).toBeCloseTo(repDots[2]!.bbox.minX, 3);
      expect(Math.abs((repRest.bbox.minX + repRest.bbox.maxX) / 2 - repBounds.midpoint)).toBeLessThanOrEqual(
        0.001
      );
    });

    it('supports Compact Grand Staff virtual bounds, silent bass under moving treble, and paired Grand Staff alignment', () => {
      const compactGs = compile(
        `
          \\grandStaff {
            \\staff { \\clef treble \\time 3/4 \\measureRest }
            \\staff { \\clef bass \\time 3/4 \\measureRest }
          }
        `,
        { mode: 'compact', targetWidth: 40 }
      );
      expect(compactGs.diagnostics).toHaveLength(0);
      const compactRests = compactGs.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest')
        .sort((a, b) => b.y - a.y);
      expect(compactRests).toHaveLength(2);
      expect(compactGs.layout.width).toBeGreaterThanOrEqual(40 - 1e-3);
      const compactBounds0 = findRestWholeBounds(compactGs.layout, compactRests[0]!, {
        staffMinY: -Infinity,
        staffMaxY: Infinity,
        virtualRightX: 40,
      });
      const compactBounds1 = findRestWholeBounds(compactGs.layout, compactRests[1]!, {
        staffMinY: -Infinity,
        staffMaxY: Infinity,
        virtualRightX: 40,
      });
      expect(
        Math.abs((compactRests[0]!.bbox.minX + compactRests[0]!.bbox.maxX) / 2 - compactBounds0.midpoint)
      ).toBeLessThanOrEqual(0.001);
      expect(
        Math.abs((compactRests[1]!.bbox.minX + compactRests[1]!.bbox.maxX) / 2 - compactBounds1.midpoint)
      ).toBeLessThanOrEqual(0.001);

      const silentBass = compile(
        `
          \\grandStaff {
            \\staff { \\clef treble \\time 3/4 c'8 d'8 e'8 f'8 g'8 a'8 |. }
            \\staff { \\clef bass \\time 3/4 \\measureRest |. }
          }
        `,
        {}
      );
      expect(silentBass.diagnostics).toHaveLength(0);
      const bassRest = silentBass.layout.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
      )!;
      expect(bassRest.glyphName).toBe('restWhole');
      const bassBounds = findRestWholeBounds(silentBass.layout, bassRest, {
        staffMinY: -Infinity,
        staffMaxY: Infinity,
      });
      expect(Math.abs((bassRest.bbox.minX + bassRest.bbox.maxX) / 2 - bassBounds.midpoint)).toBeLessThanOrEqual(
        0.001
      );

      const pairedGs = compile(
        `
          \\grandStaff {
            \\staff { \\clef treble \\time 3/4 \\measureRest |. }
            \\staff { \\clef bass \\time 3/4 \\measureRest |. }
          }
        `,
        {}
      );
      expect(pairedGs.diagnostics).toHaveLength(0);
      const pairedRests = pairedGs.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
      );
      expect(pairedRests).toHaveLength(2);
      const mid0 = (pairedRests[0]!.bbox.minX + pairedRests[0]!.bbox.maxX) / 2;
      const mid1 = (pairedRests[1]!.bbox.minX + pairedRests[1]!.bbox.maxX) / 2;
      expect(Math.abs(mid0 - mid1)).toBeLessThanOrEqual(0.001);
    });

    it('centers attached \\fermata, labels, dynamics, and plans width for hairpins on \\measureRest', () => {
      const marks = compile(
        '\\clef treble \\time 3/4 \\measureRest\\fermata\\mf^"Tacet"_"V" |.',
        {}
      );
      expect(marks.diagnostics).toHaveLength(0);
      const rest = marks.layout.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest'
      )!;
      const fermata = marks.layout.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'articulation' && i.glyphName === 'fermataAbove'
      )!;
      const dyn = marks.layout.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
      )!;
      expect(rest).toBeTruthy();
      expect(fermata).toBeTruthy();
      expect(dyn).toBeTruthy();

      const restMid = (rest.bbox.minX + rest.bbox.maxX) / 2;
      const fermataMid = (fermata.bbox.minX + fermata.bbox.maxX) / 2;
      expect(Math.abs(fermataMid - restMid)).toBeLessThanOrEqual(0.05);
      expect(dyn.bbox.minX).toBeLessThan(restMid);
      expect(dyn.bbox.maxX).toBeGreaterThan(restMid);

      const hpScore = compile(
        '\\clef treble \\time 3/4 \\measureRest\\< | \\measureRest\\! |.',
        {}
      );
      expect(hpScore.diagnostics).toHaveLength(0);
      const hairpins = hpScore.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
      );
      expect(hairpins.length).toBeGreaterThanOrEqual(2);
      const hpSpan = Math.abs(hairpins[0]!.x2 - hairpins[0]!.x1);
      expect(hpSpan).toBeGreaterThanOrEqual(1.5 - 1e-3);
    });

    it('computes accurate audio timing (1.5s / 2.25s in 3/4 at 120 BPM) and preserves duration inheritance', () => {
      const plainTl = buildPlaybackTimeline(
        analyze(parse('\\clef treble \\time 3/4 \\measureRest |.')),
        { bpm: 120 }
      );
      expect(plainTl.events).toHaveLength(0);
      expect(plainTl.visualSpans).toHaveLength(0);
      expect(plainTl.totalDurationSec).toBeCloseTo(1.5, 6);

      const fermataTl = buildPlaybackTimeline(
        analyze(parse('\\clef treble \\time 3/4 \\measureRest\\fermata |.')),
        { bpm: 120 }
      );
      expect(fermataTl.events).toHaveLength(0);
      expect(fermataTl.visualSpans).toHaveLength(0);
      expect(fermataTl.totalDurationSec).toBeCloseTo(2.25, 6);

      const inheritIr = analyze(
        parse("\\clef treble \\time 4/4 c'8 d'8 e'4 f'2 | \\measureRest | g' a' |.")
      );
      expect(inheritIr.diagnostics).toHaveLength(0);
      expect(inheritIr.measures).toHaveLength(3);
      const m1Rest = inheritIr.measures[1]!.events[0] as RestEventIR;
      expect(m1Rest.fullMeasure).toBe(true);
      const m2Notes = inheritIr.measures[2]!.events as readonly NoteOrChordEventIR[];
      expect(m2Notes[0]!.baseDen).toBe(2);
      expect(m2Notes[1]!.baseDen).toBe(2);
    });

    it('emits PARSE_INVALID_MEASUREREST, IR_MEASUREREST_INVALID_CONTEXT, and IR_MEASUREREST_VOICE_CONFLICT appropriately', () => {
      expect(
        parse('\\clef treble \\time 3/4 \\measureRest 1 |').diagnostics.some(
          (d) => d.code === 'PARSE_INVALID_MEASUREREST'
        )
      ).toBe(true);
      expect(
        parse('\\clef treble \\time 3/4 \\measureRest. |').diagnostics.some(
          (d) => d.code === 'PARSE_INVALID_MEASUREREST'
        )
      ).toBe(true);

      for (const badCtx of [
        "\\clef treble \\time 3/4 c'4 \\measureRest |",
        '\\clef treble \\cadenzaOn \\measureRest |',
        '\\clef treble \\time 3/4 \\partial 4 \\measureRest |',
        '\\clef treble \\time 3/4 \\tuplet 3/2 { \\measureRest } |',
      ]) {
        const ir = analyze(parse(badCtx));
        expect(
          ir.diagnostics.some((d) => d.code === 'IR_MEASUREREST_INVALID_CONTEXT'),
          `Expected IR_MEASUREREST_INVALID_CONTEXT for: ${badCtx}`
        ).toBe(true);
      }

      for (const conflict of [
        "\\clef treble \\time 3/4 << { \\measureRest } \\\\ { c'2. } >> |.",
        "\\clef treble \\time 3/4 << { c'2. } \\\\ { \\measureRest } >> |.",
      ]) {
        const ir = analyze(parse(conflict));
        expect(ir.diagnostics.some((d) => d.code === 'IR_MEASUREREST_VOICE_CONFLICT')).toBe(true);
      }

      const spacerOk = analyze(
        parse('\\clef treble \\time 3/4 << { \\measureRest } \\\\ { s4\\mf s2 } >> |.')
      );
      expect(spacerOk.diagnostics.some((d) => d.code === 'IR_MEASUREREST_VOICE_CONFLICT')).toBe(false);
    });
  });

  describe('Deliverable 2: Tie-Aware Cautionaries & Parenthesized Accidental Unit (ACC-06, ACC-07)', () => {
    it('suppresses arbitrary same-bar continuations of cross-bar tie and parenthesizes first independent opposing alteration', () => {
      const res = compile("\\clef treble \\time 3/4 r4 fis'2~ | fis'8~ fis'8 f'4 r4 |.", {});
      expect(res.diagnostics).toHaveLength(0);

      const m1Notes = res.ir.measures[1]!.events as readonly NoteOrChordEventIR[];
      // fis'8~ (crossBar) -> null, fis'8 (sameBar continuation) -> null, f'4 (independent) -> 0 & cautionary
      expect(m1Notes[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1Notes[1]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1Notes[2]!.notes[0]!.displayedAccidental).toBe(0);
      expect(m1Notes[2]!.notes[0]!.cautionary).toBe(true);

      const accs = res.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .sort((a, b) => a.x - b.x);
      // M0: sharp on fis'2; M1: 3-glyph (♮) on f'4
      expect(accs).toHaveLength(4);
      expect(accs.slice(1).map((a) => a.glyphName)).toEqual([
        'accidentalParensLeft',
        'accidentalNatural',
        'accidentalParensRight',
      ]);
    });

    it('emits parenthesized (♯) in Key G after f2~ | f8 fis4. and normal # in Key C after fis2~ | fis8 fis4', () => {
      const keyG = compile("\\clef treble \\key g \\major \\time 4/4 r2 f'2~ | f'8 fis'4. r2 |.", {});
      expect(keyG.diagnostics).toHaveLength(0);
      const m1G = keyG.ir.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1G[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1G[1]!.notes[0]!.displayedAccidental).toBe(1);
      expect(m1G[1]!.notes[0]!.cautionary).toBe(true);

      const gAccs = keyG.layout.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .sort((a, b) => a.x - b.x);
      // M0: natural on f'2; M1: 3-glyph (♯) on fis'4.
      expect(gAccs).toHaveLength(4);
      expect(gAccs.slice(1).map((a) => a.glyphName)).toEqual([
        'accidentalParensLeft',
        'accidentalSharp',
        'accidentalParensRight',
      ]);

      const keyC = compile("\\clef treble \\time 3/4 r4 fis'2~ | fis'8 fis'4. r4 |.", {});
      expect(keyC.diagnostics).toHaveLength(0);
      const m1C = keyC.ir.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1C[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1C[1]!.notes[0]!.displayedAccidental).toBe(1);
      expect(m1C[1]!.notes[0]!.cautionary).toBeUndefined();
      const cAccs = keyC.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
      );
      expect(cAccs).toHaveLength(2);
      expect(cAccs.every((a) => a.glyphName === 'accidentalSharp')).toBe(true);
    });

    it('handles partial chord ties, forced !/? on incoming tie, and grace ordering before host vs independent note', () => {
      const partialChord = analyze(
        parse("\\clef treble \\time 4/4 r2 <fis' a'>2~ | <fis' a'>4 <f' a'>4 r2 |.")
      );
      expect(partialChord.diagnostics).toHaveLength(0);
      const m1Chords = partialChord.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1Chords[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1Chords[1]!.notes[0]!.displayedAccidental).toBe(0);
      expect(m1Chords[1]!.notes[0]!.cautionary).toBe(true);

      const forcedBang = analyze(parse("\\clef treble \\time 4/4 r2 fis'2~ | fis'!4 f'4 r2 |."));
      const m1Bang = forcedBang.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1Bang[0]!.notes[0]!.displayedAccidental).toBe(1);
      expect(m1Bang[0]!.notes[0]!.cautionary).toBeUndefined();
      expect(m1Bang[1]!.notes[0]!.displayedAccidental).toBe(0);
      expect(m1Bang[1]!.notes[0]!.cautionary).toBeUndefined();

      const forcedQ = analyze(parse("\\clef treble \\time 4/4 r2 fis'2~ | fis'?4 f'4 r2 |."));
      const m1Q = forcedQ.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1Q[0]!.notes[0]!.displayedAccidental).toBe(1);
      expect(m1Q[0]!.notes[0]!.cautionary).toBe(true);
      expect(m1Q[1]!.notes[0]!.displayedAccidental).toBe(0);
      expect(m1Q[1]!.notes[0]!.cautionary).toBeUndefined();

      // Grace note before incoming tied host does not consume host suppression
      const graceOnHost = analyze(
        parse("\\clef treble \\time 4/4 r2 fis'2~ | \\grace { f'8 } fis'4 f'4 r2 |.")
      );
      const m1Gh = graceOnHost.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1Gh[0]!.gracePrefix![0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1Gh[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1Gh[1]!.notes[0]!.displayedAccidental).toBe(0);
      expect(m1Gh[1]!.notes[0]!.cautionary).toBe(true);

      // Grace note before later independent note consumes pendingCourtesyAfterTie
      const graceBeforeInd = analyze(
        parse("\\clef treble \\time 4/4 r2 fis'2~ | fis'4 \\grace { f'8 } f'4 r2 |.")
      );
      const m1Gi = graceBeforeInd.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(m1Gi[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(m1Gi[1]!.gracePrefix![0]!.notes[0]!.displayedAccidental).toBe(0);
      expect(m1Gi[1]!.gracePrefix![0]!.notes[0]!.cautionary).toBe(true);
      expect(m1Gi[1]!.notes[0]!.displayedAccidental).toBeNull();
    });

    it('preserves tie-cautionary behavior across deferred \\key, repeats, and explicit/auto system breaks', () => {
      const deferredKey = compile(
        "\\clef treble \\key g \\major \\time 4/4 r2 f'2~ | f'8 \\key c \\major fis'4. r2 | f'1 |.",
        {}
      );
      expect(deferredKey.diagnostics.some((d) => d.code === 'IR_MID_MEASURE_KEY')).toBe(true);
      const dkM1 = deferredKey.ir.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(dkM1[0]!.notes[0]!.displayedAccidental).toBeNull();
      expect(dkM1[1]!.notes[0]!.displayedAccidental).toBe(1);
      expect(dkM1[1]!.notes[0]!.cautionary).toBe(true);

      const repeatIr = analyze(parse("\\clef treble \\time 4/4 |: r2 fis'2~ | fis'8 f'4. r2 :|"));
      expect(repeatIr.diagnostics).toHaveLength(0);
      const repNote = repeatIr.measures[1]!.events[1] as NoteOrChordEventIR;
      expect(repNote.notes[0]!.cautionary).toBe(true);
      const repTl = buildPlaybackTimeline(repeatIr, { bpm: 120, expandRepeats: true });
      expect(repTl.events.map((e) => e.midi)).toEqual([66, 65, 66, 65]);

      for (const opts of [{}, { maxWidth: 22 }] as const) {
        const dsl =
          opts.maxWidth !== undefined
            ? "\\clef treble \\time 3/4 r4 fis'2~ | fis'8~ fis'8 f'4 r4 |."
            : "\\clef treble \\time 3/4 r4 fis'2~ | \\break fis'8~ fis'8 f'4 r4 |.";
        const broken = compile(dsl, opts);
        expect(broken.diagnostics).toHaveLength(0);
        expect(broken.layout.systems?.length ?? 1).toBeGreaterThanOrEqual(2);
        const accs = broken.layout.items.filter(
          (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
        );
        expect(accs.some((a) => a.glyphName === 'accidentalParensLeft')).toBe(true);
        expect(accs.some((a) => a.glyphName === 'accidentalParensRight')).toBe(true);
      }
    });

    it('verifies 3-glyph paren geometry & parenGap, 0.65 grace scale, two-voice atomic packing, custom partial metrics fallback, SVG/HAST parity, and audio timeline invariance', () => {
      // 1. Standard 3-glyph geometry & gap = 0.04 sp
      const tree = layoutScore(analyze(parse("\\clef treble f'?4 r2. |.")), {
        metrics: BRAVURA_METRICS,
      });
      const accs = tree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .sort((a, b) => a.x - b.x);
      expect(accs).toHaveLength(3);
      expect(accs.map((a) => a.glyphName)).toEqual([
        'accidentalParensLeft',
        'accidentalNatural',
        'accidentalParensRight',
      ]);
      expect(accs[1]!.bbox.minX - accs[0]!.bbox.maxX).toBeCloseTo(ACCIDENTAL_CONSTANTS.parenGap, 3);
      expect(accs[2]!.bbox.minX - accs[1]!.bbox.maxX).toBeCloseTo(ACCIDENTAL_CONSTANTS.parenGap, 3);

      // 2. Grace scale 0.65
      const graceTree = layoutScore(
        analyze(parse("\\clef treble \\time 4/4 \\grace { bes'?8 } a'4 r2. |.")),
        { metrics: BRAVURA_METRICS }
      );
      const graceAccs = graceTree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental')
        .sort((a, b) => a.x - b.x);
      expect(graceAccs).toHaveLength(3);
      for (const ga of graceAccs) {
        expect(ga.scale).toBeCloseTo(GRACE_CONSTANTS.scale, 6);
      }
      expect(graceAccs[1]!.bbox.minX - graceAccs[0]!.bbox.maxX).toBeCloseTo(
        ACCIDENTAL_CONSTANTS.parenGap * GRACE_CONSTANTS.scale,
        3
      );
      expect(graceAccs[2]!.bbox.minX - graceAccs[1]!.bbox.maxX).toBeCloseTo(
        ACCIDENTAL_CONSTANTS.parenGap * GRACE_CONSTANTS.scale,
        3
      );

      // 3. Two-voice atomic packing (POLY-04)
      const twoVoice = compile("\\clef treble \\time 4/4 << { fis'?4 r2. } \\\\ { dis'?4 r2. } >> |.", {});
      expect(twoVoice.diagnostics).toHaveLength(0);
      const tvAccs = twoVoice.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
      );
      expect(tvAccs).toHaveLength(6);
      const upperGroup = tvAccs.filter((a) => a.y > -2).sort((a, b) => a.x - b.x);
      const lowerGroup = tvAccs.filter((a) => a.y < -2).sort((a, b) => a.x - b.x);
      expect(upperGroup).toHaveLength(3);
      expect(lowerGroup).toHaveLength(3);
      for (const grp of [upperGroup, lowerGroup]) {
        expect(grp.map((g) => g.glyphName)).toEqual([
          'accidentalParensLeft',
          'accidentalSharp',
          'accidentalParensRight',
        ]);
        expect(grp[1]!.bbox.minX - grp[0]!.bbox.maxX).toBeCloseTo(ACCIDENTAL_CONSTANTS.parenGap, 3);
        expect(grp[2]!.bbox.minX - grp[1]!.bbox.maxX).toBeCloseTo(ACCIDENTAL_CONSTANTS.parenGap, 3);
      }
      const upperUnion: BBox = {
        minX: upperGroup[0]!.bbox.minX,
        maxX: upperGroup[2]!.bbox.maxX,
        minY: Math.min(...upperGroup.map((g) => g.bbox.minY)),
        maxY: Math.max(...upperGroup.map((g) => g.bbox.maxY)),
      };
      const lowerUnion: BBox = {
        minX: lowerGroup[0]!.bbox.minX,
        maxX: lowerGroup[2]!.bbox.maxX,
        minY: Math.min(...lowerGroup.map((g) => g.bbox.minY)),
        maxY: Math.max(...lowerGroup.map((g) => g.bbox.maxY)),
      };
      expect(boxesOverlap2D(upperUnion, lowerUnion)).toBe(false);

      // 4. Custom partial metrics fallback (missing accidentalParensLeft / accidentalParensRight)
      const partialGlyphs = { ...BRAVURA_METRICS.glyphs } as Record<string, unknown>;
      delete partialGlyphs.accidentalParensLeft;
      delete partialGlyphs.accidentalParensRight;
      const partialMetrics = {
        ...BRAVURA_METRICS,
        glyphs: partialGlyphs,
      } as unknown as SmuflMetrics;
      const fallbackTree = layoutScore(analyze(parse("\\clef treble f'?4 r2. |.")), {
        metrics: partialMetrics,
      });
      const fbAccs = fallbackTree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental'
      );
      expect(fbAccs).toHaveLength(3);

      // 5. Font SVG, Standalone SVG, and HAST parity
      const sampleDsl = "\\clef treble \\time 3/4 r4 fis'2~ | fis'8~ fis'8 f'4 r4 |.";
      const fontSvg = renderToString(sampleDsl, { standalone: false });
      const pathSvg = renderToString(sampleDsl, { standalone: true });
      const hastOut = renderToHast(sampleDsl, { standalone: true });
      expect(fontSvg).toContain('data-glyph="accidentalParensLeft"');
      expect(fontSvg).toContain('data-glyph="accidentalParensRight"');
      expect(pathSvg).toContain('data-glyph="accidentalParensLeft"');
      expect(pathSvg).toContain('data-glyph="accidentalParensRight"');
      const hastNodes = collectHastNodes(hastOut);
      expect(hastNodes.some((n) => n.properties?.dataGlyph === 'accidentalParensLeft')).toBe(true);
      expect(hastNodes.some((n) => n.properties?.dataGlyph === 'accidentalParensRight')).toBe(true);

      // 6. Audio timeline identical before/after tie policy (cautionary vs plain)
      const tlAutoCaut = buildPlaybackTimeline(
        analyze(parse("\\clef treble \\time 3/4 r4 fis'2~ | fis'8~ fis'8 f'4 r4 |.")),
        { bpm: 120 }
      );
      const tlForcedPlain = buildPlaybackTimeline(
        analyze(parse("\\clef treble \\time 3/4 r4 fis'2~ | fis'8~ fis'8 f'!4 r4 |.")),
        { bpm: 120 }
      );
      expect(tlAutoCaut.totalDurationSec).toBe(tlForcedPlain.totalDurationSec);
      expect(tlAutoCaut.events.map((e) => [e.midi, e.startSec, e.durationSec])).toEqual(
        tlForcedPlain.events.map((e) => [e.midi, e.startSec, e.durationSec])
      );

      // 7. Playground Preset 17 Grand Staff compiles with 0 diagnostics
      const preset17 = compile(`
        \\grandStaff {
          \\staff {
            \\clef treble \\key c \\major \\time 3/4
            \\measureRest\\fermata |
            << { c'8 d'8 e'4 g'4 } \\\\ { c'8 e'8 c'2 } >>
            r4 fis'2~ |
            fis'8~ fis'8 f'4 \\grace { bes'?8 } a'4 |.
          }
          \\staff {
            \\clef bass \\key c \\major \\time 3/4
            \\measureRest\\fermata |
            \\measureRest |
            d2._"V" |
            d2_"V" g,4_"I" |.
          }
        }
      `);
      expect(preset17.diagnostics).toHaveLength(0);
    });
  });

  describe('Cycle 7 Codex P1 regressions', () => {
    it('propagates polyphony \\time directives, detects trailing mismatches, and skips false empty-V1 warnings', () => {
      const a = analyze(parse('<< { \\time 3/4 } \\\\ { c1 } >> \\measureRest |.'));
      expect(a.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);
      expect(a.staves[0]!.measures[0]!.time).toMatchObject({ numerator: 3, denominator: 4 });
      expect(a.staves[0]!.measures[0]!.showTime).toBe(true);
      expect(a.staves[0]!.measures[1]!.time).toMatchObject({ numerator: 3, denominator: 4 });
      expect(a.staves[0]!.measures[1]!.showTime).toBe(false);

      const b = analyze(parse('<< { c1 | \\time 3/4 } \\\\ { d1 | \\time 6/8 } >> \\measureRest |.'));
      expect(b.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);
      expect(b.staves[0]!.measures[1]!.time).toMatchObject({ numerator: 3, denominator: 4 });
      expect(b.staves[0]!.measures[1]!.showTime).toBe(true);

      const c = analyze(parse('<< { } \\\\ { \\time 3/4 c2. } >> \\measureRest |.'));
      expect(c.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(false);
      expect(c.staves[0]!.measures[0]!.time).toMatchObject({ numerator: 3, denominator: 4 });
      expect(c.staves[0]!.measures[1]!.time).toMatchObject({ numerator: 3, denominator: 4 });

      const d = analyze(parse('<< { c1 | \\time 3/4 } \\\\ { d1 | \\time 3/4 d2. | \\time 2/4 } >> \\measureRest |.'));
      expect(d.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);

      const e = analyze(parse('\\time 3/4 c2. | << { \\time 3/4 } \\\\ {} >> \\measureRest |.'));
      expect(e.staves[0]!.measures[1]!.showTime).toBe(true);

      const f = analyze(parse('<< { \\time 3/4 c2. | } \\\\ { \\time 3/4 d2. | \\time 2/4 d2 | } >> \\measureRest |.'));
      expect(f.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);
      expect(f.staves[0]!.measures[1]!.time).toMatchObject({ numerator: 3, denominator: 4 });
      expect(f.staves[0]!.measures[1]!.showTime).toBe(false);
      expect(f.staves[0]!.measures[2]!.time).toMatchObject({ numerator: 3, denominator: 4 });

      const g = analyze(parse('<< { c1 | \\time 3/4 } \\\\ { d1 | \\measureRest | } >> e2. |.'));
      expect(g.diagnostics.some((d) => d.code === 'IR_POLYPHONY_TIME_MISMATCH')).toBe(true);
      expect(g.staves[0]!.measures[1]!.time).toMatchObject({ numerator: 3, denominator: 4 });
      expect(g.staves[0]!.measures[1]!.events[0]!.duration).toEqual({ num: 3, den: 4 });

      const h = analyze(parse('\\time 4/4 c4 d4 e4 f4 | << { s1 } \\\\ { \\time 1/64 \\measureRest } >> g4 a4 b4 c4 |.'));
      expect(h.minEventDuration).toEqual({ num: 1, den: 4 });
    });

    it('rejects \\measureRest inside polyphony nested inside a \\tuplet', () => {
      const ir = analyze(parse('\\time 3/4 \\tuplet 3/2 { << { \\measureRest } \\\\ { s2. } >> }'));
      expect(ir.diagnostics.some((d) => d.code === 'IR_POLYPHONY_IN_TUPLET')).toBe(true);
      expect(ir.diagnostics.some((d) => d.code === 'IR_MEASUREREST_INVALID_CONTEXT')).toBe(true);
      const rests = ir.staves[0]!.measures.flatMap((m) => m.events).filter((e) => e.kind === 'rest');
      expect(rests).toHaveLength(0);
    });

    it('clears Voice 2 grace notes from a retained accidental and keeps dual grace groups disjoint on merged unisons', () => {
      const ir = analyze(parse("\\key g \\major << { fis'?4 r2 } \\\\ { \\grace { g'8 } fis'4 r2 } >>"));
      const tree = layoutScore(ir);
      const accs = tree.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental');
      const graceGlyphs = tree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.scale !== undefined && i.scale < 0.7 && i.role === 'notehead'
      );
      expect(accs.length).toBeGreaterThan(0);
      expect(graceGlyphs.length).toBeGreaterThan(0);
      const minAccX = Math.min(...accs.map((a) => a.bbox.minX));
      const maxGraceX = Math.max(...graceGlyphs.map((g) => g.bbox.maxX));
      expect(minAccX - maxGraceX).toBeGreaterThanOrEqual(GRACE_CONSTANTS.toHostGap - 1e-3);

      const dualTree = layoutScore(analyze(parse("\\key g \\major << { \\grace { g'8 } fis'?4 r2. } \\\\ { \\grace { a'8 } fis'4 r2. } >>")));
      const dualGraceHeads = dualTree.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.scale !== undefined && i.scale < 0.7 && i.role === 'notehead'
      );
      expect(dualGraceHeads).toHaveLength(2);
      const sorted = [...dualGraceHeads].sort((a, b) => a.bbox.minX - b.bbox.minX);
      expect(sorted[1]!.bbox.minX - sorted[0]!.bbox.maxX).toBeGreaterThan(0.1);
    });

    it('reserves width for cross-system incoming hairpins ending on \\measureRest (including spacer dynamic) and above-rest labels', () => {
      const hpTree = layoutScore(analyze(parse('\\time 3/4 \\measureRest\\fff\\< | \\break \\measureRest\\fff\\! |.')), {
        targetWidth: 22,
      });
      const hairpins = hpTree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin');
      expect(hairpins).toHaveLength(4);
      expect(hairpins.filter((h) => h.y1 > -10)).toHaveLength(2);
      expect(hairpins.filter((h) => h.y1 < -10)).toHaveLength(2);

      const spHpTree = layoutScore(analyze(parse('\\time 3/4 c\'2.\\< | \\break << { \\measureRest\\! } \\\\ { s2.\\fff } >> |.')), {
        targetWidth: 22,
      });
      const spHairpins = spHpTree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin');
      expect(spHairpins).toHaveLength(4);

      const spWrapTree = layoutScore(
        analyze(parse('\\time 3/4 << { c2. | \\break \\measureRest |. } \\\\ { s2.\\< | s2.\\fff |. } >>')),
        { maxWidth: 22 }
      );
      const spWrapHairpins = spWrapTree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin');
      expect(spWrapHairpins).toHaveLength(4);

      const dynClearTree = layoutScore(
        analyze(parse('\\time 3/4 << { c2. | \\break \\measureRest |. } \\\\ { s2.\\< | s4\\fff s4\\p s4 |. } >>')),
        { maxWidth: 22 }
      );
      const dynGlyphs = dynClearTree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')
        .sort((a, b) => a.bbox.minX - b.bbox.minX);
      expect(dynGlyphs).toHaveLength(2);
      expect(dynGlyphs[1]!.bbox.minX - dynGlyphs[0]!.bbox.maxX).toBeGreaterThanOrEqual(0.449);

      const justTree = layoutScore(
        analyze(parse('\\time 4/4 << { \\measureRest\\fff |. } \\\\ { s16 s16\\p s8 s4 s2 |. } >>')),
        { targetWidth: 40 }
      );
      const justDyns = justTree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')
        .sort((a, b) => a.bbox.minX - b.bbox.minX);
      expect(justDyns).toHaveLength(2);
      expect(justDyns[1]!.bbox.minX - justDyns[0]!.bbox.maxX).toBeGreaterThanOrEqual(0.449);

      const lblIr = analyze(parse('\\time 3/4 \\measureRest^"Tacet until the next section" |.'));
      const compactTight = layoutScore(lblIr, { mode: 'compact', targetWidth: 12 });
      expect(compactTight.overflowed).toBe(true);
      const compactNat = layoutScore(lblIr, { mode: 'compact' });
      expect(compactNat.overflowed).toBe(false);
      const lblBox = compactNat.items.find((i) => i.kind === 'text' && i.role === 'analysisAbove');
      expect(lblBox).toBeDefined();
      expect(lblBox!.kind === 'text' ? lblBox!.bbox.minX : -1).toBeGreaterThanOrEqual(0);
    });

    it('keeps hairpins, intervening grace-tie cautionaries, and un-sprung single-bar natural widths exact', () => {
      for (const opts of [{}, { targetWidth: 40 }] as const) {
        const t = layoutScore(analyze(parse('\\time 3/4 << { \\measureRest\\< } \\\\ { s4 s4\\! s4 } >> |.')), opts);
        const hps = t.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin');
        expect(hps).toHaveLength(2);
        expect(hps[0]!.x2 - hps[0]!.x1).toBeGreaterThanOrEqual(1.5 - 1e-3);
      }
      const pDynTree = layoutScore(analyze(parse('\\time 3/4 << { \\measureRest\\p\\< } \\\\ { s4 s4\\f s4 } >> |.')), {});
      const pDyns = pDynTree.items
        .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')
        .sort((a, b) => a.bbox.minX - b.bbox.minX);
      expect(pDyns).toHaveLength(2);
      expect(pDyns[1]!.bbox.minX - pDyns[0]!.bbox.maxX).toBeGreaterThanOrEqual(0.449);
      expect(pDynTree.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin')).toHaveLength(2);

      const tieGraceIr = analyze(parse("\\time 4/4 r2 fis'2~ | fis'8~ \\grace { f'16 } fis'8 f'4 r2 |"));
      const bar1Notes = tieGraceIr.measures[1]!.events as readonly NoteOrChordEventIR[];
      expect(bar1Notes[1]!.gracePrefix?.[0]!.notes[0]!.displayedAccidental).toBe(0);
      expect(bar1Notes[1]!.gracePrefix?.[0]!.notes[0]!.cautionary).toBe(true);
      expect(bar1Notes[1]!.notes[0]!.displayedAccidental).toBeNull();

      const c1Tree = layoutScore(analyze(parse('c1')), { targetWidth: 40 });
      expect(c1Tree.overflowed).toBe(false);
      expect(c1Tree.width).toBeLessThan(20);

      for (const [src, maxW] of [
        ['c1', 10],
        ['c4', 10],
        ['c8 d8', 39.8],
      ] as const) {
        const cmpTree = layoutScore(analyze(parse(src)), { mode: 'compact', targetWidth: 40 });
        expect(cmpTree.width).toBeLessThan(maxW);
      }

      const partialMetrics = {
        ...BRAVURA_METRICS,
        glyphs: Object.fromEntries(
          Object.entries(BRAVURA_METRICS.glyphs).filter(
            ([k]) => k !== 'accidentalParensLeft' && k !== 'accidentalParensRight'
          )
        ),
      } as unknown as SmuflMetrics;
      const fallbackTree = layoutScore(analyze(parse("f'?4 r2. |.")), { metrics: partialMetrics });
      const fallbackSvg = emitSvg(fallbackTree, { standalone: false, metrics: partialMetrics });
      expect(fallbackSvg).toContain('\uE26A');
      expect(fallbackSvg).toContain('\uE26B');
      const fallbackHast = emitSvgHast(fallbackTree, { standalone: false, metrics: partialMetrics });
      expect(JSON.stringify(fallbackHast)).toContain('\uE26A');

      const parsedFence = parseFenceParams('notula maxWidth=40 maxWidth=Infinity pxPerSp=14 pxPerSp=1e999');
      expect(parsedFence.maxWidth).toBe(40);
      expect(parsedFence.pxPerSp).toBe(14);

      const badTime = parse('\\time 3/');
      expect(badTime.diagnostics.find((d) => d.code === 'PARSE_INVALID_TIME_DEN')?.message).toContain('1, 2, 4, 8, 16');
      const incBar = analyze(parse('c4 |.'));
      expect(incBar.diagnostics.find((d) => d.code === 'IR_INCOMPLETE_MEASURE')?.message).toContain('"|."');

      const centeredSpacerRest = layoutScore(
        analyze(parse('\\time 4/4 << { \\measureRest\\fff } \\\\ { s4 s4 s2 } >> |.')),
        { targetWidth: 40 }
      );
      const singleRest = layoutScore(analyze(parse('\\time 4/4 \\measureRest\\fff |.')), {
        targetWidth: 40,
      });
      const restG = centeredSpacerRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'restWhole'
      )!;
      const fffG = centeredSpacerRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
      )!;
      const singleFff = singleRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
      )!;
      const restMid = (restG.bbox.minX + restG.bbox.maxX) / 2;
      expect(fffG.bbox.minX).toBeLessThan(restMid);
      expect(fffG.bbox.maxX).toBeGreaterThan(restMid);
      expect(fffG.bbox.minX).toBeCloseTo(singleFff.bbox.minX, 3);
      expect(fffG.bbox.maxX).toBeCloseTo(singleFff.bbox.maxX, 3);

      const aboveSpacerRest = layoutScore(
        analyze(parse('<< { \\measureRest\\fff } \\\\ { s4 s4^\\p s2 } >> |.')),
        { targetWidth: 40 }
      );
      const aboveRestFff = aboveSpacerRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicFFF'
      )!;
      expect(aboveRestFff.bbox.minX).toBeCloseTo(singleFff.bbox.minX, 3);
      expect(aboveRestFff.bbox.maxX).toBeCloseTo(singleFff.bbox.maxX, 3);

      const compactCrossHp = layoutScore(
        analyze(parse('\\time 3/4 << { \\measureRest | \\measureRest |. } \\\\ { s2.\\< | s4\\fff s4\\p s4 |. } >>')),
        { mode: 'compact' }
      );
      const compactHps = compactCrossHp.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
      );
      expect(compactHps).toHaveLength(2);
      expect(compactHps[0]!.x2 - compactHps[0]!.x1).toBeGreaterThanOrEqual(1.5 - 1e-3);

      const crossSideHpRest = layoutScore(
        analyze(parse('<< { \\measureRest\\fff } \\\\ { s4^\\< s4\\! s2 } >> |.')),
        { targetWidth: 40 }
      );
      const crossFff = crossSideHpRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'dynamicFFF'
      )!;
      expect(crossFff.bbox.minX).toBeCloseTo(singleFff.bbox.minX, 3);
      expect(crossFff.bbox.maxX).toBeCloseTo(singleFff.bbox.maxX, 3);
      const crossHps = crossSideHpRest.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
      );
      expect(crossHps).toHaveLength(2);
      expect(crossHps[0]!.x2 - crossHps[0]!.x1).toBeGreaterThanOrEqual(1.5 - 1e-3);

      const incomingStopRest = layoutScore(
        analyze(parse('<< { c1\\< | \\measureRest\\! |. } \\\\ { s1 | s4 s4\\p s2 |. } >>')),
        {}
      );
      const pDynStop = incomingStopRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
      )!;
      const incStopHps = incomingStopRest.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
      );
      expect(incStopHps).toHaveLength(2);
      expect(incStopHps[0]!.x2 - incStopHps[0]!.x1).toBeGreaterThanOrEqual(1.5 - 1e-3);
      expect(incStopHps[0]!.x2).toBeLessThanOrEqual(pDynStop.bbox.minX + 1e-3);

      const splitSideRest = layoutScore(
        analyze(parse('<< { c1\\< | \\measureRest\\!^\\> |. } \\\\ { s1 | s4 s4^\\p s2 |. } >>')),
        {}
      );
      const splitSideP = splitSideRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic'
      )!;
      const splitSideWholeRest = splitSideRest.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'restWhole'
      )!;
      const splitBelowHps = splitSideRest.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin' && i.y1 < 0
      );
      const splitAboveHps = splitSideRest.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin' && i.y1 > 0
      );
      expect(splitBelowHps).toHaveLength(2);
      expect(splitAboveHps).toHaveLength(2);
      expect(splitBelowHps[0]!.x2).toBeCloseTo(
        (splitSideWholeRest.bbox.minX + splitSideWholeRest.bbox.maxX) / 2,
        3
      );
      expect(splitAboveHps[0]!.x1).toBeLessThan(splitSideWholeRest.bbox.minX);
      expect(splitAboveHps[0]!.x2 - splitAboveHps[0]!.x1).toBeGreaterThanOrEqual(1.5 - 1e-3);
      expect(splitAboveHps[0]!.x2).toBeLessThanOrEqual(splitSideP.bbox.minX + 1e-3);

      const sharedRestHp = layoutScore(
        analyze(parse('c1\\< | \\measureRest\\!\\< | c1\\! |.')),
        {}
      );
      const sharedWholeRest = sharedRestHp.items.find(
        (i): i is GlyphBox => i.kind === 'glyph' && i.glyphName === 'restWhole'
      )!;
      const sharedHps = sharedRestHp.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'hairpin'
      );
      expect(sharedHps).toHaveLength(4);
      const firstSharedHp = sharedHps.reduce((a, b) => (a.x1 < b.x1 ? a : b));
      const secondSharedHp = sharedHps.reduce((a, b) => (a.x1 > b.x1 ? a : b));
      expect((firstSharedHp.x2 + secondSharedHp.x1) / 2).toBeCloseTo(
        (sharedWholeRest.bbox.minX + sharedWholeRest.bbox.maxX) / 2,
        3
      );
    });
  });
});
