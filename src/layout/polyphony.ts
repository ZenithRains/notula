import type { BaseDurationDen } from '../dsl/ast.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { ACCIDENTAL_CONSTANTS } from './accidentals.js';
import { getItemBBox } from './annotations.js';
import { GRACE_CONSTANTS } from './grace.js';
import { ARPEGGIO_CONSTANTS, BREATH_CONSTANTS } from './stems-chords.js';
import {
  shiftItemX,
  shiftItemY,
  type BBox,
  type BraceShape,
  type ColumnLayout,
  type GlyphBox,
  type LayoutItem,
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
    arpeggios: col.arpeggios.map((a) => shiftItemX(a, dx)),
    dots: col.dots.map((d) => shiftItemX(d, dx)),
    restGlyph: col.restGlyph ? shiftItemX(col.restGlyph, dx) : null,
    breathGlyph: col.breathGlyph ? shiftItemX(col.breathGlyph, dx) : null,
    tremoloGlyph: col.tremoloGlyph ? shiftItemX(col.tremoloGlyph, dx) : null,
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
  const spanX = (a: number, b: number): void => {
    leftExtent = Math.min(leftExtent, a, b);
    rightExtent = Math.max(rightExtent, a, b);
  };
  const spanB = (b: BBox): void => spanX(b.minX, b.maxX);

  for (const h of col.heads) spanB(h.glyph.bbox);
  for (const ll of col.ledgerLines) spanX(ll.x1, ll.x2);
  for (const acc of col.accidentals) spanB(acc.bbox);
  for (const arp of col.arpeggios) spanB(arp.bbox);
  for (const d of col.dots) spanB(d.bbox);
  if (col.restGlyph) spanB(col.restGlyph.bbox);
  if (col.breathGlyph) spanB(col.breathGlyph.bbox);
  if (col.tremoloGlyph) spanB(col.tremoloGlyph.bbox);
  if (col.unBeamedFlag) spanB(col.unBeamedFlag.bbox);
  if (col.unBeamedStem) {
    const ht = col.unBeamedStem.thickness / 2;
    spanX(col.unBeamedStem.x1 - ht, col.unBeamedStem.x1 + ht);
  }
  for (const gi of col.graceItems) spanB(getItemBBox(gi));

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

interface AccidentalUnit {
  glyphs: GlyphBox[];
  bbox: BBox;
}

function groupAccidentalUnits(accs: readonly GlyphBox[]): AccidentalUnit[] {
  const units: AccidentalUnit[] = [];
  for (let i = 0; i < accs.length; ) {
    if (
      i + 2 < accs.length &&
      accs[i]!.glyphName === 'accidentalParensLeft' &&
      accs[i + 2]!.glyphName === 'accidentalParensRight'
    ) {
      const g0 = accs[i]!;
      const g1 = accs[i + 1]!;
      const g2 = accs[i + 2]!;
      units.push({
        glyphs: [g0, g1, g2],
        bbox: {
          minX: Math.min(g0.bbox.minX, g1.bbox.minX, g2.bbox.minX),
          minY: Math.min(g0.bbox.minY, g1.bbox.minY, g2.bbox.minY),
          maxX: Math.max(g0.bbox.maxX, g1.bbox.maxX, g2.bbox.maxX),
          maxY: Math.max(g0.bbox.maxY, g1.bbox.maxY, g2.bbox.maxY),
        },
      });
      i += 3;
    } else {
      const g = accs[i]!;
      units.push({ glyphs: [g], bbox: g.bbox });
      i += 1;
    }
  }
  return units;
}

function shiftAccidentalUnitLeft(
  unit: AccidentalUnit,
  staticObstacles: readonly BBox[],
  otherBoxes: readonly BBox[],
  skipIdx = -1
): AccidentalUnit {
  let { glyphs, bbox } = unit;
  for (let iter = 0; iter < 12; iter++) {
    let pushLeft = 0;
    const check = (obs: BBox, gap: number): void => {
      if (
        boxesOverlapY(bbox, obs, ACCIDENTAL_CONSTANTS.verticalPad) &&
        bbox.maxX > obs.minX - gap &&
        bbox.minX < obs.maxX + gap
      ) {
        pushLeft = Math.max(pushLeft, bbox.maxX - (obs.minX - gap));
      }
    };
    for (const obs of staticObstacles) check(obs, ACCIDENTAL_CONSTANTS.toNoteGap);
    for (let j = 0; j < otherBoxes.length; j++) {
      if (j !== skipIdx) check(otherBoxes[j]!, ACCIDENTAL_CONSTANTS.columnGap);
    }
    if (pushLeft <= 1e-4) break;
    glyphs = glyphs.map((g) => shiftItemX(g, -pushLeft));
    bbox = { ...bbox, minX: bbox.minX - pushLeft, maxX: bbox.maxX - pushLeft };
  }
  return { glyphs, bbox };
}

function itemsBBox(items: readonly LayoutItem[]): BBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const it of items) {
    const b = getItemBBox(it);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  return { minX, minY, maxX, maxY };
}

