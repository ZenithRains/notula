import type { BaseDurationDen } from '../dsl/ast.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { ACCIDENTAL_CONSTANTS } from './accidentals.js';
import {
  makeGlyphBox,
  shiftItemX,
  shiftItemY,
  type BBox,
  type BraceShape,
  type ColumnLayout,
  type GlyphBox,
  type LineShape,
  type Point,
  type PositionedHead,
} from './types.js';

function headShapeCategory(den: BaseDurationDen): 'whole' | 'half' | 'black' {
  if (den === 1) return 'whole';
  if (den === 2) return 'half';
  return 'black';
}

export function shiftColumnLocalX(col: ColumnLayout, dx: number): ColumnLayout {
  if (Math.abs(dx) < 1e-9) return col;
  return {
    ...col,
    heads: col.heads.map((h) => ({
      ...h,
      dx: h.dx + dx,
      glyph: shiftItemX(h.glyph, dx),
    })),
    ledgerLines: col.ledgerLines.map((l) => shiftItemX(l, dx)),
    accidentals: col.accidentals.map((a) => shiftItemX(a, dx)),
    dots: col.dots.map((d) => shiftItemX(d, dx)),
    restGlyph: col.restGlyph ? shiftItemX(col.restGlyph, dx) : null,
    unBeamedStem: col.unBeamedStem ? shiftItemX(col.unBeamedStem, dx) : null,
    unBeamedFlag: col.unBeamedFlag ? shiftItemX(col.unBeamedFlag, dx) : null,
    graceItems: col.graceItems.map((gi) => shiftItemX(gi, dx)),
    belowLabelLocal: col.belowLabelLocal
      ? {
          ...col.belowLabelLocal,
          items: col.belowLabelLocal.items.map((it) => shiftItemX(it, dx)),
          minX: col.belowLabelLocal.minX + dx,
          maxX: col.belowLabelLocal.maxX + dx,
        }
      : col.belowLabelLocal,
    stemCenterXRel: col.stemCenterXRel !== null ? col.stemCenterXRel + dx : null,
    anchors: col.anchors.map((a) => ({ ...a, x: a.x + dx })),
    leftExtent: col.leftExtent + dx,
    rightExtent: col.rightExtent + dx,
  };
}

export function recomputeColumnExtents(col: ColumnLayout): ColumnLayout {
  let leftExtent = Infinity;
  let rightExtent = -Infinity;

  for (const h of col.heads) {
    leftExtent = Math.min(leftExtent, h.glyph.bbox.minX);
    rightExtent = Math.max(rightExtent, h.glyph.bbox.maxX);
  }
  for (const ll of col.ledgerLines) {
    leftExtent = Math.min(leftExtent, ll.x1, ll.x2);
    rightExtent = Math.max(rightExtent, ll.x1, ll.x2);
  }
  for (const acc of col.accidentals) {
    leftExtent = Math.min(leftExtent, acc.bbox.minX);
    rightExtent = Math.max(rightExtent, acc.bbox.maxX);
  }
  for (const d of col.dots) {
    leftExtent = Math.min(leftExtent, d.bbox.minX);
    rightExtent = Math.max(rightExtent, d.bbox.maxX);
  }
  if (col.restGlyph) {
    leftExtent = Math.min(leftExtent, col.restGlyph.bbox.minX);
    rightExtent = Math.max(rightExtent, col.restGlyph.bbox.maxX);
  }
  if (col.unBeamedFlag) {
    leftExtent = Math.min(leftExtent, col.unBeamedFlag.bbox.minX);
    rightExtent = Math.max(rightExtent, col.unBeamedFlag.bbox.maxX);
  }
  if (col.unBeamedStem) {
    const ht = col.unBeamedStem.thickness / 2;
    leftExtent = Math.min(leftExtent, col.unBeamedStem.x1 - ht);
    rightExtent = Math.max(rightExtent, col.unBeamedStem.x1 + ht);
  }
  for (const gi of col.graceItems) {
    if (gi.kind === 'glyph' || gi.kind === 'text') {
      leftExtent = Math.min(leftExtent, gi.bbox.minX);
      rightExtent = Math.max(rightExtent, gi.bbox.maxX);
    } else if (gi.kind === 'line') {
      leftExtent = Math.min(leftExtent, gi.x1, gi.x2);
      rightExtent = Math.max(rightExtent, gi.x1, gi.x2);
    } else if (gi.kind === 'polygon') {
      for (const pt of gi.points) {
        leftExtent = Math.min(leftExtent, pt.x);
        rightExtent = Math.max(rightExtent, pt.x);
      }
    }
  }

  if (!Number.isFinite(leftExtent)) leftExtent = 0;
  if (!Number.isFinite(rightExtent)) rightExtent = 0;
  return { ...col, leftExtent, rightExtent };
}

