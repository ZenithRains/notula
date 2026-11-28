import type { BeamGroupIR, TupletIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { graceItemBBox } from './grace.js';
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
  numToMemberGap: 0.3,
  hookToMemberGap: 0.42,
  hookLength: 0.65,
  numeralPadding: 0.6,
} as const;

type TupletEntry = { col: ColumnLayout; x: number };
type TupletObstacle = BBox & { readonly sourceId?: string };

function spanX(entry: TupletEntry): [number, number] {
  let minX = Infinity;
  let maxX = -Infinity;
  for (const h of entry.col.heads) {
    minX = Math.min(minX, h.glyph.bbox.minX);
    maxX = Math.max(maxX, h.glyph.bbox.maxX);
  }
  if (entry.col.restGlyph) {
    minX = Math.min(minX, entry.col.restGlyph.bbox.minX);
    maxX = Math.max(maxX, entry.col.restGlyph.bbox.maxX);
  }
  if (!Number.isFinite(minX)) {
    minX = entry.col.leftExtent;
    maxX = entry.col.rightExtent;
  }
  return [entry.x + minX, entry.x + maxX];
}

function collectMemberBoxes(
  entry: TupletEntry,
  dir: 1 | -1,
  beams: readonly PolygonShape[],
  beamedStems: readonly LineShape[]
): { boxes: BBox[]; probeX: number; outerY: number } {
  const boxes: BBox[] = [];
  const shiftBox = (b: BBox): BBox => ({
    minX: entry.x + b.minX,
    minY: b.minY,
    maxX: entry.x + b.maxX,
    maxY: b.maxY,
  });
  const addLine = (x1: number, y1: number, x2: number, y2: number, halfT: number): void => {
    boxes.push({
      minX: Math.min(x1, x2) - halfT,
      maxX: Math.max(x1, x2) + halfT,
      minY: Math.min(y1, y2) - halfT,
      maxY: Math.max(y1, y2) + halfT,
    });
  };

  for (const h of entry.col.heads) boxes.push(shiftBox(h.glyph.bbox));
  for (const acc of entry.col.accidentals) boxes.push(shiftBox(acc.bbox));
  if (entry.col.restGlyph) boxes.push(shiftBox(entry.col.restGlyph.bbox));
  for (const l of entry.col.ledgerLines) {
    addLine(entry.x + l.x1, l.y1, entry.x + l.x2, l.y2, l.thickness / 2);
  }
  if (entry.col.unBeamedStem) {
    const s = entry.col.unBeamedStem;
    addLine(entry.x + s.x1, s.y1, entry.x + s.x2, s.y2, s.thickness / 2);
  }
  if (entry.col.unBeamedFlag) boxes.push(shiftBox(entry.col.unBeamedFlag.bbox));
  for (const item of entry.col.graceItems) boxes.push(shiftBox(graceItemBBox(item)));

  const stemX = entry.col.stemCenterXRel !== null ? entry.x + entry.col.stemCenterXRel : null;
  if (stemX !== null) {
    const bs =
      beamedStems.find((st) => st.sourceId === entry.col.event.id) ??
      beamedStems.find((st) => Math.abs(st.x1 - stemX) < 0.05);
    if (bs) addLine(bs.x1, bs.y1, bs.x2, bs.y2, bs.thickness / 2);
    for (const b of beams) {
      let bMinX = Infinity;
      let bMaxX = -Infinity;
      let bMinY = Infinity;
      let bMaxY = -Infinity;
      for (const p of b.points) {
        bMinX = Math.min(bMinX, p.x);
        bMaxX = Math.max(bMaxX, p.x);
        bMinY = Math.min(bMinY, p.y);
        bMaxY = Math.max(bMaxY, p.y);
      }
      if (stemX >= bMinX - 0.1 && stemX <= bMaxX + 0.1) {
        boxes.push({ minX: stemX - 0.1, maxX: stemX + 0.1, minY: bMinY, maxY: bMaxY });
      }
    }
  }

  let outerY = dir === 1 ? -Infinity : Infinity;
  let probeX = (spanX(entry)[0] + spanX(entry)[1]) / 2;
  for (const box of boxes) {
    const extY = dir === 1 ? box.maxY : box.minY;
    if ((dir === 1 && extY > outerY) || (dir === -1 && extY < outerY)) {
      outerY = extY;
      probeX = (box.minX + box.maxX) / 2;
    }
  }
  if (!Number.isFinite(outerY)) outerY = 0;
  return { boxes, probeX, outerY };
}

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
  staffObstacles: readonly TupletObstacle[] = []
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
    const [x0Raw] = spanX(first);
    const [, x1Raw] = spanX(last);
    let x0 = x0Raw;
    let x1 = x1Raw;
    const minSpan = Math.max(1.5, inkW + TUPLET_CONSTANTS.numeralPadding + 0.6);
    if (x1 - x0 < minSpan) {
      const c = (x0 + x1) / 2;
      x0 = c - minSpan / 2;
      x1 = c + minSpan / 2;
    }
    const xSpan = x1 - x0;
    const hookHalfW = bracketThickness / 2 + 0.35;
    const extraObstacles = staffObstacles.filter((box) =>
      box.maxX >= x0 - hookHalfW && box.minX <= x1 + hookHalfW &&
      (box.sourceId === undefined || !tup.eventIds.includes(box.sourceId))
    );

    // Collect vertical extremes for all events in this tuplet using real stem/glyph coordinates
    const colInfos = entries.map((entry) => collectMemberBoxes(entry, dir, beams, beamedStems));
    const memberBoxes = colInfos.flatMap((info) => info.boxes);
    const firstInfo = colInfos[0]!;
    const lastInfo = colInfos[colInfos.length - 1]!;
    const probeSpan = lastInfo.probeX - firstInfo.probeX;
    const rawSlope = Math.abs(probeSpan) > 1e-6 ? (lastInfo.outerY - firstInfo.outerY) / probeSpan : 0;
    const slope = Math.max(-TUPLET_CONSTANTS.maxSlope, Math.min(TUPLET_CONSTANTS.maxSlope, rawSlope));

    const midX = (x0 + x1) / 2;
    const numGap = exactBeamMatch ? TUPLET_CONSTANTS.numToBeamGap : TUPLET_CONSTANTS.numToMemberGap;
    const clearance = exactBeamMatch ? numHalfH + numGap : TUPLET_CONSTANTS.clearance;
    let lineY0 = dir === 1 ? -Infinity : Infinity;
    const clampSample = (minX: number, maxX: number): number =>
      Math.max(x0, Math.min(x1, dir * slope >= 0 ? minX : maxX));
    for (const box of memberBoxes) {
      const colX = (box.minX + box.maxX) / 2;
      // The numeral is flat, so an outward slope at the column cannot count toward its clearance.
      const probeX = exactBeamMatch && dir * slope * (colX - midX) > 0 ? midX : clampSample(box.minX, box.maxX);
      const extY = dir === 1 ? box.maxY : box.minY;
      const reqY0 = extY + dir * clearance - slope * (probeX - x0);
      lineY0 = dir === 1 ? Math.max(lineY0, reqY0) : Math.min(lineY0, reqY0);
    }
    for (const obs of extraObstacles) {
      if (obs.maxX < x0 - 0.1 || obs.minX > x1 + 0.1) continue;
      if (dir === 1 && obs.maxY <= 0 && obs.maxY < lineY0 - clearance) continue;
      if (dir === -1 && obs.minY >= 0 && obs.minY > lineY0 + clearance) continue;
      const sampleX = clampSample(obs.minX, obs.maxX);
      const extY = dir === 1 ? obs.maxY : obs.minY;
      const reqY0 = extY + dir * clearance - slope * (sampleX - x0);
      lineY0 = dir === 1 ? Math.max(lineY0, reqY0) : Math.min(lineY0, reqY0);
    }
    lineY0 = dir === 1 ? Math.max(lineY0, 2.25) : Math.min(lineY0, -2.25);

    const yAtProbe = (x: number): number => lineY0 + slope * (x - x0);
    if (!exactBeamMatch) {
      if (entries.some(({ col }) => col.restGlyph)) {
        const staffClearance = 2.35 + Math.max(numHalfH, TUPLET_CONSTANTS.hookLength + bracketThickness / 2);
        lineY0 = dir * Math.max(dir * lineY0, staffClearance - Math.min(0, dir * slope * xSpan));
      }
      const clearHooks = (boxesToClear: readonly BBox[], gap: number): void => {
        for (const hookX of [x0, x1]) {
          for (const box of boxesToClear) {
            if (box.maxX < hookX - hookHalfW || box.minX > hookX + hookHalfW) continue;
            const yArm = yAtProbe(hookX);
            if (dir === 1) {
              const hookTipY = yArm - TUPLET_CONSTANTS.hookLength - bracketThickness / 2;
              const reqTipY = box.maxY + gap;
              if (hookTipY < reqTipY && box.minY < yArm + bracketThickness / 2) {
                lineY0 += reqTipY - hookTipY;
              }
            } else {
              const hookTipY = yArm + TUPLET_CONSTANTS.hookLength + bracketThickness / 2;
              const reqTipY = box.minY - gap;
              if (hookTipY > reqTipY && box.maxY > yArm - bracketThickness / 2) {
                lineY0 -= hookTipY - reqTipY;
              }
            }
          }
        }
      };
      clearHooks(memberBoxes, TUPLET_CONSTANTS.hookToMemberGap);
      if (extraObstacles.length > 0) clearHooks(extraObstacles, 0.25);
    }

    const numMinX = midX - inkW / 2 - 0.15;
    const numMaxX = midX + inkW / 2 + 0.15;
    const clearNumeral = (boxesToClear: readonly BBox[], checkOpposite: boolean): void => {
      for (const box of boxesToClear) {
        if (box.maxX < numMinX || box.minX > numMaxX) continue;
        const midYNow = yAtProbe(midX);
        if (dir === 1) {
          if (midYNow - numHalfH < box.maxY + numGap && (!checkOpposite || midYNow + numHalfH > box.minY - numGap)) {
            lineY0 += box.maxY + numGap - (midYNow - numHalfH);
          }
        } else if (
          midYNow + numHalfH > box.minY - numGap &&
          (!checkOpposite || midYNow - numHalfH < box.maxY + numGap)
        ) {
          lineY0 -= midYNow + numHalfH - (box.minY - numGap);
        }
      }
    };
    clearNumeral(memberBoxes, false);
    clearNumeral(extraObstacles, true);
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