function resolveCrossVoiceAccidentals(
  v1: ColumnLayout,
  v2: ColumnLayout
): { v1: ColumnLayout; v2: ColumnLayout } {
  if (
    v1.accidentals.length === 0 &&
    v2.accidentals.length === 0 &&
    v1.arpeggios.length === 0 &&
    v2.arpeggios.length === 0
  ) {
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

  const v1Units = groupAccidentalUnits(v1.accidentals);
  const v2Units = groupAccidentalUnits(v2.accidentals);
  const placedUnits: BBox[] = v1Units.map((u) => u.bbox);

  // Push any v1 accidental units if they intersect v2 heads/ledgers (possible when v2 < v1 crossed)
  const fixedV1Units: AccidentalUnit[] = [];
  let anyV1Moved = false;
  for (let i = 0; i < v1Units.length; i++) {
    const resolved = shiftAccidentalUnitLeft(v1Units[i]!, staticObstacles, []);
    if (Math.abs(resolved.bbox.minX - v1Units[i]!.bbox.minX) > 1e-6) {
      anyV1Moved = true;
    }
    placedUnits[i] = resolved.bbox;
    fixedV1Units.push(resolved);
  }
  const fixedV1Accs: GlyphBox[] = [];
  if (anyV1Moved) {
    for (let i = 0; i < fixedV1Units.length; i++) {
      const resolved = shiftAccidentalUnitLeft(fixedV1Units[i]!, staticObstacles, placedUnits, i);
      placedUnits[i] = resolved.bbox;
      fixedV1Accs.push(...resolved.glyphs);
    }
  } else {
    for (const u of fixedV1Units) fixedV1Accs.push(...u.glyphs);
  }

  // Push v2 accidental units clear of v1 accidentals, heads/ledgers, and earlier v2 accidental units
  const fixedV2Accs: GlyphBox[] = [];
  for (let i = 0; i < v2Units.length; i++) {
    const resolved = shiftAccidentalUnitLeft(v2Units[i]!, staticObstacles, placedUnits);
    placedUnits.push(resolved.bbox);
    fixedV2Accs.push(...resolved.glyphs);
  }

  const arpObstacles: BBox[] = [
    ...staticObstacles,
    ...fixedV1Accs.map((a) => a.bbox),
    ...fixedV2Accs.map((a) => a.bbox),
  ];
  const shiftArpeggiosClear = (arps: readonly GlyphBox[]): GlyphBox[] => {
    if (arps.length === 0) return [];
    let arpMinY = Infinity;
    let arpMaxY = -Infinity;
    let arpMaxX = -Infinity;
    for (const a of arps) {
      arpMinY = Math.min(arpMinY, a.bbox.minY);
      arpMaxY = Math.max(arpMaxY, a.bbox.maxY);
      arpMaxX = Math.max(arpMaxX, a.bbox.maxX);
    }
    let reqMaxX = arpMaxX;
    for (const obs of arpObstacles) {
      if (obs.maxY >= arpMinY - 0.1 && obs.minY <= arpMaxY + 0.1) {
        reqMaxX = Math.min(reqMaxX, obs.minX - ARPEGGIO_CONSTANTS.toObstacleGap);
      }
    }
    const dx = reqMaxX - arpMaxX;
    return dx < -1e-6 ? arps.map((a) => shiftItemX(a, dx)) : [...arps];
  };

  return {
    v1: recomputeColumnExtents({
      ...v1,
      accidentals: fixedV1Accs,
      arpeggios: shiftArpeggiosClear(v1.arpeggios),
    }),
    v2: recomputeColumnExtents({
      ...v2,
      accidentals: fixedV2Accs,
      arpeggios: shiftArpeggiosClear(v2.arpeggios),
    }),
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

function nonBreathRightExtent(col: ColumnLayout): number {
  let maxX = -Infinity;
  for (const h of col.heads) maxX = Math.max(maxX, h.glyph.bbox.maxX);
  for (const ll of col.ledgerLines) maxX = Math.max(maxX, ll.x1, ll.x2);
  for (const acc of col.accidentals) maxX = Math.max(maxX, acc.bbox.maxX);
  for (const arp of col.arpeggios) maxX = Math.max(maxX, arp.bbox.maxX);
  for (const d of col.dots) maxX = Math.max(maxX, d.bbox.maxX);
  if (col.restGlyph) maxX = Math.max(maxX, col.restGlyph.bbox.maxX);
  if (col.tremoloGlyph) maxX = Math.max(maxX, col.tremoloGlyph.bbox.maxX);
  if (col.unBeamedFlag) maxX = Math.max(maxX, col.unBeamedFlag.bbox.maxX);
  if (col.unBeamedStem) {
    maxX = Math.max(maxX, col.unBeamedStem.x1 + col.unBeamedStem.thickness / 2);
  }
  for (const gi of col.graceItems) maxX = Math.max(maxX, getItemBBox(gi).maxX);
  return maxX;
}

function resolveCrossVoiceBreathMarks(
  v1: ColumnLayout,
  v2: ColumnLayout
): { v1: ColumnLayout; v2: ColumnLayout } {
  if (!v1.breathGlyph && !v2.breathGlyph) return { v1, v2 };

  let nextV1 = v1;
  let nextV2 = v2;
  if (nextV1.breathGlyph && nextV2.breathGlyph) {
    if (
      nextV2.breathGlyph.glyphName === 'caesura' &&
      nextV1.breathGlyph.glyphName !== 'caesura'
    ) {
      nextV1 = { ...nextV1, breathGlyph: null };
    } else {
      nextV2 = { ...nextV2, breathGlyph: null };
    }
  }

  const maxRight = Math.max(nonBreathRightExtent(nextV1), nonBreathRightExtent(nextV2));
  const ensureClear = (col: ColumnLayout): ColumnLayout => {
    if (!col.breathGlyph) return recomputeColumnExtents(col);
    const gap =
      col.breathGlyph.glyphName === 'caesura'
        ? BREATH_CONSTANTS.caesuraGap
        : BREATH_CONSTANTS.commaGap;
    let bg = col.breathGlyph;
    if (Number.isFinite(maxRight) && bg.bbox.minX < maxRight + gap - 1e-6) {
      bg = shiftItemX(bg, maxRight + gap - bg.bbox.minX);
    }
    return recomputeColumnExtents({ ...col, breathGlyph: bg });
  };

  return {
    v1: ensureClear(nextV1),
    v2: ensureClear(nextV2),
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

  const shiftRestVoice = (col: ColumnLayout, opp: ColumnLayout, dir: 1 | -1): ColumnLayout => {
    if (col.event.kind !== 'rest' || !col.restGlyph) return col;
    const oppBoxes = collectBoxes(opp);
    let r = col.restGlyph;
    for (let iter = 0; iter < 5 && oppBoxes.some((ob) => boxesOverlap2D(r.bbox, ob, 0.15, 0.3)); iter++) {
      r = shiftItemY(r, dir);
    }
    const rLedgers =
      col.event.baseDen <= 2 && dir * r.y >= 3.0 ? [buildRestLedgerLine(r, metrics)] : [];
    const dy = r.y - col.restGlyph.y;
    return recomputeColumnExtents({
      ...col,
      restGlyph: r,
      dots: col.dots.map((d) => shiftItemY(d, dy)),
      ledgerLines: rLedgers,
    });
  };

  const curV1 = shiftRestVoice(v1, v2, 1);
  const curV2 = shiftRestVoice(v2, curV1, -1);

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
    const accRes = resolveCrossVoiceAccidentals(restResolved.v1, restResolved.v2);
    return resolveCrossVoiceBreathMarks(accRes.v1, accRes.v2);
  }

  if (v1.heads.length === 0 || v2.heads.length === 0) {
    return resolveCrossVoiceBreathMarks(v1, v2);
  }

  const v1MinStep = v1.heads[0]!.staffStep;
  const v2MaxStep = v2.heads[v2.heads.length - 1]!.staffStep;

  if (v1MinStep - v2MaxStep >= 2) {
    // Clean vertical gap >= 3rd: zero horizontal displacement
  } else if (v1.heads.length === 1 && v2.heads.length === 1 && v1MinStep === v2MaxStep) {
    // Unison check (POLY-03)
    const p1 = v1.event.notes[0]!;
    const p2 = v2.event.notes[0]!;
    const bothDisplayed =
      p1.displayedAccidental !== null && p2.displayedAccidental !== null;
    const cautionaryMismatch =
      bothDisplayed && Boolean(p1.cautionary) !== Boolean(p2.cautionary);
    const canMerge =
      headShapeCategory(v1.event.baseDen) === headShapeCategory(v2.event.baseDen) &&
      p1.alter === p2.alter &&
      (p1.highlight ?? '') === (p2.highlight ?? '') &&
      v1.event.dots === v2.event.dots &&
      !cautionaryMismatch;

    if (canMerge) {
      // Share single head from v1 with dual provenance; keep v2 heads/anchors/stem/flag intact
      const mergedIds = [v1.event.id, v2.event.id] as const;
      const v1Accidentals =
        v1.accidentals.length === 0 && v2.accidentals.length > 0
          ? v2.accidentals.map((a) => ({ ...a, sourceIds: mergedIds }))
          : v1.accidentals.map((a) => ({ ...a, sourceIds: mergedIds }));

      const shiftGraceClear = (items: readonly LayoutItem[], avoidBox?: BBox): LayoutItem[] => {
        if (items.length === 0) return [];
        let box = itemsBBox(items);
        let dx = 0;
        if (v1Accidentals.length > 0 && Number.isFinite(box.maxX)) {
          let minAccLeft = Infinity;
          for (const a of v1Accidentals) minAccLeft = Math.min(minAccLeft, a.bbox.minX);
          const reqMax = minAccLeft - GRACE_CONSTANTS.toHostGap;
          if (Number.isFinite(reqMax) && box.maxX > reqMax) dx = reqMax - box.maxX;
        }
        if (avoidBox && Number.isFinite(avoidBox.minX)) {
          const shifted = { minX: box.minX + dx, minY: box.minY, maxX: box.maxX + dx, maxY: box.maxY };
          if (boxesOverlap2D(shifted, avoidBox, GRACE_CONSTANTS.colGap, 0.25)) {
            dx += avoidBox.minX - GRACE_CONSTANTS.colGap - shifted.maxX;
          }
        }
        return dx === 0 ? [...items] : items.map((gi) => shiftItemX(gi, dx));
      };
      const v1GraceItems = shiftGraceClear(v1.graceItems);
      const v2GraceItems = shiftGraceClear(
        v2.graceItems,
        v1GraceItems.length > 0 ? itemsBBox(v1GraceItems) : undefined
      );

      v1 = recomputeColumnExtents({
        ...v1,
        heads: v1.heads.map((h) => ({
          ...h,
          glyph: { ...h.glyph, sourceIds: mergedIds },
        })),
        accidentals: v1Accidentals,
        ledgerLines: v1.ledgerLines.map((l) => ({ ...l, sourceIds: mergedIds })),
        dots: v1.dots.map((d) => ({ ...d, sourceIds: mergedIds })),
        graceItems: v1GraceItems,
      });
      v2 = recomputeColumnExtents({
        ...v2,
        accidentals: [],
        ledgerLines: [],
        dots: [],
        graceItems: v2GraceItems,
        unisonMergedIntoV1: true,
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
  const dotRes = resolveCrossVoiceDots(accRes.v1, accRes.v2, metrics);
  return resolveCrossVoiceBreathMarks(dotRes.v1, dotRes.v2);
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
