import type { Alteration } from '../dsl/ast.js';
import type { PitchIR } from '../ir/types.js';
import {
  BRAVURA_METRICS,
  type GlyphMetric,
  type SmuflGlyphName,
  type SmuflMetrics,
} from '../metrics/bravura-metrics.js';
import { resolveHighlightColor } from './annotations.js';
import { makeGlyphBox, type GlyphBox, type LineShape, type PositionedHead } from './types.js';

export const ACCIDENTAL_CONSTANTS = {
  toNoteGap: 0.28,
  columnGap: 0.18,
  verticalPad: 0.15,
  parenGap: 0.04,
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
  readonly color?: string;
  readonly highlightTag?: string;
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

  // Obstacles: all positioned noteheads + ledger line rectangles
  const obstacles: ObstacleRect[] = [];
  for (const h of heads) {
    obstacles.push(h.glyph.bbox);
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

  // ACC-03 Step 2: Column assignment using exact vertical Y-interval separation
  const columns: PendingAccidental[][] = [];
  for (const item of ordered) {
    let placed = false;
    for (const col of columns) {
      const collides = col.some(
        (other) => !(item.maxY + vPad <= other.minY || other.maxY + vPad <= item.minY)
      );
      if (!collides) {
        col.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      columns.push([item]);
    }
  }

  // Compute right-to-left column X coordinates clearing all local obstacles & previous columns
  const result: GlyphBox[] = [];
  let prevColLeftX = Infinity;

  for (let c = 0; c < columns.length; c++) {
    const col = columns[c]!;
    let colRightX = Infinity;
    for (const item of col) {
      colRightX = Math.min(colRightX, item.localTargetLeftX - toNoteGap);
    }
    if (c > 0) {
      colRightX = Math.min(colRightX, prevColLeftX - colGap);
    }

    let colLeftX = Infinity;
    for (const item of col) {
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

        const rpOriginX = colRightX - rpM.bBoxNE[0] * scale;
        const signOriginX = rpOriginX + rpM.bBoxSW[0] * scale - pGap - signM.bBoxNE[0] * scale;
        const lpOriginX = signOriginX + signM.bBoxSW[0] * scale - pGap - lpM.bBoxNE[0] * scale;

        const lp = mk('accidentalParensLeft', lpOriginX);
        const sign = mk(item.glyphName, signOriginX);
        const rp = mk('accidentalParensRight', rpOriginX);
        result.push(lp, sign, rp);
        colLeftX = Math.min(colLeftX, lp.bbox.minX, sign.bbox.minX, rp.bbox.minX);
      } else {
        const g = mk(item.glyphName, colRightX - item.bBoxNE0);
        result.push(g);
        colLeftX = Math.min(colLeftX, g.bbox.minX);
      }
    }
    prevColLeftX = colLeftX;
  }

  return result;
}
