import { cmp, maxR, minR, rational, toNumber, type Rational } from '../core/rational.js';
import type { BarlineKind } from '../dsl/ast.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { makeGlyphBox, type ColumnLayout, type GlyphBox, type LineShape } from './types.js';

export const SPACING_CONSTANTS = {
  gourlayA: 0.55,
  minInterColumnGap: 0.55,
  minLedgerGap: 0.4,
  opticalUpToDown: 0.2,
  opticalDownToUp: -0.15,
  preBarlineGap: 0.9,
  postBarlineGap: 1.0,
  emptyMeasureMinWidth: 4.0,
} as const;

const EIGHTH = rational(1, 8);
const SIXTEENTH = rational(1, 16);
const SIXTY_FOURTH = rational(1, 64);

export function resolveScoreDMin(minEventDuration: Rational): Rational {
  const capped = minR(minEventDuration, EIGHTH);
  return maxR(capped, SIXTY_FOURTH);
}

export function computeSMin(dMin: Rational): number {
  const dNum = toNumber(dMin);
  const ratio = dNum > 0 ? dNum / (1 / 16) : 1;
  return 2.0 + 0.6 * Math.max(0, Math.log2(ratio));
}

export function computeIdealSpace(duration: Rational, dMin: Rational, sMin: number): number {
  const durNum = toNumber(duration);
  const dMinNum = toNumber(dMin);
  const ratio = dMinNum > 0 ? durNum / dMinNum : 0;
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return sMin * 0.5;
  }
  const raw = sMin * (1 + SPACING_CONSTANTS.gourlayA * Math.log2(ratio));
  return Math.max(sMin * 0.5, raw);
}

export function computeOpticalDelta(
  prevDir: 'up' | 'down' | null,
  nextDir: 'up' | 'down' | null
): number {
  if (prevDir === 'up' && nextDir === 'down') return SPACING_CONSTANTS.opticalUpToDown;
  if (prevDir === 'down' && nextDir === 'up') return SPACING_CONSTANTS.opticalDownToUp;
  return 0;
}

export function computeLedgerRodExtra(prev: ColumnLayout, next: ColumnLayout): number {
  if (prev.ledgerLines.length === 0 || next.ledgerLines.length === 0) return 0;
  let extra = 0;
  for (const a of prev.ledgerLines) {
    for (const b of next.ledgerLines) {
      if (Math.abs(a.y1 - b.y1) <= 1.01) {
        const needed = a.x2 - b.x1 + SPACING_CONSTANTS.minLedgerGap;
        if (needed > extra) extra = needed;
      }
    }
  }
  return extra;
}

export function computeColumnRod(prev: ColumnLayout, next: ColumnLayout): number {
  const inkRod =
    prev.rightExtent - next.leftExtent + SPACING_CONSTANTS.minInterColumnGap;
  const ledgerRod = computeLedgerRodExtra(prev, next);
  return Math.max(inkRod, ledgerRod);
}

