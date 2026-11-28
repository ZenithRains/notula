import type { SlurLinkIR, TieLinkIR } from '../ir/types.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { getItemBBox, resolveHighlightColor } from './annotations.js';
import type {
  BezierCurveShape,
  BBox,
  ColumnLayout,
  GlyphBox,
  LineShape,
  Point,
  PolygonShape,
  PositionedHead,
} from './types.js';

export const TIE_SLUR_CONSTANTS = {
  tieHorizontalGap: 0.25,
  tieVerticalOffset: 0.35,
  slurStemClearance: 0.45,
  slurHeadClearance: 0.7,
  slurCollisionPad: 0.28,
} as const;

export const CROSS_SYSTEM_CONSTANTS = {
  incomingEdgePad: 0.45,
  minIncomingTieSpan: 1.15,
  outgoingBarlinePad: 0.20,
  minIncomingSlurSpan: 1.10,
} as const;

export function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  const b0 = u2 * u;
  const b1 = 3 * u2 * t;
  const b2 = 3 * u * t2;
  const b3 = t2 * t;
  return {
    x: b0 * p0.x + b1 * p1.x + b2 * p2.x + b3 * p3.x,
    y: b0 * p0.y + b1 * p1.y + b2 * p2.y + b3 * p3.y,
  };
}

export function buildVariableBezier(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  dir: 1 | -1,
  endThickness: number,
  midThickness: number
): BezierCurveShape | null {
  const vx = p3.x - p0.x;
  const vy = p3.y - p0.y;
  const L = Math.hypot(vx, vy);
  if (!Number.isFinite(L) || L <= 1e-4 || vx <= 0.2) {
    return null;
  }

  const tx = vx / L;
  const ty = vy / L;

  // TIE-04 zero-self-intersection precondition: monotonic chord-axis projection
  const s1 = (p1.x - p0.x) * tx + (p1.y - p0.y) * ty;
  const s2 = (p2.x - p0.x) * tx + (p2.y - p0.y) * ty;
  if (s1 < -1e-6 || s2 < s1 - 1e-6 || s2 > L + 1e-6) {
    return null;
  }

  // Constant unit normal pointing toward arc exterior
  return tieRibbon(p0, p1, p2, p3, dir * (-vy / L), dir * (vx / L), endThickness, midThickness);
}

function tieRibbon(
  p0: Point, p1: Point, p2: Point, p3: Point,
  nx: number, ny: number, endThickness: number, midThickness: number
): BezierCurveShape {
  const halfE = endThickness / 2;
  const controlThickness = (midThickness - 0.25 * endThickness) / 0.75;
  const halfC = controlThickness / 2;

  const shift = (pt: Point, dist: number): Point => ({
    x: pt.x + nx * dist,
    y: pt.y + ny * dist,
  });

  return {
    kind: 'bezierPath',
    role: 'tie',
    outer: [shift(p0, halfE), shift(p1, halfC), shift(p2, halfC), shift(p3, halfE)],
    inner: [shift(p0, -halfE), shift(p1, -halfC), shift(p2, -halfC), shift(p3, -halfE)],
  };
}

function detourTie(
  start: Point, end: Point, boxes: readonly BBox[], side: 1 | -1,
  vertical: boolean, endT: number, midT: number
): { curve: BezierCurveShape; lift: number } | undefined {
  // The chord progresses linearly along one axis, with a parabolic bow along the other.
  const a = vertical ? start.y : start.x;
  const b = vertical ? end.y : end.x;
  if (Math.abs(b - a) < 0.001) return undefined;
  const c = side * (vertical ? start.x : start.y);
  const d = side * (vertical ? end.x : end.y);
  // Budget for the thickest part of the ribbon as well as clearance from beam ink.
  const pad = 0.1 + Math.max(endT, (midT - 0.25 * endT) / 0.75) / 2;
  const bow = (t: number) => 4 * t * (1 - t);
  let lift = vertical ? 0 : 0.55;
  let previous: number;
  do {
    previous = lift;
    for (const box of boxes) {
      const p = ((vertical ? box.minY : box.minX) - a) / (b - a);
      const q = ((vertical ? box.maxY : box.maxX) - a) / (b - a);
      const t0 = Math.max(0, Math.min(p, q));
      const t1 = Math.min(1, Math.max(p, q));
      if (t0 > t1) continue;
      const lo = side * (vertical ? box.minX : box.minY);
      const hi = side * (vertical ? box.maxX : box.maxY);
      const near = Math.min(lo, hi) - pad;
      const far = Math.max(lo, hi) + pad;
      const at = (t: number) => c + (d - c) * t + lift * bow(t);
      const peak = Math.max(t0, Math.min(t1, lift ? 0.5 + (d - c) / (8 * lift) : d >= c ? t1 : t0));
      if (at(peak) <= near) continue;
      // Concavity puts the minimum over this beam's interval at one of its ends.
      for (const t of [t0, t1]) {
        const need = far - c - (d - c) * t;
        if (need > 0) {
          if (bow(t) <= 1e-6) return undefined;
          lift = Math.max(lift, need / bow(t));
        }
      }
    }
  } while (lift > previous);

  const control = (t: number): Point => {
    const along = a + (b - a) * t;
    const across = side * (c + (d - c) * t + 4 * lift / 3);
    return vertical ? { x: across, y: along } : { x: along, y: across };
  };
  return { curve: tieRibbon(start, control(1 / 3), control(2 / 3), end,
    vertical ? side : 0, vertical ? 0 : side, endT, midT), lift };
}

