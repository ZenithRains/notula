import { describe, expect, it } from 'vitest';
import {
  analyze,
  BRAVURA_GLYPH_PATHS,
  BRAVURA_METRICS,
  compile,
  DEFAULT_PALETTE,
  emitSvg,
  emitSvgHast,
  parse,
  renderToString,
  type BBox,
  type GlyphBox,
  type HastNode,
  type LineShape,
  type NoteOrChordEventIR,
} from '../src/index.js';
import { ARPEGGIO_CONSTANTS } from '../src/layout/stems-chords.js';
import { makeGlyphBox, shiftItemX, shiftItemY } from '../src/layout/types.js';

function bboxesOverlap(a: BBox, b: BBox, tol = 1e-4): boolean {
  return (
    a.minX < b.maxX - tol &&
    a.maxX > b.minX + tol &&
    a.minY < b.maxY - tol &&
    a.maxY > b.minY + tol
  );
}

function lineToBBox(line: LineShape): BBox {
  const ht = line.thickness / 2;
  return {
    minX: Math.min(line.x1, line.x2),
    maxX: Math.max(line.x1, line.x2),
    minY: Math.min(line.y1, line.y2) - ht,
    maxY: Math.max(line.y1, line.y2) + ht,
  };
}

function collectHastNodes(node: HastNode): HastNode[] {
  const out: HastNode[] = [node];
  for (const child of node.children ?? []) {
    out.push(...collectHastNodes(child));
  }
  return out;
}

describe('Chord Arpeggios: ARP-01 (DSL / AST / IR)', () => {
  it('parses and resolves \\arpeggio, \\arpeggioUp, and \\arpeggioDown on chords', () => {
    const ir = analyze(
      parse("\\clef treble \\time 4/4 <c' e' g'>4\\arpeggio <d' f' a'>4\\arpeggioUp <e' g' b'>2\\arpeggioDown |.")
    );
    expect(ir.diagnostics).toHaveLength(0);
    const evs = ir.staves[0]!.measures[0]!.voices[0]!.events as NoteOrChordEventIR[];
    expect(evs.map((e) => e.arpeggio)).toEqual(['normal', 'up', 'down']);
  });

  it('emits diagnostics for rest, spacer, orphan, and grace placement', () => {
    const restAst = parse('\\clef treble \\time 4/4 r4\\arpeggio r2. |.');
    expect(restAst.diagnostics.some((d) => d.code === 'PARSE_REST_POSTFIX')).toBe(true);

    const spacerAst = parse('\\clef treble \\time 4/4 s4\\arpeggioUp r2. |.');
    expect(spacerAst.diagnostics.some((d) => d.code === 'PARSE_SPACER_POSTFIX')).toBe(true);

    const orphanAst = parse("\\arpeggioDown c'4");
    expect(orphanAst.diagnostics.some((d) => d.code === 'PARSE_ORPHAN_POSTFIX')).toBe(true);

    const graceIr = analyze(parse("\\clef treble \\time 4/4 \\grace { <c' e'>8\\arpeggio } d'4 r2. |."));
    expect(graceIr.diagnostics.some((d) => d.code === 'IR_UNSUPPORTED_GRACE_MARK')).toBe(true);
  });

  it('emits IR_ARPEGGIO_SINGLE_NOTE on single note and deduped unison chord, IR_CONFLICTING_ARPEGGIO, and PARSE_INVALID_ARPEGGIO_PLACEMENT', () => {
    const singleIr = analyze(parse("\\clef treble \\time 4/4 c'4\\arpeggio r2. |."));
    expect(singleIr.diagnostics.some((d) => d.code === 'IR_ARPEGGIO_SINGLE_NOTE')).toBe(true);
    expect((singleIr.staves[0]!.measures[0]!.voices[0]!.events[0] as NoteOrChordEventIR).arpeggio).toBeUndefined();

    const dedupIr = analyze(parse("\\clef treble \\time 4/4 <c' c'>4\\arpeggioUp r2. |."));
    expect(dedupIr.diagnostics.some((d) => d.code === 'IR_ARPEGGIO_SINGLE_NOTE')).toBe(true);
    expect((dedupIr.staves[0]!.measures[0]!.voices[0]!.events[0] as NoteOrChordEventIR).arpeggio).toBeUndefined();

    const conflictIr = analyze(parse("\\clef treble \\time 4/4 <c' e'>4\\arpeggio\\arpeggioUp r2. |."));
    expect(conflictIr.diagnostics.some((d) => d.code === 'IR_CONFLICTING_ARPEGGIO')).toBe(true);
    expect((conflictIr.staves[0]!.measures[0]!.voices[0]!.events[0] as NoteOrChordEventIR).arpeggio).toBe('normal');

    const placedAst = parse("\\clef treble \\time 4/4 <c' e'>4^\\arpeggio <d' f'>4_\\arpeggioDown r2 |.");
    expect(placedAst.diagnostics.filter((d) => d.code === 'PARSE_INVALID_ARPEGGIO_PLACEMENT')).toHaveLength(2);
    const placedIr = analyze(placedAst);
    const evs = placedIr.staves[0]!.measures[0]!.voices[0]!.events as NoteOrChordEventIR[];
    expect(evs[0]!.arpeggio).toBe('normal');
    expect(evs[1]!.arpeggio).toBe('down');
  });
});

