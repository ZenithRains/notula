import { clamp } from '../core/number.js';
import { tremoloStrokeCount } from '../ir/analyze.js';
import type { BeamGroupIR, NoteOrChordEventIR } from '../ir/types.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { overlapYRangeAtX, resolveHighlightColor } from './annotations.js';
import { chooseStemDirection } from './stems-chords.js';
import type { BBox, ColumnLayout, GlyphBox, LineShape, PolygonShape } from './types.js';

export const BEAM_CONSTANTS = {
  maxSlope: 0.4,
  dampFactor: 0.65,
  maxDeltaYCap: 1.5,
  idealStemLength: 3.5,
  minSpan1Beam: 2.5,
  minSpan2Beams: 3.0,
  minSpan3Beams: 3.75,
  wedgeThreshold: 0.18,
  idealBeamletLength: 1.1,
  minBeamletLength: 0.4,
  beamletGapRatio: 0.45,
  crossStaffOverlapPad: 0.3,
  crossStaffLaneGap: 0.45,
  headClearance: 0.25,
} as const;

export function chooseGroupStemDirection(
  events: readonly NoteOrChordEventIR[],
  getStep: (diatonicPitch: number) => number
): 'up' | 'down' {
  const allSteps: number[] = [];
  for (const ev of events) {
    for (const n of ev.notes) {
      allSteps.push(getStep(n.diatonicPitch));
    }
  }
  return chooseStemDirection(allSteps);
}

export interface BeamSegment {
  readonly level: number; // 0 = primary, 4 = 128th
  readonly startIndex: number;
  readonly endIndex: number;
  readonly xStart: number;
  readonly xEnd: number;
}

export function beamVertices(seg: BeamSegment, y0: number, y1: number, thickness: number) {
  return [
    { x: seg.xStart, y: y0 },
    { x: seg.xEnd, y: y1 },
    { x: seg.xEnd, y: y1 + thickness },
    { x: seg.xStart, y: y0 + thickness },
  ];
}

export function buildBeamSegmentsFromCounts(
  beamCounts: readonly number[],
  stemXs: readonly number[],
  idealBeamletLength: number = BEAM_CONSTANTS.idealBeamletLength
): BeamSegment[] {
  const n = beamCounts.length;
  if (n < 2) return [];
  const segments: BeamSegment[] = [];

  // Level 0: primary beam spans all notes
  segments.push({ level: 0, startIndex: 0, endIndex: n - 1, xStart: stemXs[0]!, xEnd: stemXs[n - 1]! });

  let maxLevel = 1;
  for (const bc of beamCounts) {
    maxLevel = Math.max(maxLevel, bc);
  }

  for (let level = 1; level < maxLevel; level++) {
    const reqBeams = level + 1;
    let i = 0;
    while (i < n) {
      if (beamCounts[i]! < reqBeams) {
        i += 1;
        continue;
      }
      // Find contiguous run of beamCount >= reqBeams
      let j = i;
      while (j + 1 < n && beamCounts[j + 1]! >= reqBeams) {
        j += 1;
      }

      if (j > i) {
        segments.push({ level, startIndex: i, endIndex: j, xStart: stemXs[i]!, xEnd: stemXs[j]! });
      } else {
        // Single note needs a beamlet (BEAM-02)
        const hasLeft = i > 0;
        const hasRight = i < n - 1;
        const goRight = i === 0;
        const neighborX = goRight ? stemXs[i + 1]! : stemXs[i - 1]!;
        const gap = Math.abs(neighborX - stemXs[i]!);
        const len = Math.min(idealBeamletLength, gap * BEAM_CONSTANTS.beamletGapRatio);
        if (len >= BEAM_CONSTANTS.minBeamletLength && (hasLeft || hasRight)) {
          const xStart = goRight ? stemXs[i]! : stemXs[i]! - len;
          const xEnd = goRight ? stemXs[i]! + len : stemXs[i]!;
          segments.push({ level, startIndex: i, endIndex: i, xStart, xEnd });
        }
      }
      i = j + 1;
    }
  }

  return segments;
}

function buildBeamSegments(
  cols: readonly ColumnLayout[],
  stemXs: readonly number[]
): BeamSegment[] {
  return buildBeamSegmentsFromCounts(
    cols.map((c) => c.event.beamCount),
    stemXs
  );
}

