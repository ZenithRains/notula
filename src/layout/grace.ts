import { clamp } from '../core/number.js';
import type { ClefName } from '../dsl/ast.js';
import type { GraceEventIR, PitchIR } from '../ir/types.js';
import type { SmuflMetrics } from '../metrics/bravura-metrics.js';
import { layoutChordAccidentals } from './accidentals.js';
import { collectObstacleBoxes, getItemBBox, resolveHighlightColor } from './annotations.js';
import { BEAM_CONSTANTS, buildBeamSegmentsFromCounts, beamVertices } from './beaming.js';
import { buildLedgerLines } from './staff.js';
import {
  buildChordDots, buildChordHeads, flagGlyphForBaseDen, layoutNoteheadParentheses,
  noteheadGlyphForBaseDen, sortStaffPitches,
} from './stems-chords.js';
import { buildVariableBezier, cubicPoint } from './ties-slurs.js';
import {
  shiftItem,
  makeGlyphBox,
  type BBox,
  type BezierCurveShape,
  type ColumnLayout,
  type GlyphBox,
  type LayoutItem,
  type LineShape,
  type Point,
} from './types.js';

export const GRACE_CONSTANTS = {
  scale: 0.65,
  stemThickness: 0.09,
  colGap: 0.45,
  toHostGap: 0.45,
  slashThickness: 0.1,
} as const;

export function graceItemBBox(item: LayoutItem): BBox {
  const box = getItemBBox(item);
  if (item.kind === 'line') {
    const padX = Math.abs(item.y2 - item.y1) > 1e-6 ? item.thickness / 2 : 0;
    return { ...box, minX: box.minX - padX, maxX: box.maxX + padX };
  }
  return box;
}

function expandBoundsX(
  items: readonly LayoutItem[],
  initMin = Infinity,
  initMax = -Infinity
): { minX: number; maxX: number } {
  let minX = initMin;
  let maxX = initMax;
  for (const it of items) {
    const b = graceItemBBox(it);
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
  }
  return { minX, maxX };
}

function resolveSharedGraceHighlight(
  events: readonly GraceEventIR[],
  palette?: Readonly<Record<string, string>>
): { tag?: string; color?: string } {
  const first = events[0]?.notes[0]?.highlight ?? events[0]?.highlight;
  const tag =
    first !== undefined &&
    events.every((e) => e.notes.every((p) => (p.highlight ?? e.highlight) === first))
      ? first
      : undefined;
  return { tag, color: resolveHighlightColor(tag, palette) };
}

export interface AcciaccaturaSlurSource {
  readonly x: number;
  readonly minY: number;
  readonly maxY: number;
  readonly parenMinY?: number;
  readonly color?: string;
  readonly highlightTag?: string;
}

export interface GraceLayoutResult {
  readonly items: readonly LayoutItem[];
  readonly leftExtent: number;
  readonly acciaccaturaSlurSource?: AcciaccaturaSlurSource;
}

