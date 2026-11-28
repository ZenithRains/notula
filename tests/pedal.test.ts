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
  type PedalMarkIR,
  type TextBox,
} from '../src/index.js';
import { rational } from '../src/core/rational.js';
import { getItemBBox } from '../src/layout/annotations.js';
import { layoutSystemPedals, PEDAL_CONSTANTS } from '../src/layout/articulations.js';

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

describe('Sustain Pedal: PEDAL-01 (DSL / AST / IR)', () => {
  it('parses and resolves \\sustainOn / \\sustainOff on notes, chords, rests, and spacers, including syncopated, implicit re-pedal, and open endings', () => {
    const res = analyze(
      parse(
        "\\clef bass \\time 4/4 c4\\sustainOn <e g>4\\sustainOff\\sustainOn r4\\sustainOn s4\\sustainOff | d4\\sustainOn e2. |."
      )
    );
    expect(res.diagnostics).toHaveLength(0);
    const pedals = res.staves[0]!.pedals ?? [];
    expect(pedals.map((p) => ({ kind: p.kind, measureIndex: p.measureIndex, beat: `${p.beatStart.num}/${p.beatStart.den}` }))).toEqual([
      { kind: 'on', measureIndex: 0, beat: '0/1' },
      { kind: 'off', measureIndex: 0, beat: '1/4' },
      { kind: 'on', measureIndex: 0, beat: '1/4' },
      { kind: 'on', measureIndex: 0, beat: '1/2' },
      { kind: 'off', measureIndex: 0, beat: '3/4' },
      { kind: 'on', measureIndex: 1, beat: '0/1' },
    ]);
  });

  it('supports \\sustainOn / \\sustainOff on \\measureRest', () => {
    const res = analyze(parse('\\clef bass \\time 4/4 \\measureRest\\sustainOn | \\measureRest\\sustainOff |.'));
    expect(res.diagnostics).toHaveLength(0);
    const pedals = res.staves[0]!.pedals ?? [];
    expect(pedals).toHaveLength(2);
    expect(pedals[0]!.kind).toBe('on');
    expect(pedals[0]!.measureIndex).toBe(0);
    expect(pedals[1]!.kind).toBe('off');
    expect(pedals[1]!.measureIndex).toBe(1);
  });

  it('emits IR_PEDAL_UNMATCHED_OFF, IR_PEDAL_ZERO_DURATION, and IR_PEDAL_DUPLICATE warnings', () => {
    const unmatched = analyze(parse("\\clef bass \\time 4/4 c4\\sustainOff d4 e2 |."));
    expect(unmatched.diagnostics.some((d) => d.code === 'IR_PEDAL_UNMATCHED_OFF')).toBe(true);
    expect(unmatched.staves[0]!.pedals ?? []).toHaveLength(0);

    const zeroDur = analyze(parse("\\clef bass \\time 4/4 c4\\sustainOn\\sustainOff d4 e2 |."));
    expect(zeroDur.diagnostics.some((d) => d.code === 'IR_PEDAL_ZERO_DURATION')).toBe(true);
    expect(zeroDur.staves[0]!.pedals ?? []).toHaveLength(0);

    const dup = analyze(parse("\\clef bass \\time 4/4 c4\\sustainOn\\sustainOn d4\\sustainOff\\sustainOff e2 |."));
    expect(dup.diagnostics.filter((d) => d.code === 'IR_PEDAL_DUPLICATE')).toHaveLength(2);
    const pedals = dup.staves[0]!.pedals ?? [];
    expect(pedals.map((p) => p.kind)).toEqual(['on', 'off']);
  });

  it('emits PARSE_INVALID_PEDAL_PLACEMENT, PARSE_ORPHAN_POSTFIX, and IR_UNSUPPORTED_GRACE_MARK', () => {
    const placed = parse("\\clef bass \\time 4/4 c4^\\sustainOn d4_\\sustainOff e2 |.");
    expect(placed.diagnostics.filter((d) => d.code === 'PARSE_INVALID_PEDAL_PLACEMENT')).toHaveLength(2);
    const placedIr = analyze(placed);
    expect(placedIr.staves[0]!.pedals?.map((p) => p.kind)).toEqual(['on', 'off']);

    const orphan = parse("\\sustainOn c'4");
    expect(orphan.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

    const orphanOff = parse("\\sustainOff c'4");
    expect(orphanOff.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

    const graceRes = analyze(parse("\\clef treble \\time 4/4 \\grace { c'8\\sustainOn } d'4 r2. |."));
    expect(graceRes.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);
    expect(graceRes.staves[0]!.pedals ?? []).toHaveLength(0);
  });

  it('orders shared-beat polyphony pedals by voice index (v1 off + v2 on -> syncopated; v1 on + v2 off -> zero-duration)', () => {
    const syncopatedPoly = analyze(
      parse("\\clef bass \\time 4/4 c4\\sustainOn r2. | << { e4\\sustainOff r2. } \\\\ { c4\\sustainOn r2. } >> |.")
    );
    expect(syncopatedPoly.diagnostics).toHaveLength(0);
    expect(syncopatedPoly.staves[0]!.pedals?.map((p) => p.kind)).toEqual(['on', 'off', 'on']);

    const zeroDurPoly = analyze(
      parse("\\clef bass \\time 4/4 << { e4\\sustainOn r2. } \\\\ { c4\\sustainOff r2. } >> |.")
    );
    expect(zeroDurPoly.diagnostics.some((d) => d.code === 'IR_PEDAL_ZERO_DURATION')).toBe(true);
    expect(zeroDurPoly.staves[0]!.pedals ?? []).toHaveLength(0);
  });
});

describe('Sustain Pedal Layout & SVG Parity: PEDAL-02', () => {
  it('emits exact keyboardPedalPed / keyboardPedalUp glyphs with role pedal, scale 0.80, no sourceId, and unified baselineY within 0.001 sp', () => {
    const res = compile(
      "\\clef bass \\time 4/4 c4\\sustainOn d4 e4\\sustainOff\\sustainOn f4\\sustainOff | c,4\\sustainOn d4 e4 f4\\sustainOff |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);

    const pedalGlyphs = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal'
    );
    expect(pedalGlyphs.map((g) => g.glyphName)).toEqual([
      'keyboardPedalPed',
      'keyboardPedalUp',
      'keyboardPedalPed',
      'keyboardPedalUp',
      'keyboardPedalPed',
      'keyboardPedalUp',
    ]);

    const gmPed = BRAVURA_METRICS.glyphs.keyboardPedalPed;
    const expectedMinBaselineY = PEDAL_CONSTANTS.floorMaxY - gmPed.bBoxNE[1] * PEDAL_CONSTANTS.glyphScale;
    const y0 = pedalGlyphs[0]!.y;
    for (const g of pedalGlyphs) {
      expect(g.scale).toBeCloseTo(PEDAL_CONSTANTS.glyphScale, 6);
      expect(g.sourceId).toBeUndefined();
      expect(g.sourceIds).toBeUndefined();
      expect(g.y).toBeCloseTo(y0, 3);
      expect(g.bbox.maxY).toBeLessThanOrEqual(PEDAL_CONSTANTS.floorMaxY + 1e-4);
    }
    expect(y0).toBeLessThanOrEqual(expectedMinBaselineY + 1e-4);
  });

  it('maintains >= 0.65 sp vertical clearance below dynamics, hairpins, Roman numerals, and 8vb', () => {
    const dynRes = compile("\\clef bass \\time 4/4 c4\\p\\sustainOn d4 e4 f4\\sustainOff |.", {});
    expect(dynRes.diagnostics).toHaveLength(0);
    const dyn = dynRes.layout.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'dynamic')!;
    const dynPeds = dynRes.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(dynPeds).toHaveLength(2);
    expect(dynPeds[0]!.y).toBeCloseTo(dynPeds[1]!.y, 3);
    expect(dyn.bbox.minY - dynPeds[0]!.bbox.maxY).toBeGreaterThanOrEqual(PEDAL_CONSTANTS.verticalGap - 1e-4);

    const hpRes = compile("\\clef bass \\time 4/4 c4\\< d4\\sustainOn e4 f4\\!\\sustainOff |.", {});
    expect(hpRes.diagnostics).toHaveLength(0);
    const hpLines = hpRes.layout.items.filter((i): i is LineShape => i.kind === 'line' && i.role === 'hairpin');
    const hpMinY = Math.min(...hpLines.map((l) => getItemBBox(l).minY));
    const hpPeds = hpRes.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(hpMinY - hpPeds[0]!.bbox.maxY).toBeGreaterThanOrEqual(PEDAL_CONSTANTS.verticalGap - 1e-4);

    const rnRes = compile('\\clef bass \\time 4/4 c4_"V^6_5"\\sustainOn d4 e4 f4\\sustainOff |.', {});
    expect(rnRes.diagnostics).toHaveLength(0);
    const rnItems = rnRes.layout.items.filter(
      (i) => (i.kind === 'text' && (i.role === 'romanRoot' || i.role === 'analysisBelow')) || (i.kind === 'glyph' && i.role === 'figbass')
    );
    const rnMinY = Math.min(...rnItems.map((it) => getItemBBox(it).minY));
    const rnPeds = rnRes.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(rnMinY - rnPeds[0]!.bbox.maxY).toBeGreaterThanOrEqual(PEDAL_CONSTANTS.verticalGap - 1e-4);

    const ottRes = compile("\\clef bass \\time 4/4 \\ottava -1 c,4\\sustainOn d,4 e,4 f,4\\sustainOff \\ottava 0 |.", {});
    expect(ottRes.diagnostics).toHaveLength(0);
    const ottItems = ottRes.layout.items.filter(
      (i) => (i.kind === 'glyph' && i.role === 'ottava') || (i.kind === 'line' && i.role === 'ottavaBracket')
    );
    const ottMinY = Math.min(...ottItems.map((it) => getItemBBox(it).minY));
    const ottPeds = ottRes.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(ottMinY - ottPeds[0]!.bbox.maxY).toBeGreaterThanOrEqual(PEDAL_CONSTANTS.verticalGap - 1e-4);

    for (const [label, r] of [
      ['dyn', dynRes],
      ['hp', hpRes],
      ['rn', rnRes],
      ['ott', ottRes],
    ] as const) {
      const peds = r.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
      const others = r.layout.items.filter(
        (i) => !(i.kind === 'glyph' && i.role === 'pedal') && !(i.kind === 'line' && i.role === 'staffLine')
      );
      for (const p of peds) {
        for (const o of others) {
          expect(bboxesOverlap(p.bbox, getItemBBox(o)), `${label} overlap`).toBe(false);
        }
      }
    }
  });

  it('enforces >= 0.30 sp gap for syncopated * + Ped. and >= 0.35 sp horizontal monotonicity across adjacent pedal glyphs', () => {
    const sync = compile("\\clef bass \\time 4/4 c4\\sustainOn d2\\sustainOff\\sustainOn e4\\sustainOff |.", {});
    expect(sync.diagnostics).toHaveLength(0);
    const syncPeds = sync.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(syncPeds.map((g) => g.glyphName)).toEqual([
      'keyboardPedalPed',
      'keyboardPedalUp',
      'keyboardPedalPed',
      'keyboardPedalUp',
    ]);
    // Syncopated pair: index 1 (Up) immediately left of index 2 (Ped)
    const sameOnsetGap = syncPeds[2]!.bbox.minX - syncPeds[1]!.bbox.maxX;
    expect(sameOnsetGap).toBeCloseTo(PEDAL_CONSTANTS.sameOnsetGap, 3);
    expect(sameOnsetGap).toBeGreaterThanOrEqual(PEDAL_CONSTANTS.sameOnsetGap - 1e-4);

    // Rapid 32nd-note pedal changes: adjacent groups must maintain >= 0.35 sp gap
    const rapid = compile(
      "\\clef bass \\time 4/4 c32\\sustainOn d32\\sustainOff e32\\sustainOn f32\\sustainOff g32\\sustainOn a32\\sustainOff b16 r2. |.",
      {}
    );
    expect(rapid.diagnostics).toHaveLength(0);
    const rapidPeds = rapid.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(rapidPeds).toHaveLength(6);
    for (let i = 1; i < rapidPeds.length; i++) {
      expect(rapidPeds[i]!.bbox.minX - rapidPeds[i - 1]!.bbox.maxX).toBeGreaterThanOrEqual(
        PEDAL_CONSTANTS.minHorizontalGap - 1e-4
      );
    }
  });

  it('clamps left edge so pedal glyphs never extend left of staffStartX (including syncopated pair at staffStartX)', () => {
    // Direct unit check on layoutSystemPedals with anchorX very close to staffStartX = 1.5
    const pedals: PedalMarkIR[] = [
      { id: 'ped-1', kind: 'off', measureIndex: 0, eventId: 'ev-1', beatStart: rational(0, 1) },
      { id: 'ped-2', kind: 'on', measureIndex: 0, eventId: 'ev-1', beatStart: rational(0, 1) },
    ];
    const anchorMap = new Map<string, number>([['ev-1', 1.6]]);
    const staffStartX = 1.5;
    const placed = layoutSystemPedals(
      pedals,
      { startM: 0, endM: 0 },
      anchorMap,
      [],
      staffStartX,
      BRAVURA_METRICS
    );
    expect(placed).toHaveLength(2);
    expect(placed[0]!.bbox.minX).toBeCloseTo(staffStartX, 4);
    expect(placed[0]!.bbox.minX).toBeGreaterThanOrEqual(staffStartX - 1e-6);
    expect(placed[1]!.bbox.minX - placed[0]!.bbox.maxX).toBeCloseTo(PEDAL_CONSTANTS.sameOnsetGap, 4);

    // Also verify solo Ped. at x=0 with staffStartX=0
    const soloPlaced = layoutSystemPedals(
      [{ id: 'ped-3', kind: 'on', measureIndex: 0, eventId: 'ev-2', beatStart: rational(0, 1) }],
      { startM: 0, endM: 0 },
      new Map([['ev-2', 0.2]]),
      [],
      0,
      BRAVURA_METRICS
    );
    expect(soloPlaced).toHaveLength(1);
    expect(soloPlaced[0]!.bbox.minX).toBeCloseTo(0, 4);
  });

  it('expands Grand Staff GRAND-02 inter-staff spacing and LayoutTree/systemBounds vertical & width bounds', () => {
    const baseDsl = `
      \\grandStaff {
        \\staff { \\clef treble \\time 4/4 c4\\p d4 e4 f4 |. }
        \\staff { \\clef bass \\time 4/4 c4 d4 e4 f4 |. }
      }
    `;
    const upperPedDsl = `
      \\grandStaff {
        \\staff { \\clef treble \\time 4/4 c4\\p\\sustainOn d4 e4 f4\\sustainOff |. }
        \\staff { \\clef bass \\time 4/4 c4 d4 e4 f4 |. }
      }
    `;
    const lowerPedDsl = `
      \\grandStaff {
        \\staff { \\clef treble \\time 4/4 c4\\p d4 e4 f4 |. }
        \\staff { \\clef bass \\time 4/4 c4\\p\\sustainOn d4 e4 f4\\sustainOff |. }
      }
    `;

    const base = compile(baseDsl, {});
    const upper = compile(upperPedDsl, {});
    const lower = compile(lowerPedDsl, {});

    const baseCenterDist = base.layout.systems![0]!.staffCenterYs[0]! - base.layout.systems![0]!.staffCenterYs[1]!;
    const upperCenterDist = upper.layout.systems![0]!.staffCenterYs[0]! - upper.layout.systems![0]!.staffCenterYs[1]!;
    expect(upperCenterDist).toBeGreaterThan(baseCenterDist);

    const upperPeds = upper.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(upperPeds).toHaveLength(2);
    // Staff 1 top line (+ ledger / staffLine half) must clear upper staff pedal by >= interStaffInkClearance (1.4 sp)
    const staff1CenterY = upper.layout.systems![0]!.staffCenterYs[1]!;
    const staff1TopLine = staff1CenterY + 2.0 + BRAVURA_METRICS.engravingDefaults.staffLineThickness / 2;
    expect(upperPeds[0]!.bbox.minY - staff1TopLine).toBeGreaterThanOrEqual(1.4 - 1e-4);

    // Lower staff pedal expands overall LayoutTree.minY and systemBounds[0].minY
    const lowerPeds = lower.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(lowerPeds).toHaveLength(2);
    expect(lower.layout.minY).toBeLessThan(base.layout.minY);
    expect(lower.layout.systems![0]!.minY).toBeCloseTo(lowerPeds[0]!.bbox.minY, 4);
    expect(lower.layout.minY).toBeCloseTo(lowerPeds[0]!.bbox.minY, 4);
  });

  it('includes pedal width in systemBounds[].width and overflowed, and keeps independent per-system baselines across line breaks', () => {
    const multiSys = compile(
      "\\clef bass \\time 4/4 c4\\sustainOn d4 e4 f4 | g4 a4 b4\\sustainOff c'4 | c,4\\p\\sustainOn d,4 e,4 f,4\\sustainOff |.",
      { maxWidth: 26 }
    );
    expect(multiSys.diagnostics).toHaveLength(0);
    expect(multiSys.layout.systems!.length).toBeGreaterThan(1);

    const peds = multiSys.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal');
    expect(peds.length).toBeGreaterThanOrEqual(4);

    // Every pedal glyph falls inside one of the systems' vertical & horizontal bounds
    for (const pg of peds) {
      expect(pg.bbox.maxX).toBeLessThanOrEqual(multiSys.layout.width + 1e-4);
      const owningSys = multiSys.layout.systems!.find(
        (sb) => pg.bbox.minY >= sb.minY - 1e-4 && pg.bbox.maxY <= sb.maxY + 1e-4
      );
      expect(owningSys).toBeDefined();
      expect(pg.bbox.maxX).toBeLessThanOrEqual(owningSys!.width + 1e-4);
    }

    // Tight targetWidth should detect overflow when a pedal glyph extends past targetWidth
    const narrow = compile("\\clef bass \\time 4/4 c4 d4 e4 f4\\sustainOn |.", { targetWidth: 16.5 });
    const narrowPed = narrow.layout.items.find((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'pedal')!;
    expect(narrow.layout.systems![0]!.width).toBeGreaterThanOrEqual(narrowPed.bbox.maxX - 1e-6);
    if (narrowPed.bbox.maxX > 16.5 + 1e-6) {
      expect(narrow.layout.overflowed).toBe(true);
    }
  });

  it('renders .notula-pedal in Font and Standalone SVG / HAST without data-event-id or <text class="notula-glyph">', () => {
    const dsl = "\\clef bass \\time 4/4 c4\\sustainOn d4 e4\\sustainOff\\sustainOn f4\\sustainOff |.";
    const compiled = compile(dsl, {});

    const fontSvg = emitSvg(compiled.layout, { standalone: false });
    expect(fontSvg).toContain('class="notula-glyph notula-pedal"');
    expect(fontSvg).toContain('data-glyph="keyboardPedalPed"');
    expect(fontSvg).toContain('data-glyph="keyboardPedalUp"');
    expect(fontSvg).toContain(BRAVURA_METRICS.glyphs.keyboardPedalPed.unicode);
    expect(fontSvg).toContain(BRAVURA_METRICS.glyphs.keyboardPedalUp.unicode);

    const standaloneSvg = renderToString(dsl, { standalone: true });
    expect(standaloneSvg).not.toContain('<text class="notula-glyph');
    expect(standaloneSvg).not.toContain('font-family="Bravura');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-pedal"');
    expect(standaloneSvg).toContain(`d="${BRAVURA_GLYPH_PATHS.paths.keyboardPedalPed}"`);
    expect(standaloneSvg).toContain(`d="${BRAVURA_GLYPH_PATHS.paths.keyboardPedalUp}"`);

    const fontHast = emitSvgHast(compiled.layout, { standalone: false });
    const standaloneHast = emitSvgHast(compiled.layout, { standalone: true });

    for (const [mode, hast, expectedTag] of [
      ['font', fontHast, 'text'],
      ['standalone', standaloneHast, 'path'],
    ] as const) {
      const pedNodes = collectHastNodes(hast).filter((n) => {
        if (n.type !== 'element') return false;
        const cls = n.properties?.className;
        return Array.isArray(cls)
          ? cls.includes('notula-pedal')
          : typeof cls === 'string' && cls.includes('notula-pedal');
      });
      expect(pedNodes, mode).toHaveLength(4);
      for (const pn of pedNodes) {
        if (pn.type === 'element') {
          expect(pn.tagName, mode).toBe(expectedTag);
          expect(pn.properties?.dataEventId, mode).toBeUndefined();
          expect(pn.properties?.['data-event-id'], mode).toBeUndefined();
        }
      }
    }

    // No stray TextBox for pedal markings
    const textBoxes = compiled.layout.items.filter((i): i is TextBox => i.kind === 'text');
    expect(textBoxes).toHaveLength(0);
  });

  it('isolates volta ending 1 and ending 2 pedal states from common repeat start', () => {
    const validBoth = analyze(
      parse(
        "\\clef bass \\time 4/4 |: c4\\sustainOn r2. | \\volta 1 d4\\sustainOff r2. :| \\volta 2 e4 f4\\sustainOff r2 |."
      )
    );
    expect(validBoth.diagnostics).toHaveLength(0);
    expect(
      validBoth.staves[0]!.pedals?.map((p) => ({
        kind: p.kind,
        measureIndex: p.measureIndex,
        beat: `${p.beatStart.num}/${p.beatStart.den}`,
      }))
    ).toEqual([
      { kind: 'on', measureIndex: 0, beat: '0/1' },
      { kind: 'off', measureIndex: 1, beat: '0/1' },
      { kind: 'off', measureIndex: 2, beat: '1/4' },
    ]);

    const leakFromEnd1 = analyze(
      parse(
        "\\clef bass \\time 4/4 |: c1 | \\volta 1 d4\\sustainOn r2. :| \\volta 2 e4 f4\\sustainOff r2 |."
      )
    );
    expect(leakFromEnd1.diagnostics.map((d) => d.code)).toEqual(['IR_PEDAL_UNMATCHED_OFF']);
    expect(leakFromEnd1.staves[0]!.pedals?.map((p) => ({ kind: p.kind, measureIndex: p.measureIndex }))).toEqual([
      { kind: 'on', measureIndex: 1 },
    ]);

    const dupZeroVolta = analyze(
      parse(
        "\\clef bass \\time 4/4 |: c4\\sustainOn\\sustainOn r2. | \\volta 1 d4\\sustainOff r2. :| \\volta 2 e4\\sustainOn\\sustainOff f4\\sustainOff r2 |."
      )
    );
    expect(dupZeroVolta.diagnostics.map((d) => d.code)).toEqual([
      'IR_PEDAL_DUPLICATE',
      'IR_PEDAL_ZERO_DURATION',
    ]);
    expect(dupZeroVolta.staves[0]!.pedals?.map((p) => ({ kind: p.kind, measureIndex: p.measureIndex }))).toEqual([
      { kind: 'on', measureIndex: 0 },
      { kind: 'off', measureIndex: 1 },
      { kind: 'off', measureIndex: 2 },
    ]);
  });
});