function resolveTieHeadEdgeX(
  entry: { col: ColumnLayout; x: number },
  head: { readonly glyph: GlyphBox; readonly y: number; readonly staffStep: number; readonly parentheses?: readonly [GlyphBox, GlyphBox] },
  side: 'left' | 'right'
): number {
  const isLeft = side === 'left';
  let edgeX = entry.x + (isLeft ? head.glyph.bbox.maxX : head.glyph.bbox.minX);
  for (const h of entry.col.heads) {
    if (Math.abs(h.staffStep - head.staffStep) <= 1) {
      edgeX = isLeft
        ? Math.max(edgeX, entry.x + h.glyph.bbox.maxX)
        : Math.min(edgeX, entry.x + h.glyph.bbox.minX);
    }
    if (
      h.parentheses &&
      (Math.abs(h.staffStep - head.staffStep) <= 1 ||
        (h.parentheses[0].bbox.minY <= head.y + 0.65 && h.parentheses[0].bbox.maxY >= head.y - 0.65))
    ) {
      edgeX = isLeft
        ? Math.max(edgeX, entry.x + h.parentheses[1].bbox.maxX)
        : Math.min(edgeX, entry.x + h.parentheses[0].bbox.minX);
    }
  }
  if (isLeft) {
    for (const d of entry.col.dots) {
      if (Math.abs(d.y - head.y) <= 0.6) edgeX = Math.max(edgeX, entry.x + d.bbox.maxX);
    }
  }
  return edgeX;
}

function findTieHead(
  col: ColumnLayout,
  diatonicPitch: number
): { rank: number; head: PositionedHead } | undefined {
  if (col.event.kind !== 'notes') return undefined;
  const rank = [...col.event.notes]
    .sort((a, b) => a.diatonicPitch - b.diatonicPitch)
    .findIndex((n) => n.diatonicPitch === diatonicPitch);
  const head = col.heads[rank];
  return rank >= 0 && head ? { rank, head } : undefined;
}

function buildTieCurve(
  x0: number,
  y0: number,
  x3: number,
  y3: number,
  dir: 1 | -1,
  endT: number,
  midT: number,
  tieTag: string | undefined,
  palette?: Readonly<Record<string, string>>,
  beams: readonly BBox[] = [],
  detourX?: readonly [number, number]
): BezierCurveShape | null {
  const spanX = x3 - x0;
  let archH = Math.max(0.55, Math.min(1.35, 0.45 + 0.08 * spanX));
  // TIE-03: midpoint staff-line avoidance
  const yPeak = (y0 + y3) / 2 + dir * archH;
  for (const L of [-2, -1, 0, 1, 2]) {
    if (Math.abs(yPeak - L) <= 0.12) {
      archH += 0.22;
      break;
    }
  }
  const lift = (4 / 3) * archH;
  const p0: Point = { x: x0, y: y0 };
  const p3: Point = { x: x3, y: y3 };
  const p1: Point = { x: x0 + spanX * 0.25, y: y0 + (y3 - y0) * 0.25 + dir * lift };
  const p2: Point = { x: x0 + spanX * 0.75, y: y0 + (y3 - y0) * 0.75 + dir * lift };
  const tieColor = resolveHighlightColor(tieTag, palette);
  let curve = buildVariableBezier(p0, p1, p2, p3, dir, endT, midT);
  if (curve && beams.length > 0) {
    const bounds = getItemBBox(curve);
    if (beams.some((b) => b.minX <= bounds.maxX && b.maxX >= bounds.minX &&
        b.minY <= bounds.maxY && b.maxY >= bounds.minY)) {
      const alternatives = [];
      for (const side of [dir, -dir as 1 | -1]) {
        const dy = (side - dir) * TIE_SLUR_CONSTANTS.tieVerticalOffset;
        alternatives.push(detourTie({ x: x0, y: y0 + dy }, { x: x3, y: y3 + dy },
          beams, side, false, endT, midT));
        if (detourX) {
          // Keep the tie on the outer side of the stem at the beam tip.
          const start = { x: side === 1 ? x0 : detourX[0], y: y0 };
          const end = { x: side === 1 ? detourX[1] : x3, y: y3 };
          alternatives.push(detourTie(start, end, beams, side, true, endT, midT));
        }
      }
      const detour = alternatives.filter((candidate) => candidate !== undefined)
        .sort((a, b) => a.lift - b.lift)[0];
      if (detour) curve = detour.curve;
    }
  }
  return curve ? { ...curve, color: tieColor, highlightTag: tieTag } : null;
}

