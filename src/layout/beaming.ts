import { tremoloStrokeCount } from '../ir/analyze.js';
import type { BeamGroupIR, NoteOrChordEventIR } from '../ir/types.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { resolveHighlightColor } from './annotations.js';
import { chooseStemDirection } from './stems-chords.js';
import type { ColumnLayout, LineShape, PolygonShape } from './types.js';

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
  readonly level: number; // 0 = primary, 1 = 16th, 2 = 32nd
  readonly xStart: number;
  readonly xEnd: number;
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
  segments.push({ level: 0, xStart: stemXs[0]!, xEnd: stemXs[n - 1]! });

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
        segments.push({ level, xStart: stemXs[i]!, xEnd: stemXs[j]! });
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
          segments.push({ level, xStart, xEnd });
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

  const computeMinValidOuterY0 = (slope: number): number => {
    const delta = slope * xSpan;
    if (stemDir === 'up') {
      let bound = -Infinity;
      for (let i = 0; i < cols.length; i++) {
        bound = Math.max(bound, headRefYs[i]! + minStemSpan - slope * (stemXs[i]! - x0));
      }
      // Reach to centerline (at least one end >= 0)
      bound = Math.max(bound, -Math.max(0, delta));
      return bound;
    } else {
      let bound = Infinity;
      for (let i = 0; i < cols.length; i++) {
        bound = Math.min(bound, headRefYs[i]! - minStemSpan - slope * (stemXs[i]! - x0));
      }
      // Reach to centerline (at least one end <= 0)
      bound = Math.min(bound, -Math.min(0, delta));
      return bound;
    }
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
      : Math.max(-maxDeltaY, Math.min(maxDeltaY, dy * BEAM_CONSTANTS.dampFactor));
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

  // PED-01: Beam inherits color iff every note in group shares identical highlight tag
  const allPitches = cols.flatMap((c) => (c.event.kind === 'notes' ? c.event.notes : []));
  const firstBeamTag = allPitches[0]?.highlight;
  const beamSharedTag =
    firstBeamTag !== undefined && allPitches.every((p) => p.highlight === firstBeamTag)
      ? firstBeamTag
      : undefined;
  const beamSharedColor = resolveHighlightColor(beamSharedTag, palette);

  const polygons: PolygonShape[] = segments.map((seg) => {
    const kShift = -dirSign * seg.level * beamStride;
    const o0 = bestOuterY0! + finalSlope * (seg.xStart - x0) + kShift;
    const o1 = bestOuterY0! + finalSlope * (seg.xEnd - x0) + kShift;
    const i0 = o0 - dirSign * beamThickness;
    const i1 = o1 - dirSign * beamThickness;

    return {
      kind: 'polygon',
      points: [
        { x: seg.xStart, y: o0 },
        { x: seg.xEnd, y: o1 },
        { x: seg.xEnd, y: i1 },
        { x: seg.xStart, y: i0 },
      ],
      role: 'beam',
      color: beamSharedColor,
      highlightTag: beamSharedTag,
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
    const colNotes = c.event.kind === 'notes' ? c.event.notes : [];
    const colFirst = colNotes[0]?.highlight;
    const colTag =
      colFirst !== undefined && colNotes.every((n) => n.highlight === colFirst) ? colFirst : undefined;
    const colColor = resolveHighlightColor(colTag, palette);
    return {
      kind: 'line',
      x1: sx,
      y1: startY,
      x2: sx,
      y2: endY,
      thickness: stemThickness,
      role: 'stem',
      color: colColor,
      highlightTag: colTag,
      sourceId: c.event.id,
    };
  });

  return { polygons, stems };
}