function headsXRange(heads: readonly PositionedHead[]): { minX: number; maxX: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  for (const h of heads) {
    minX = Math.min(minX, h.glyph.bbox.minX);
    maxX = Math.max(maxX, h.glyph.bbox.maxX);
  }
  return {
    minX: Number.isFinite(minX) ? minX : 0,
    maxX: Number.isFinite(maxX) ? maxX : 1.18,
  };
}

function boxesOverlapY(a: BBox, b: BBox, padY: number): boolean {
  return a.minY < b.maxY + padY && a.maxY + padY > b.minY;
}

function boxesOverlap2D(a: BBox, b: BBox, padX = 0, padY = 0): boolean {
  return (
    a.minX < b.maxX + padX &&
    a.maxX + padX > b.minX &&
    a.minY < b.maxY + padY &&
    a.maxY + padY > b.minY
  );
}

function resolveCrossVoiceAccidentals(
  v1: ColumnLayout,
  v2: ColumnLayout
): { v1: ColumnLayout; v2: ColumnLayout } {
  if (v1.accidentals.length === 0 && v2.accidentals.length === 0) {
    return { v1, v2 };
  }

  const staticObstacles: BBox[] = [];
  for (const col of [v1, v2]) {
    for (const h of col.heads) staticObstacles.push(h.glyph.bbox);
    for (const ll of col.ledgerLines) {
      const ht = ll.thickness / 2;
      staticObstacles.push({
        minX: Math.min(ll.x1, ll.x2),
        maxX: Math.max(ll.x1, ll.x2),
        minY: ll.y1 - ht,
        maxY: ll.y2 + ht,
      });
    }
  }

  const placedAccs: BBox[] = [...v1.accidentals.map((a) => a.bbox)];

  // Push any v1 accidentals if they intersect v2 heads/ledgers (possible when v2 < v1 crossed)
  const fixedV1Accs = v1.accidentals.map((acc, i) => {
    let cur = acc;
    const otherAccs = placedAccs.filter((_, j) => j !== i);
    for (let iter = 0; iter < 12; iter++) {
      let pushLeft = 0;
      for (const obs of staticObstacles) {
        if (boxesOverlapY(cur.bbox, obs, ACCIDENTAL_CONSTANTS.verticalPad)) {
          const minNeededRight = obs.minX - ACCIDENTAL_CONSTANTS.toNoteGap;
          if (cur.bbox.maxX > minNeededRight && cur.bbox.minX < obs.maxX + ACCIDENTAL_CONSTANTS.toNoteGap) {
            pushLeft = Math.max(pushLeft, cur.bbox.maxX - minNeededRight);
          }
        }
      }
      for (const oa of otherAccs) {
        if (boxesOverlapY(cur.bbox, oa, ACCIDENTAL_CONSTANTS.verticalPad)) {
          const minNeededRight = oa.minX - ACCIDENTAL_CONSTANTS.columnGap;
          if (cur.bbox.maxX > minNeededRight && cur.bbox.minX < oa.maxX + ACCIDENTAL_CONSTANTS.columnGap) {
            pushLeft = Math.max(pushLeft, cur.bbox.maxX - minNeededRight);
          }
        }
      }
      if (pushLeft <= 1e-4) break;
      cur = shiftItemX(cur, -pushLeft);
    }
    placedAccs[i] = cur.bbox;
    return cur;
  });

  // Push v2 accidentals clear of v1 accidentals, v1 heads/ledgers, and earlier v2 accidentals
  const fixedV2Accs: GlyphBox[] = [];
  for (let i = 0; i < v2.accidentals.length; i++) {
    let cur = v2.accidentals[i]!;
    for (let iter = 0; iter < 12; iter++) {
      let pushLeft = 0;
      for (const obs of staticObstacles) {
        if (boxesOverlapY(cur.bbox, obs, ACCIDENTAL_CONSTANTS.verticalPad)) {
          const minNeededRight = obs.minX - ACCIDENTAL_CONSTANTS.toNoteGap;
          if (cur.bbox.maxX > minNeededRight && cur.bbox.minX < obs.maxX + ACCIDENTAL_CONSTANTS.toNoteGap) {
            pushLeft = Math.max(pushLeft, cur.bbox.maxX - minNeededRight);
          }
        }
      }
      for (const oa of placedAccs) {
        if (boxesOverlapY(cur.bbox, oa, ACCIDENTAL_CONSTANTS.verticalPad)) {
          const minNeededRight = oa.minX - ACCIDENTAL_CONSTANTS.columnGap;
          if (cur.bbox.maxX > minNeededRight && cur.bbox.minX < oa.maxX + ACCIDENTAL_CONSTANTS.columnGap) {
            pushLeft = Math.max(pushLeft, cur.bbox.maxX - minNeededRight);
          }
        }
      }
      if (pushLeft <= 1e-4) break;
      cur = shiftItemX(cur, -pushLeft);
    }
    fixedV2Accs.push(cur);
    placedAccs.push(cur.bbox);
  }

  return {
    v1: recomputeColumnExtents({ ...v1, accidentals: fixedV1Accs }),
    v2: recomputeColumnExtents({ ...v2, accidentals: fixedV2Accs }),
  };
}