export function computeTieGroupDirections(
  ties: readonly TieLinkIR[],
  columnsById: ReadonlyMap<string, { col: ColumnLayout; x: number }>
): Map<string, 1 | -1> {
  const result = new Map<string, 1 | -1>();
  if (ties.length === 0) return result;

  interface MatchedTie {
    readonly link: TieLinkIR;
    readonly fromCol: ColumnLayout;
    readonly toCol: ColumnLayout;
    readonly leftHeadStep: number;
    readonly fromRank: number;
  }

  const grouped = new Map<string, MatchedTie[]>();
  for (const link of ties) {
    const fromEntry = columnsById.get(link.fromEventId);
    const toEntry = columnsById.get(link.toEventId);
    if (!fromEntry || !toEntry) continue;
    const fromMatch = findTieHead(fromEntry.col, link.diatonicPitch);
    const toMatch = findTieHead(toEntry.col, link.diatonicPitch);
    if (!fromMatch || !toMatch) continue;

    const key = `${link.fromEventId}->${link.toEventId}`;
    const arr = grouped.get(key) ?? [];
    arr.push({
      link,
      fromCol: fromEntry.col,
      toCol: toEntry.col,
      leftHeadStep: fromMatch.head.staffStep,
      fromRank: fromMatch.rank,
    });
    grouped.set(key, arr);
  }

  for (const group of grouped.values()) {
    const sorted = [...group].sort((a, b) => b.link.diatonicPitch - a.link.diatonicPitch);
    const k = sorted.length;
    if (k > 1) {
      const upCount = Math.ceil(k / 2);
      for (let idx = 0; idx < k; idx++) {
        const item = sorted[idx]!;
        const dir: 1 | -1 = idx < upCount ? 1 : -1;
        result.set(`${item.link.fromEventId}->${item.link.toEventId}:${item.link.diatonicPitch}`, dir);
      }
    } else {
      const item = sorted[0]!;
      const { fromCol, toCol, leftHeadStep, fromRank, link } = item;
      let dir: 1 | -1;
      if (fromCol.stemRole === 'up' || fromCol.stemRole === 'down') {
        dir = fromCol.stemRole === 'up' ? 1 : -1;
      } else if (fromCol.heads.length >= 2) {
        const hc = fromCol.heads.length;
        dir = fromRank === hc - 1 ? 1 : fromRank === 0 ? -1 : fromRank >= hc / 2 ? 1 : -1;
      } else if (fromCol.stemDir !== null || toCol.stemDir !== null) {
        dir =
          fromCol.stemDir !== null && toCol.stemDir !== null
            ? fromCol.stemDir === toCol.stemDir
              ? fromCol.stemDir === 'up'
                ? -1
                : 1
              : 1
            : (fromCol.stemDir ?? toCol.stemDir) === 'up'
              ? -1
              : 1;
      } else {
        dir = leftHeadStep >= 0 ? 1 : -1;
      }
      result.set(`${link.fromEventId}->${link.toEventId}:${link.diatonicPitch}`, dir);
    }
  }

  return result;
}

export function layoutTies(
  ties: readonly TieLinkIR[],
  columnsById: ReadonlyMap<string, { col: ColumnLayout; x: number }>,
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>,
  beams: readonly BBox[] = []
): BezierCurveShape[] {
  if (ties.length === 0) return [];
  const endT = metrics.engravingDefaults.tieEndpointThickness;
  const midT = metrics.engravingDefaults.tieMidpointThickness;
  const dirMap = computeTieGroupDirections(ties, columnsById);

  const shapes: BezierCurveShape[] = [];

  for (const link of ties) {
    const dir = dirMap.get(`${link.fromEventId}->${link.toEventId}:${link.diatonicPitch}`);
    if (dir === undefined) continue;

    const fromEntry = columnsById.get(link.fromEventId);
    const toEntry = columnsById.get(link.toEventId);
    if (!fromEntry || !toEntry || fromEntry.col.event.kind !== 'notes' || toEntry.col.event.kind !== 'notes') {
      continue;
    }

    const leftHead = findTieHead(fromEntry.col, link.diatonicPitch)?.head;
    const rightHead = findTieHead(toEntry.col, link.diatonicPitch)?.head;
    if (!leftHead || !rightHead) continue;

    const leftEdgeX = resolveTieHeadEdgeX(fromEntry, leftHead, 'left');
    const rightEdgeX = resolveTieHeadEdgeX(toEntry, rightHead, 'right');

    let x0 = leftEdgeX + TIE_SLUR_CONSTANTS.tieHorizontalGap;
    let x3 = rightEdgeX - TIE_SLUR_CONSTANTS.tieHorizontalGap;
    if (x3 - x0 < 0.4) {
      const mid = (leftEdgeX + rightEdgeX) / 2;
      x0 = mid - 0.25;
      x3 = mid + 0.25;
    }

    const fromPitch = fromEntry.col.event.notes.find((n) => n.diatonicPitch === link.diatonicPitch);
    const toPitch = toEntry.col.event.notes.find((n) => n.diatonicPitch === link.diatonicPitch);
    const tieTag =
      fromPitch?.highlight && fromPitch.highlight === toPitch?.highlight
        ? fromPitch.highlight
        : undefined;

    const gap = TIE_SLUR_CONSTANTS.tieHorizontalGap;
    const yOffset = dir * TIE_SLUR_CONSTANTS.tieVerticalOffset;
    const curve = buildTieCurve(
      x0,
      leftHead.y + yOffset,
      x3,
      rightHead.y + yOffset,
      dir,
      endT,
      midT,
      tieTag,
      palette,
      beams,
      beams.length && leftHead.y !== rightHead.y ? [
        resolveTieHeadEdgeX(fromEntry, leftHead, 'right') - gap,
        resolveTieHeadEdgeX(toEntry, rightHead, 'left') + gap,
      ] : undefined
    );
    if (curve) shapes.push(curve);
  }

  return shapes;
}