function segmentHasWedge(
  segX0: number,
  segX1: number,
  topY0: number,
  topY1: number,
  botY0: number,
  botY1: number,
  halfStaff: number
): boolean {
  const staffLines = [-2, -1, 0, 1, 2];
  const thresh = BEAM_CONSTANTS.wedgeThreshold;
  const slope = Math.abs(segX1 - segX0) > 1e-6 ? (topY1 - topY0) / (segX1 - segX0) : 0;

  for (const L of staffLines) {
    const lineBot = L - halfStaff;
    const lineTop = L + halfStaff;

    // Check top edge & bottom edge against line band
    for (const [e0, e1] of [
      [topY0, topY1],
      [botY0, botY1],
    ] as const) {
      const eMin = Math.min(e0, e1);
      const eMax = Math.max(e0, e1);

      // Endpoint hovers inside narrow sliver outside staff line
      for (const y of [e0, e1]) {
        if (y > lineTop && y - lineTop < thresh) return true;
        if (y < lineBot && lineBot - y < thresh) return true;
      }

      // Shallow slope crossing or exiting a staff line band creates a visible diagonal wedge
      if (
        Math.abs(slope) > 1e-5 &&
        Math.abs(slope) < 0.45 &&
        ((eMin < lineBot && eMax > lineTop) ||
          (eMin <= lineTop && eMax > lineTop + 0.05) ||
          (eMax >= lineBot && eMin < lineBot - 0.05))
      ) {
        return true;
      }
    }
  }

  return false;
}

export interface BeamLayoutResult {
  readonly polygons: readonly PolygonShape[];
  readonly stems: readonly LineShape[];
}