export function layoutGracePrefix(
  graceEvents: readonly GraceEventIR[],
  hostLeftInkX: number,
  clef: ClefName,
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>
): GraceLayoutResult {
  if (graceEvents.length === 0) {
    return { items: [], leftExtent: hostLeftInkX };
  }

  const sc = GRACE_CONSTANTS.scale;
  const stemT = metrics.engravingDefaults.stemThickness * 0.75;

  type BeamedRun = { start: number; end: number; slash: boolean };
  const runByCol = new Array<BeamedRun | undefined>(graceEvents.length);
  const beamedRuns: BeamedRun[] = [];
  const hasExplicitGrouping = graceEvents.some(
    (e) => e.graceBlockId !== undefined || e.graceBeamGroup !== undefined
  );
  for (let idx = 0; idx < graceEvents.length; ) {
    const gId = graceEvents[idx]!.graceBeamGroup;
    const eligible = graceEvents[idx]!.beamCount >= 1 && (hasExplicitGrouping ? gId !== undefined : true);
    if (eligible) {
      let end = idx;
      while (
        end + 1 < graceEvents.length &&
        graceEvents[end + 1]!.beamCount >= 1 &&
        (!hasExplicitGrouping || graceEvents[end + 1]!.graceBeamGroup === gId)
      ) {
        end += 1;
      }
      if (end > idx) {
        const run: BeamedRun = { start: idx, end, slash: false };
        beamedRuns.push(run);
        for (let k = idx; k <= end; k++) runByCol[k] = run;
      }
      idx = end + 1;
    } else {
      idx += 1;
    }
  }

  // GRC-03: Assign ONE acciaccatura slash per distinct graceBlockId on its first stem-bearing unit
  const shouldSlashCol = new Array<boolean>(graceEvents.length).fill(false);
  const slashedBlocks = new Set<number | string>();
  for (let i = 0; i < graceEvents.length; i++) {
    const ev = graceEvents[i]!;
    if (!ev.acciaccatura) continue;
    const blockKey = ev.graceBlockId ?? '__default__';
    if (slashedBlocks.has(blockKey)) continue;
    const run = runByCol[i];
    if (run) {
      slashedBlocks.add(blockKey);
      run.slash = true;
    } else if (ev.baseDen !== 1) {
      slashedBlocks.add(blockKey);
      shouldSlashCol[i] = true;
    }
  }

  const mkLine = (
    role: 'stem' | 'graceSlash',
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color?: string,
    highlightTag?: string,
    sourceId?: string
  ): LineShape => ({
    kind: 'line',
    x1,
    y1,
    x2,
    y2,
    thickness: role === 'stem' ? stemT : GRACE_CONSTANTS.slashThickness,
    role,
    color,
    highlightTag,
    sourceId,
  });

  interface LocalGraceCol {
    readonly ev: GraceEventIR;
    readonly items: readonly LayoutItem[];
    readonly stemX: number;
    readonly minY: number;
    readonly maxY: number;
    readonly leftExt: number;
    readonly rightExt: number;
    readonly sharedColor?: string;
    readonly sharedTag?: string;
    readonly lowestHead?: GlyphBox;
    readonly lowestParenMinY?: number;
  }

  const localCols: LocalGraceCol[] = graceEvents.map((ev, colIdx) => {
    const nhName = noteheadGlyphForBaseDen(ev.baseDen);
    const headM = metrics.glyphs[nhName];
    const sorted = sortStaffPitches(ev, clef);
    const offset = ev.baseDen === 1 ? headM.width * sc : headM.width * sc - stemT;
    const heads = buildChordHeads(sorted, 'up', offset, nhName, metrics, ev.id, palette, sc, ev.highlight);

    const { tag: sharedTag, color: sharedColor } = resolveSharedGraceHighlight([ev], palette);

    const ledgers = buildLedgerLines(heads, metrics, sharedColor, sharedTag, ev.id, GRACE_CONSTANTS.scale, Infinity);

    const upAnchor = headM.anchors?.stemUpSE ?? [headM.width, 0.168];
    const stemX = upAnchor[0] * sc - stemT / 2;
    const minY = heads[0]!.y;
    const maxY = heads[heads.length - 1]!.y;

    let flag: GlyphBox | null = null;
    let stem: LineShape | null = null;
    let slash: LineShape | null = null;

    if (!runByCol[colIdx] && ev.baseDen !== 1) {
      const startY = minY + upAnchor[1] * sc;
      const stemLength = 3.5 + 0.75 * Math.max(0, ev.beamCount - 3);
      const nominalEndY = Math.max(0, maxY + stemLength * sc);
      let actualEndY = nominalEndY;

      const fName = flagGlyphForBaseDen(ev.baseDen, 'up');
      if (fName) {
        const flagM = metrics.glyphs[fName];
        const flagAnchor = flagM.anchors?.stemUpNW;
        if (flagAnchor) {
          const fx = stemX - stemT / 2 - flagAnchor[0] * sc;
          const fy = nominalEndY - flagAnchor[1] * sc;
          flag = makeGlyphBox(fName, fx, fy, 'flag', metrics, sc, ev.id, sharedColor, sharedTag);
          actualEndY = Math.min(nominalEndY, flag.bbox.maxY);

          if (
            shouldSlashCol[colIdx] &&
            ev.baseDen === 8 &&
            flagM.anchors?.graceNoteSlashSW &&
            flagM.anchors?.graceNoteSlashNE
          ) {
            const sw = flagM.anchors.graceNoteSlashSW;
            const ne = flagM.anchors.graceNoteSlashNE;
            slash = mkLine(
              'graceSlash',
              fx + sw[0] * sc,
              fy + sw[1] * sc,
              fx + ne[0] * sc,
              fy + ne[1] * sc,
              sharedColor,
              sharedTag,
              ev.id
            );
          }
        }
      }

      stem = mkLine('stem', stemX, startY, stemX, actualEndY, sharedColor, sharedTag, ev.id);

      if (shouldSlashCol[colIdx] && !slash) {
        const cy = actualEndY - 0.55 * sc;
        slash = mkLine(
          'graceSlash',
          stemX - 0.65 * sc,
          cy - 0.55 * sc,
          stemX + 0.75 * sc,
          cy + 0.55 * sc,
          sharedColor,
          sharedTag,
          ev.id
        );
      }
    }

    const stemObstacle: BBox | null = stem
      ? getItemBBox(stem)
      : runByCol[colIdx] && ev.baseDen !== 1
        ? {
            minX: stemX - stemT / 2,
            maxX: stemX + stemT / 2,
            minY: minY + upAnchor[1] * sc,
            maxY: Infinity,
          }
        : null;
    const headsWithParens = layoutNoteheadParentheses(
      heads,
      sorted.map((n) => Boolean(n.pitch.parenthesized)),
      ledgers,
      stemObstacle,
      flag,
      metrics,
      sc
    );
    const accs = layoutChordAccidentals(sorted, headsWithParens, ledgers, metrics, ev.id, sc, palette);

    const colItems: LayoutItem[] = [...ledgers];
    for (const h of headsWithParens) {
      colItems.push(h.glyph);
      if (h.parentheses) colItems.push(h.parentheses[0], h.parentheses[1]);
    }
    colItems.push(...accs);
    if (stem) colItems.push(stem);
    if (flag) colItems.push(flag);
    if (slash) colItems.push(slash);

    colItems.push(...buildChordDots(sorted, headsWithParens, ev, flag, metrics, palette, {
      scale: sc,
      stem,
      fallbackTag: ev.highlight,
    }));

    const { minX: leftExt, maxX: rightExt } = expandBoundsX(
      colItems,
      runByCol[colIdx] ? stemX - stemT / 2 : Infinity,
      runByCol[colIdx] ? stemX + stemT / 2 : -Infinity
    );

    return {
      ev,
      items: colItems,
      stemX,
      minY,
      maxY,
      leftExt,
      rightExt,
      sharedColor,
      sharedTag,
      lowestHead: headsWithParens[0]?.glyph,
      lowestParenMinY: headsWithParens[0]?.parentheses?.[0].bbox.minY,
    };
  });

  // Position local grace columns relative to grace origin 0
  const xs = new Array<number>(localCols.length).fill(0);
  for (let i = 1; i < localCols.length; i++) {
    xs[i] = xs[i - 1]! + (localCols[i - 1]!.rightExt - localCols[i]!.leftExt) + GRACE_CONSTANTS.colGap;
  }

  const localGroupItems: LayoutItem[] = [];
  for (let i = 0; i < localCols.length; i++) {
    const gx = xs[i]!;
    for (const it of localCols[i]!.items) localGroupItems.push(shiftItem(it, 'x', gx));
  }

  // Beamed grace runs (GRC-02): contiguous adjacent items sharing defined graceBeamGroup (len >= 2)
  if (beamedRuns.length > 0) {
    const bThick = metrics.engravingDefaults.beamThickness * sc;
    const bSpace = metrics.engravingDefaults.beamSpacing * sc;
    const bStride = bThick + bSpace;
    const headM = metrics.glyphs.noteheadBlack;
    const anchorY = (headM.anchors?.stemUpSE?.[1] ?? 0.168) * sc;

    for (const runSpec of beamedRuns) {
      const run = localCols.slice(runSpec.start, runSpec.end + 1);
      let maxBeams = 1;
      for (const gc of run) {
        maxBeams = Math.max(maxBeams, gc.ev.beamCount || 1);
      }

      const runStemXs = run.map((gc, idx) => xs[runSpec.start + idx]! + gc.stemX);
      const x0 = runStemXs[0]!;
      const x1 = runStemXs[runStemXs.length - 1]!;
      const xSpan = Math.max(0.1, x1 - x0);
      const rawDy = run[run.length - 1]!.maxY - run[0]!.maxY;
      const clampedDy = clamp(rawDy * 0.5, -0.35 * xSpan, 0.35 * xSpan);
      const slope = clampedDy / xSpan;

      const minSpan = (2.5 + Math.max(0, maxBeams - 1) * 0.5) * sc;
      let outerY0 = -Infinity;
      for (let k = 0; k < run.length; k++) {
        outerY0 = Math.max(outerY0, run[k]!.maxY + minSpan - slope * (runStemXs[k]! - x0));
      }
      outerY0 = Math.max(outerY0, -Math.max(0, clampedDy));

      for (let k = 0; k < run.length; k++) {
        const gc = run[k]!;
        const sx = runStemXs[k]!;
        const topY = outerY0 + slope * (sx - x0);
        localGroupItems.push(
          mkLine('stem', sx, gc.minY + anchorY, sx, topY - bThick / 2, gc.sharedColor, gc.sharedTag, gc.ev.id)
        );
      }

      const { tag: beamSharedTag, color: beamSharedColor } = resolveSharedGraceHighlight(
        run.map((gc) => gc.ev),
        palette
      );

      const segments = buildBeamSegmentsFromCounts(
        run.map((c) => c.ev.beamCount),
        runStemXs,
        BEAM_CONSTANTS.idealBeamletLength * sc
      );
      for (const seg of segments) {
        const shiftY = -seg.level * bStride;
        const o0 = outerY0 + slope * (seg.xStart - x0) + shiftY;
        const o1 = outerY0 + slope * (seg.xEnd - x0) + shiftY;
        localGroupItems.push({
          kind: 'polygon',
          points: beamVertices(seg, o0, o1, -bThick),
          role: 'beam',
          color: beamSharedColor,
          highlightTag: beamSharedTag,
        });
      }

      if (runSpec.slash) {
        localGroupItems.push(
          mkLine(
            'graceSlash',
            x0 - 0.5 * sc,
            outerY0 - 1.1 * sc,
            x0 + 0.9 * sc,
            outerY0 + 0.35 * sc,
            beamSharedColor,
            beamSharedTag
          )
        );
      }
    }
  }

  // Pre-shift full ink bounds across ALL emitted items (stems, slashes, dots, flags, beamlets)
  const groupRight = expandBoundsX(localGroupItems).maxX;
  const shiftToHost = hostLeftInkX - GRACE_CONSTANTS.toHostGap - groupRight;

  const items: LayoutItem[] = [];
  let minLeft = hostLeftInkX;
  for (const item of localGroupItems) {
    const shifted = shiftItem(item, 'x', shiftToHost);
    items.push(shifted);
    minLeft = Math.min(minLeft, graceItemBBox(shifted).minX);
  }

  // GRC-04: Locate final acciaccatura block's first grace column for automatic slur anchoring
  let lastAccIdx = -1;
  for (let i = graceEvents.length - 1; i >= 0; i--) {
    if (graceEvents[i]!.acciaccatura) {
      lastAccIdx = i;
      break;
    }
  }
  let acciaccaturaSlurSource: AcciaccaturaSlurSource | undefined;
  if (lastAccIdx >= 0) {
    const lastEv = graceEvents[lastAccIdx]!;
    const targetBlockId = lastEv.graceBlockId;
    let firstIdx = lastAccIdx;
    while (firstIdx > 0) {
      const prev = graceEvents[firstIdx - 1]!;
      if (!prev.acciaccatura) break;
      if (targetBlockId !== undefined || prev.graceBlockId !== undefined) {
        if (prev.graceBlockId !== targetBlockId) break;
      } else if (prev.graceBeamGroup !== lastEv.graceBeamGroup) {
        break;
      }
      firstIdx -= 1;
    }
    const firstCol = localCols[firstIdx]!;
    if (firstCol.lowestHead) {
      const gx = xs[firstIdx]! + shiftToHost;
      const minX = firstCol.lowestHead.bbox.minX + gx;
      const maxX = firstCol.lowestHead.bbox.maxX + gx;
      acciaccaturaSlurSource = {
        x: (minX + maxX) / 2,
        minY: firstCol.lowestHead.bbox.minY,
        maxY: firstCol.lowestHead.bbox.maxY,
        ...(firstCol.lowestParenMinY !== undefined ? { parenMinY: firstCol.lowestParenMinY } : {}),
        color: firstCol.sharedColor,
        highlightTag: firstCol.sharedTag,
      };
    }
  }

  return {
    items,
    leftExtent: minLeft,
    ...(acciaccaturaSlurSource ? { acciaccaturaSlurSource } : {}),
  };
}

