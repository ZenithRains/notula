import type { BeamGroupIR, TupletIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import {
  makeGlyphBox,
  type BBox,
  type ColumnLayout,
  type GlyphBox,
  type LineShape,
  type PolygonShape,
} from './types.js';

export const TUPLET_CONSTANTS = {
  maxSlope: 0.35,
  clearance: 0.55,
  numToBeamGap: 0.45,
  hookLength: 0.65,
  numeralPadding: 0.6,
} as const;

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

function buildTupletNumeralGlyphs(
  num: number,
  den: number,
  metrics: SmuflMetrics
): { glyphs: GlyphBox[]; inkMinX: number; inkMaxX: number; inkMinY: number; inkMaxY: number } {
  const showRatio = !isPowerOfTwo(den) || (den > 2 && num < den);
  const chars = showRatio ? `${num}:${den}`.split('') : String(num).split('');

  const glyphs: GlyphBox[] = [];
  let cursorX = 0;
  let inkMinX = Infinity;
  let inkMaxX = -Infinity;
  let inkMinY = Infinity;
  let inkMaxY = -Infinity;

  for (const ch of chars) {
    const gName: SmuflGlyphName =
      ch === ':' ? 'tupletColon' : (`tuplet${ch}` as SmuflGlyphName);
    const gm = metrics.glyphs[gName];
    const g = makeGlyphBox(gName, cursorX, 0, 'tupletDigit', metrics);
    glyphs.push(g);
    inkMinX = Math.min(inkMinX, g.bbox.minX);
    inkMaxX = Math.max(inkMaxX, g.bbox.maxX);
    inkMinY = Math.min(inkMinY, g.bbox.minY);
    inkMaxY = Math.max(inkMaxY, g.bbox.maxY);
    cursorX += gm.advanceWidth;
  }

  return { glyphs, inkMinX, inkMaxX, inkMinY, inkMaxY };
}

export interface TupletLayoutResult {
  readonly glyphs: readonly GlyphBox[];
  readonly lines: readonly LineShape[];
  readonly boxes: readonly BBox[];
}

export function layoutTuplets(
  tuplets: readonly TupletIR[],
  beamGroups: readonly BeamGroupIR[],
  columnsById: ReadonlyMap<string, { col: ColumnLayout; x: number }>,
  beams: readonly PolygonShape[],
  beamedStems: readonly LineShape[],
  metrics: SmuflMetrics,
  extraObstacles: readonly BBox[] = []
): TupletLayoutResult {
  const glyphs: GlyphBox[] = [];
  const lines: LineShape[] = [];
  const boxes: BBox[] = [];
  const bracketThickness = metrics.engravingDefaults.tupletBracketThickness;

  for (const tup of tuplets) {
    const entries = tup.eventIds
      .map((id) => columnsById.get(id))
      .filter((e): e is { col: ColumnLayout; x: number } => e !== undefined);
    if (entries.length === 0 || tup.eventIds.length < 2) continue;

    // TUP-02: Omit bracket iff tuplet eventIds exactly match a single final beam group
    const exactBeamMatch = beamGroups.some(
      (bg) =>
        bg.eventIds.length === tup.eventIds.length &&
        bg.eventIds.every((id, idx) => id === tup.eventIds[idx])
    );

    const stemDirs = entries
      .map((e) => e.col.stemDir)
      .filter((d): d is 'up' | 'down' => d !== null);
    const forcedRole = entries.find((e) => e.col.stemRole === 'up' || e.col.stemRole === 'down')?.col.stemRole;
    let dir: 1 | -1 = 1;
    if (forcedRole === 'up') {
      dir = 1;
    } else if (forcedRole === 'down') {
      dir = -1;
    } else if (stemDirs.length > 0 && stemDirs.every((d) => d === 'down')) {
      dir = -1;
    }

    const first = entries[0]!;
    const last = entries[entries.length - 1]!;
    const numPack = buildTupletNumeralGlyphs(tup.num, tup.den, metrics);
    const inkW = numPack.inkMaxX - numPack.inkMinX;
    const numHalfH = (numPack.inkMaxY - numPack.inkMinY) / 2;
    let x0 = first.x + (first.col.heads[0]?.glyph.bbox.minX ?? first.col.leftExtent);
    let x1 = last.x + (last.col.heads[0]?.glyph.bbox.maxX ?? last.col.rightExtent);
    const minSpan = Math.max(1.5, inkW + TUPLET_CONSTANTS.numeralPadding + 0.6);
    if (x1 - x0 < minSpan) {
      const c = (x0 + x1) / 2;
      x0 = c - minSpan / 2;
      x1 = c + minSpan / 2;
    }
    const xSpan = x1 - x0;

    // Collect vertical extremes for all events in this tuplet
    const getColOuterY = (entry: { col: ColumnLayout; x: number }): number => {
      let yExt = dir === 1 ? -Infinity : Infinity;
      const update = (v: number): void => {
        yExt = dir === 1 ? Math.max(yExt, v) : Math.min(yExt, v);
      };
      for (const h of entry.col.heads) update(dir === 1 ? h.glyph.bbox.maxY : h.glyph.bbox.minY);
      if (entry.col.restGlyph) {
        update(dir === 1 ? entry.col.restGlyph.bbox.maxY : entry.col.restGlyph.bbox.minY);
      }
      if (entry.col.unBeamedStem) update(entry.col.unBeamedStem.y2);
      if (entry.col.stemCenterXRel !== null) {
        const sx = entry.x + entry.col.stemCenterXRel;
        const bs =
          beamedStems.find((st) => st.sourceId === entry.col.event.id) ??
          beamedStems.find((st) => Math.abs(st.x1 - sx) < 0.05);
        if (bs) update(bs.y2);
        for (const b of beams) {
          const bMinX = Math.min(...b.points.map((p) => p.x));
          const bMaxX = Math.max(...b.points.map((p) => p.x));
          if (sx >= bMinX - 0.1 && sx <= bMaxX + 0.1) {
            for (const pt of b.points) update(pt.y);
          }
        }
      }
      return Number.isFinite(yExt) ? yExt : 0;
    };

    const yFirst = getColOuterY(first);
    const yLast = getColOuterY(last);
    const rawSlope = (yLast - yFirst) / xSpan;
    const slope = Math.max(-TUPLET_CONSTANTS.maxSlope, Math.min(TUPLET_CONSTANTS.maxSlope, rawSlope));

    const midX = (x0 + x1) / 2;
    const numGap = exactBeamMatch ? TUPLET_CONSTANTS.numToBeamGap : 0.25;
    const clearance = exactBeamMatch ? numHalfH + numGap : TUPLET_CONSTANTS.clearance;
    let lineY0 = dir === 1 ? -Infinity : Infinity;
    for (const entry of entries) {
      const colX = entry.x + 0.59;
      // The numeral is flat, so an outward slope at the column cannot count toward its clearance.
      const probeX = exactBeamMatch && dir * slope * (colX - midX) > 0 ? midX : colX;
      const extY = getColOuterY(entry);
      const reqY0 = extY + dir * clearance - slope * (probeX - x0);
      lineY0 = dir === 1 ? Math.max(lineY0, reqY0) : Math.min(lineY0, reqY0);
    }
    for (const obs of extraObstacles) {
      if (obs.maxX < x0 - 0.1 || obs.minX > x1 + 0.1) continue;
      if (dir === 1 && obs.maxY <= 0 && obs.maxY < lineY0 - clearance) continue;
      if (dir === -1 && obs.minY >= 0 && obs.minY > lineY0 + clearance) continue;
      const sampleX = Math.max(x0, Math.min(x1, slope >= 0 ? obs.minX : obs.maxX));
      const extY = dir === 1 ? obs.maxY : obs.minY;
      const reqY0 = extY + dir * clearance - slope * (sampleX - x0);
      lineY0 = dir === 1 ? Math.max(lineY0, reqY0) : Math.min(lineY0, reqY0);
    }
    if (dir === 1) {
      lineY0 = Math.max(lineY0, 2.25);
    } else {
      lineY0 = Math.min(lineY0, -2.25);
    }

    if (!exactBeamMatch && extraObstacles.length > 0) {
      const yAtProbe = (x: number): number => lineY0 + slope * (x - x0);
      for (const hookX of [x0, x1]) {
        for (const obs of extraObstacles) {
          if (
            obs.maxX < hookX - bracketThickness / 2 - 0.05 ||
            obs.minX > hookX + bracketThickness / 2 + 0.05
          ) {
            continue;
          }
          if (dir === 1) {
            const hookTipY = yAtProbe(hookX) - TUPLET_CONSTANTS.hookLength - bracketThickness / 2;
            const reqTipY = obs.maxY + 0.25;
            if (hookTipY < reqTipY && obs.minY < yAtProbe(hookX) + bracketThickness / 2) {
              lineY0 += reqTipY - hookTipY;
            }
          } else {
            const hookTipY = yAtProbe(hookX) + TUPLET_CONSTANTS.hookLength + bracketThickness / 2;
            const reqTipY = obs.minY - 0.25;
            if (hookTipY > reqTipY && obs.maxY > yAtProbe(hookX) - bracketThickness / 2) {
              lineY0 -= hookTipY - reqTipY;
            }
          }
        }
      }
    }

    const numMinX = midX - inkW / 2;
    const numMaxX = midX + inkW / 2;
    for (const obs of extraObstacles) {
      if (obs.maxX < numMinX - 0.1 || obs.minX > numMaxX + 0.1) continue;
      const midYNow = lineY0 + slope * (midX - x0);
      if (midYNow - numHalfH < obs.maxY + numGap && midYNow + numHalfH > obs.minY - numGap) {
        lineY0 += dir === 1
          ? obs.maxY + numGap - (midYNow - numHalfH)
          : obs.minY - numGap - (midYNow + numHalfH);
      }
    }
    const midY = lineY0 + slope * (midX - x0);
    const shiftX = midX - (numPack.inkMinX + numPack.inkMaxX) / 2;
    const shiftY = midY - (numPack.inkMinY + numPack.inkMaxY) / 2;

    for (const g of numPack.glyphs) {
      const placed = makeGlyphBox(g.glyphName, g.x + shiftX, g.y + shiftY, 'tupletDigit', metrics);
      glyphs.push(placed);
      boxes.push(placed.bbox);
    }

    if (!exactBeamMatch) {
      const gapHalf = Math.min(xSpan / 2 - 0.15, inkW / 2 + TUPLET_CONSTANTS.numeralPadding / 2);
      const leftGapX = midX - gapHalf;
      const rightGapX = midX + gapHalf;
      const yAt = (x: number): number => lineY0 + slope * (x - x0);
      const hookDir = -dir * TUPLET_CONSTANTS.hookLength;

      // Left hook & left bracket arm
      lines.push({
        kind: 'line',
        x1: x0,
        y1: yAt(x0) + hookDir,
        x2: x0,
        y2: yAt(x0),
        thickness: bracketThickness,
        role: 'tupletBracket',
      });
      if (leftGapX > x0 + 0.1) {
        lines.push({
          kind: 'line',
          x1: x0,
          y1: yAt(x0),
          x2: leftGapX,
          y2: yAt(leftGapX),
          thickness: bracketThickness,
          role: 'tupletBracket',
        });
      }

      // Right bracket arm & right hook
      if (x1 > rightGapX + 0.1) {
        lines.push({
          kind: 'line',
          x1: rightGapX,
          y1: yAt(rightGapX),
          x2: x1,
          y2: yAt(x1),
          thickness: bracketThickness,
          role: 'tupletBracket',
        });
      }
      lines.push({
        kind: 'line',
        x1: x1,
        y1: yAt(x1),
        x2: x1,
        y2: yAt(x1) + hookDir,
        thickness: bracketThickness,
        role: 'tupletBracket',
      });

      boxes.push({
        minX: x0,
        maxX: x1,
        minY: Math.min(yAt(x0), yAt(x1), yAt(x0) + hookDir, yAt(x1) + hookDir),
        maxY: Math.max(yAt(x0), yAt(x1), yAt(x0) + hookDir, yAt(x1) + hookDir),
      });
    }
  }

  return { glyphs, lines, boxes };
}