function resolveCrossVoiceDots(
  v1: ColumnLayout,
  v2: ColumnLayout,
  metrics: SmuflMetrics
): { v1: ColumnLayout; v2: ColumnLayout } {
  if (v1.dots.length === 0 && v2.dots.length === 0) {
    return { v1, v2 };
  }

  let maxRightHeadOrFlag = -Infinity;
  for (const col of [v1, v2]) {
    for (const h of col.heads) maxRightHeadOrFlag = Math.max(maxRightHeadOrFlag, h.glyph.bbox.maxX);
    if (col.restGlyph) maxRightHeadOrFlag = Math.max(maxRightHeadOrFlag, col.restGlyph.bbox.maxX);
    if (col.unBeamedFlag) maxRightHeadOrFlag = Math.max(maxRightHeadOrFlag, col.unBeamedFlag.bbox.maxX);
  }
  const desiredMinDotX = maxRightHeadOrFlag + 0.45;
  const dotWidth = metrics.glyphs.augmentationDot.width;

  const shiftDotGroupStartX = (dots: readonly GlyphBox[]): GlyphBox[] => {
    if (dots.length === 0) return [];
    let minX = Infinity;
    for (const d of dots) minX = Math.min(minX, d.bbox.minX);
    if (minX < desiredMinDotX - 1e-4) {
      const dx = desiredMinDotX - minX;
      return dots.map((d) => shiftItemX(d, dx));
    }
    return [...dots];
  };

  let v1Dots = shiftDotGroupStartX(v1.dots);
  let v2Dots = shiftDotGroupStartX(v2.dots);

  // POLY-05: Avoid identical dot Y across voices (push v1 dot up, v2 dot down)
  if (v1Dots.length > 0 && v2Dots.length > 0) {
    const takenSteps = new Set<number>(v1Dots.map((d) => Math.round(d.y * 2)));
    const newV2Dots: GlyphBox[] = [];
    for (let i = 0; i < v2Dots.length; i++) {
      let d = v2Dots[i]!;
      let step = Math.round(d.y * 2);
      if (takenSteps.has(step)) {
        const cand = step % 2 === 0 ? step - 1 : step - 2;
        d = shiftItemY(d, cand * 0.5 - d.y);
        step = cand;
      }
      takenSteps.add(step);
      newV2Dots.push(d);
    }
    v2Dots = newV2Dots;
  }

  void dotWidth;
  return {
    v1: recomputeColumnExtents({ ...v1, dots: v1Dots }),
    v2: recomputeColumnExtents({ ...v2, dots: v2Dots }),
  };
}

function buildRestLedgerLine(rest: GlyphBox, metrics: SmuflMetrics): LineShape {
  const ext = metrics.engravingDefaults.legerLineExtension;
  const thickness = metrics.engravingDefaults.legerLineThickness;
  return {
    kind: 'line',
    x1: rest.bbox.minX - ext,
    y1: rest.y,
    x2: rest.bbox.maxX + ext,
    y2: rest.y,
    thickness,
    role: 'ledgerLine',
  };
}