interface SlurObstacle {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly eventId?: string;
}

interface InnerArticulationBox {
  readonly bbox: BBox;
  readonly eventId: string;
  readonly side: 'above' | 'below';
}

export function buildSlurControls(a: Point, b: Point, dir: 1 | -1, h: number, steep = false): [Point, Point] {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const L = Math.hypot(vx, vy);
  const nx = dir * (-vy / L);
  const ny = dir * (vx / L);
  const lift = steep ? Math.min(4 / 3 * h, vx / (4 * Math.abs(nx))) : 4 / 3 * h;
  return [
    { x: a.x + vx * 0.25 + nx * lift, y: a.y + vy * 0.25 + ny * lift },
    { x: a.x + vx * 0.75 + nx * lift, y: a.y + vy * 0.75 + ny * lift },
  ];
}

function resolveSlurEndpointAnchor(
  entry: { col: ColumnLayout; x: number },
  dir: 1 | -1,
  beamedStems: readonly LineShape[],
  innerArticulationBoxes: readonly InnerArticulationBox[],
  endT: number
): Point {
  const col = entry.col;
  const headCenterX =
    entry.x +
    (col.heads.length > 0
      ? (col.heads[0]!.glyph.bbox.minX + col.heads[0]!.glyph.bbox.maxX) / 2
      : 0.59);
  const outerHeadY =
    col.heads.length > 0
      ? dir === 1
        ? col.heads[col.heads.length - 1]!.y
        : col.heads[0]!.y
      : 0;
  const matchingStem =
    col.stemDir !== null &&
    ((dir === 1 && col.stemDir === 'up') || (dir === -1 && col.stemDir === 'down'));

  let anchor: Point;
  if (matchingStem && col.stemCenterXRel !== null) {
    const stemX = entry.x + col.stemCenterXRel;
    let stemEndY = outerHeadY + dir * 3.5;
    if (col.unBeamedStem) {
      stemEndY = col.unBeamedStem.y2;
    } else {
      const bs = beamedStems.find((st) => st.sourceId === col.event.id);
      if (bs) stemEndY = bs.y2;
    }
    anchor = { x: stemX, y: stemEndY + dir * TIE_SLUR_CONSTANTS.slurStemClearance };
  } else {
    anchor = { x: headCenterX, y: outerHeadY + dir * TIE_SLUR_CONSTANTS.slurHeadClearance };
  }

  const slurSide: 'above' | 'below' = dir === 1 ? 'above' : 'below';
  let liftedY = anchor.y;
  const liftPast = (minY: number, maxY: number): void => {
    const pad = TIE_SLUR_CONSTANTS.slurCollisionPad + endT / 2;
    liftedY = dir === 1 ? Math.max(liftedY, maxY + pad) : Math.min(liftedY, minY - pad);
  };
  if (col.stemDir === null && col.tremoloGlyph) {
    if ((dir === 1 && col.tremoloGlyph.y > outerHeadY) || (dir === -1 && col.tremoloGlyph.y < outerHeadY)) {
      liftPast(col.tremoloGlyph.bbox.minY, col.tremoloGlyph.bbox.maxY);
    }
  }
  for (const h of col.heads) {
    if (h.parentheses) {
      for (const p of h.parentheses) liftPast(p.bbox.minY, p.bbox.maxY);
    }
  }
  for (const box of innerArticulationBoxes) {
    if (box.eventId === col.event.id && box.side === slurSide) {
      liftPast(box.bbox.minY, box.bbox.maxY);
    }
  }
  return { x: anchor.x, y: liftedY };
}