export function layoutBeamGroup(
  group: BeamGroupIR,
  columnsById: ReadonlyMap<string, { col: ColumnLayout; x: number }>,
  staffHeads: readonly GlyphBox[],
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>
): BeamLayoutResult {
  const entries = group.eventIds
    .map((id) => columnsById.get(id))
    .filter((v): v is { col: ColumnLayout; x: number } => v !== undefined);

  if (entries.length < 2) {
    return { polygons: [], stems: [] };
  }

  const cols = entries.map((e) => e.col);
  const stemXs = entries.map((e) => e.x + (e.col.stemCenterXRel ?? 0));

  // Precondition guard: finite & strictly increasing X, xSpan > 0.001
  for (let i = 0; i < stemXs.length; i++) {
    if (!Number.isFinite(stemXs[i])) {
      return { polygons: [], stems: [] };
    }
    if (i > 0 && stemXs[i]! <= stemXs[i - 1]!) {
      return { polygons: [], stems: [] };
    }
  }

  const x0 = stemXs[0]!;
  const xSpan = stemXs[stemXs.length - 1]! - x0;
  if (xSpan <= 0.001) {
    return { polygons: [], stems: [] };
  }

  const stemDir = cols[0]!.stemDir ?? 'up';
  const dirSign = stemDir === 'up' ? 1 : -1;
  const beamThickness = metrics.engravingDefaults.beamThickness;
  const beamSpacing = metrics.engravingDefaults.beamSpacing;
  const beamStride = beamThickness + beamSpacing;
  const stemThickness = metrics.engravingDefaults.stemThickness;
  const halfStaff = metrics.engravingDefaults.staffLineThickness / 2;
  const halfBeam = beamThickness / 2;

  // Representative outer head Ys (for up: highest head in chord; for down: lowest head in chord)
  const headRefYs = cols.map((c) =>
    stemDir === 'up' ? c.heads[c.heads.length - 1]!.y : c.heads[0]!.y
  );
  // Stem anchor start Ys (for up: lowest head; for down: highest head)
  const headStartYs = cols.map((c) =>
    stemDir === 'up' ? c.heads[0]!.y : c.heads[c.heads.length - 1]!.y
  );

  let maxBeams = 1;
  let maxTrem = 0;
  for (const c of cols) {
    maxBeams = Math.max(maxBeams, c.event.beamCount);
    if (c.event.kind === 'notes' && c.event.tremolo) {
      maxTrem = Math.max(maxTrem, tremoloStrokeCount(c.event.baseDen, c.event.tremolo));
    }
  }
  let minStemSpan: number =
    maxBeams >= 3
      ? BEAM_CONSTANTS.minSpan3Beams
      : maxBeams === 2
        ? BEAM_CONSTANTS.minSpan2Beams
        : BEAM_CONSTANTS.minSpan1Beam;
  if (maxTrem > 0) {
    minStemSpan = Math.max(minStemSpan, 3.0 + maxTrem * 0.55);
  }

  // BEAM-04: Concave/convex flat-beam rule
  const yFirst = headRefYs[0]!;
  const yLast = headRefYs[headRefYs.length - 1]!;
  let forcedFlat = yFirst === yLast;
  if (!forcedFlat && headRefYs.length >= 3) {
    const extMin = Math.min(yFirst, yLast);
    const extMax = Math.max(yFirst, yLast);
    for (let i = 1; i < headRefYs.length - 1; i++) {
      if (stemDir === 'up' && headRefYs[i]! > extMax) {
        forcedFlat = true;
        break;
      }
      if (stemDir === 'down' && headRefYs[i]! < extMin) {
        forcedFlat = true;
        break;
      }
    }
  }

  const dy = yLast - yFirst;
  let maxDeltaY = Math.min(
    BEAM_CONSTANTS.maxDeltaYCap,
    BEAM_CONSTANTS.maxSlope * xSpan,
    Math.abs(dy)
  );
  if (cols.length === 2 && Math.abs(dy) <= 0.51) {
    maxDeltaY = Math.min(maxDeltaY, 0.37);
  }

  const candidateDeltas = new Set<number>([0]);
  if (!forcedFlat && Math.abs(dy) > 1e-6) {
    const sign = dy > 0 ? 1 : -1;
    const rawCands = [0.37, 0.5, 1.0, 1.5];
    for (const mag of rawCands) {
      if (mag <= maxDeltaY + 1e-6) {
        candidateDeltas.add(sign * mag);
      }
    }
    const desired = Math.max(
      -maxDeltaY,
      Math.min(maxDeltaY, dy * BEAM_CONSTANTS.dampFactor)
    );
    if (Math.abs(desired) > 0.05) {
      candidateDeltas.add(desired);
    }
  }

  const segments = buildBeamSegments(cols, stemXs);
  const memberIndices = new Map(cols.map((col, i) => [col.event.id, i]));
  const clearances: { left: number; right: number; outward: number }[] = [];
  for (const head of staffHeads) {
    const { minX, maxX, minY, maxY } = head.bbox;
    if (maxX <= x0 || minX >= stemXs[stemXs.length - 1]!) continue;
    const owners = [head.sourceId, ...(head.sourceIds ?? [])];
    for (const seg of segments) {
      const left = Math.max(minX, seg.xStart);
      const right = Math.min(maxX, seg.xEnd);
      if (left >= right || owners.some((id) => {
        const i = id === undefined ? undefined : memberIndices.get(id);
        return i !== undefined && i >= seg.startIndex && i <= seg.endIndex;
      })) continue;
      clearances.push({
        left: left - x0,
        right: right - x0,
        outward: (stemDir === 'up' ? maxY : -minY) + BEAM_CONSTANTS.headClearance +
          beamThickness + seg.level * beamStride,
      });
    }
  }

  const computeMinValidOuterY0 = (slope: number): number => {
    const outwardSlope = dirSign * slope;
    // At least one end reaches the centerline.
    let bound = -Math.max(0, outwardSlope * xSpan);
    for (let i = 0; i < cols.length; i++) {
      bound = Math.max(bound, dirSign * headRefYs[i]! + minStemSpan - outwardSlope * (stemXs[i]! - x0));
    }
    // The inner edge is closest to the head at one end of the shared X span.
    for (const { left, right, outward } of clearances) {
      bound = Math.max(bound, outward - outwardSlope * (outwardSlope >= 0 ? left : right));
    }
    return dirSign * bound;
  };

  const evaluateCandidate = (
    deltaY: number,
    outerY0: number
  ): { score: number; valid: boolean } => {
    const slope = deltaY / xSpan;

    // Check wedge on all beam segments
    for (const seg of segments) {
      const kShift = -dirSign * seg.level * beamStride;
      const o0 = outerY0 + slope * (seg.xStart - x0) + kShift;
      const o1 = outerY0 + slope * (seg.xEnd - x0) + kShift;
      const top0 = stemDir === 'up' ? o0 : o0 + beamThickness;
      const top1 = stemDir === 'up' ? o1 : o1 + beamThickness;
      const bot0 = stemDir === 'up' ? o0 - beamThickness : o0;
      const bot1 = stemDir === 'up' ? o1 - beamThickness : o1;
      if (segmentHasWedge(seg.xStart, seg.xEnd, top0, top1, bot0, bot1, halfStaff)) {
        return { score: Infinity, valid: false };
      }
    }

    // Score closeness to ideal stem length 3.5 sp + slope preference
    let stemPenalty = 0;
    for (let i = 0; i < cols.length; i++) {
      const len = dirSign * (outerY0 + slope * (stemXs[i]! - x0) - headRefYs[i]!);
      stemPenalty += Math.abs(len - BEAM_CONSTANTS.idealStemLength);
    }
    const desired = forcedFlat
      ? 0
      : clamp(dy * BEAM_CONSTANTS.dampFactor, -maxDeltaY, maxDeltaY);
    const slopePenalty = Math.abs(deltaY - desired) * 0.5;
    return { score: stemPenalty + slopePenalty, valid: true };
  };

  // Staff-line Sit/Straddle/Hang center Ys
  const staffCenters: number[] = [];
  for (const L of [-2, -1, 0, 1, 2]) {
    staffCenters.push(L - halfStaff - halfBeam, L, L + halfStaff + halfBeam);
  }

  let bestDeltaY = 0;
  let bestOuterY0: number | null = null;
  let bestScore = Infinity;

  for (const deltaY of candidateDeltas) {
    const slope = deltaY / xSpan;
    const minBound = computeMinValidOuterY0(slope);

    const candOuterY0s = new Set<number>();
    const idealShift = Math.max(0, BEAM_CONSTANTS.idealStemLength - minStemSpan);
    candOuterY0s.add(minBound);
    candOuterY0s.add(minBound + dirSign * idealShift);

    // Add Sit/Straddle/Hang candidates at start (and end projected back to start)
    for (const cy of staffCenters) {
      const oFromStart = cy + dirSign * halfBeam;
      const oFromEnd = cy + dirSign * halfBeam - deltaY;
      for (const o0 of [oFromStart, oFromEnd]) {
        if ((stemDir === 'up' && o0 >= minBound - 1e-6) || (stemDir === 'down' && o0 <= minBound + 1e-6)) {
          candOuterY0s.add(o0);
        }
      }
    }

    for (const o0 of candOuterY0s) {
      const res = evaluateCandidate(deltaY, o0);
      if (res.valid && res.score < bestScore) {
        bestScore = res.score;
        bestDeltaY = deltaY;
        bestOuterY0 = o0;
      }
    }
  }

  // Guaranteed outside-staff horizontal fallback (BEAM-05)
  if (bestOuterY0 === null) {
    bestDeltaY = 0;
    const minBound = computeMinValidOuterY0(0);
    const innerHeight = (maxBeams - 1) * beamStride + beamThickness;
    const safeOutsideOuterY =
      stemDir === 'up'
        ? Math.max(minBound, 2 + halfStaff + 0.25 + innerHeight)
        : Math.min(minBound, -(2 + halfStaff + 0.25 + innerHeight));
    bestOuterY0 = safeOutsideOuterY;
  }

  const finalSlope = bestDeltaY / xSpan;

  const beamStyle = beamHighlight(cols, palette);

  const polygons: PolygonShape[] = segments.map((seg) => {
    const kShift = -dirSign * seg.level * beamStride;
    const o0 = bestOuterY0! + finalSlope * (seg.xStart - x0) + kShift;
    const o1 = bestOuterY0! + finalSlope * (seg.xEnd - x0) + kShift;

    return {
      kind: 'polygon',
      points: beamVertices(seg, o0, o1, -dirSign * beamThickness),
      role: 'beam',
      ...beamStyle,
    };
  });

  // Emit stems clipped cleanly inside sloped beam polygon
  const headM = metrics.glyphs.noteheadBlack;
  const anchorYOffset =
    stemDir === 'up' ? headM.anchors!.stemUpSE![1] : headM.anchors!.stemDownNW![1];
  const interiorClip = Math.abs(finalSlope) > 1e-6 ? 0.06 * Math.abs(finalSlope) + 0.02 : 0;

  const stems: LineShape[] = cols.map((c, idx) => {
    const sx = stemXs[idx]!;
    const startY = headStartYs[idx]! + anchorYOffset;
    const outerAtX = bestOuterY0! + finalSlope * (sx - x0);
    const endY = outerAtX - dirSign * interiorClip;
    return {
      kind: 'line',
      x1: sx,
      y1: startY,
      x2: sx,
      y2: endY,
      thickness: stemThickness,
      role: 'stem',
      ...beamHighlight([c], palette),
      sourceId: c.event.id,
    };
  });

  return { polygons, stems };
}


