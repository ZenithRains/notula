import type { BaseDurationDen, ClefName } from '../dsl/ast.js';
import type { GraceEventIR, PitchIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { layoutChordAccidentals } from './accidentals.js';
import { diatonicToStaffStep } from './staff.js';
import {
  makeGlyphBox,
  shiftItemX,
  type GlyphBox,
  type LayoutItem,
  type LineShape,
  type PolygonShape,
  type PositionedHead,
} from './types.js';

export const GRACE_CONSTANTS = {
  scale: 0.65,
  stemThickness: 0.09,
  colGap: 0.45,
  toHostGap: 0.45,
  slashThickness: 0.1,
} as const;

function noteheadForBaseDen(baseDen: BaseDurationDen): SmuflGlyphName {
  if (baseDen === 1) return 'noteheadWhole';
  if (baseDen === 2) return 'noteheadHalf';
  return 'noteheadBlack';
}

function flagUpForBaseDen(baseDen: BaseDurationDen): SmuflGlyphName | null {
  if (baseDen === 8) return 'flag8thUp';
  if (baseDen === 16) return 'flag16thUp';
  if (baseDen === 32) return 'flag32ndUp';
  return null;
}

function buildScaledLedgers(
  heads: readonly PositionedHead[],
  metrics: SmuflMetrics,
  sourceId?: string
): LineShape[] {
  if (heads.length === 0) return [];
  const ext = metrics.engravingDefaults.legerLineExtension * GRACE_CONSTANTS.scale;
  const thickness = metrics.engravingDefaults.legerLineThickness * GRACE_CONSTANTS.scale;
  const lines: LineShape[] = [];

  let minStep = Infinity;
  let maxStep = -Infinity;
  for (const h of heads) {
    if (h.staffStep < minStep) minStep = h.staffStep;
    if (h.staffStep > maxStep) maxStep = h.staffStep;
  }

  if (maxStep >= 6) {
    const topEven = maxStep % 2 === 0 ? maxStep : maxStep - 1;
    for (let s = 6; s <= topEven; s += 2) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const h of heads) {
        if (h.staffStep >= s) {
          minX = Math.min(minX, h.glyph.bbox.minX);
          maxX = Math.max(maxX, h.glyph.bbox.maxX);
        }
      }
      if (Number.isFinite(minX)) {
        lines.push({
          kind: 'line',
          x1: minX - ext,
          y1: s * 0.5,
          x2: maxX + ext,
          y2: s * 0.5,
          thickness,
          role: 'ledgerLine',
          sourceId,
        });
      }
    }
  }

  if (minStep <= -6) {
    const botEven = minStep % 2 === 0 ? minStep : minStep + 1;
    for (let s = -6; s >= botEven; s -= 2) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const h of heads) {
        if (h.staffStep <= s) {
          minX = Math.min(minX, h.glyph.bbox.minX);
          maxX = Math.max(maxX, h.glyph.bbox.maxX);
        }
      }
      if (Number.isFinite(minX)) {
        lines.push({
          kind: 'line',
          x1: minX - ext,
          y1: s * 0.5,
          x2: maxX + ext,
          y2: s * 0.5,
          thickness,
          role: 'ledgerLine',
          sourceId,
        });
      }
    }
  }

  return lines;
}

export interface GraceLayoutResult {
  readonly items: readonly LayoutItem[];
  readonly leftExtent: number;
}