function pushShiftedBBox(
  out: SlurObstacle[],
  b: BBox,
  dx: number,
  eventId?: string
): void {
  out.push({
    minX: b.minX + dx,
    maxX: b.maxX + dx,
    minY: b.minY,
    maxY: b.maxY,
    ...(eventId !== undefined ? { eventId } : {}),
  });
}

function collectColumnSlurObstacles(
  cols: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  beamedStems: readonly LineShape[],
  exemptId?: string
): SlurObstacle[] {
  const out: SlurObstacle[] = [];
  for (const entry of cols) {
    const id = entry.col.event.id;
    if (exemptId && id === exemptId) continue;
    for (const h of entry.col.heads) {
      pushShiftedBBox(out, h.glyph.bbox, entry.x, id);
      if (h.parentheses) {
        pushShiftedBBox(out, h.parentheses[0].bbox, entry.x, id);
        pushShiftedBBox(out, h.parentheses[1].bbox, entry.x, id);
      }
    }
    for (const ll of entry.col.ledgerLines) pushShiftedBBox(out, getItemBBox(ll), entry.x, id);
    for (const acc of entry.col.accidentals) pushShiftedBBox(out, acc.bbox, entry.x, id);
    for (const dot of entry.col.dots) pushShiftedBBox(out, dot.bbox, entry.x, id);
    for (const opt of [
      entry.col.unBeamedFlag,
      entry.col.restGlyph,
      entry.col.breathGlyph,
      entry.col.tremoloGlyph,
    ]) {
      if (opt) pushShiftedBBox(out, opt.bbox, entry.x, id);
    }
    for (const gi of entry.col.graceItems) {
      if (gi.kind === 'glyph' || gi.kind === 'line') {
        pushShiftedBBox(out, getItemBBox(gi), entry.x);
      }
    }
    if (entry.col.unBeamedStem) {
      const s = entry.col.unBeamedStem;
      out.push({
        minX: s.x1 - s.thickness / 2 + entry.x,
        maxX: s.x1 + s.thickness / 2 + entry.x,
        minY: Math.min(s.y1, s.y2),
        maxY: Math.max(s.y1, s.y2),
        eventId: id,
      });
    }
  }
  for (const s of beamedStems) {
    if (exemptId && s.sourceId === exemptId) continue;
    out.push({
      minX: s.x1 - s.thickness / 2,
      maxX: s.x1 + s.thickness / 2,
      minY: Math.min(s.y1, s.y2),
      maxY: Math.max(s.y1, s.y2),
      ...(s.sourceId !== undefined ? { eventId: s.sourceId } : {}),
    });
  }
  return out;
}

function collectAllSlurObstacles(
  cols: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  beamedStems: readonly LineShape[],
  beams: readonly PolygonShape[],
  tupletBoxes: readonly BBox[],
  innerArticulationBoxes: readonly InnerArticulationBox[],
  tieShapes: readonly BezierCurveShape[] = [],
  exemptId?: string
): SlurObstacle[] {
  const obsList = collectColumnSlurObstacles(cols, beamedStems, exemptId);
  for (const b of beams) {
    if (b.points.length > 0) obsList.push(getItemBBox(b));
  }
  for (const tb of tupletBoxes) obsList.push(tb);
  for (const t of tieShapes) obsList.push(getItemBBox(t));
  // Inner articulations are NEVER exempted on endpoint notes
  for (const innerBox of innerArticulationBoxes) obsList.push(innerBox.bbox);
  return obsList;
}