describe('Chord Arpeggios: ARP-02 (Rotated BBox, Layout, Spacing, Polyphony & SVG)', () => {
  it('computes exact rotated Y-up BBox for rotateDeg -90, 90, and undefined, and preserves rotateDeg on shift', () => {
    const x = 4.25;
    const y = -1.5;
    const scale = 1.0;
    const gmArrow = BRAVURA_METRICS.glyphs.wiggleArpeggiatoUpArrow;
    const [swX, swY] = gmArrow.bBoxSW;
    const [neX, neY] = gmArrow.bBoxNE;

    const unrot = makeGlyphBox('wiggleArpeggiatoUpArrow', x, y, 'arpeggio', BRAVURA_METRICS, scale);
    expect(unrot.rotateDeg).toBeUndefined();
    expect(unrot.bbox.minX).toBeCloseTo(x + swX, 3);
    expect(unrot.bbox.maxX).toBeCloseTo(x + neX, 3);
    expect(unrot.bbox.minY).toBeCloseTo(y + swY, 3);
    expect(unrot.bbox.maxY).toBeCloseTo(y + neY, 3);

    const rotMinus90 = makeGlyphBox('wiggleArpeggiatoUpArrow', x, y, 'arpeggio', BRAVURA_METRICS, scale, 'ev1', undefined, undefined, -90);
    expect(rotMinus90.rotateDeg).toBe(-90);
    expect(rotMinus90.bbox.minX).toBeCloseTo(x - neY, 3);
    expect(rotMinus90.bbox.maxX).toBeCloseTo(x - swY, 3);
    expect(rotMinus90.bbox.minY).toBeCloseTo(y + swX, 3);
    expect(rotMinus90.bbox.maxY).toBeCloseTo(y + neX, 3);

    const rotPlus90 = makeGlyphBox('wiggleArpeggiatoUpArrow', x, y, 'arpeggio', BRAVURA_METRICS, scale, 'ev1', undefined, undefined, 90);
    expect(rotPlus90.rotateDeg).toBe(90);
    expect(rotPlus90.bbox.minX).toBeCloseTo(x + swY, 3);
    expect(rotPlus90.bbox.maxX).toBeCloseTo(x + neY, 3);
    expect(rotPlus90.bbox.minY).toBeCloseTo(y - neX, 3);
    expect(rotPlus90.bbox.maxY).toBeCloseTo(y - swX, 3);

    const shifted = shiftItemY(shiftItemX(rotMinus90, 1.5), 0.75);
    expect(shifted.rotateDeg).toBe(-90);
    expect(shifted.x).toBeCloseTo(x + 1.5, 3);
    expect(shifted.y).toBeCloseTo(y + 0.75, 3);
    expect(shifted.bbox.minX).toBeCloseTo(rotMinus90.bbox.minX + 1.5, 3);
    expect(shifted.bbox.maxX).toBeCloseTo(rotMinus90.bbox.maxX + 1.5, 3);
    expect(shifted.bbox.minY).toBeCloseTo(rotMinus90.bbox.minY + 0.75, 3);
    expect(shifted.bbox.maxY).toBeCloseTo(rotMinus90.bbox.maxY + 0.75, 3);
  });

  it('maintains >= 0.35 sp clearance from noteheads, ledger lines, and chord accidentals for normal, up, and down arpeggios', () => {
    const res = compile(
      "\\clef treble \\time 4/4 <cis' eis' gis' b'>2\\arpeggioUp <ces' ees' ges' bes'>2\\arpeggioDown | <c' e' g' c''>1\\arpeggio |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);

    const arps = res.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'arpeggio');
    expect(arps.length).toBeGreaterThanOrEqual(6);

    const bySource = new Map<string, GlyphBox[]>();
    for (const a of arps) {
      expect(a.rotateDeg).toBe(-90);
      const list = bySource.get(a.sourceId!) ?? [];
      list.push(a);
      bySource.set(a.sourceId!, list);
    }
    expect(bySource.size).toBe(3);

    const allObstacles = res.layout.items.filter(
      (i): i is GlyphBox | LineShape =>
        (i.kind === 'glyph' && (i.role === 'notehead' || i.role === 'accidental')) ||
        (i.kind === 'line' && i.role === 'ledgerLine')
    );

    for (const [evId, segs] of bySource.entries()) {
      const originX = segs[0]!.x;
      for (const s of segs) {
        expect(s.x).toBeCloseTo(originX, 6);
      }

      const evHeads = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead' && i.sourceId === evId
      );
      const evAccs = res.layout.items.filter(
        (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'accidental' && i.sourceId === evId
      );
      const evLedgers = res.layout.items.filter(
        (i): i is LineShape => i.kind === 'line' && i.role === 'ledgerLine' && i.sourceId === evId
      );

      const chordObsBoxes: BBox[] = [
        ...evHeads.map((h) => h.bbox),
        ...evAccs.map((a) => a.bbox),
        ...evLedgers.map(lineToBBox),
      ];
      const minObsX = Math.min(...chordObsBoxes.map((b) => b.minX));
      const maxArpX = Math.max(...segs.map((s) => s.bbox.maxX));
      expect(minObsX - maxArpX).toBeCloseTo(ARPEGGIO_CONSTANTS.toObstacleGap, 3);

      // Every segment must clear all noteheads, accidentals, and ledger lines
      for (const s of segs) {
        for (const obs of allObstacles) {
          const obBox = obs.kind === 'line' ? lineToBBox(obs) : obs.bbox;
          expect(bboxesOverlap(s.bbox, obBox)).toBe(false);
        }
      }

      // Vertical centering around midY of heads
      const botY = Math.min(...evHeads.map((h) => h.y));
      const topY = Math.max(...evHeads.map((h) => h.y));
      const midY = (botY + topY) / 2;
      const arpBotY = segs[0]!.y;
      const lastSeg = segs[segs.length - 1]!;
      const lastAdvance =
        lastSeg.glyphName === 'wiggleArpeggiatoUpArrow'
          ? BRAVURA_METRICS.glyphs.wiggleArpeggiatoUpArrow.bBoxNE[0]
          : BRAVURA_METRICS.glyphs[lastSeg.glyphName].anchors!.repeatOffset![0];
      const arpTopY = lastSeg.y + lastAdvance;
      expect((arpBotY + arpTopY) / 2).toBeCloseTo(midY, 3);
    }

    // Check glyph ordering for up & down arrows
    const evIds = Array.from(bySource.keys());
    const upSegs = bySource.get(evIds[0]!)!;
    expect(upSegs[upSegs.length - 1]!.glyphName).toBe('wiggleArpeggiatoUpArrow');
    for (let i = 0; i < upSegs.length - 1; i++) {
      expect(upSegs[i]!.glyphName).toBe('wiggleArpeggiatoUp');
    }
    const downSegs = bySource.get(evIds[1]!)!;
    expect(downSegs[0]!.glyphName).toBe('wiggleArpeggiatoDownArrow');
    for (let i = 1; i < downSegs.length; i++) {
      expect(downSegs[i]!.glyphName).toBe('wiggleArpeggiatoDown');
    }
  });

  it('allocates Gourlay horizontal room via leftExtent so arpeggios clear preceding notes and barlines', () => {
    const res = compile(
      "\\clef treble \\time 4/4 c'4 <cis' eis' gis' b'>4\\arpeggioUp r2 | <d' f' a' c''>2\\arpeggioDown r2 |.",
      {}
    );
    expect(res.diagnostics).toHaveLength(0);

    const arps = res.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'arpeggio');
    const barlines = res.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'barline'
    );
    const noteheads = res.layout.items.filter(
      (i): i is GlyphBox => i.kind === 'glyph' && i.role === 'notehead'
    );

    for (const arp of arps) {
      for (const nh of noteheads) {
        if (nh.sourceId !== arp.sourceId) {
          expect(bboxesOverlap(arp.bbox, nh.bbox)).toBe(false);
        }
      }
      for (const bl of barlines) {
        const blBox = lineToBBox(bl);
        expect(bboxesOverlap(arp.bbox, blBox)).toBe(false);
      }
    }

    // Verify debug rodLeft includes arpeggio minX
    const cols = res.layout.debug.columns;
    const arpEventIds = new Set(arps.map((a) => a.sourceId!));
    for (const evId of arpEventIds) {
      const colInfo = cols.find((c) => c.eventId === evId)!;
      const minArpX = Math.min(...arps.filter((a) => a.sourceId === evId).map((a) => a.bbox.minX));
      expect(colInfo.rodLeft).toBeLessThanOrEqual(minArpX + 1e-6);
    }
  });

  it('pushes arpeggios clear of cross-voice accidentals and noteheads in two-voice polyphony', () => {
    const dsl =
      "\\clef treble \\time 4/4 << { <dis'' fis'' a''>2\\arpeggio r2 | e''2 r2 } \\\\ { <fis' ais'>2 r2 | <c' e' g'>2\\arpeggioDown r2 } >> |.";
    const res = compile(dsl, {});
    expect(res.diagnostics).toHaveLength(0);
    const ir = analyze(parse(dsl));
    const m0Ids = new Set(
      ir.staves[0]!.measures[0]!.voices.flatMap((v) => v.events.map((e) => e.id))
    );
    const m1Ids = new Set(
      ir.staves[0]!.measures[1]!.voices.flatMap((v) => v.events.map((e) => e.id))
    );

    const arps = res.layout.items.filter((i): i is GlyphBox => i.kind === 'glyph' && i.role === 'arpeggio');
    expect(arps.length).toBeGreaterThanOrEqual(2);

    const obstacles = res.layout.items.filter(
      (i): i is GlyphBox | LineShape =>
        (i.kind === 'glyph' && (i.role === 'notehead' || i.role === 'accidental')) ||
        (i.kind === 'line' && i.role === 'ledgerLine')
    );

    for (const arp of arps) {
      const sameMeasureIds = m0Ids.has(arp.sourceId!) ? m0Ids : m1Ids;
      for (const obs of obstacles) {
        const obBox = obs.kind === 'line' ? lineToBBox(obs) : obs.bbox;
        if (
          obs.sourceId &&
          sameMeasureIds.has(obs.sourceId) &&
          obBox.maxY >= arp.bbox.minY - 0.1 &&
          obBox.minY <= arp.bbox.maxY + 0.1
        ) {
          expect(obBox.minX - arp.bbox.maxX).toBeGreaterThanOrEqual(ARPEGGIO_CONSTANTS.toObstacleGap - 1e-3);
        }
        expect(bboxesOverlap(arp.bbox, obBox)).toBe(false);
      }
    }
  });

  it('emits Font and Standalone SVG / HAST parity with rotate(-90), zero data-event-id, and @highlight propagation', () => {
    const dsl = "\\clef treble \\time 4/4 <c' e' g'>4@leading\\arpeggioUp <d' f' a'>4\\arpeggioDown r2 |.";
    const compiled = compile(dsl, {});
    expect(compiled.diagnostics).toHaveLength(0);

    const fontSvg = emitSvg(compiled.layout, { standalone: false });
    expect(fontSvg).toContain('class="notula-glyph notula-arpeggio"');
    expect(fontSvg).toContain('rotate(-90)');
    expect(fontSvg).toContain(`fill="${DEFAULT_PALETTE.leading}"`);
    expect(fontSvg).toContain('data-hl="leading"');
    expect(fontSvg).toContain(BRAVURA_METRICS.glyphs.wiggleArpeggiatoUpArrow.unicode);
    expect(fontSvg).toContain(BRAVURA_METRICS.glyphs.wiggleArpeggiatoDownArrow.unicode);

    const standaloneSvg = renderToString(dsl, { standalone: true });
    expect(standaloneSvg).not.toContain('<text class="notula-glyph');
    expect(standaloneSvg).not.toContain('font-family="Bravura');
    expect(standaloneSvg).toContain('<path class="notula-glyph notula-arpeggio"');
    expect(standaloneSvg).toContain('rotate(-90) scale(');
    expect(standaloneSvg).toContain(`d="${BRAVURA_GLYPH_PATHS.paths.wiggleArpeggiatoUpArrow}"`);
    expect(standaloneSvg).toContain(`d="${BRAVURA_GLYPH_PATHS.paths.wiggleArpeggiatoDownArrow}"`);

    const fontHast = emitSvgHast(compiled.layout, { standalone: false });
    const standaloneHast = emitSvgHast(compiled.layout, { standalone: true });

    const expectedCount = compiled.layout.items.filter(
      (i) => i.kind === 'glyph' && i.role === 'arpeggio'
    ).length;

    for (const [mode, hast, expectedTag] of [
      ['font', fontHast, 'text'],
      ['standalone', standaloneHast, 'path'],
    ] as const) {
      const arpNodes = collectHastNodes(hast).filter((n) => {
        if (n.type !== 'element') return false;
        const cls = n.properties?.className;
        return Array.isArray(cls)
          ? cls.includes('notula-arpeggio')
          : typeof cls === 'string' && cls.includes('notula-arpeggio');
      });
      expect(arpNodes, mode).toHaveLength(expectedCount);
      for (const node of arpNodes) {
        if (node.type === 'element') {
          expect(node.tagName, mode).toBe(expectedTag);
          expect(String(node.properties?.transform ?? ''), mode).toContain('rotate(-90)');
          expect(node.properties?.dataEventId, mode).toBeUndefined();
          expect(node.properties?.['data-event-id'], mode).toBeUndefined();
        }
      }
      const hlArpNodes = arpNodes.filter(
        (n) => n.type === 'element' && n.properties?.dataHl === 'leading'
      );
      expect(hlArpNodes.length, mode).toBeGreaterThanOrEqual(2);
      for (const hlNode of hlArpNodes) {
        if (hlNode.type === 'element') {
          expect(hlNode.properties?.fill, mode).toBe(DEFAULT_PALETTE.leading);
        }
      }
    }
  });
});