export function layoutGracePrefix(
  graceEvents: readonly GraceEventIR[],
  hostLeftInkX: number,
  clef: ClefName,
  metrics: SmuflMetrics
): GraceLayoutResult {
  if (graceEvents.length === 0) {
    return { items: [], leftExtent: hostLeftInkX };
  }

  const sc = GRACE_CONSTANTS.scale;
  const stemT = GRACE_CONSTANTS.stemThickness;
  const isSingle = graceEvents.length === 1;

  interface LocalGraceCol {
    readonly ev: GraceEventIR;
    readonly heads: PositionedHead[];
    readonly ledgers: LineShape[];
    readonly accs: GlyphBox[];
    readonly stemX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly leftExt: number;
    readonly rightExt: number;
    readonly flag: GlyphBox | null;
    readonly stem: LineShape | null;
    readonly slash: LineShape | null;
  }

  const localCols: LocalGraceCol[] = graceEvents.map((ev) => {
    const nhName = noteheadForBaseDen(ev.baseDen);
    const headM = metrics.glyphs[nhName];
    const sorted: Array<{ pitch: PitchIR; step: number }> = ev.notes
      .map((pitch) => ({ pitch, step: diatonicToStaffStep(pitch.diatonicPitch, clef) }))
      .sort((a, b) => a.step - b.step);

    const displaced = new Array<boolean>(sorted.length).fill(false);
    const dxs = new Array<number>(sorted.length).fill(0);
    const offsetMag = headM.width * sc - stemT;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.step - sorted[i - 1]!.step <= 1 && !displaced[i - 1]) {
        displaced[i] = true;
        dxs[i] = offsetMag;
      }
    }

    const heads: PositionedHead[] = sorted.map((n, idx) => {
      const dx = dxs[idx]!;
      const y = n.step * 0.5;
      const glyph = makeGlyphBox(nhName, dx, y, 'notehead', metrics, sc, ev.id);
      return { staffStep: n.step, dx, y, glyph };
    });

    const ledgers = buildScaledLedgers(heads, metrics, ev.id);
    const accs = layoutChordAccidentals(sorted, heads, ledgers, metrics, ev.id, sc);

    const upAnchor = headM.anchors?.stemUpSE ?? [headM.width, 0.168];
    const stemX = upAnchor[0] * sc - stemT / 2;
    const minY = heads[0]!.y;
    const maxY = heads[heads.length - 1]!.y;

    let flag: GlyphBox | null = null;
    let stem: LineShape | null = null;
    let slash: LineShape | null = null;

    if (isSingle && ev.baseDen !== 1) {
      const startY = minY + upAnchor[1] * sc;
      const nominalEndY = Math.max(0, maxY + 3.5 * sc);
      let actualEndY = nominalEndY;

      const fName = flagUpForBaseDen(ev.baseDen);
      if (fName) {
        const flagM = metrics.glyphs[fName];
        const flagAnchor = flagM.anchors?.stemUpNW;
        if (flagAnchor) {
          const fx = stemX - stemT / 2 - flagAnchor[0] * sc;
          const fy = nominalEndY - flagAnchor[1] * sc;
          flag = makeGlyphBox(fName, fx, fy, 'flag', metrics, sc, ev.id);
          actualEndY = Math.min(nominalEndY, flag.bbox.maxY);

          if (ev.acciaccatura && flagM.anchors?.graceNoteSlashSW && flagM.anchors?.graceNoteSlashNE) {
            const sw = flagM.anchors.graceNoteSlashSW;
            const ne = flagM.anchors.graceNoteSlashNE;
            slash = {
              kind: 'line',
              x1: fx + sw[0] * sc,
              y1: fy + sw[1] * sc,
              x2: fx + ne[0] * sc,
              y2: fy + ne[1] * sc,
              thickness: GRACE_CONSTANTS.slashThickness,
              role: 'graceSlash',
              sourceId: ev.id,
            };
          }
        }
      }

      stem = {
        kind: 'line',
        x1: stemX,
        y1: startY,
        x2: stemX,
        y2: actualEndY,
        thickness: stemT,
        role: 'stem',
        sourceId: ev.id,
      };

      // GRC-03 fallback diagonal slash for 16th/32nd/quarter acciaccatura
      if (ev.acciaccatura && !slash) {
        const cy = actualEndY - 0.55 * sc;
        slash = {
          kind: 'line',
          x1: stemX - 0.65 * sc,
          y1: cy - 0.55 * sc,
          x2: stemX + 0.75 * sc,
          y2: cy + 0.55 * sc,
          thickness: GRACE_CONSTANTS.slashThickness,
          role: 'graceSlash',
          sourceId: ev.id,
        };
      }
    }

    let leftExt = Infinity;
    let rightExt = -Infinity;
    for (const h of heads) {
      leftExt = Math.min(leftExt, h.glyph.bbox.minX);
      rightExt = Math.max(rightExt, h.glyph.bbox.maxX);
    }
    for (const ll of ledgers) {
      leftExt = Math.min(leftExt, ll.x1);
      rightExt = Math.max(rightExt, ll.x2);
    }
    for (const a of accs) {
      leftExt = Math.min(leftExt, a.bbox.minX);
      rightExt = Math.max(rightExt, a.bbox.maxX);
    }
    if (flag) {
      leftExt = Math.min(leftExt, flag.bbox.minX);
      rightExt = Math.max(rightExt, flag.bbox.maxX);
    }
    if (slash) {
      leftExt = Math.min(leftExt, slash.x1, slash.x2);
      rightExt = Math.max(rightExt, slash.x1, slash.x2);
    }

    return {
      ev,
      heads,
      ledgers,
      accs,
      stemX,
      minY,
      maxY,
      leftExt,
      rightExt,
      flag,
      stem,
      slash,
    };
  });

  // Position local grace columns relative to grace origin 0
  const xs = new Array<number>(localCols.length).fill(0);
  for (let i = 1; i < localCols.length; i++) {
    const prev = localCols[i - 1]!;
    const cur = localCols[i]!;
    xs[i] = xs[i - 1]! + (prev.rightExt - cur.leftExt) + GRACE_CONSTANTS.colGap;
  }

  let groupRight = -Infinity;
  for (let i = 0; i < localCols.length; i++) {
    groupRight = Math.max(groupRight, xs[i]! + localCols[i]!.rightExt);
  }
  // Anchor group right edge 0.45 sp left of host leftmost ink
  const shiftToHost = hostLeftInkX - GRACE_CONSTANTS.toHostGap - groupRight;

  const items: LayoutItem[] = [];
  let minLeft = hostLeftInkX;

  for (let i = 0; i < localCols.length; i++) {
    const gc = localCols[i]!;
    const gx = xs[i]! + shiftToHost;
    minLeft = Math.min(minLeft, gx + gc.leftExt);

    for (const ll of gc.ledgers) items.push(shiftItemX(ll, gx));
    for (const h of gc.heads) items.push(shiftItemX(h.glyph, gx));
    for (const a of gc.accs) items.push(shiftItemX(a, gx));
    if (gc.stem) items.push(shiftItemX(gc.stem, gx));
    if (gc.flag) items.push(shiftItemX(gc.flag, gx));
    if (gc.slash) items.push(shiftItemX(gc.slash, gx));
  }

  // Multi-note grace group auto-beam (GRC-02)
  if (!isSingle) {
    const bThick = metrics.engravingDefaults.beamThickness * sc;
    const bSpace = metrics.engravingDefaults.beamSpacing * sc;
    const bStride = bThick + bSpace;

    let maxBeams = 1;
    for (const gc of localCols) {
      maxBeams = Math.max(maxBeams, gc.ev.beamCount || 1);
    }

    const stemXs = localCols.map((gc, i) => xs[i]! + shiftToHost + gc.stemX);
    const x0 = stemXs[0]!;
    const x1 = stemXs[stemXs.length - 1]!;
    const xSpan = Math.max(0.1, x1 - x0);
    const rawDy = localCols[localCols.length - 1]!.maxY - localCols[0]!.maxY;
    const clampedDy = Math.max(-0.35 * xSpan, Math.min(0.35 * xSpan, rawDy * 0.5));
    const slope = clampedDy / xSpan;

    const minSpan = (2.5 + Math.max(0, maxBeams - 1) * 0.5) * sc;
    let outerY0 = -Infinity;
    for (let i = 0; i < localCols.length; i++) {
      outerY0 = Math.max(outerY0, localCols[i]!.maxY + minSpan - slope * (stemXs[i]! - x0));
    }
    outerY0 = Math.max(outerY0, -Math.max(0, clampedDy));

    const headM = metrics.glyphs.noteheadBlack;
    const anchorY = (headM.anchors?.stemUpSE?.[1] ?? 0.168) * sc;
    const clip = Math.abs(slope) > 1e-6 ? (stemT / 2) * Math.abs(slope) + 0.01 : 0;

    for (let i = 0; i < localCols.length; i++) {
      const gc = localCols[i]!;
      const sx = stemXs[i]!;
      const topY = outerY0 + slope * (sx - x0);
      items.push({
        kind: 'line',
        x1: sx,
        y1: gc.minY + anchorY,
        x2: sx,
        y2: topY - clip,
        thickness: stemT,
        role: 'stem',
        sourceId: gc.ev.id,
      });
    }

    for (let lvl = 0; lvl < maxBeams; lvl++) {
      const shiftY = -lvl * bStride;
      const o0 = outerY0 + shiftY;
      const o1 = outerY0 + clampedDy + shiftY;
      const p: PolygonShape = {
        kind: 'polygon',
        points: [
          { x: x0, y: o0 },
          { x: x1, y: o1 },
          { x: x1, y: o1 - bThick },
          { x: x0, y: o0 - bThick },
        ],
        role: 'beam',
      };
      items.push(p);
    }

    if (graceEvents[0]!.acciaccatura) {
      const topY0 = outerY0;
      const slash: LineShape = {
        kind: 'line',
        x1: x0 - 0.5 * sc,
        y1: topY0 - 1.1 * sc,
        x2: x0 + 0.9 * sc,
        y2: topY0 + 0.35 * sc,
        thickness: GRACE_CONSTANTS.slashThickness,
        role: 'graceSlash',
      };
      items.push(slash);
      minLeft = Math.min(minLeft, slash.x1);
    }
  }

  return { items, leftExtent: minLeft };
}