function liftSlurCurveOverObstacles(
  p0Init: Point,
  p3Init: Point,
  dir: 1 | -1,
  archInit: number,
  endT: number,
  midT: number,
  allObstacles: readonly SlurObstacle[],
  exemptA?: string,
  exemptB?: string,
  betweenStaves = false
): { p0: Point; p1: Point; p2: Point; p3: Point; archH: number } {
  let p0 = p0Init;
  let p3 = p3Init;
  let archH = archInit;
  // One-sided clearance can pull a steep slur's endpoints past adjacent staves.
  // Keep these anchors fixed and limit the normal bow to the horizontal span.
  const steep = betweenStaves && Math.abs(p3.y - p0.y) > p3.x - p0.x;
  let [p1, p2] = buildSlurControls(p0, p3, dir, archH, steep);
  const ctrlHalfT = ((midT - 0.25 * endT) / 0.75) / 2;
  const endHalfT = endT / 2;

  for (let iter = 0; iter < 16; iter++) {
    const vx = p3.x - p0.x;
    const vy = p3.y - p0.y;
    const span = Math.hypot(vx, vy);
    if (span <= 1e-4) break;
    const nx = dir * (-vy / span);
    const ny = dir * (vx / span);
    const polyMinX = Math.min(p0.x, p1.x, p2.x, p3.x) - 0.15;
    const polyMaxX = Math.max(p0.x, p1.x, p2.x, p3.x) + 0.15;
    const steps = Math.max(96, Math.ceil(span * 16), Math.ceil((polyMaxX - polyMinX) * 16));
    let maxDeficit = 0;
    let leftDeficit = 0;
    let rightDeficit = 0;
    let midDeficit = 0;

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      const pt = cubicPoint(p0, p1, p2, p3, t);
      const halfT = endHalfT * (u * u * u + t * t * t) + ctrlHalfT * (3 * u * t);
      const innerPt = { x: pt.x - nx * halfT, y: pt.y - ny * halfT };
      const probeY = dir === 1 ? Math.min(pt.y, innerPt.y) : Math.max(pt.y, innerPt.y);

      for (const obs of allObstacles) {
        if ((exemptA && obs.eventId === exemptA) || (exemptB && obs.eventId === exemptB)) continue;
        if (obs.maxX < polyMinX || obs.minX > polyMaxX) continue;
        const hitsX =
          (pt.x >= obs.minX - 0.1 && pt.x <= obs.maxX + 0.1) ||
          (innerPt.x >= obs.minX - 0.1 && innerPt.x <= obs.maxX + 0.1);
        if (!hitsX) continue;
        const deficit =
          dir === 1
            ? obs.maxY + TIE_SLUR_CONSTANTS.slurCollisionPad - probeY
            : probeY - (obs.minY - TIE_SLUR_CONSTANTS.slurCollisionPad);
        if (deficit > 0) {
          if (deficit > maxDeficit) maxDeficit = deficit;
          if (t <= 0.35 && deficit > leftDeficit) leftDeficit = deficit;
          if (t >= 0.65 && deficit > rightDeficit) rightDeficit = deficit;
          if (t > 0.12 && t < 0.88 && deficit > midDeficit) midDeficit = deficit;
        }
      }
    }

    if (maxDeficit <= 0.01) break;
    if (steep) {
      archH += midDeficit;
      [p1, p2] = buildSlurControls(p0, p3, dir, archH, true);
      break;
    }
    if (leftDeficit > 0) p0 = { x: p0.x, y: p0.y + dir * leftDeficit * 0.9 };
    if (rightDeficit > 0) p3 = { x: p3.x, y: p3.y + dir * rightDeficit * 0.9 };
    if (midDeficit > 0) {
      const nyScale = Math.max(0.35, Math.abs(vx) / span);
      archH += (midDeficit * 1.35) / nyScale;
      if (leftDeficit === 0 && rightDeficit === 0) {
        p0 = { x: p0.x, y: p0.y + dir * midDeficit * 0.25 };
        p3 = { x: p3.x, y: p3.y + dir * midDeficit * 0.25 };
      }
    }
    [p1, p2] = buildSlurControls(p0, p3, dir, archH);
  }

  return { p0, p1, p2, p3, archH };
}

export function layoutSlurs(
  slurs: readonly SlurLinkIR[],
  columnsInOrder: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  beams: readonly PolygonShape[],
  beamedStems: readonly LineShape[],
  tupletBoxes: readonly BBox[],
  metrics: SmuflMetrics,
  innerArticulationBoxes: readonly InnerArticulationBox[] = [],
  getCrossStaffDirection?: (fromEventId: string, toEventId: string) => 1 | -1 | 'between' | undefined
): BezierCurveShape[] {
  if (slurs.length === 0) return [];
  const endT = metrics.engravingDefaults.slurEndpointThickness;
  const midT = metrics.engravingDefaults.slurMidpointThickness;

  const idxById = new Map<string, number>();
  columnsInOrder.forEach((c, i) => idxById.set(c.col.event.id, i));

  const allObstacles = collectAllSlurObstacles(
    columnsInOrder,
    beamedStems,
    beams,
    tupletBoxes,
    innerArticulationBoxes
  );

  const shapes: BezierCurveShape[] = [];

  for (const slur of slurs) {
    const startIdx = idxById.get(slur.fromEventId);
    const endIdx = idxById.get(slur.toEventId);
    if (startIdx === undefined || endIdx === undefined || endIdx <= startIdx) continue;

    const startEntry = columnsInOrder[startIdx]!;
    const endEntry = columnsInOrder[endIdx]!;
    const spannedCols = columnsInOrder.slice(startIdx, endIdx + 1).map((e) => e.col);
    // SLUR-02 / SLUR-05: voice-aware slur direction; never let interleaved opposite voice flip dir
    const staffDirection = getCrossStaffDirection?.(slur.fromEventId, slur.toEventId);
    const dir = typeof staffDirection === 'number' ? staffDirection : computeSlurDirection(spannedCols);

    const p0Raw = resolveSlurEndpointAnchor(startEntry, dir, beamedStems, innerArticulationBoxes, endT);
    const p3Raw = resolveSlurEndpointAnchor(endEntry, dir, beamedStems, innerArticulationBoxes, endT);
    if (p3Raw.x - p0Raw.x <= 0.25) continue;

    const archInit = Math.max(0.85, Math.min(2.8, 0.65 + 0.14 * Math.hypot(p3Raw.x - p0Raw.x, p3Raw.y - p0Raw.y)));
    const { p0, p1, p2, p3 } = liftSlurCurveOverObstacles(
      p0Raw,
      p3Raw,
      dir,
      archInit,
      endT,
      midT,
      allObstacles,
      slur.fromEventId,
      slur.toEventId,
      staffDirection === 'between'
    );

    const bezier = buildVariableBezier(p0, p1, p2, p3, dir, endT, midT);
    if (bezier) {
      shapes.push({ ...bezier, role: 'slur' });
    }
  }

  return shapes;
}

