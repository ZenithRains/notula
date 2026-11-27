import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_METRICS,
  emitSvg,
  emitSvgHast,
  layoutScore,
  parse,
  renderToString,
} from '../src/index.js';
import { BREATH_CONSTANTS } from '../src/layout/stems-chords.js';
import type { GlyphBox, LineShape, PolygonShape } from '../src/layout/types.js';
import type { HastElementNode } from '../src/svg/emitter.js';

function findElements(node: HastElementNode, pred: (el: HastElementNode) => boolean): HastElementNode[] {
  const out: HastElementNode[] = [];
  if (pred(node)) out.push(node);
  for (const child of node.children) {
    if (child.type === 'element') {
      out.push(...findElements(child, pred));
    }
  }
  return out;
}

describe('Breath Marks and Caesurae (PHR-01, PHR-02)', () => {
  it('places \\breathe and \\caesura right of notes, chords, dots, flags, rests, and \\measureRest while clearing barlines and following columns', () => {
    const dsl = `
      \\clef treble \\time 4/4
      c'4.\\breathe d'8\\caesura e'4\\breathe r4\\breathe |
      <f' a' c''>2\\caesura r2\\caesura |
      \\measureRest\\breathe |
      \\measureRest\\caesura |.
    `;
    const ast = parse(dsl);
    const ir = analyze(ast);
    expect(ast.diagnostics).toHaveLength(0);
    expect(ir.diagnostics).toHaveLength(0);

    const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });
    const breaths = tree.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'breathMark')
      .sort((a, b) => a.x - b.x);
    expect(breaths).toHaveLength(8);
    expect(breaths.map((b) => b.glyphName)).toEqual([
      'breathMarkComma',
      'caesura',
      'breathMarkComma',
      'breathMarkComma',
      'caesura',
      'caesura',
      'breathMarkComma',
      'caesura',
    ]);

    // Default Y coordinates match BREATH_CONSTANTS (commaY = 2.1, caesuraY = 0.9)
    for (const b of breaths) {
      const expectedY =
        b.glyphName === 'caesura' ? BREATH_CONSTANTS.caesuraY : BREATH_CONSTANTS.commaY;
      expect(b.y).toBeCloseTo(expectedY, 3);
      expect(b.sourceId).toBeUndefined();
      expect(b.sourceIds).toBeUndefined();
    }

    // First note c'4.\breathe clears augmentation dot
    const dots = tree.items
      .filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dot')
      .sort((a, b) => a.x - b.x);
    expect(breaths[0]!.bbox.minX).toBeGreaterThanOrEqual(dots[0]!.bbox.maxX + BREATH_CONSTANTS.commaGap - 1e-3);

    // Every breath mark must strictly clear the following column's ink and every barline
    const barlines = tree.items
      .filter((i): i is LineShape => i.kind === 'line' && i.role === 'barline')
      .map((b) => ({ minX: Math.min(b.x1, b.x2) - b.thickness / 2, maxX: Math.max(b.x1, b.x2) + b.thickness / 2 }));

    for (const b of breaths) {
      for (const bar of barlines) {
        const overlapsX = b.bbox.minX < bar.maxX + 0.1 && b.bbox.maxX > bar.minX - 0.1;
        expect(overlapsX).toBe(false);
      }
    }

    // Also verify flag clearance on un-beamed flagged note (e.g. a'8\breathe before rest)
    const flagTree = layoutScore(analyze(parse("\\clef treble a'8\\breathe r8 r2. |.")), {
      metrics: BRAVURA_METRICS,
    });
    const flag = flagTree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'flag')!;
    const flagBreath = flagTree.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'breathMark'
    )!;
    const restAfter = flagTree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'rest')!;
    expect(flagBreath.bbox.minX).toBeGreaterThanOrEqual(flag.bbox.maxX + BREATH_CONSTANTS.commaGap - 1e-3);
    expect(flagBreath.bbox.maxX).toBeLessThan(restAfter.bbox.minX - 0.5);
  });

  it('emits PHR-01 diagnostics for invalid placements, orphan postfix, conflicting marks, and grace notes', () => {
    const spacerBreath = parse("\\clef treble s4\\breathe c'4 c'2 |.");
    expect(spacerBreath.diagnostics.some((d) => d.code === 'PARSE_INVALID_BREATH_PLACEMENT')).toBe(true);

    for (const bad of ["c'4^\\breathe", "c'4_\\breathe", "c'4-\\caesura"]) {
      const p = parse(bad);
      expect(p.diagnostics.some((d) => d.code === 'PARSE_INVALID_BREATH_PLACEMENT')).toBe(true);
    }

    const orphan1 = parse("\\breathe c'4");
    const orphan2 = parse("\\caesura c'4");
    expect(orphan1.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);
    expect(orphan2.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

    const conflictIr = analyze(parse("\\clef treble c'4\\breathe\\caesura d'4 |."));
    expect(conflictIr.diagnostics.some((d) => d.code === 'IR_CONFLICTING_BREATH_MARK')).toBe(true);

    const graceIr = analyze(parse("\\clef treble \\grace { d'8\\breathe } c'4 |."));
    expect(graceIr.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);
  });

  it('deduplicates v1/v2 polyphony breath marks (preferring caesura) and clears the wider voice', () => {
    const sameBreathIr = analyze(
      parse("\\clef treble << { c''4\\breathe d''4 } \\\\ { e'4\\breathe f'4 } >> |.")
    );
    const sameTree = layoutScore(sameBreathIr, { metrics: BRAVURA_METRICS });
    const sameBreaths = sameTree.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'breathMark'
    );
    expect(sameBreaths).toHaveLength(1);
    expect(sameBreaths[0]!.glyphName).toBe('breathMarkComma');

    const mixedIr = analyze(
      parse("\\clef treble << { c''4\\breathe d''4 } \\\\ { e'8.\\caesura f'16 } >> |.")
    );
    const mixedTree = layoutScore(mixedIr, { metrics: BRAVURA_METRICS });
    const mixedBreaths = mixedTree.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'breathMark'
    );
    expect(mixedBreaths).toHaveLength(1);
    expect(mixedBreaths[0]!.glyphName).toBe('caesura');

    // Surviving caesura must clear v2's augmentation dot (which sits further right than v1's quarter note)
    const v2Dot = mixedTree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dot')!;
    expect(mixedBreaths[0]!.bbox.minX).toBeGreaterThanOrEqual(
      v2Dot.bbox.maxX + BREATH_CONSTANTS.caesuraGap - 1e-3
    );
  });

  it('lifts interior beamed \\breathe upward to clear colliding beam polygons', () => {
    const ir = analyze(parse("\\clef treble g'8\\breathe a'8 b'8 c''8 |."));
    const tree = layoutScore(ir, { metrics: BRAVURA_METRICS });
    const beams = tree.items.filter((i): i is PolygonShape => i.kind === 'polygon' && i.role === 'beam');
    const breath = tree.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'breathMark')!;
    expect(beams.length).toBeGreaterThanOrEqual(1);
    expect(breath).toBeDefined();

    // Up-stem beam on g'-c'' sits above y=2.1, so breath must be lifted >= localBeamTopY + beamClearGap
    let maxOverlappingBeamTopY = -Infinity;
    for (const poly of beams) {
      const xs = poly.points.map((p) => p.x);
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      if (maxX >= breath.bbox.minX - 0.1 && minX <= breath.bbox.maxX + 0.1) {
        const xA = poly.points[0]!.x;
        const xB = poly.points[1]!.x;
        const topA = Math.max(poly.points[0]!.y, poly.points[3]!.y);
        const topB = Math.max(poly.points[1]!.y, poly.points[2]!.y);
        const ovMin = Math.max(Math.min(xA, xB), breath.bbox.minX - 0.1);
        const ovMax = Math.min(Math.max(xA, xB), breath.bbox.maxX + 0.1);
        const yAt = (qx: number) => topA + ((topB - topA) * (qx - xA)) / (xB - xA);
        maxOverlappingBeamTopY = Math.max(maxOverlappingBeamTopY, yAt(ovMin), yAt(ovMax));
      }
    }
    expect(maxOverlappingBeamTopY).toBeGreaterThan(2.0);
    expect(breath.y).toBeGreaterThan(BREATH_CONSTANTS.commaY);
    expect(breath.bbox.minY).toBeCloseTo(
      maxOverlappingBeamTopY + BREATH_CONSTANTS.beamClearGap,
      3
    );
  });

  it('emits .notula-breath-mark in both Font and Standalone <path> modes with zero data-event-id', () => {
    const dsl = "\\clef treble c'4\\breathe d'4\\caesura e'2 |.";
    const tree = layoutScore(analyze(parse(dsl)), { metrics: BRAVURA_METRICS });

    const fontSvg = emitSvg(tree, { standalone: false });
    const standaloneSvg = emitSvg(tree, { standalone: true });
    expect(fontSvg).toContain('class="notula-glyph notula-breath-mark"');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-breath-mark"');
    expect(renderToString(dsl, { standalone: true })).toBe(standaloneSvg);

    for (const standalone of [false, true]) {
      const hast = emitSvgHast(tree, { standalone });
      const breathEls = findElements(
        hast,
        (el) =>
          Array.isArray(el.properties.className) &&
          el.properties.className.includes('notula-breath-mark')
      );
      expect(breathEls).toHaveLength(2);
      for (const el of breathEls) {
        expect(el.properties.dataEventId).toBeUndefined();
      }
    }
  });
});