function beamHighlight(cols: readonly ColumnLayout[], palette?: Readonly<Record<string, string>>) {
  const pitches = cols.flatMap(({ event }) => event.kind === 'notes' ? event.notes : []);
  const first = pitches[0]?.highlight;
  const tag = first !== undefined && pitches.every((p) => p.highlight === first) ? first : undefined;
  return { color: resolveHighlightColor(tag, palette), highlightTag: tag };
}

export const CROSS_STAFF_BEAM_ROD = (BEAM_CONSTANTS.minBeamletLength + 0.001) / BEAM_CONSTANTS.beamletGapRatio;

export interface CrossStaffBeamColumn {
  readonly col: ColumnLayout;
  readonly x: number;
  readonly staffIdx: number;
}

export function prepareCrossStaffBeamGroup(
  entries: readonly CrossStaffBeamColumn[],
  staffBoxes: readonly BBox[][],
  metrics: SmuflMetrics
) {
  const cols = entries.map((e) => e.col);
  const xs = entries.map(({ col, x }) => x + col.stemCenterXRel!);
  const x0 = xs[0]!;
  const x1 = xs[xs.length - 1]!;
  const span = x1 - x0;
  const counts = cols.map((c) => c.event.beamCount);
  const { beamThickness, beamSpacing, stemThickness, staffLineThickness } = metrics.engravingDefaults;
  const half = beamThickness / 2;
  const stride = beamThickness + beamSpacing;
  const segments = buildBeamSegmentsFromCounts(counts, xs).map((seg) => {
    let vote = 0;
    for (let i = seg.startIndex; i <= seg.endIndex; i++) vote += entries[i]!.staffIdx === 0 ? 1 : -1;
    const side = vote > 0 || (vote === 0 && entries[seg.startIndex]!.staffIdx === 0) ? 1 : -1;
    return { ...seg, shift: side * seg.level * stride };
  });
  let U = Infinity;
  let B = -Infinity;
  const upperStack = Math.max(...segments.map((s) => s.shift)) + half;
  const lowerStack = -Math.min(...segments.map((s) => s.shift)) + half;
  const staffEdge = 2 + staffLineThickness / 2;
  let u = overlapYRangeAtX(staffBoxes[0]!, x0, x1, -staffEdge).minY - upperStack - 0.1;
  let l = overlapYRangeAtX(staffBoxes[1]!, x0, x1, Infinity, staffEdge).maxY + lowerStack + 0.1;
  const heads = entries.map(({ col, staffIdx }, i) => {
    const upper = staffIdx === 0;
    const head = col.heads[upper ? 0 : col.heads.length - 1]!;
    const minStem = counts[i]! >= 3 ? BEAM_CONSTANTS.minSpan3Beams
      : counts[i] === 2 ? BEAM_CONSTANTS.minSpan2Beams : BEAM_CONSTANTS.minSpan1Beam;
    const ev = col.event;
    const tremolo = ev.kind === 'notes' && ev.tremolo ? tremoloStrokeCount(ev.baseDen, ev.tremolo) : 0;
    const length = Math.max(minStem, tremolo ? (upper ? upperStack : lowerStack) + 2 + tremolo * 0.55 : 0);
    if (upper) {
      U = Math.min(U, head.y);
      u = Math.min(u, head.y - length + half - 0.03);
    } else {
      B = Math.max(B, head.y);
      l = Math.max(l, head.y + length - half + 0.03);
    }
    return ev.kind === 'notes' ? ev.notes[0]!.diatonicPitch : 0;
  });
  const limit = Math.min(0.5, 0.15 * span);
  const delta = Math.max(-limit, Math.min(limit,
    (heads[heads.length - 1]! - heads[0]!) * 0.5 * BEAM_CONSTANTS.dampFactor));
  const slope = delta / span;
  return {
    upperLimit: u - Math.abs(delta) / 2,
    lowerLimit: l + Math.abs(delta) / 2,
    bandAbove: upperStack + Math.abs(delta) / 2,
    bandBelow: lowerStack + Math.abs(delta) / 2,
    entries,
    xs,
    midX: (x0 + x1) / 2,
    localCenter: (U + B) / 2,
    segments,
    slope,
    half,
    stemThickness,
  };
}

