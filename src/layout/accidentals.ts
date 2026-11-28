import { clamp } from '../core/number.js';
import type { Alteration } from '../dsl/ast.js';
import type { PitchIR } from '../ir/types.js';
import {
  BRAVURA_METRICS,
  type GlyphMetric,
  type SmuflGlyphName,
  type SmuflMetrics,
} from '../metrics/bravura-metrics.js';
import { resolveHighlightColor } from './annotations.js';
import { makeGlyphBox, type BBox, type GlyphBox, type LineShape, type PositionedHead } from './types.js';

export const ACCIDENTAL_CONSTANTS = {
  toNoteGap: 0.28,
  columnGap: 0.18,
  verticalPad: 0.15,
  parenGap: 0.04,
  cutOutMargin: 0.03,
} as const;

function resolveGlyphMetric(name: SmuflGlyphName, metrics: SmuflMetrics): GlyphMetric {
  return metrics.glyphs[name] ?? BRAVURA_METRICS.glyphs[name];
}

function metricsForGlyph(name: SmuflGlyphName, metrics: SmuflMetrics): SmuflMetrics {
  return metrics.glyphs[name] ? metrics : BRAVURA_METRICS;
}

function accidentalGlyphForAlter(alter: Alteration): SmuflGlyphName | null {
  switch (alter) {
    case -2:
      return 'accidentalDoubleFlat';
    case -1:
      return 'accidentalFlat';
    case 0:
      return 'accidentalNatural';
    case 1:
      return 'accidentalSharp';
    case 2:
      return 'accidentalDoubleSharp';
    default:
      return null;
  }
}

