import type { SlurLinkIR, TieLinkIR } from '../ir/types.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { resolveHighlightColor } from './annotations.js';
import type {
  BezierCurveShape,
  BBox,
  ColumnLayout,
  LineShape,
  Point,
  PolygonShape,
} from './types.js';

export const TIE_SLUR_CONSTANTS = {
  tieHorizontalGap: 0.25,
  tieVerticalOffset: 0.35,
  slurStemClearance: 0.45,
  slurHeadClearance: 0.7,
  slurCollisionPad: 0.28,
} as const;

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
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
  const nx = dir * (-vy / L);
  const ny = dir * (vx / L);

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

export function layoutTies(
  ties: readonly TieLinkIR[],
  columnsById: ReadonlyMap<string, { col: ColumnLayout; x: number }>,
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>
): BezierCurveShape[] {
  if (ties.length === 0) return [];
  const endT = metrics.engravingDefaults.tieEndpointThickness;
  const midT = metrics.engravingDefaults.tieMidpointThickness;

  // Group ties by pair (fromEventId, toEventId) to assign symmetric directions on chords
  const grouped = new Map<string, TieLinkIR[]>();
  for (const t of ties) {
    const key = `${t.fromEventId}->${t.toEventId}`;
    const arr = grouped.get(key) ?? [];
    arr.push(t);
    grouped.set(key, arr);
  }

  const shapes: BezierCurveShape[] = [];

  for (const group of grouped.values()) {
    const firstLink = group[0]!;
    const fromEntry = columnsById.get(firstLink.fromEventId);
    const toEntry = columnsById.get(firstLink.toEventId);
    if (!fromEntry || !toEntry || fromEntry.col.event.kind !== 'notes' || toEntry.col.event.kind !== 'notes') {
      continue;
    }

    // Sort group links from highest pitch to lowest pitch for TIE-02 chord split
    const sortedLinks = [...group].sort((a, b) => b.diatonicPitch - a.diatonicPitch);
    const k = sortedLinks.length;
    const upCount = Math.ceil(k / 2);

    for (let idx = 0; idx < k; idx++) {
      const link = sortedLinks[idx]!;
      const fromNotes = fromEntry.col.event.notes;
      const toNotes = toEntry.col.event.notes;
      const fromPitchIdx = fromNotes.findIndex((n) => n.diatonicPitch === link.diatonicPitch);
      const toPitchIdx = toNotes.findIndex((n) => n.diatonicPitch === link.diatonicPitch);
      if (fromPitchIdx < 0 || toPitchIdx < 0) continue;

      const fromHead = fromEntry.col.heads.find((h) =>
        Math.abs(h.y - fromEntry.col.heads[0]!.y) >= 0 &&
        fromEntry.col.event.kind === 'notes'
      );
      void fromHead;

      // Locate matching PositionedHead by staffStep via ascending sorted notes match
      const fromSorted = [...fromNotes]
        .map((n, i) => ({ n, head: fromEntry.col.heads.find((h) => Math.round(h.y * 2) === fromEntry.col.heads[i]?.staffStep) }))
        ;
      void fromSorted;

      // Direct step lookup: heads are sorted ascending by staffStep, notes in event may not be
      // Find step from clef? Better: match note's diatonicPitch via sorted indices!
      // Actually let's match by counting order of diatonicPitch since staffStep is monotonic with diatonicPitch!
      const fromRank = [...fromNotes]
        .sort((a, b) => a.diatonicPitch - b.diatonicPitch)
        .findIndex((n) => n.diatonicPitch === link.diatonicPitch);
      const toRank = [...toNotes]
        .sort((a, b) => a.diatonicPitch - b.diatonicPitch)
        .findIndex((n) => n.diatonicPitch === link.diatonicPitch);

      const leftHead = fromEntry.col.heads[fromRank];
      const rightHead = toEntry.col.heads[toRank];
      if (!leftHead || !rightHead) continue;

      let dir: 1 | -1;
      if (k === 1) {
        if (fromEntry.col.stemDir === null) {
          dir = leftHead.staffStep >= 0 ? 1 : -1;
        } else {
          dir = fromEntry.col.stemDir === 'up' ? -1 : 1;
        }
      } else {
        dir = idx < upCount ? 1 : -1;
      }

      let leftEdgeX = fromEntry.x + leftHead.glyph.bbox.maxX;
      for (const d of fromEntry.col.dots) {
        if (Math.abs(d.y - leftHead.y) <= 0.6) {
          leftEdgeX = Math.max(leftEdgeX, fromEntry.x + d.bbox.maxX);
        }
      }
      const rightEdgeX = toEntry.x + rightHead.glyph.bbox.minX;

      let x0 = leftEdgeX + TIE_SLUR_CONSTANTS.tieHorizontalGap;
      let x3 = rightEdgeX - TIE_SLUR_CONSTANTS.tieHorizontalGap;
      if (x3 - x0 < 0.4) {
        const mid = (leftEdgeX + rightEdgeX) / 2;
        x0 = mid - 0.25;
        x3 = mid + 0.25;
      }

      const spanX = x3 - x0;
      const y0 = leftHead.y + dir * TIE_SLUR_CONSTANTS.tieVerticalOffset;
      const y3 = rightHead.y + dir * TIE_SLUR_CONSTANTS.tieVerticalOffset;

      let archH = Math.max(0.55, Math.min(1.35, 0.45 + 0.08 * spanX));
      // TIE-03: midpoint staff-line avoidance
      const yPeak = (y0 + y3) / 2 + dir * archH;
      for (const L of [-2, -1, 0, 1, 2]) {
        if (Math.abs(yPeak - L) <= 0.12) {
          archH += 0.22;
          break;
        }
      }

      const controlLift = (4 / 3) * archH;
      const p0: Point = { x: x0, y: y0 };
      const p3: Point = { x: x3, y: y3 };
      const p1: Point = { x: x0 + spanX * 0.25, y: y0 + (y3 - y0) * 0.25 + dir * controlLift };
      const p2: Point = { x: x0 + spanX * 0.75, y: y0 + (y3 - y0) * 0.75 + dir * controlLift };

      const fromPitch = fromNotes.find((n) => n.diatonicPitch === link.diatonicPitch);
      const toPitch = toNotes.find((n) => n.diatonicPitch === link.diatonicPitch);
      const tieTag =
        fromPitch?.highlight && fromPitch.highlight === toPitch?.highlight
          ? fromPitch.highlight
          : undefined;
      const tieColor = resolveHighlightColor(tieTag, palette);

      const bezier = buildVariableBezier(p0, p1, p2, p3, dir, endT, midT);
      if (bezier) {
        shapes.push({ ...bezier, role: 'tie', color: tieColor, highlightTag: tieTag });
      }
    }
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

export function layoutSlurs(
  slurs: readonly SlurLinkIR[],
  columnsInOrder: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  beams: readonly PolygonShape[],
  beamedStems: readonly LineShape[],
  tupletBoxes: readonly BBox[],
  metrics: SmuflMetrics
): BezierCurveShape[] {
  if (slurs.length === 0) return [];
  const endT = metrics.engravingDefaults.slurEndpointThickness;
  const midT = metrics.engravingDefaults.slurMidpointThickness;

  const idxById = new Map<string, number>();
  columnsInOrder.forEach((c, i) => idxById.set(c.col.event.id, i));

  // Build global obstacle list
  const allObstacles: SlurObstacle[] = [];
  for (const entry of columnsInOrder) {
    const id = entry.col.event.id;
    for (const h of entry.col.heads) {
      allObstacles.push({
        minX: h.glyph.bbox.minX + entry.x,
        maxX: h.glyph.bbox.maxX + entry.x,
        minY: h.glyph.bbox.minY,
        maxY: h.glyph.bbox.maxY,
        eventId: id,
      });
    }
    for (const ll of entry.col.ledgerLines) {
      allObstacles.push({
        minX: ll.x1 + entry.x,
        maxX: ll.x2 + entry.x,
        minY: ll.y1 - ll.thickness / 2,
        maxY: ll.y2 + ll.thickness / 2,
        eventId: id,
      });
    }
    for (const gi of entry.col.graceItems) {
      if (gi.kind === 'glyph') {
        allObstacles.push({
          minX: gi.bbox.minX + entry.x,
          maxX: gi.bbox.maxX + entry.x,
          minY: gi.bbox.minY,
          maxY: gi.bbox.maxY,
        });
      } else if (gi.kind === 'line') {
        const ht = gi.thickness / 2;
        allObstacles.push({
          minX: Math.min(gi.x1, gi.x2) + entry.x,
          maxX: Math.max(gi.x1, gi.x2) + entry.x,
          minY: Math.min(gi.y1, gi.y2) - ht,
          maxY: Math.max(gi.y1, gi.y2) + ht,
        });
      }
    }
    if (entry.col.unBeamedStem) {
      const s = entry.col.unBeamedStem;
      allObstacles.push({
        minX: s.x1 - s.thickness / 2 + entry.x,
        maxX: s.x1 + s.thickness / 2 + entry.x,
        minY: Math.min(s.y1, s.y2),
        maxY: Math.max(s.y1, s.y2),
        eventId: id,
      });
    }
  }
  for (const s of beamedStems) {
    allObstacles.push({
      minX: s.x1 - s.thickness / 2,
      maxX: s.x1 + s.thickness / 2,
      minY: Math.min(s.y1, s.y2),
      maxY: Math.max(s.y1, s.y2),
    });
  }
  for (const b of beams) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const pt of b.points) {
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
      minY = Math.min(minY, pt.y);
      maxY = Math.max(maxY, pt.y);
    }
    allObstacles.push({ minX, maxX, minY, maxY });
  }
  for (const tb of tupletBoxes) {
    allObstacles.push(tb);
  }

  const shapes: BezierCurveShape[] = [];

  for (const slur of slurs) {
    const startIdx = idxById.get(slur.fromEventId);
    const endIdx = idxById.get(slur.toEventId);
    if (startIdx === undefined || endIdx === undefined || endIdx <= startIdx) continue;

    const spanned = columnsInOrder.slice(startIdx, endIdx + 1);
    const noteDirs = spanned
      .map((e) => e.col.stemDir)
      .filter((d): d is 'up' | 'down' => d !== null);

    // SLUR-02: all up -> below (-1), all down -> above (+1), mixed -> above (+1)
    let dir: 1 | -1 = 1;
    if (noteDirs.length > 0 && noteDirs.every((d) => d === 'up')) {
      dir = -1;
    }

    const startEntry = columnsInOrder[startIdx]!;
    const endEntry = columnsInOrder[endIdx]!;

    const getAnchor = (entry: { col: ColumnLayout; x: number }): Point => {
      const col = entry.col;
      const headCenterX =
        entry.x +
        (col.heads.length > 0
          ? (col.heads[0]!.glyph.bbox.minX + col.heads[0]!.glyph.bbox.maxX) / 2
          : 0.59);

      // Find outer head Y on the slur side
      const outerHeadY =
        col.heads.length > 0
          ? dir === 1
            ? col.heads[col.heads.length - 1]!.y
            : col.heads[0]!.y
          : 0;

      // If stem points on the same side as slur, anchor above/below stem tip
      const matchingStem =
        col.stemDir !== null &&
        ((dir === 1 && col.stemDir === 'up') || (dir === -1 && col.stemDir === 'down'));

      if (matchingStem && col.stemCenterXRel !== null) {
        const stemX = entry.x + col.stemCenterXRel;
        let stemEndY = outerHeadY + dir * 3.5;
        if (col.unBeamedStem) {
          stemEndY = col.unBeamedStem.y2;
        } else {
          // Find beamed stem matching stemX
          const bs = beamedStems.find((st) => Math.abs(st.x1 - stemX) < 0.05);
          if (bs) stemEndY = bs.y2;
        }
        return { x: stemX, y: stemEndY + dir * TIE_SLUR_CONSTANTS.slurStemClearance };
      }

      return { x: headCenterX, y: outerHeadY + dir * TIE_SLUR_CONSTANTS.slurHeadClearance };
    };

    let p0 = getAnchor(startEntry);
    let p3 = getAnchor(endEntry);
    if (p3.x - p0.x <= 0.25) continue;

    let archH = Math.max(0.85, Math.min(2.8, 0.65 + 0.14 * Math.hypot(p3.x - p0.x, p3.y - p0.y)));
    const halfThick = midT / 2;

    const buildControls = (a: Point, b: Point, h: number): [Point, Point] => {
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const L = Math.hypot(vx, vy);
      const nx = dir * (-vy / L);
      const ny = dir * (vx / L);
      const lift = (4 / 3) * h;
      return [
        { x: a.x + vx * 0.25 + nx * lift, y: a.y + vy * 0.25 + ny * lift },
        { x: a.x + vx * 0.75 + nx * lift, y: a.y + vy * 0.75 + ny * lift },
      ];
    };

    let [p1, p2] = buildControls(p0, p3, archH);

    // SLUR-03: Dense sampling & chord-rebuilding obstacle lift loop (maxIter = 8)
    for (let iter = 0; iter < 8; iter++) {
      const polyMinX = Math.min(p0.x, p1.x, p2.x, p3.x);
      const polyMaxX = Math.max(p0.x, p1.x, p2.x, p3.x);
      const localObs = allObstacles.filter(
        (o) =>
          o.eventId !== slur.fromEventId &&
          o.eventId !== slur.toEventId &&
          o.maxX >= polyMinX &&
          o.minX <= polyMaxX
      );

      const span = Math.hypot(p3.x - p0.x, p3.y - p0.y);
      const steps = Math.max(24, Math.ceil(span * 8));
      let maxDeficit = 0;

      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const pt = cubicPoint(p0, p1, p2, p3, t);
        const innerY = pt.y - dir * halfThick;
        for (const obs of localObs) {
          if (pt.x >= obs.minX - 0.1 && pt.x <= obs.maxX + 0.1) {
            const deficit =
              dir === 1
                ? obs.maxY + TIE_SLUR_CONSTANTS.slurCollisionPad - innerY
                : innerY - (obs.minY - TIE_SLUR_CONSTANTS.slurCollisionPad);
            if (deficit > maxDeficit) {
              maxDeficit = deficit;
            }
          }
        }
      }

      if (maxDeficit <= 0.01) break;

      // Rebuild P1, P2 along updated chord so chord-projection monotonicity is preserved
      archH += maxDeficit * 1.35;
      p0 = { x: p0.x, y: p0.y + dir * maxDeficit * 0.3 };
      p3 = { x: p3.x, y: p3.y + dir * maxDeficit * 0.3 };
      [p1, p2] = buildControls(p0, p3, archH);
    }

    const bezier = buildVariableBezier(p0, p1, p2, p3, dir, endT, midT);
    if (bezier) {
      shapes.push({ ...bezier, role: 'slur' });
    }
  }

  return shapes;
}
