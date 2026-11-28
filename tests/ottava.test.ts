import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_GLYPH_PATHS,
  BRAVURA_METRICS,
  compile,
  emitSvg,
  emitSvgHast,
  parse,
  renderToString,
  type BBox,
  type GlyphBox,
  type HastNode,
  type LineShape,
  type TextBox,
} from '../src/index.js';
import { getItemBBox } from '../src/layout/annotations.js';
import { OTTAVA_CONSTANTS } from '../src/layout/systems.js';
import { CROSS_SYSTEM_CONSTANTS } from '../src/layout/ties-slurs.js';

function bboxesOverlap(a: BBox, b: BBox, tol = 1e-4): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol
  );
}

function collectHastNodes(node: HastNode): HastNode[] {
  const out: HastNode[] = [node];
  for (const child of node.children ?? []) {
    out.push(...collectHastNodes(child));
  }
  return out;
}

describe('Ottava Spans: OTT-01 (DSL / AST / IR)', () => {
  it('parses \\ottava 1, -1, 0, auto-closes at score end, handles +1 -> -1 switch, and omits empty spans', () => {
    const res = analyze(
      parse(
        "\\clef treble \\time 4/4 \\ottava 1 c'''4 d'''4 \\ottava -1 c'4 d'4 | \\ottava 0 e'4 \\ottava 1 r4 \\ottava 0 \\ottava 1 f'''2 |."
      )
    );
    expect(res.diagnostics).toHaveLength(0);
    const ottavas = res.staves[0]!.ottavas ?? [];
    // Empty span over r4 is omitted; +1, -1, and auto-closed final +1 remain
    expect(ottavas).toHaveLength(3);
    expect(ottavas.map((o) => o.shift)).toEqual([1, -1, 1]);
    expect(ottavas[0]!.startMeasure).toBe(0);
    expect(ottavas[0]!.endMeasure).toBe(0);
    expect(ottavas[1]!.startMeasure).toBe(0);
    expect(ottavas[1]!.endMeasure).toBe(0);
    expect(ottavas[2]!.startMeasure).toBe(1);
    expect(ottavas[2]!.endMeasure).toBe(1);
    expect(ottavas[2]!.startEventId).toBe(ottavas[2]!.endEventId);
  });

  it('rejects invalid \\ottava arguments with PARSE_INVALID_OTTAVA and polyphony/grace misuse', () => {
    for (const bad of [
      "\\ottava 2 c'4",
      "\\ottava -2 c'4",
      "\\ottava -0 c'4",
      "\\ottava 1.0 c'4",
      "\\ottava -1.0 c'4",
      "\\ottava c'4",
      "\\ottava",
    ]) {
      const p = parse(bad);
      expect(p.diagnostics.some((d) => d.code === 'PARSE_INVALID_OTTAVA')).toBe(true);
    }

    const polyRes = analyze(
      parse("\\clef treble \\time 4/4 << { \\ottava 1 c''2 } \\\\ { e'2 } >> r2 |.")
    );
    expect(polyRes.diagnostics.some((d) => d.code === 'IR_OTTAVA_IN_POLYPHONY')).toBe(true);

    const graceRes = analyze(
      parse("\\clef treble \\time 4/4 \\grace { \\ottava 1 d''8 } c''4 r2. |.")
    );
    expect(graceRes.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);
  });
});