/**
 * GRC-04: Automatic grace-to-host slurs for \acciaccatura blocks (curved below, dir = -1).
 */
export function layoutAcciaccaturaSlurs(
  staffCols: ReadonlyArray<{ readonly col: ColumnLayout; readonly x: number }>,
  existingItems: readonly LayoutItem[],
  metrics: SmuflMetrics
): BezierCurveShape[] {
  const candidates = staffCols.filter((c) => c.col.acciaccaturaSlurSource && c.col.heads.length > 0);
  if (candidates.length === 0) return [];

  const endT = metrics.engravingDefaults.slurEndpointThickness * 0.85;
  const midT = metrics.engravingDefaults.slurMidpointThickness * 0.85;
  const endHalfT = endT / 2;
  const ctrlHalfT = (midT - 0.25 * endT) / 1.5;
  const pad = 0.15;
  const inRange = (v: number, lo: number, hi: number): boolean => v >= lo && v <= hi;

  const shapes: BezierCurveShape[] = [];
  for (const { col, x } of candidates) {
    const src = col.acciaccaturaSlurSource!;
    const hostHead = col.heads[0]!;
    let p0: Point = {
      x: x + src.x,
      y: (src.parenMinY !== undefined ? Math.min(src.minY, src.parenMinY) : src.minY) - 0.22,
    };
    const p3X =
      x +
      (col.stemDir === 'down'
        ? hostHead.glyph.bbox.minX + 0.12
        : (hostHead.glyph.bbox.minX + hostHead.glyph.bbox.maxX) / 2 - 0.10);
    if (p3X - p0.x < 0.25) continue;
    const hostMinY = hostHead.parentheses
      ? Math.min(hostHead.glyph.bbox.minY, hostHead.parentheses[0].bbox.minY)
      : hostHead.glyph.bbox.minY;
    let p3: Point = { x: p3X, y: hostMinY - 0.25 };

    const initSpan = Math.hypot(p3.x - p0.x, p3.y - p0.y);
    if (!Number.isFinite(initSpan) || initSpan <= 1e-4) continue;

    let lift = (4 / 3) * clamp(0.35 + 0.14 * initSpan, 0.45, 1.15);
    const makeCtrls = (a: Point, b: Point, l: number): [Point, Point, number, number, number] => {
      const vx = b.x - a.x;
      const vy = b.y - a.y;
      const sp = Math.hypot(vx, vy);
      const nx = vy / sp;
      const ny = -vx / sp;
      return [
        { x: a.x + vx * 0.28 + nx * l, y: a.y + vy * 0.28 + ny * l },
        { x: a.x + vx * 0.72 + nx * l, y: a.y + vy * 0.72 + ny * l },
        nx,
        ny,
        sp,
      ];
    };
    let [p1, p2, nx, ny, span] = makeCtrls(p0, p3, lift);

    const xLo = p0.x - 0.05;
    const xHi = p3.x + 0.05;
    const matchesOwnId = (it: { readonly sourceId?: string; readonly sourceIds?: readonly string[] }): boolean =>
      it.sourceId === col.event.id || (it.sourceIds?.includes(col.event.id) ?? false);
    const activeObs = collectObstacleBoxes(
      existingItems.filter((item) => {
        if (item.kind === 'line') {
          if (item.role === 'staffLine' || item.role === 'barline') return false;
          if (item.role === 'stem' && matchesOwnId(item)) return false;
        } else if (item.kind === 'glyph' && item.role === 'notehead') {
          if (item.scale >= 1) {
            if (matchesOwnId(item)) return false;
          } else if (
            Math.abs((item.bbox.minX + item.bbox.maxX) / 2 - p0.x) < 0.05 &&
            Math.abs(item.bbox.minY - src.minY) < 0.05
          ) {
            return false;
          }
        }
        if (item.kind === 'bezierPath') return true;
        const b = getItemBBox(item);
        return b.maxX >= xLo && b.minX <= xHi;
      })
    ).filter((obs) => obs.maxX >= xLo && obs.minX <= xHi);

    if (activeObs.length > 0) {
      const steps = Math.max(48, Math.ceil(span * 24));
      for (let iter = 0; iter < 12; iter++) {
        let maxDeficit = 0;
        let leftDeficit = 0;
        let rightDeficit = 0;
        let midDeficit = 0;
        const nyScale = Math.max(0.35, -ny);
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          const u = 1 - t;
          const pt = cubicPoint(p0, p1, p2, p3, t);
          const halfT = endHalfT * (u * u * u + t * t * t) + ctrlHalfT * (3 * u * t);
          const innerX = pt.x - nx * halfT;
          if (!inRange(pt.x, xLo, xHi) && !inRange(innerX, xLo, xHi)) continue;
          const upperY = pt.y - ny * halfT;
          const lowerY = pt.y + ny * halfT;
          for (const obs of activeObs) {
            if (!inRange(pt.x, obs.minX - 0.05, obs.maxX + 0.05) && !inRange(innerX, obs.minX - 0.05, obs.maxX + 0.05)) {
              continue;
            }
            if (obs.maxY >= lowerY - pad && obs.minY < upperY + pad) {
              const deficit = upperY + pad - obs.minY;
              if (deficit > 0) {
                if (deficit > maxDeficit) maxDeficit = deficit;
                if (t <= 0.22 && deficit > leftDeficit) leftDeficit = deficit;
                if (t >= 0.78 && deficit > rightDeficit) rightDeficit = deficit;
                if (t > 0.12 && t < 0.88 && deficit > midDeficit) midDeficit = deficit;
              }
            }
          }
        }
        if (maxDeficit <= 0.004) break;
        if (leftDeficit > 0) p0 = { x: p0.x, y: p0.y - leftDeficit * 0.85 };
        if (rightDeficit > 0) p3 = { x: p3.x, y: p3.y - rightDeficit * 0.85 };
        if (midDeficit > 0) {
          lift += (midDeficit * 1.35) / nyScale;
        } else if (leftDeficit === 0 && rightDeficit === 0) {
          lift += maxDeficit;
        }
        [p1, p2, nx, ny, span] = makeCtrls(p0, p3, lift);
      }
    }

    const curve = buildVariableBezier(p0, p1, p2, p3, -1, endT, midT);
    if (curve) {
      shapes.push({ ...curve, role: 'slur', color: src.color, highlightTag: src.highlightTag });
    }
  }

  return shapes;
}
