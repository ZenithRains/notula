import type { Alteration } from '../dsl/ast.js';
import type { PitchIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { makeGlyphBox, type GlyphBox, type LineShape, type PositionedHead } from './types.js';

export const ACCIDENTAL_CONSTANTS = {
  toNoteGap: 0.28,
  columnGap: 0.18,
  verticalPad: 0.15,
} as const;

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
  readonly y: number;
  readonly minY: number;
  readonly maxY: number;
  readonly width: number;
  readonly bBoxNE0: number;
  readonly localTargetLeftX: number;
}

export function layoutChordAccidentals(
  sortedNotesAsc: ReadonlyArray<{ pitch: PitchIR; step: number }>,
  heads: readonly PositionedHead[],
  ledgerLines: readonly LineShape[],
  metrics: SmuflMetrics,
  sourceId: string
): GlyphBox[] {
  const rawItems: Array<{ glyphName: SmuflGlyphName; step: number }> = [];
  for (const n of sortedNotesAsc) {
    if (n.pitch.displayedAccidental !== null) {
      const gName = accidentalGlyphForAlter(n.pitch.displayedAccidental);
      if (gName) {
        rawItems.push({ glyphName: gName, step: n.step });
      }
    }
  }
  if (rawItems.length === 0) return [];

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
      const m = metrics.glyphs[item.glyphName];
      const y = item.step * 0.5;
      const minY = y + m.bBoxSW[1];
      const maxY = y + m.bBoxNE[1];

      let localTargetLeftX = Infinity;
      for (const obs of obstacles) {
        if (
          obs.minY <= maxY + ACCIDENTAL_CONSTANTS.verticalPad &&
          obs.maxY >= minY - ACCIDENTAL_CONSTANTS.verticalPad
        ) {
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
        y,
        minY,
        maxY,
        width: m.width,
        bBoxNE0: m.bBoxNE[0],
        localTargetLeftX,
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
        (other) =>
          !(
            item.maxY + ACCIDENTAL_CONSTANTS.verticalPad <= other.minY ||
            other.maxY + ACCIDENTAL_CONSTANTS.verticalPad <= item.minY
          )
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
      colRightX = Math.min(colRightX, item.localTargetLeftX - ACCIDENTAL_CONSTANTS.toNoteGap);
    }
    if (c > 0) {
      colRightX = Math.min(colRightX, prevColLeftX - ACCIDENTAL_CONSTANTS.columnGap);
    }

    let colLeftX = Infinity;
    for (const item of col) {
      const originX = colRightX - item.bBoxNE0;
      const g = makeGlyphBox(item.glyphName, originX, item.y, 'accidental', metrics, 1, sourceId);
      result.push(g);
      colLeftX = Math.min(colLeftX, g.bbox.minX);
    }
    prevColLeftX = colLeftX;
  }

  return result;
}