describe('Ottava Visual Pitch Transposition: OTT-02', () => {
  it('shifts noteheads by -7 staffSteps under 8va and +7 under 8vb, eliminating ledger lines', () => {
    // c'''4 on treble clef: sounding step +8 (2 ledger lines); under \ottava 1 -> step +1 (y = +0.5, 0 ledgers)
    const highRes = compile("\\clef treble \\time 4/4 \\ottava 1 c'''4 \\ottava 0 c'''4 r2 |.", {});
    expect(highRes.diagnostics).toHaveLength(0);
    const highHeads = highRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    expect(highHeads).toHaveLength(2);
    expect(highHeads[0]!.y).toBeCloseTo(0.5, 3);
    expect(highHeads[1]!.y).toBeCloseTo(4.0, 3);
    const highLedgers = highRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine'
    );
    expect(highLedgers.filter((l) => l.sourceId === highHeads[0]!.sourceId)).toHaveLength(0);
    expect(highLedgers.filter((l) => l.sourceId === highHeads[1]!.sourceId)).toHaveLength(2);

    // c,4 on bass clef: sounding step -8 (2 ledger lines); under \ottava -1 -> step -1 (y = -0.5, 0 ledgers)
    const lowRes = compile("\\clef bass \\time 4/4 \\ottava -1 c,4 \\ottava 0 c,4 r2 |.", {});
    expect(lowRes.diagnostics).toHaveLength(0);
    const lowHeads = lowRes.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    expect(lowHeads).toHaveLength(2);
    expect(lowHeads[0]!.y).toBeCloseTo(-0.5, 3);
    expect(lowHeads[1]!.y).toBeCloseTo(-4.0, 3);
    const lowLedgers = lowRes.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine'
    );
    expect(lowLedgers.filter((l) => l.sourceId === lowHeads[0]!.sourceId)).toHaveLength(0);
    expect(lowLedgers.filter((l) => l.sourceId === lowHeads[1]!.sourceId)).toHaveLength(2);
  });

  it('inherits staff ottava into grace notes, polyphony voices, and beamed stem direction', () => {
    const res = compile(
      "\\clef treble \\time 4/4 \\ottava 1 \\grace { d'''8 } c'''4 b'8 c''8 r2 | << { d'''4 r2. } \\\\ { e''4 r2. } >> |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);

    const heads = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    // Grace d''' (step +2 -> y=1.0), host c''' (step +1 -> y=0.5), b' (step -7 -> y=-3.5), c'' (step -6 -> y=-3.0), v1 d''' (step +2 -> y=1.0), v2 e'' (step -4 -> y=-2.0)
    expect(heads.map((h) => h.y)).toEqual([1.0, 0.5, -3.5, -3.0, 1.0, -2.0]);

    // Beamed pair b'8 c''8 under 8va sits below middle line -> stems point UP (max y above noteheads)
    const beamedStems = res.layout.items.filter(
      (i): i is LineShape =>
        i.kind === 'line' &&
        i.role === 'stem' &&
        (i.sourceId === heads[2]!.sourceId || i.sourceId === heads[3]!.sourceId)
    );
    expect(beamedStems).toHaveLength(2);
    for (const st of beamedStems) {
      expect(Math.max(st.y1, st.y2)).toBeGreaterThan(-3.0);
    }
  });
});