export function buildBarlineShapes(
  kind: BarlineKind,
  leftX: number,
  metrics: SmuflMetrics
): { shapes: LineShape[]; dots: GlyphBox[]; totalWidth: number; rightEdgeX: number } {
  const thin = metrics.engravingDefaults.thinBarlineThickness;
  const thick = metrics.engravingDefaults.thickBarlineThickness;
  const sep = metrics.engravingDefaults.barlineSeparation;
  const thinThickSep = metrics.engravingDefaults.thinThickBarlineSeparation;
  const dotSep = metrics.engravingDefaults.repeatBarlineDotSeparation;
  const dotWidth = metrics.glyphs.repeatDot.width;
  const halfStaffLine = metrics.engravingDefaults.staffLineThickness / 2;
  const y1 = -2.0 - halfStaffLine;
  const y2 = 2.0 + halfStaffLine;

  const makeRepeatDots = (dotLeftX: number): GlyphBox[] => [
    makeGlyphBox('repeatDot', dotLeftX, 0.5, 'repeatDot', metrics),
    makeGlyphBox('repeatDot', dotLeftX, -0.5, 'repeatDot', metrics),
  ];

  if (kind === '|') {
    const cx = leftX + thin / 2;
    return {
      shapes: [{ kind: 'line', x1: cx, y1, x2: cx, y2, thickness: thin, role: 'barline' }],
      dots: [],
      totalWidth: thin,
      rightEdgeX: leftX + thin,
    };
  }

  if (kind === '||') {
    const cx1 = leftX + thin / 2;
    const cx2 = leftX + thin + sep + thin / 2;
    const totalWidth = thin + sep + thin;
    return {
      shapes: [
        { kind: 'line', x1: cx1, y1, x2: cx1, y2, thickness: thin, role: 'barline' },
        { kind: 'line', x1: cx2, y1, x2: cx2, y2, thickness: thin, role: 'barline' },
      ],
      dots: [],
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  if (kind === '|.') {
    const cxThin = leftX + thin / 2;
    const cxThick = leftX + thin + thinThickSep + thick / 2;
    const totalWidth = thin + thinThickSep + thick;
    return {
      shapes: [
        { kind: 'line', x1: cxThin, y1, x2: cxThin, y2, thickness: thin, role: 'barline' },
        { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
      ],
      dots: [],
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  if (kind === '|:') {
    const cxThick = leftX + thick / 2;
    const cxThin = leftX + thick + thinThickSep + thin / 2;
    const dotLeftX = leftX + thick + thinThickSep + thin + dotSep;
    const totalWidth = thick + thinThickSep + thin + dotSep + dotWidth;
    return {
      shapes: [
        { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
        { kind: 'line', x1: cxThin, y1, x2: cxThin, y2, thickness: thin, role: 'barline' },
      ],
      dots: makeRepeatDots(dotLeftX),
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  if (kind === ':|') {
    const dotLeftX = leftX;
    const cxThin = leftX + dotWidth + dotSep + thin / 2;
    const cxThick = leftX + dotWidth + dotSep + thin + thinThickSep + thick / 2;
    const totalWidth = dotWidth + dotSep + thin + thinThickSep + thick;
    return {
      shapes: [
        { kind: 'line', x1: cxThin, y1, x2: cxThin, y2, thickness: thin, role: 'barline' },
        { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
      ],
      dots: makeRepeatDots(dotLeftX),
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  // ':|:'
  const leftDotsX = leftX;
  const cxThin1 = leftX + dotWidth + dotSep + thin / 2;
  const cxThick = leftX + dotWidth + dotSep + thin + thinThickSep + thick / 2;
  const cxThin2 = leftX + dotWidth + dotSep + thin + thinThickSep + thick + thinThickSep + thin / 2;
  const rightDotsX = leftX + dotWidth + dotSep + thin + thinThickSep + thick + thinThickSep + thin + dotSep;
  const totalWidth = rightDotsX - leftX + dotWidth;
  return {
    shapes: [
      { kind: 'line', x1: cxThin1, y1, x2: cxThin1, y2, thickness: thin, role: 'barline' },
      { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
      { kind: 'line', x1: cxThin2, y1, x2: cxThin2, y2, thickness: thin, role: 'barline' },
    ],
    dots: [...makeRepeatDots(leftDotsX), ...makeRepeatDots(rightDotsX)],
    totalWidth,
    rightEdgeX: leftX + totalWidth,
  };
}

export function computeSpringStep(
  prev: ColumnLayout,
  next: ColumnLayout,
  dMin: Rational,
  sMin: number
): { springWidth: number; rodWidth: number; deltaX: number } {
  const ideal = computeIdealSpace(prev.event.duration, dMin, sMin);
  const optical = computeOpticalDelta(prev.stemDir, next.stemDir);
  const springWidth = Math.max(sMin * 0.5, ideal + optical);
  const rodWidth = computeColumnRod(prev, next);
  return {
    springWidth,
    rodWidth,
    deltaX: Math.max(springWidth, rodWidth),
  };
}

export function isNonZeroDuration(r: Rational): boolean {
  return cmp(r, rational(0, 1)) > 0;
}

export function buildConnectedBarlineShapes(
  kind: BarlineKind,
  leftX: number,
  staffCenterYs: readonly number[],
  metrics: SmuflMetrics
): { shapes: LineShape[]; dots: GlyphBox[]; totalWidth: number; rightEdgeX: number } {
  const thin = metrics.engravingDefaults.thinBarlineThickness;
  const thick = metrics.engravingDefaults.thickBarlineThickness;
  const sep = metrics.engravingDefaults.barlineSeparation;
  const thinThickSep = metrics.engravingDefaults.thinThickBarlineSeparation;
  const dotSep = metrics.engravingDefaults.repeatBarlineDotSeparation;
  const dotWidth = metrics.glyphs.repeatDot.width;
  const halfStaffLine = metrics.engravingDefaults.staffLineThickness / 2;

  const minCy = Math.min(...staffCenterYs);
  const maxCy = Math.max(...staffCenterYs);
  const y1 = minCy - 2.0 - halfStaffLine;
  const y2 = maxCy + 2.0 + halfStaffLine;

  const makeRepeatDots = (dotLeftX: number): GlyphBox[] => {
    const out: GlyphBox[] = [];
    for (const cy of staffCenterYs) {
      out.push(makeGlyphBox('repeatDot', dotLeftX, cy + 0.5, 'repeatDot', metrics));
      out.push(makeGlyphBox('repeatDot', dotLeftX, cy - 0.5, 'repeatDot', metrics));
    }
    return out;
  };

  if (kind === '|') {
    const cx = leftX + thin / 2;
    return {
      shapes: [{ kind: 'line', x1: cx, y1, x2: cx, y2, thickness: thin, role: 'barline' }],
      dots: [],
      totalWidth: thin,
      rightEdgeX: leftX + thin,
    };
  }

  if (kind === '||') {
    const cx1 = leftX + thin / 2;
    const cx2 = leftX + thin + sep + thin / 2;
    const totalWidth = thin + sep + thin;
    return {
      shapes: [
        { kind: 'line', x1: cx1, y1, x2: cx1, y2, thickness: thin, role: 'barline' },
        { kind: 'line', x1: cx2, y1, x2: cx2, y2, thickness: thin, role: 'barline' },
      ],
      dots: [],
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  if (kind === '|.') {
    const cxThin = leftX + thin / 2;
    const cxThick = leftX + thin + thinThickSep + thick / 2;
    const totalWidth = thin + thinThickSep + thick;
    return {
      shapes: [
        { kind: 'line', x1: cxThin, y1, x2: cxThin, y2, thickness: thin, role: 'barline' },
        { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
      ],
      dots: [],
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  if (kind === '|:') {
    const cxThick = leftX + thick / 2;
    const cxThin = leftX + thick + thinThickSep + thin / 2;
    const dotLeftX = leftX + thick + thinThickSep + thin + dotSep;
    const totalWidth = thick + thinThickSep + thin + dotSep + dotWidth;
    return {
      shapes: [
        { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
        { kind: 'line', x1: cxThin, y1, x2: cxThin, y2, thickness: thin, role: 'barline' },
      ],
      dots: makeRepeatDots(dotLeftX),
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  if (kind === ':|') {
    const dotLeftX = leftX;
    const cxThin = leftX + dotWidth + dotSep + thin / 2;
    const cxThick = leftX + dotWidth + dotSep + thin + thinThickSep + thick / 2;
    const totalWidth = dotWidth + dotSep + thin + thinThickSep + thick;
    return {
      shapes: [
        { kind: 'line', x1: cxThin, y1, x2: cxThin, y2, thickness: thin, role: 'barline' },
        { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
      ],
      dots: makeRepeatDots(dotLeftX),
      totalWidth,
      rightEdgeX: leftX + totalWidth,
    };
  }

  // ':|:'
  const leftDotsX = leftX;
  const cxThin1 = leftX + dotWidth + dotSep + thin / 2;
  const cxThick = leftX + dotWidth + dotSep + thin + thinThickSep + thick / 2;
  const cxThin2 = leftX + dotWidth + dotSep + thin + thinThickSep + thick + thinThickSep + thin / 2;
  const rightDotsX = leftX + dotWidth + dotSep + thin + thinThickSep + thick + thinThickSep + thin + dotSep;
  const totalWidth = rightDotsX - leftX + dotWidth;
  return {
    shapes: [
      { kind: 'line', x1: cxThin1, y1, x2: cxThin1, y2, thickness: thin, role: 'barline' },
      { kind: 'line', x1: cxThick, y1, x2: cxThick, y2, thickness: thick, role: 'barline' },
      { kind: 'line', x1: cxThin2, y1, x2: cxThin2, y2, thickness: thin, role: 'barline' },
    ],
    dots: [...makeRepeatDots(leftDotsX), ...makeRepeatDots(rightDotsX)],
    totalWidth,
    rightEdgeX: leftX + totalWidth,
  };
}