function resolveRestCollision(
  v1: ColumnLayout,
  v2: ColumnLayout,
  metrics: SmuflMetrics
): { v1: ColumnLayout; v2: ColumnLayout } {
  const collectBoxes = (col: ColumnLayout): BBox[] => {
    const boxes: BBox[] = [];
    for (const h of col.heads) boxes.push(h.glyph.bbox);
    if (col.restGlyph) boxes.push(col.restGlyph.bbox);
    if (col.unBeamedStem) {
      const ht = col.unBeamedStem.thickness / 2;
      boxes.push({
        minX: col.unBeamedStem.x1 - ht,
        maxX: col.unBeamedStem.x1 + ht,
        minY: Math.min(col.unBeamedStem.y1, col.unBeamedStem.y2),
        maxY: Math.max(col.unBeamedStem.y1, col.unBeamedStem.y2),
      });
    }
    return boxes;
  };

  let curV1 = v1;
  let curV2 = v2;

  if (curV1.event.kind === 'rest' && curV1.restGlyph) {
    const oppBoxes = collectBoxes(curV2);
    let r = curV1.restGlyph;
    for (let iter = 0; iter < 5; iter++) {
      if (!oppBoxes.some((ob) => boxesOverlap2D(r.bbox, ob, 0.15, 0.3))) break;
      r = shiftItemY(r, 1.0);
    }
    const needLedger =
      (curV1.event.baseDen === 1 && r.y >= 3.0) || (curV1.event.baseDen === 2 && r.y >= 3.0);
    const rLedgers = needLedger ? [buildRestLedgerLine(r, metrics)] : [];
    const shiftDotDy = r.y - curV1.restGlyph.y;
    curV1 = recomputeColumnExtents({
      ...curV1,
      restGlyph: r,
      dots: curV1.dots.map((d) => shiftItemY(d, shiftDotDy)),
      ledgerLines: rLedgers,
    });
  }

  if (curV2.event.kind === 'rest' && curV2.restGlyph) {
    const oppBoxes = collectBoxes(curV1);
    let r = curV2.restGlyph;
    for (let iter = 0; iter < 5; iter++) {
      if (!oppBoxes.some((ob) => boxesOverlap2D(r.bbox, ob, 0.15, 0.3))) break;
      r = shiftItemY(r, -1.0);
    }
    const needLedger =
      (curV2.event.baseDen === 1 && r.y <= -3.0) || (curV2.event.baseDen === 2 && r.y <= -3.0);
    const rLedgers = needLedger ? [buildRestLedgerLine(r, metrics)] : [];
    const shiftDotDy = r.y - curV2.restGlyph.y;
    curV2 = recomputeColumnExtents({
      ...curV2,
      restGlyph: r,
      dots: curV2.dots.map((d) => shiftItemY(d, shiftDotDy)),
      ledgerLines: rLedgers,
    });
  }

  return resolveCrossVoiceDots(curV1, curV2, metrics);
}

/**
 * POLY-03..06: Same-staff two-voice collision & unison resolution.
 */