function filterSlurVoiceColumns(spanned: readonly ColumnLayout[]): readonly ColumnLayout[] {
  if (spanned.length === 0) return spanned;
  const startCol = spanned[0]!;
  const endCol = spanned[spanned.length - 1]!;
  const anchorVoiceId = startCol.event.voiceId ?? endCol.event.voiceId;
  if (anchorVoiceId !== undefined) {
    const sameVoice = spanned.filter((c) => c.event.voiceId === anchorVoiceId);
    if (sameVoice.length > 0) return sameVoice;
  }
  const anchorRole =
    startCol.stemRole === 'up' || startCol.stemRole === 'down'
      ? startCol.stemRole
      : endCol.stemRole === 'up' || endCol.stemRole === 'down'
        ? endCol.stemRole
        : undefined;
  if (anchorRole !== undefined) {
    const sameRole = spanned.filter((c) => c.stemRole === anchorRole);
    if (sameRole.length > 0) return sameRole;
    return [startCol, endCol];
  }
  return spanned;
}

export function computeSlurDirection(
  spannedOrFrom: readonly ColumnLayout[] | ColumnLayout,
  toCol?: ColumnLayout
): 1 | -1 {
  const spanned: readonly ColumnLayout[] = Array.isArray(spannedOrFrom)
    ? spannedOrFrom
    : toCol
      ? [spannedOrFrom, toCol]
      : [spannedOrFrom];
  const voiceCols = filterSlurVoiceColumns(spanned);
  const forcedRole = voiceCols.find((c) => c.stemRole === 'up' || c.stemRole === 'down')?.stemRole;
  if (forcedRole === 'up') return 1;
  if (forcedRole === 'down') return -1;
  const noteDirs = voiceCols
    .map((c) => c.stemDir)
    .filter((d): d is 'up' | 'down' => d !== null);
  if (noteDirs.length > 0 && noteDirs.every((d) => d === 'up')) {
    return -1;
  }
  return 1;
}

/**
 * SYS-04: Cross-system split Tie half renderer (outgoing to right barline, incoming from courtesy preamble).
 */
export function layoutCrossSystemTieHalf(
  tie: TieLinkIR,
  kind: 'outgoing' | 'incoming',
  entry: { col: ColumnLayout; x: number },
  boundaryInkX: number,
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>,
  dir?: 1 | -1,
  sharedHighlightTag?: string,
  beams?: readonly BBox[]
): BezierCurveShape | null {
  if (entry.col.event.kind !== 'notes') return null;
  const endT = metrics.engravingDefaults.tieEndpointThickness;
  const midT = metrics.engravingDefaults.tieMidpointThickness;
  const head = findTieHead(entry.col, tie.diatonicPitch)?.head;
  if (!head) return null;

  let resolvedDir: 1 | -1;
  if (dir !== undefined) resolvedDir = dir;
  else if (entry.col.stemRole === 'up') resolvedDir = 1;
  else if (entry.col.stemRole === 'down') resolvedDir = -1;
  else if (entry.col.stemDir === null) resolvedDir = head.staffStep >= 0 ? 1 : -1;
  else resolvedDir = entry.col.stemDir === 'up' ? -1 : 1;

  let x0: number;
  let x3: number;
  if (kind === 'outgoing') {
    const leftEdgeX = resolveTieHeadEdgeX(entry, head, 'left');
    x0 = leftEdgeX + TIE_SLUR_CONSTANTS.tieHorizontalGap;
    x3 = boundaryInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad;
  } else {
    const rightEdgeX = resolveTieHeadEdgeX(entry, head, 'right');
    x0 = boundaryInkX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad;
    x3 = rightEdgeX - TIE_SLUR_CONSTANTS.tieHorizontalGap;
  }

  if (x3 - x0 <= 0.25) return null;
  const y0 = head.y + resolvedDir * TIE_SLUR_CONSTANTS.tieVerticalOffset;
  return buildTieCurve(x0, y0, x3, y0, resolvedDir, endT, midT, sharedHighlightTag, palette, beams);
}

/**
 * SYS-04: Cross-system split Slur half or intermediate bridge renderer with full obstacle clearance.
 */