export function stackCrossStaffBeamGroups(plans: readonly ReturnType<typeof prepareCrossStaffBeamGroup>[]) {
  const placed = plans.map((plan) => ({ ...plan }));
  const sorted = [...placed].sort((a, b) => a.xs[0]! - b.xs[0]!);
  let distance = 0;
  let component: typeof placed = [];
  let componentRight = -Infinity;

  const finish = (): void => {
    if (component.length === 0) return;
    const above = Math.max(...component.map((p) => p.localCenter - p.upperLimit));
    const below = Math.max(...component.map((p) => p.lowerLimit - p.localCenter));
    if (component.length === 1) {
      distance = Math.max(distance, 2 * above, 2 * below);
    } else {
      // Center the stack between the limiting stem and staff clearances.
      distance = Math.max(distance, above + below);
      for (const plan of component) plan.localCenter += (below - above) / 2;
    }
  };

  for (const plan of sorted) {
    const start = plan.xs[0]!;
    if (start > componentRight + BEAM_CONSTANTS.crossStaffOverlapPad) {
      finish();
      component = [];
      componentRight = -Infinity;
    }
    for (const other of component) {
      if (start <= other.xs[other.xs.length - 1]! + BEAM_CONSTANTS.crossStaffOverlapPad) {
        plan.localCenter = Math.max(plan.localCenter,
          other.localCenter + other.bandAbove + BEAM_CONSTANTS.crossStaffLaneGap + plan.bandBelow);
      }
    }
    component.push(plan);
    componentRight = Math.max(componentRight, plan.xs[plan.xs.length - 1]!);
  }
  finish();
  return { distance, plans: placed };
}