export function resolveVoicePairCollision(
  rawV1: ColumnLayout,
  rawV2: ColumnLayout,
  metrics: SmuflMetrics
): { v1: ColumnLayout; v2: ColumnLayout } {
  let v1 = rawV1;
  let v2 = rawV2;

  if (v1.event.kind === 'rest' || v2.event.kind === 'rest') {
    const restResolved = resolveRestCollision(v1, v2, metrics);
    return resolveCrossVoiceAccidentals(restResolved.v1, restResolved.v2);
  }

  if (v1.heads.length === 0 || v2.heads.length === 0) {
    return { v1, v2 };
  }

  const v1MinStep = v1.heads[0]!.staffStep;
  const v2MaxStep = v2.heads[v2.heads.length - 1]!.staffStep;

  if (v1MinStep - v2MaxStep >= 2) {
    // Clean vertical gap >= 3rd: zero horizontal displacement
  } else if (v1.heads.length === 1 && v2.heads.length === 1 && v1MinStep === v2MaxStep) {
    // Unison check (POLY-03)
    const p1 = v1.event.notes[0]!;
    const p2 = v2.event.notes[0]!;
    const canMerge =
      headShapeCategory(v1.event.baseDen) === headShapeCategory(v2.event.baseDen) &&
      p1.alter === p2.alter &&
      (p1.highlight ?? '') === (p2.highlight ?? '') &&
      v1.event.dots === v2.event.dots;

    if (canMerge) {
      // Share single head from v1 with dual provenance; keep v2 stem, flag, dots/anchors separate
      const mergedIds = [v1.event.id, v2.event.id] as const;
      v1 = {
        ...v1,
        heads: v1.heads.map((h) => ({
          ...h,
          glyph: { ...h.glyph, sourceIds: mergedIds },
        })),
        accidentals: v1.accidentals.map((a) => ({ ...a, sourceIds: mergedIds })),
        ledgerLines: v1.ledgerLines.map((l) => ({ ...l, sourceIds: mergedIds })),
        dots: v1.dots.map((d) => ({ ...d, sourceIds: mergedIds })),
      };
      v2 = recomputeColumnExtents({
        ...v2,
        heads: [],
        accidentals: [],
        ledgerLines: [],
        dots: [],
      });
    } else {
      const r1 = headsXRange(v1.heads);
      const r2 = headsXRange(v2.heads);
      const dx = r1.maxX - r2.minX + 0.1;
      v2 = shiftColumnLocalX(v2, dx);
    }
  } else if (v1MinStep - v2MaxStep === 1) {
    // Standard 2nd collision: align v1 & v2 stems collinearly if available
    const stemT = metrics.engravingDefaults.stemThickness;
    const dx =
      v1.stemCenterXRel !== null && v2.stemCenterXRel !== null
        ? v1.stemCenterXRel - v2.stemCenterXRel
        : headsXRange(v1.heads).maxX - headsXRange(v2.heads).minX - stemT;
    v2 = shiftColumnLocalX(v2, dx);
  } else if (v2MaxStep >= v1MinStep) {
    // Voice crossing or inverted 2nd: v2 stays left, v1 shifts right clear of v2's notehead
    const r2 = headsXRange(v2.heads);
    const r1 = headsXRange(v1.heads);
    const dx = r2.maxX - r1.minX + 0.15;
    v1 = shiftColumnLocalX(v1, dx);
  }

  const accRes = resolveCrossVoiceAccidentals(v1, v2);
  return resolveCrossVoiceDots(accRes.v1, accRes.v2, metrics);
}

/**
 * GRAND-03: Parametric double-S variable-width cubic Bézier Grand Staff brace.
 */
export function buildGrandStaffBrace(xRight: number, yTop: number, yBot: number): BraceShape {
  const w = 1.05;
  const xLeft = xRight - w;
  const yMid = (yTop + yBot) / 2;
  const halfH = Math.max(2.0, (yTop - yBot) / 2);

  const topOuter: readonly [Point, Point, Point, Point] = [
    { x: xRight, y: yTop },
    { x: xRight - 1.15 * w, y: yTop - 0.16 * halfH },
    { x: xRight + 0.18 * w, y: yMid + 0.32 * halfH },
    { x: xLeft, y: yMid },
  ];
  const topInner: readonly [Point, Point, Point, Point] = [
    { x: xLeft, y: yMid },
    { x: xRight + 0.4 * w, y: yMid + 0.3 * halfH },
    { x: xRight - 0.72 * w, y: yTop - 0.14 * halfH },
    { x: xRight, y: yTop },
  ];

  const botOuter: readonly [Point, Point, Point, Point] = [
    { x: xLeft, y: yMid },
    { x: xRight + 0.18 * w, y: yMid - 0.32 * halfH },
    { x: xRight - 1.15 * w, y: yBot + 0.16 * halfH },
    { x: xRight, y: yBot },
  ];
  const botInner: readonly [Point, Point, Point, Point] = [
    { x: xRight, y: yBot },
    { x: xRight - 0.72 * w, y: yBot + 0.14 * halfH },
    { x: xRight + 0.4 * w, y: yMid - 0.3 * halfH },
    { x: xLeft, y: yMid },
  ];

  return {
    kind: 'brace',
    role: 'brace',
    topOuter,
    topInner,
    botOuter,
    botInner,
    bbox: {
      minX: xLeft,
      maxX: xRight,
      minY: yBot,
      maxY: yTop,
    },
  };
}