export function layoutCrossSystemSlurHalf(
  kind: 'outgoing' | 'incoming' | 'bridge',
  entry: { col: ColumnLayout; x: number } | null,
  boundaryInkX: number,
  beamedStems: readonly LineShape[],
  metrics: SmuflMetrics,
  dir: 1 | -1,
  staffCols: ReadonlyArray<{ col: ColumnLayout; x: number }> = [],
  tieShapes: readonly BezierCurveShape[] = [],
  bridgeRange?: readonly [number, number],
  innerArticulationBoxes: ReadonlyArray<{ bbox: BBox; eventId: string; side: 'above' | 'below' }> = [],
  beams: readonly PolygonShape[] = [],
  tupletBoxes: readonly BBox[] = []
): BezierCurveShape | null {
  const endT = metrics.engravingDefaults.slurEndpointThickness;
  const midT = metrics.engravingDefaults.slurMidpointThickness;

  let p0: Point;
  let p3: Point;
  if (kind === 'outgoing' && entry) {
    p0 = resolveSlurEndpointAnchor(entry, dir, beamedStems, innerArticulationBoxes, endT);
    const rightX = boundaryInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad;
    if (rightX - p0.x <= 0.25) return null;
    p3 = { x: rightX, y: p0.y };
  } else if (kind === 'incoming' && entry) {
    p3 = resolveSlurEndpointAnchor(entry, dir, beamedStems, innerArticulationBoxes, endT);
    const leftX = boundaryInkX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad;
    if (p3.x - leftX <= 0.25) return null;
    p0 = { x: leftX, y: p3.y };
  } else if (kind === 'bridge' && bridgeRange) {
    const leftX = bridgeRange[0] + CROSS_SYSTEM_CONSTANTS.incomingEdgePad;
    const rightX = bridgeRange[1] - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad;
    if (rightX - leftX <= 0.25) return null;
    p0 = { x: leftX, y: dir * 2.5 };
    p3 = { x: rightX, y: dir * 2.5 };
  } else {
    return null;
  }

  // Gather obstacles along the spanned interval [p0.x, p3.x], including ties, beams, tuplets & notes/stems
  const obsList = collectAllSlurObstacles(
    staffCols,
    beamedStems,
    beams,
    tupletBoxes,
    innerArticulationBoxes,
    tieShapes,
    entry?.col.event.id
  );

  // Lift open boundary endpoint past any edge obstacles (e.g., incoming tie at start of bar)
  const liftEdge = (pt: Point, boundY: number): Point =>
    (dir === 1 && pt.y < boundY + 0.45) || (dir === -1 && pt.y > boundY - 0.45)
      ? { x: pt.x, y: boundY + dir * 0.45 }
      : pt;

  for (const o of obsList) {
    if (o.maxX < p0.x || o.minX > p3.x) continue;
    const boundY = dir === 1 ? o.maxY : o.minY;
    if ((kind === 'incoming' || kind === 'bridge') && o.maxX >= p0.x - 0.1 && o.minX <= p0.x + 3.0) {
      p0 = liftEdge(p0, boundY);
    }
    if ((kind === 'outgoing' || kind === 'bridge') && o.maxX >= p3.x - 3.0 && o.minX <= p3.x + 0.1) {
      p3 = liftEdge(p3, boundY);
    }
  }

  let archH = Math.max(0.8, Math.min(2.2, 0.55 + 0.14 * Math.hypot(p3.x - p0.x, p3.y - p0.y)));
  const minLeft =
    kind === 'incoming'
      ? boundaryInkX + CROSS_SYSTEM_CONSTANTS.incomingEdgePad
      : kind === 'bridge' && bridgeRange
        ? bridgeRange[0] + CROSS_SYSTEM_CONSTANTS.incomingEdgePad
        : -Infinity;
  const maxRight =
    kind === 'outgoing'
      ? boundaryInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad
      : kind === 'bridge' && bridgeRange
        ? bridgeRange[1] - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad
        : Infinity;
  const clampOpenEndpoints = (a: Point, b: Point): [Point, Point] => {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L <= 1e-4) return [a, b];
    const halfBevel = Math.abs(dir * (-(b.y - a.y) / L)) * (endT / 2);
    return [
      a.x - halfBevel < minLeft ? { x: minLeft + halfBevel, y: a.y } : a,
      b.x + halfBevel > maxRight ? { x: maxRight - halfBevel, y: b.y } : b,
    ];
  };

  [p0, p3] = clampOpenEndpoints(p0, p3);
  const lifted = liftSlurCurveOverObstacles(p0, p3, dir, archH, endT, midT, obsList);
  p0 = lifted.p0;
  p3 = lifted.p3;
  archH = lifted.archH;
  const [clamped0, clamped3] = clampOpenEndpoints(p0, p3);
  const finalCtrl =
    clamped0 !== p0 || clamped3 !== p3
      ? buildSlurControls(clamped0, clamped3, dir, archH)
      : ([lifted.p1, lifted.p2] as [Point, Point]);

  const bezier = buildVariableBezier(clamped0, finalCtrl[0], finalCtrl[1], clamped3, dir, endT, midT);
  return bezier ? { ...bezier, role: 'slur' } : null;
}