export function layoutCrossStaffBeamGroup(
  plan: ReturnType<typeof prepareCrossStaffBeamGroup>,
  offsets: readonly number[],
  palette?: Readonly<Record<string, string>>
): BeamLayoutResult {
  const { entries, xs, midX, localCenter, segments, slope, half, stemThickness } = plan;
  const centerAt = (x: number) => localCenter + (offsets[0]! + offsets[1]!) / 2 + slope * (x - midX);
  const style = beamHighlight(entries.map((e) => e.col), palette);
  const trim = Math.abs(slope) > 1e-6 ? 0.06 * Math.abs(slope) + 0.02 : 0;
  return {
    polygons: segments.map((seg) => ({
      kind: 'polygon',
      role: 'beam',
      points: beamVertices(seg, centerAt(seg.xStart) + seg.shift + half, centerAt(seg.xEnd) + seg.shift + half, -2 * half),
      ...style,
    })),
    stems: entries.map(({ col, staffIdx }, i) => {
      const dir = staffIdx === 0 ? -1 : 1;
      const anchor = col.anchors.find((a) => a.label === (dir === -1 ? 'stemDownNW' : 'stemUpSE'))!;
      const x = xs[i]!;
      let shift = 0;
      if (col.event.beamCount > 1) {
        for (const seg of segments) {
          if (seg.startIndex <= i && i <= seg.endIndex) shift = Math.max(shift, dir * seg.shift);
        }
      }
      return {
        kind: 'line', role: 'stem', thickness: stemThickness, x1: x, x2: x,
        y1: anchor.y + offsets[staffIdx]!,
        y2: centerAt(x) + dir * (shift + half - trim),
        sourceId: col.event.id,
        ...beamHighlight([col], palette),
      };
    }),
  };
}