interface ObstacleRect {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

interface PendingAccidental {
  readonly glyphName: SmuflGlyphName;
  readonly step: number;
  readonly cautionary: boolean;
  readonly y: number;
  readonly minY: number;
  readonly maxY: number;
  readonly bBoxNE0: number;
  readonly localTargetLeftX: number;
  readonly rects: readonly BBox[];
  readonly color?: string;
  readonly highlightTag?: string;
}

/**
 * ACC-04: Build horizontal-band cutout bounding rectangles for an accidental glyph,
 * expressed with X relative to the item's right edge (`rightEdge = 0`, so `maxX <= 0`)
 * and Y in staff coordinates centered at `y`. Cautionary triples remain uncarved.
 */
export function buildAccidentalCutoutRects(
  glyphName: SmuflGlyphName,
  y: number,
  metrics: SmuflMetrics,
  scale = 1,
  cautionary = false
): BBox[] {
  const m = resolveGlyphMetric(glyphName, metrics);
  if (cautionary) {
    const lpM = resolveGlyphMetric('accidentalParensLeft', metrics);
    const rpM = resolveGlyphMetric('accidentalParensRight', metrics);
    const pGap = ACCIDENTAL_CONSTANTS.parenGap * scale;
    const totalW =
      (lpM.bBoxNE[0] - lpM.bBoxSW[0]) * scale +
      pGap +
      (m.bBoxNE[0] - m.bBoxSW[0]) * scale +
      pGap +
      (rpM.bBoxNE[0] - rpM.bBoxSW[0]) * scale;
    const minY = y + Math.min(lpM.bBoxSW[1], m.bBoxSW[1], rpM.bBoxSW[1]) * scale;
    const maxY = y + Math.max(lpM.bBoxNE[1], m.bBoxNE[1], rpM.bBoxNE[1]) * scale;
    return [{ minX: -totalW, maxX: 0, minY, maxY }];
  }

  const swX = m.bBoxSW[0] * scale;
  const swY = m.bBoxSW[1] * scale;
  const neX = m.bBoxNE[0] * scale;
  const neY = m.bBoxNE[1] * scale;
  const a = m.anchors;
  const hasCutouts = Boolean(a && (a.cutOutNE || a.cutOutNW || a.cutOutSE || a.cutOutSW));
  if (!hasCutouts) {
    return [{ minX: swX - neX, maxX: 0, minY: y + swY, maxY: y + neY }];
  }

  const cutOutPad = ACCIDENTAL_CONSTANTS.cutOutMargin * scale;
  const ne = a?.cutOutNE
    ? { cx: a.cutOutNE[0] * scale + cutOutPad, cy: a.cutOutNE[1] * scale + cutOutPad }
    : null;
  const nw = a?.cutOutNW
    ? { cx: a.cutOutNW[0] * scale - cutOutPad, cy: a.cutOutNW[1] * scale + cutOutPad }
    : null;
  const se = a?.cutOutSE
    ? { cx: a.cutOutSE[0] * scale + cutOutPad, cy: a.cutOutSE[1] * scale - cutOutPad }
    : null;
  const sw = a?.cutOutSW
    ? { cx: a.cutOutSW[0] * scale - cutOutPad, cy: a.cutOutSW[1] * scale - cutOutPad }
    : null;

  const rawYs = [swY, neY];
  if (ne) rawYs.push(ne.cy);
  if (nw) rawYs.push(nw.cy);
  if (se) rawYs.push(se.cy);
  if (sw) rawYs.push(sw.cy);

  const clampedSorted = rawYs
    .map((v) => clamp(v, swY, neY))
    .sort((u, v) => u - v);
  const ys: number[] = [];
  for (const v of clampedSorted) {
    if (ys.length === 0 || v - ys[ys.length - 1]! > 1e-6) {
      ys.push(v);
    }
  }

  const rects: BBox[] = [];
  for (let i = 0; i < ys.length - 1; i++) {
    const ya = ys[i]!;
    const yb = ys[i + 1]!;
    if (yb - ya <= 1e-6) continue;
    const ym = (ya + yb) / 2;
    let rx0 = swX;
    let rx1 = neX;
    if (ne && ym > ne.cy) rx1 = Math.min(rx1, ne.cx);
    if (nw && ym > nw.cy) rx0 = Math.max(rx0, nw.cx);
    if (se && ym < se.cy) rx1 = Math.min(rx1, se.cx);
    if (sw && ym < sw.cy) rx0 = Math.max(rx0, sw.cx);
    if (rx0 > rx1) {
      const midX = (rx0 + rx1) / 2;
      rx0 = midX;
      rx1 = midX;
    }
    rects.push({
      minX: rx0 - neX,
      maxX: rx1 - neX,
      minY: y + ya,
      maxY: y + yb,
    });
  }

  return rects.length > 0
    ? rects
    : [{ minX: swX - neX, maxX: 0, minY: y + swY, maxY: y + neY }];
}

export function layoutChordAccidentals(
  sortedNotesAsc: ReadonlyArray<{ pitch: PitchIR; step: number }>,
  heads: readonly PositionedHead[],
  ledgerLines: readonly LineShape[],
  metrics: SmuflMetrics,
  sourceId: string,
  scale = 1,
  palette?: Readonly<Record<string, string>>
): GlyphBox[] {
  const rawItems: Array<{
    glyphName: SmuflGlyphName;
    step: number;
    cautionary: boolean;
    highlight?: string;
  }> = [];
  for (const n of sortedNotesAsc) {
    if (n.pitch.displayedAccidental !== null) {
      const gName = accidentalGlyphForAlter(n.pitch.displayedAccidental);
      if (gName) {
        rawItems.push({
          glyphName: gName,
          step: n.step,
          cautionary: Boolean(n.pitch.cautionary),
          highlight: n.pitch.highlight,
        });
      }
    }
  }
  if (rawItems.length === 0) return [];

  const toNoteGap = ACCIDENTAL_CONSTANTS.toNoteGap * scale;
  const colGap = ACCIDENTAL_CONSTANTS.columnGap * scale;
  const vPad = ACCIDENTAL_CONSTANTS.verticalPad * scale;
  const pGap = ACCIDENTAL_CONSTANTS.parenGap * scale;

  // Obstacles: all positioned noteheads + parentheses + ledger line rectangles
  const obstacles: ObstacleRect[] = [];
  for (const h of heads) {
    obstacles.push(h.glyph.bbox);
    if (h.parentheses) {
      obstacles.push(h.parentheses[0].bbox, h.parentheses[1].bbox);
    }
  }
  for (const ll of ledgerLines) {
    const halfT = ll.thickness / 2;
    obstacles.push({
      minX: Math.min(ll.x1, ll.x2),
      maxX: Math.max(ll.x1, ll.x2),
      minY: ll.y1 - halfT,
      maxY: ll.y2 + halfT,
    });
  }

  // Sort high to low by staffStep
  const sortedDesc: PendingAccidental[] = rawItems
    .sort((a, b) => b.step - a.step)
    .map((item) => {
      const m = resolveGlyphMetric(item.glyphName, metrics);
      const y = item.step * 0.5;
      let minY = y + m.bBoxSW[1] * scale;
      let maxY = y + m.bBoxNE[1] * scale;
      if (item.cautionary) {
        const lpM = resolveGlyphMetric('accidentalParensLeft', metrics);
        const rpM = resolveGlyphMetric('accidentalParensRight', metrics);
        minY = y + Math.min(lpM.bBoxSW[1], m.bBoxSW[1], rpM.bBoxSW[1]) * scale;
        maxY = y + Math.max(lpM.bBoxNE[1], m.bBoxNE[1], rpM.bBoxNE[1]) * scale;
      }

      let localTargetLeftX = Infinity;
      for (const obs of obstacles) {
        if (obs.minY <= maxY + vPad && obs.maxY >= minY - vPad) {
          if (obs.minX < localTargetLeftX) {
            localTargetLeftX = obs.minX;
          }
        }
      }
      if (!Number.isFinite(localTargetLeftX)) {
        localTargetLeftX = heads[0]?.glyph.bbox.minX ?? 0;
      }

      return {
        glyphName: item.glyphName,
        step: item.step,
        cautionary: item.cautionary,
        y,
        minY,
        maxY,
        bBoxNE0: m.bBoxNE[0] * scale,
        localTargetLeftX,
        rects: buildAccidentalCutoutRects(item.glyphName, y, metrics, scale, item.cautionary),
        color: resolveHighlightColor(item.highlight, palette),
        highlightTag: item.highlight,
      };
    });

  // ACC-03 Step 1: Top-Bottom Alternating Inward ordering
  const ordered: PendingAccidental[] = [];
  let top = 0;
  let bot = sortedDesc.length - 1;
  while (top <= bot) {
    ordered.push(sortedDesc[top++]!);
    if (top <= bot) {
      ordered.push(sortedDesc[bot--]!);
    }
  }

  // ACC-04: Column 0 alignment + cutout-based forbidden-interval sweep
  const rectsCollide = (a: BBox, b: BBox): boolean =>
    !(a.maxY + vPad <= b.minY || b.maxY + vPad <= a.minY) &&
    !(a.maxX + colGap <= b.minX || b.maxX + colGap <= a.minX);

  const col0Items: PendingAccidental[] = [];
  const restItems: PendingAccidental[] = [];
  for (const item of ordered) {
    const collidesCol0 = col0Items.some((existing) =>
      item.rects.some((r) => existing.rects.some((er) => rectsCollide(r, er)))
    );
    if (!collidesCol0) {
      col0Items.push(item);
    } else {
      restItems.push(item);
    }
  }

  const result: GlyphBox[] = [];
  const placedRects: BBox[] = [];

  const emitItemAtRightEdge = (item: PendingAccidental, rightEdge: number): void => {
    const mk = (gName: SmuflGlyphName, gx: number): GlyphBox =>
      makeGlyphBox(
        gName,
        gx,
        item.y,
        'accidental',
        metricsForGlyph(gName, metrics),
        scale,
        sourceId,
        item.color,
        item.highlightTag
      );
    if (item.cautionary) {
      const lpM = resolveGlyphMetric('accidentalParensLeft', metrics);
      const signM = resolveGlyphMetric(item.glyphName, metrics);
      const rpM = resolveGlyphMetric('accidentalParensRight', metrics);

      const rpOriginX = rightEdge - rpM.bBoxNE[0] * scale;
      const signOriginX = rpOriginX + rpM.bBoxSW[0] * scale - pGap - signM.bBoxNE[0] * scale;
      const lpOriginX = signOriginX + signM.bBoxSW[0] * scale - pGap - lpM.bBoxNE[0] * scale;

      result.push(
        mk('accidentalParensLeft', lpOriginX),
        mk(item.glyphName, signOriginX),
        mk('accidentalParensRight', rpOriginX)
      );
    } else {
      result.push(mk(item.glyphName, rightEdge - item.bBoxNE0));
    }
    for (const r of item.rects) {
      placedRects.push({
        minX: r.minX + rightEdge,
        maxX: r.maxX + rightEdge,
        minY: r.minY,
        maxY: r.maxY,
      });
    }
  };

  let col0RightX = Infinity;
  for (const item of col0Items) {
    col0RightX = Math.min(col0RightX, item.localTargetLeftX - toNoteGap);
  }
  for (const item of col0Items) {
    emitItemAtRightEdge(item, col0RightX);
  }

  for (const item of restItems) {
    let rightEdge = Math.min(item.localTargetLeftX - toNoteGap, col0RightX);
    const forbidden: Array<{ forbMin: number; forbMax: number }> = [];
    for (const r of item.rects) {
      for (const p of placedRects) {
        if (!(r.maxY + vPad <= p.minY || p.maxY + vPad <= r.minY)) {
          forbidden.push({
            forbMin: p.minX - colGap - r.maxX,
            forbMax: p.maxX + colGap - r.minX,
          });
        }
      }
    }
    forbidden.sort((a, b) => b.forbMax - a.forbMax);
    for (const { forbMin, forbMax } of forbidden) {
      if (rightEdge < forbMax - 1e-9 && rightEdge > forbMin + 1e-9) {
        rightEdge = forbMin;
      }
    }
    emitItemAtRightEdge(item, rightEdge);
  }

  return result;
}
