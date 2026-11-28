import type { BaseDurationDen } from '../dsl/ast.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { ACCIDENTAL_CONSTANTS } from './accidentals.js';
import { getItemBBox } from './annotations.js';
import { GRACE_CONSTANTS } from './grace.js';
import { ARPEGGIO_CONSTANTS, BREATH_CONSTANTS, PAREN_CONSTANTS } from './stems-chords.js';
import {
  shiftItem,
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

const mapShiftX = <T extends LayoutItem>(arr: readonly T[], dx: number): T[] =>
  arr.map((it) => shiftItem(it, 'x', dx));
const optShiftX = <T extends LayoutItem>(it: T | null, dx: number): T | null =>
  it ? shiftItem(it, 'x', dx) : null;

export function shiftColumnLocalX(col: ColumnLayout, dx: number): ColumnLayout {
  if (Math.abs(dx) < 1e-9) return col;
  return {
    ...col,
    heads: col.heads.map((h) => ({
      ...h,
      dx: h.dx + dx,
      glyph: shiftItem(h.glyph, 'x', dx),
      ...(h.parentheses
        ? {
            parentheses: [
              shiftItem(h.parentheses[0], 'x', dx),
              shiftItem(h.parentheses[1], 'x', dx),
            ] as const,
          }
        : {}),
    })),
    ledgerLines: mapShiftX(col.ledgerLines, dx),
    accidentals: mapShiftX(col.accidentals, dx),
    arpeggios: mapShiftX(col.arpeggios, dx),
    dots: mapShiftX(col.dots, dx),
    restGlyph: optShiftX(col.restGlyph, dx),
    breathGlyph: optShiftX(col.breathGlyph, dx),
    tremoloGlyph: optShiftX(col.tremoloGlyph, dx),
    unBeamedStem: optShiftX(col.unBeamedStem, dx),
    unBeamedFlag: optShiftX(col.unBeamedFlag, dx),
    graceItems: mapShiftX(col.graceItems, dx),
    ...(col.acciaccaturaSlurSource
      ? {
          acciaccaturaSlurSource: {
            ...col.acciaccaturaSlurSource,
            x: col.acciaccaturaSlurSource.x + dx,
          },
        }
      : {}),
    belowLabelLocal: col.belowLabelLocal
      ? {
          ...col.belowLabelLocal,
          items: mapShiftX(col.belowLabelLocal.items, dx),
          minX: col.belowLabelLocal.minX + dx,
          maxX: col.belowLabelLocal.maxX + dx,
        }
      : col.belowLabelLocal,
    chordSymbolLocal: col.chordSymbolLocal
      ? {
          ...col.chordSymbolLocal,
          items: mapShiftX(col.chordSymbolLocal.items, dx),
          minX: col.chordSymbolLocal.minX + dx,
          maxX: col.chordSymbolLocal.maxX + dx,
        }
      : col.chordSymbolLocal,
    stemCenterXRel: col.stemCenterXRel !== null ? col.stemCenterXRel + dx : null,
    anchors: col.anchors.map((a) => ({ ...a, x: a.x + dx })),
    leftExtent: col.leftExtent + dx,
    rightExtent: col.rightExtent + dx,
  };
}

function collectColumnXRange(
  col: ColumnLayout,
  includeBreath: boolean
): { left: number; right: number } {
  let left = Infinity;
  let right = -Infinity;
  const spanX = (a: number, b: number): void => {
    left = Math.min(left, a, b);
    right = Math.max(right, a, b);
  };
  const spanB = (b: BBox): void => spanX(b.minX, b.maxX);

  for (const h of col.heads) {
    spanB(h.glyph.bbox);
    if (h.parentheses) {
      spanB(h.parentheses[0].bbox);
      spanB(h.parentheses[1].bbox);
    }
  }
  for (const ll of col.ledgerLines) spanX(ll.x1, ll.x2);
  for (const acc of col.accidentals) spanB(acc.bbox);
  for (const arp of col.arpeggios) spanB(arp.bbox);
  for (const d of col.dots) spanB(d.bbox);
  if (col.restGlyph) spanB(col.restGlyph.bbox);
  if (includeBreath && col.breathGlyph) spanB(col.breathGlyph.bbox);
  if (col.tremoloGlyph) spanB(col.tremoloGlyph.bbox);
  if (col.unBeamedFlag) spanB(col.unBeamedFlag.bbox);
  if (col.unBeamedStem) {
    const ht = col.unBeamedStem.thickness / 2;
    spanX(col.unBeamedStem.x1 - ht, col.unBeamedStem.x1 + ht);
  }
  for (const gi of col.graceItems) spanB(getItemBBox(gi));
  return { left, right };
}

export function recomputeColumnExtents(col: ColumnLayout): ColumnLayout {
  const { left, right } = collectColumnXRange(col, true);
  return {
    ...col,
    leftExtent: Number.isFinite(left) ? left : 0,
    rightExtent: Number.isFinite(right) ? right : 0,
  };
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
      const glyphs = [accs[i]!, accs[i + 1]!, accs[i + 2]!];
      units.push({ glyphs, bbox: itemsBBox(glyphs) });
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
    glyphs = mapShiftX(glyphs, -pushLeft);
    bbox = { ...bbox, minX: bbox.minX - pushLeft, maxX: bbox.maxX - pushLeft };
  }
  return { glyphs, bbox };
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
    for (const h of col.heads) {
      staticObstacles.push(h.glyph.bbox);
      if (h.parentheses) staticObstacles.push(h.parentheses[0].bbox, h.parentheses[1].bbox);
    }
    for (const ll of col.ledgerLines) staticObstacles.push(getItemBBox(ll));
    if (col.unBeamedFlag) staticObstacles.push(col.unBeamedFlag.bbox);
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
    const { minY: arpMinY, maxY: arpMaxY, maxX: arpMaxX } = itemsBBox(arps);
    let reqMaxX = arpMaxX;
    for (const obs of arpObstacles) {
      if (obs.maxY >= arpMinY - 0.1 && obs.minY <= arpMaxY + 0.1) {
        reqMaxX = Math.min(reqMaxX, obs.minX - ARPEGGIO_CONSTANTS.toObstacleGap);
      }
    }
    const dx = reqMaxX - arpMaxX;
    return dx < -1e-6 ? mapShiftX(arps, dx) : [...arps];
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
  v2: ColumnLayout
): { v1: ColumnLayout; v2: ColumnLayout } {
  if (v1.dots.length === 0 && v2.dots.length === 0) {
    return { v1, v2 };
  }

  let maxRightHeadOrFlag = -Infinity;
  for (const col of [v1, v2]) {
    for (const h of col.heads) {
      maxRightHeadOrFlag = Math.max(maxRightHeadOrFlag, h.glyph.bbox.maxX);
      if (h.parentheses) {
        maxRightHeadOrFlag = Math.max(
          maxRightHeadOrFlag,
          h.parentheses[0].bbox.maxX,
          h.parentheses[1].bbox.maxX
        );
      }
    }
    if (col.restGlyph) maxRightHeadOrFlag = Math.max(maxRightHeadOrFlag, col.restGlyph.bbox.maxX);
    if (col.unBeamedFlag) maxRightHeadOrFlag = Math.max(maxRightHeadOrFlag, col.unBeamedFlag.bbox.maxX);
  }
  const desiredMinDotX = maxRightHeadOrFlag + 0.45;

  const shiftDotGroupStartX = (dots: readonly GlyphBox[]): GlyphBox[] => {
    if (dots.length === 0) return [];
    const minX = itemsBBox(dots).minX;
    return minX < desiredMinDotX - 1e-4 ? mapShiftX(dots, desiredMinDotX - minX) : [...dots];
  };

  const v1Dots = shiftDotGroupStartX(v1.dots);
  let v2Dots = shiftDotGroupStartX(v2.dots);

  // POLY-05: Avoid identical dot Y across voices (push v1 dot up, v2 dot down)
  if (v1Dots.length > 0 && v2Dots.length > 0) {
    const takenSteps = new Set<number>(v1Dots.map((d) => Math.round(d.y * 2)));
    const resolvedStepFor = new Map<number, number>();
    const newV2Dots: GlyphBox[] = [];
    for (const dot of v2Dots) {
      const origStep = Math.round(dot.y * 2);
      let targetStep = resolvedStepFor.get(origStep);
      if (targetStep === undefined) {
        targetStep = origStep;
        if (takenSteps.has(targetStep)) {
          let cand = targetStep % 2 === 0 ? targetStep - 1 : targetStep - 2;
          while (takenSteps.has(cand)) cand -= 2;
          targetStep = cand;
        }
        takenSteps.add(targetStep);
        resolvedStepFor.set(origStep, targetStep);
      }
      newV2Dots.push(targetStep === origStep ? dot : shiftItem(dot, 'y', targetStep * 0.5 - dot.y));
    }
    v2Dots = newV2Dots;
  }

  return {
    v1: recomputeColumnExtents({ ...v1, dots: v1Dots }),
    v2: recomputeColumnExtents({ ...v2, dots: v2Dots }),
  };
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

  const maxRight = Math.max(
    collectColumnXRange(nextV1, false).right,
    collectColumnXRange(nextV2, false).right
  );
  const ensureClear = (col: ColumnLayout): ColumnLayout => {
    if (!col.breathGlyph) return recomputeColumnExtents(col);
    const gap =
      col.breathGlyph.glyphName === 'caesura'
        ? BREATH_CONSTANTS.caesuraGap
        : BREATH_CONSTANTS.commaGap;
    let bg = col.breathGlyph;
    if (Number.isFinite(maxRight) && bg.bbox.minX < maxRight + gap - 1e-6) {
      bg = shiftItem(bg, 'x', maxRight + gap - bg.bbox.minX);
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
    for (const h of col.heads) {
      boxes.push(h.glyph.bbox);
      if (h.parentheses) boxes.push(h.parentheses[0].bbox, h.parentheses[1].bbox);
    }
    if (col.restGlyph) boxes.push(col.restGlyph.bbox);
    if (col.unBeamedStem) boxes.push(getItemBBox(col.unBeamedStem));
    return boxes;
  };

  const shiftRestVoice = (col: ColumnLayout, opp: ColumnLayout, dir: 1 | -1): ColumnLayout => {
    if (col.event.kind !== 'rest' || !col.restGlyph) return col;
    const oppBoxes = collectBoxes(opp);
    let r = col.restGlyph;
    for (let iter = 0; iter < 5 && oppBoxes.some((ob) => boxesOverlap2D(r.bbox, ob, 0.15, 0.3)); iter++) {
      r = shiftItem(r, 'y', dir);
    }
    const rLedgers =
      col.event.baseDen <= 2 && dir * r.y >= 3.0 ? [buildRestLedgerLine(r, metrics)] : [];
    const dy = r.y - col.restGlyph.y;
    return recomputeColumnExtents({
      ...col,
      restGlyph: r,
      dots: col.dots.map((d) => shiftItem(d, 'y', dy)),
      ledgerLines: rLedgers,
    });
  };

  const curV1 = shiftRestVoice(v1, v2, 1);
  const curV2 = shiftRestVoice(v2, curV1, -1);

  return resolveCrossVoiceDots(curV1, curV2);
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
  let rightVoice: 'v1' | 'v2' = 'v2';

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
      Boolean(p1.parenthesized) === Boolean(p2.parenthesized) &&
      !cautionaryMismatch;

    if (canMerge) {
      // Share single head from v1 with dual provenance; keep v2 heads/anchors/stem/flag intact
      const mergedIds = [v1.event.id, v2.event.id] as const;
      const v1Accidentals =
        v1.accidentals.length === 0 && v2.accidentals.length > 0
          ? v2.accidentals.map((a) => ({ ...a, sourceIds: mergedIds }))
          : v1.accidentals.map((a) => ({ ...a, sourceIds: mergedIds }));

      const shiftGraceClear = (
        items: readonly LayoutItem[],
        avoidBox?: BBox
      ): { items: LayoutItem[]; dx: number } => {
        if (items.length === 0) return { items: [], dx: 0 };
        const box = itemsBBox(items);
        let dx = 0;
        if (v1Accidentals.length > 0 && Number.isFinite(box.maxX)) {
          const minAccLeft = itemsBBox(v1Accidentals).minX;
          const reqMax = minAccLeft - GRACE_CONSTANTS.toHostGap;
          if (Number.isFinite(reqMax) && box.maxX > reqMax) dx = reqMax - box.maxX;
        }
        if (avoidBox && Number.isFinite(avoidBox.minX)) {
          const shifted = { minX: box.minX + dx, minY: box.minY, maxX: box.maxX + dx, maxY: box.maxY };
          if (boxesOverlap2D(shifted, avoidBox, GRACE_CONSTANTS.colGap, 0.25)) {
            dx += avoidBox.minX - GRACE_CONSTANTS.colGap - shifted.maxX;
          }
        }
        return { items: dx === 0 ? [...items] : mapShiftX(items, dx), dx };
      };
      const v1GraceRes = shiftGraceClear(v1.graceItems);
      const v2GraceRes = shiftGraceClear(
        v2.graceItems,
        v1GraceRes.items.length > 0 ? itemsBBox(v1GraceRes.items) : undefined
      );
      const shiftSlurSource = (
        src: ColumnLayout['acciaccaturaSlurSource'],
        dx: number
      ): ColumnLayout['acciaccaturaSlurSource'] =>
        src && dx !== 0 ? { ...src, x: src.x + dx } : src;

      const v2Parens = v2.heads[0]?.parentheses;
      const mergedV1Heads = v1.heads.map((h) => {
        const p1Pair = h.parentheses;
        const mergedParens =
          p1Pair && v2Parens
            ? ([
                { ...(v2Parens[0].x < p1Pair[0].x ? v2Parens[0] : p1Pair[0]), sourceIds: mergedIds },
                { ...(v2Parens[1].x > p1Pair[1].x ? v2Parens[1] : p1Pair[1]), sourceIds: mergedIds },
              ] as const)
            : p1Pair
              ? ([
                  { ...p1Pair[0], sourceIds: mergedIds },
                  { ...p1Pair[1], sourceIds: mergedIds },
                ] as const)
              : undefined;
        return {
          ...h,
          glyph: { ...h.glyph, sourceIds: mergedIds },
          ...(mergedParens ? { parentheses: mergedParens } : {}),
        };
      });
      const sharedMergedParens = mergedV1Heads[0]?.parentheses;
      v1 = recomputeColumnExtents({
        ...v1,
        heads: mergedV1Heads,
        accidentals: v1Accidentals,
        ledgerLines: v1.ledgerLines.map((l) => ({ ...l, sourceIds: mergedIds })),
        dots: v1.dots.map((d) => ({ ...d, sourceIds: mergedIds })),
        graceItems: v1GraceRes.items,
        ...(v1.acciaccaturaSlurSource
          ? { acciaccaturaSlurSource: shiftSlurSource(v1.acciaccaturaSlurSource, v1GraceRes.dx) }
          : {}),
      });
      v2 = recomputeColumnExtents({
        ...v2,
        heads: v2.heads.map((h) => ({
          ...h,
          ...(sharedMergedParens ? { parentheses: sharedMergedParens } : {}),
        })),
        accidentals: [],
        ledgerLines: [],
        dots: [],
        graceItems: v2GraceRes.items,
        ...(v2.acciaccaturaSlurSource
          ? { acciaccaturaSlurSource: shiftSlurSource(v2.acciaccaturaSlurSource, v2GraceRes.dx) }
          : {}),
        unisonMergedIntoV1: true,
      });
    } else {
      let right = headsXRange(v1.heads).maxX;
      const flag = v1.unBeamedFlag?.bbox;
      const head = v2.heads[0]!.glyph.bbox;
      if (flag && flag.minY < head.maxY + 0.05 && flag.maxY > head.minY - 0.05) {
        right = Math.max(right, flag.maxX);
      }
      v2 = shiftColumnLocalX(v2, right - head.minX + 0.1);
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
    rightVoice = 'v1';
    v1 = shiftColumnLocalX(
      v1,
      headsXRange(v2.heads).maxX - headsXRange(v1.heads).minX + 0.15
    );
  }

  if (!v2.unisonMergedIntoV1) {
    const collectParenAndObs = (col: ColumnLayout): { parens: BBox[]; obs: BBox[] } => {
      const parens: BBox[] = [];
      const obs: BBox[] = [];
      for (const h of col.heads) {
        obs.push(h.glyph.bbox);
        if (h.parentheses) {
          parens.push(h.parentheses[0].bbox, h.parentheses[1].bbox);
          obs.push(h.parentheses[0].bbox, h.parentheses[1].bbox);
        }
      }
      for (const ll of col.ledgerLines) obs.push(getItemBBox(ll));
      if (col.unBeamedStem) obs.push(getItemBBox(col.unBeamedStem));
      else if (col.isBeamed && col.stemCenterXRel !== null && col.stemDir !== null) {
        const ht = metrics.engravingDefaults.stemThickness / 2;
        const isUp = col.stemDir === 'up';
        obs.push({
          minX: col.stemCenterXRel - ht,
          maxX: col.stemCenterXRel + ht,
          minY: isUp ? col.heads[0]!.y : -Infinity,
          maxY: isUp ? Infinity : col.heads[col.heads.length - 1]!.y,
        });
      }
      if (col.unBeamedFlag) obs.push(col.unBeamedFlag.bbox);
      return { parens, obs };
    };

    const g = PAREN_CONSTANTS.opticalGapSp;
    for (let iter = 0; iter < 8; iter++) {
      const leftCol = rightVoice === 'v2' ? v1 : v2;
      const rightCol = rightVoice === 'v2' ? v2 : v1;
      const L = collectParenAndObs(leftCol);
      const R = collectParenAndObs(rightCol);
      if (L.parens.length === 0 && R.parens.length === 0) break;

      let reqShift = 0;
      const checkPair = (p: BBox, opp: BBox, pOnLeft: boolean): void => {
        if (p.maxY <= opp.minY || p.minY >= opp.maxY) return;
        if (p.maxX <= opp.minX - g + 1e-9 || p.minX >= opp.maxX + g - 1e-9) return;
        const need = pOnLeft ? p.maxX + g - opp.minX : opp.maxX + g - p.minX;
        if (need > reqShift) reqShift = need;
      };
      for (const p of L.parens) for (const opp of R.obs) checkPair(p, opp, true);
      for (const p of R.parens) for (const opp of L.obs) checkPair(p, opp, false);
      if (reqShift <= 1e-6) break;
      if (rightVoice === 'v2') v2 = shiftColumnLocalX(v2, reqShift);
      else v1 = shiftColumnLocalX(v1, reqShift);
    }
  }

  const accRes = resolveCrossVoiceAccidentals(v1, v2);
  const dotRes = resolveCrossVoiceDots(accRes.v1, accRes.v2);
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

export function resolveVisualStaffCollisions(cols: readonly ColumnLayout[], metrics: SmuflMetrics): ColumnLayout[] {
  const placed = [...cols];
  let up = cols.findIndex((col) => col.stemDir === 'up');
  let down = cols.findIndex((col) => col.stemDir === 'down');
  if ((up < 0 || down < 0) && cols.length > 1 && cols.slice(0, 2).some((col) => col.restGlyph)) {
    up = 0;
    down = 1;
  }
  let right = -Infinity;
  if (up >= 0 && down >= 0) {
    const pair = resolveVoicePairCollision(cols[up]!, cols[down]!, metrics);
    placed[up] = pair.v1;
    placed[down] = pair.v2;
    right = Math.max(pair.v1.rightExtent, pair.v2.rightExtent);
  }
  for (let i = 0; i < placed.length; i++) {
    if (up >= 0 && down >= 0 && (i === up || i === down)) continue;
    const col = placed[i]!;
    const dx = Math.max(0, right + 0.25 - col.leftExtent);
    placed[i] = shiftColumnLocalX(col, dx);
    right = placed[i]!.rightExtent;
  }
  return placed;
}

/** Express link geometry in another staff's coordinate frame. */
export function shiftColumnForLink(col: ColumnLayout, dy: number): ColumnLayout {
  const move = <T extends LayoutItem>(item: T) => shiftItem(item, 'y', dy);
  return {
    ...col,
    heads: col.heads.map((h) => ({
      ...h, y: h.y + dy, glyph: move(h.glyph),
      ...(h.parentheses ? { parentheses: [move(h.parentheses[0]), move(h.parentheses[1])] as const } : {}),
    })),
    accidentals: col.accidentals.map(move),
    dots: col.dots.map(move),
    ledgerLines: col.ledgerLines.map(move),
    restGlyph: col.restGlyph && move(col.restGlyph),
    breathGlyph: col.breathGlyph && move(col.breathGlyph),
    tremoloGlyph: col.tremoloGlyph && move(col.tremoloGlyph),
    graceItems: col.graceItems.map(move),
    unBeamedStem: col.unBeamedStem && move(col.unBeamedStem),
    unBeamedFlag: col.unBeamedFlag && move(col.unBeamedFlag),
  };
}