describe('Ottava Bracket Geometry & SVG Parity: OTT-03', () => {
  it('places centered 8va glyph without bracket/hook on single-note span, and exact dashed line + hook on multi-note 8va / 8vb spans', () => {
    // Single-note 8va
    const single = compile("\\clef treble \\time 4/4 \\ottava 1 c'''4 \\ottava 0 d''4 r2 |.", {});
    expect(single.diagnostics).toHaveLength(0);
    const singleGlyphs = single.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ottava'
    );
    const singleBrackets = single.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ottavaBracket'
    );
    expect(singleGlyphs).toHaveLength(1);
    expect(singleGlyphs[0]!.glyphName).toBe('ottavaAlta');
    expect(singleGlyphs[0]!.scale).toBeCloseTo(OTTAVA_CONSTANTS.glyphScale, 3);
    expect(singleBrackets).toHaveLength(0);

    const firstHead = single.layout.items.find(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    )!;
    const headCenterX = (firstHead.bbox.minX + firstHead.bbox.maxX) / 2;
    const ottCenterX = (singleGlyphs[0]!.bbox.minX + singleGlyphs[0]!.bbox.maxX) / 2;
    expect(Math.abs(ottCenterX - headCenterX)).toBeLessThanOrEqual(0.001);

    // Multi-note 8va
    const multi8va = compile(
      "\\clef treble \\time 4/4 \\ottava 1 c'''4 d'''4 e'''4 \\ottava 0 d''4 |.",
      {}
    );
    expect(multi8va.diagnostics).toHaveLength(0);
    const g8va = multi8va.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ottava'
    );
    const l8va = multi8va.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ottavaBracket'
    );
    expect(g8va).toHaveLength(1);
    expect(g8va[0]!.glyphName).toBe('ottavaAlta');
    expect(l8va).toHaveLength(2);
    const dash8va = l8va.find((l) => l.dashArray !== undefined)!;
    const hook8va = l8va.find((l) => l.dashArray === undefined)!;
    const thickness = BRAVURA_METRICS.engravingDefaults.octaveLineThickness;
    const mainGm8va = BRAVURA_METRICS.glyphs.ottavaAlta;
    const heads8va = multi8va.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );
    expect(g8va[0]!.bbox.minX).toBeCloseTo(heads8va[0]!.bbox.minX, 3);
    expect(dash8va.x1).toBeCloseTo(g8va[0]!.bbox.maxX + OTTAVA_CONSTANTS.labelToLineGap, 3);
    expect(dash8va.x2).toBeCloseTo(heads8va[2]!.bbox.maxX + OTTAVA_CONSTANTS.endRightPad, 3);
    expect(dash8va.y1).toBeCloseTo(
      g8va[0]!.y + mainGm8va.bBoxNE[1] * 0.78 * OTTAVA_CONSTANTS.glyphScale,
      3
    );
    expect(dash8va.dashArray).toEqual(OTTAVA_CONSTANTS.dashArray);
    expect(dash8va.thickness).toBeCloseTo(thickness, 3);
    expect(hook8va.x1).toBeCloseTo(dash8va.x2 - thickness / 2, 3);
    expect(hook8va.y1).toBeCloseTo(dash8va.y1, 3);
    expect(hook8va.y2).toBeCloseTo(dash8va.y1 - OTTAVA_CONSTANTS.hookLength, 3);

    // Multi-note 8vb
    const multi8vb = compile(
      "\\clef bass \\time 4/4 \\ottava -1 c,4 d,4 e,4 \\ottava 0 c4 |.",
      {}
    );
    expect(multi8vb.diagnostics).toHaveLength(0);
    const g8vb = multi8vb.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ottava'
    );
    const l8vb = multi8vb.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'ottavaBracket'
    );
    expect(g8vb).toHaveLength(1);
    expect(g8vb[0]!.glyphName).toBe('ottavaBassaVb');
    expect(l8vb).toHaveLength(2);
    const dash8vb = l8vb.find((l) => l.dashArray !== undefined)!;
    const hook8vb = l8vb.find((l) => l.dashArray === undefined)!;
    const mainGm8vb = BRAVURA_METRICS.glyphs.ottavaBassaVb;
    expect(dash8vb.y1).toBeCloseTo(
      g8vb[0]!.y + mainGm8vb.bBoxNE[1] * 0.12 * OTTAVA_CONSTANTS.glyphScale,
      3
    );
    expect(hook8vb.y1).toBeCloseTo(dash8vb.y1, 3);
    expect(hook8vb.y2).toBeCloseTo(dash8vb.y1 + OTTAVA_CONSTANTS.hookLength, 3);
  });

  it('splits cross-system ottavas with 3-glyph (8va)/(8vb) continuation and closing-only end hook', () => {
    const res = compile(
      "\\clef treble \\time 4/4 \\ottava 1 c'''2 d'''2 | \\break e'''2 f'''2 | \\break g'''4 a'''4 \\ottava 0 c''2 |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);
    const systems = res.layout.systems ?? [];
    expect(systems).toHaveLength(3);

    const bySys = (sysIdx: number) => {
      const s = systems[sysIdx]!;
      return {
        glyphs: res.layout.items
          .filter(
            (i): i is GlyphBox =>
              i.kind === 'glyph' && i.role === 'ottava' && i.y >= s.minY && i.y <= s.maxY
          )
          .sort((a, b) => a.x - b.x),
        lines: res.layout.items.filter(
          (i): i is LineShape =>
            i.kind === 'line' &&
            i.role === 'ottavaBracket' &&
            i.y1 >= s.minY &&
            i.y1 <= s.maxY
        ),
      };
    };

    const s0 = bySys(0);
    const s1 = bySys(1);
    const s2 = bySys(2);

    // System 0: ottavaAlta + dashed line only (no hook)
    expect(s0.glyphs.map((g) => g.glyphName)).toEqual(['ottavaAlta']);
    expect(s0.lines.filter((l) => l.dashArray !== undefined)).toHaveLength(1);
    expect(s0.lines.filter((l) => l.dashArray === undefined)).toHaveLength(0);

    // System 1 (middle bridge): 3-glyph (8va) + dashed line only (no hook)
    expect(s1.glyphs.map((g) => g.glyphName)).toEqual([
      'octaveParensLeft',
      'ottavaAlta',
      'octaveParensRight',
    ]);
    expect(s1.lines.filter((l) => l.dashArray !== undefined)).toHaveLength(1);
    expect(s1.lines.filter((l) => l.dashArray === undefined)).toHaveLength(0);

    // System 2 (closing): 3-glyph (8va) + dashed line + solid end hook
    expect(s2.glyphs.map((g) => g.glyphName)).toEqual([
      'octaveParensLeft',
      'ottavaAlta',
      'octaveParensRight',
    ]);
    expect(s2.lines.filter((l) => l.dashArray !== undefined)).toHaveLength(1);
    expect(s2.lines.filter((l) => l.dashArray === undefined)).toHaveLength(1);

    // Verify 3-glyph atomic ink spacing (parenGap * scale) and incomingEdgePad clearance after preamble
    const s1PreMaxX = Math.max(
      ...res.layout.items
        .filter(
          (i): i is GlyphBox =>
            i.kind === 'glyph' &&
            i.role === 'clef' &&
            i.y >= systems[1]!.minY &&
            i.y <= systems[1]!.maxY
        )
        .map((g) => g.bbox.maxX)
    );
    expect(s1.glyphs[0]!.bbox.minX).toBeCloseTo(
      s1PreMaxX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad,
      3
    );
    const expectedParenGap = OTTAVA_CONSTANTS.parenGap * OTTAVA_CONSTANTS.glyphScale;
    expect(s1.glyphs[1]!.bbox.minX - s1.glyphs[0]!.bbox.maxX).toBeCloseTo(expectedParenGap, 3);
    expect(s1.glyphs[2]!.bbox.minX - s1.glyphs[1]!.bbox.maxX).toBeCloseTo(expectedParenGap, 3);
  });

  it('supports Grand Staff RH 8va + LH 8vb and clears ornaments, fermatas, dynamics, text, voltas, tempo, and consecutive spans', () => {
    const grand = compile(
      `\\grandStaff {
        \\staff { \\clef treble \\time 4/4 \\ottava 1 c'''4\\trill d'''4\\fermata e'''4^\\f^"High" f'''4 | \\ottava 0 g''2 \\ottava 1 a'''2 | }
        \\staff { \\clef bass \\time 4/4 \\ottava -1 c,4_\\p_"Low" d,4 e,4 f,4 | g,2 \\ottava 0 c2 | }
      }`,
      {}
    );
    expect(grand.diagnostics).toHaveLength(0);
    const ottGlyphs = grand.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'ottava'
    );
    expect(ottGlyphs.filter((g) => g.glyphName === 'ottavaAlta')).toHaveLength(2);
    expect(ottGlyphs.filter((g) => g.glyphName === 'ottavaBassaVb')).toHaveLength(1);

    // Zero overlap between ottava items and ornaments, fermatas, dynamics, text annotations, or consecutive ottava spans
    const ottBoxes = grand.layout.items
      .filter((i) => i.role === 'ottava' || i.role === 'ottavaBracket')
      .map(getItemBBox);
    const checkAgainst = grand.layout.items.filter(
      (i) =>
        (i.kind === 'glyph' &&
          (i.role === 'ornament' || i.role === 'articulation' || i.role === 'dynamic')) ||
        (i.kind === 'text' && (i.role === 'analysisAbove' || i.role === 'analysisBelow'))
    );
    for (const item of checkAgainst) {
      const ib = getItemBBox(item);
      for (const ob of ottBoxes) {
        expect(bboxesOverlap(ib, ob)).toBe(false);
      }
    }

    // Volta + Tempo clearance above 8va
    const voltaTempo = compile(
      '\\clef treble \\time 4/4 \\tempo "Allegro" 4 = 120 |: \\ottava 1 c\'\'\'2 d\'\'\'2 | \\volta 1 e\'\'\'2 f\'\'\'2 \\ottava 0 :| \\volta 2 e\'\'1 |.',
      {}
    );
    expect(voltaTempo.diagnostics).toHaveLength(0);
    const vtOtt = voltaTempo.layout.items
      .filter((i) => i.role === 'ottava' || i.role === 'ottavaBracket')
      .map(getItemBBox);
    const vtUpper = voltaTempo.layout.items.filter(
      (i): i is LineShape | TextBox | GlyphBox =>
        i.role === 'voltaBracket' ||
        i.role === 'voltaLabel' ||
        i.role === 'tempoText' ||
        i.role === 'tempoGlyph'
    );
    expect(vtOtt.length).toBeGreaterThan(0);
    expect(vtUpper.length).toBeGreaterThan(0);
    for (const u of vtUpper) {
      const ub = getItemBBox(u);
      for (const ob of vtOtt) {
        expect(bboxesOverlap(ub, ob)).toBe(false);
      }
    }
  });

  it('emits dashed <line stroke-dasharray>, HAST strokeDashArray, and standalone zero-font <path> parity', () => {
    const dsl =
      "\\clef treble \\time 4/4 \\ottava 1 c'''2 d'''2 | \\break e'''2 f'''2 \\ottava 0 | \\ottava -1 c'2 d'2 |.";
    const res = compile(dsl, {});
    expect(res.diagnostics).toHaveLength(0);

    const fontSvg = emitSvg(res.layout, { pxPerSp: 10, standalone: false });
    expect(fontSvg).toContain('<line class="notula-ottavaBracket"');
    expect(fontSvg).toContain('stroke-dasharray="5.5 4.5"');
    expect(fontSvg).toContain('<rect class="notula-ottavaBracket"');

    const standaloneSvg = renderToString(dsl, { standalone: true, pxPerSp: 10 });
    expect(standaloneSvg).not.toContain('font-family="Bravura');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-ottava" data-glyph="ottavaAlta"');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-ottava" data-glyph="ottavaBassaVb"');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-ottava" data-glyph="octaveParensLeft"');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-ottava" data-glyph="octaveParensRight"');
    expect(standaloneSvg).toContain('stroke-dasharray="5.5 4.5"');
    expect(BRAVURA_GLYPH_PATHS.paths.ottavaAlta.length).toBeGreaterThan(10);

    const hast = emitSvgHast(res.layout, { pxPerSp: 10, standalone: false });
    const hastNodes = collectHastNodes(hast as HastNode);
    const dashedHastLines = hastNodes.filter(
      (n) =>
        n.tagName === 'line' &&
        Array.isArray(n.properties?.className) &&
        n.properties.className.includes('notula-ottavaBracket')
    );
    expect(dashedHastLines).toHaveLength(3);
    for (const node of dashedHastLines) {
      expect(node.properties?.strokeDashArray).toEqual(['5.5', '4.5']);
    }
  });
});
