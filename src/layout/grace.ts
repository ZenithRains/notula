import type { BaseDurationDen, ClefName } from '../dsl/ast.js';
import type { GraceEventIR, PitchIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { layoutChordAccidentals } from './accidentals.js';
import { resolveHighlightColor } from './annotations.js';
import { BEAM_CONSTANTS, buildBeamSegmentsFromCounts } from './beaming.js';
import { diatonicToStaffStep } from './staff.js';
import { allocateChordDotSteps } from './stems-chords.js';
import {
  makeGlyphBox,
  shiftItemX,
  type GlyphBox,
  type LayoutItem,
  type LineShape,
  type PolygonShape,
  type PositionedHead,
} from './types.js';

export const GRACE_CONSTANTS = {
  scale: 0.65,
  stemThickness: 0.09,
  colGap: 0.45,
  toHostGap: 0.45,
  slashThickness: 0.1,
} as const;

const NOTEHEAD_FOR_DEN: Readonly<Record<BaseDurationDen, SmuflGlyphName>> = {
  1: 'noteheadWhole',
  2: 'noteheadHalf',
  4: 'noteheadBlack',
  8: 'noteheadBlack',
  16: 'noteheadBlack',
  32: 'noteheadBlack',
};

const FLAG_UP_FOR_DEN: Readonly<Partial<Record<BaseDurationDen, SmuflGlyphName>>> = {
  8: 'flag8thUp',
  16: 'flag16thUp',
  32: 'flag32ndUp',
};

function itemHorizontalBounds(item: LayoutItem): { minX: number; maxX: number } {
  if (item.kind === 'glyph') {
    return { minX: item.bbox.minX, maxX: item.bbox.maxX };
  }
  if (item.kind === 'line') {
    const padX = Math.abs(item.y2 - item.y1) > 1e-6 ? item.thickness / 2 : 0;
    return { minX: Math.min(item.x1, item.x2) - padX, maxX: Math.max(item.x1, item.x2) + padX };
  }
  if (item.kind === 'polygon') {
    let minX = Infinity;
    let maxX = -Infinity;
    for (const pt of item.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
    }
    return { minX, maxX };
  }
  return { minX: 0, maxX: 0 };
}

function buildScaledLedgers(
  heads: readonly PositionedHead[],
  metrics: SmuflMetrics,
  sourceId?: string,
  color?: string,
  highlightTag?: string
): LineShape[] {
  if (heads.length === 0) return [];
  const ext = metrics.engravingDefaults.legerLineExtension * GRACE_CONSTANTS.scale;
  const thickness = metrics.engravingDefaults.legerLineThickness * GRACE_CONSTANTS.scale;
  const lines: LineShape[] = [];

  let minStep = Infinity;
  let maxStep = -Infinity;
  for (const h of heads) {
    if (h.staffStep < minStep) minStep = h.staffStep;
    if (h.staffStep > maxStep) maxStep = h.staffStep;
  }

  for (const dir of [1, -1] as const) {
    const limit = dir === 1 ? maxStep : minStep;
    if (dir * limit < 6) continue;
    const endEven = limit % 2 === 0 ? limit : limit - dir;
    for (let s = 6 * dir; dir * s <= dir * endEven; s += 2 * dir) {
      let minX = Infinity;
      let maxX = -Infinity;
      for (const h of heads) {
        if (dir * h.staffStep >= dir * s) {
          minX = Math.min(minX, h.glyph.bbox.minX);
          maxX = Math.max(maxX, h.glyph.bbox.maxX);
        }
      }
      if (Number.isFinite(minX)) {
        lines.push({
          kind: 'line',
          x1: minX - ext,
          y1: s * 0.5,
          x2: maxX + ext,
          y2: s * 0.5,
          thickness,
          role: 'ledgerLine',
          color,
          highlightTag,
          sourceId,
        });
      }
    }
  }

  return lines;
}

export interface GraceLayoutResult {
  readonly items: readonly LayoutItem[];
  readonly leftExtent: number;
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

  const mkSlash = (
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
    thickness: GRACE_CONSTANTS.slashThickness,
    role: 'graceSlash',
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
  }

  const localCols: LocalGraceCol[] = graceEvents.map((ev, colIdx) => {
    const nhName = NOTEHEAD_FOR_DEN[ev.baseDen];
    const headM = metrics.glyphs[nhName];
    const sorted = ev.notes
      .map((pitch) => ({
        pitch,
        step: diatonicToStaffStep(pitch.diatonicPitch - 7 * (ev.ottavaShift ?? 0), clef),
      }))
      .sort((a, b) => a.step - b.step);

    const displaced = new Array<boolean>(sorted.length).fill(false);
    const dxs = new Array<number>(sorted.length).fill(0);
    const offsetMag = ev.baseDen === 1 ? headM.width * sc : headM.width * sc - stemT;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.step - sorted[i - 1]!.step <= 1 && !displaced[i - 1]) {
        displaced[i] = true;
        dxs[i] = offsetMag;
      }
    }

    const heads: PositionedHead[] = sorted.map((n, idx) => {
      const dx = dxs[idx]!;
      const hlTag = n.pitch.highlight ?? ev.highlight;
      return {
        staffStep: n.step,
        dx,
        y: n.step * 0.5,
        glyph: makeGlyphBox(
          nhName,
          dx,
          n.step * 0.5,
          'notehead',
          metrics,
          sc,
          ev.id,
          resolveHighlightColor(hlTag, palette),
          hlTag
        ),
      };
    });

    const firstTag = sorted[0]?.pitch.highlight ?? ev.highlight;
    const sharedTag =
      firstTag !== undefined && sorted.every((n) => (n.pitch.highlight ?? ev.highlight) === firstTag)
        ? firstTag
        : undefined;
    const sharedColor = resolveHighlightColor(sharedTag, palette);

    const ledgers = buildScaledLedgers(heads, metrics, ev.id, sharedColor, sharedTag);
    const accs = layoutChordAccidentals(sorted, heads, ledgers, metrics, ev.id, sc, palette);

    const upAnchor = headM.anchors?.stemUpSE ?? [headM.width, 0.168];
    const stemX = upAnchor[0] * sc - stemT / 2;
    const minY = heads[0]!.y;
    const maxY = heads[heads.length - 1]!.y;

    let flag: GlyphBox | null = null;
    let stem: LineShape | null = null;
    let slash: LineShape | null = null;

    if (!runByCol[colIdx] && ev.baseDen !== 1) {
      const startY = minY + upAnchor[1] * sc;
      const nominalEndY = Math.max(0, maxY + 3.5 * sc);
      let actualEndY = nominalEndY;

      const fName = FLAG_UP_FOR_DEN[ev.baseDen];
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
            slash = mkSlash(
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

      stem = {
        kind: 'line',
        x1: stemX,
        y1: startY,
        x2: stemX,
        y2: actualEndY,
        thickness: stemT,
        role: 'stem',
        color: sharedColor,
        highlightTag: sharedTag,
        sourceId: ev.id,
      };

      if (shouldSlashCol[colIdx] && !slash) {
        const cy = actualEndY - 0.55 * sc;
        slash = mkSlash(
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

    const colItems: LayoutItem[] = [
      ...ledgers,
      ...heads.map((h) => h.glyph),
      ...accs,
    ];
    if (stem) colItems.push(stem);
    if (flag) colItems.push(flag);
    if (slash) colItems.push(slash);

    if (ev.dots > 0) {
      const sortedDesc = [...sorted].sort((a, b) => b.step - a.step);
      let maxRightInk = stem ? stem.x1 + stem.thickness / 2 : -Infinity;
      for (const h of heads) maxRightInk = Math.max(maxRightInk, h.glyph.bbox.maxX);

      const dotSteps = allocateChordDotSteps(sortedDesc.map((n) => n.step));
      const dotM = metrics.glyphs.augmentationDot;
      const dotWidth = dotM.width * sc;

      if (
        flag &&
        dotSteps.some((dStep) => {
          const dy = dStep * 0.5;
          return dy + dotM.bBoxNE[1] * sc >= flag!.bbox.minY && dy + dotM.bBoxSW[1] * sc <= flag!.bbox.maxY;
        })
      ) {
        maxRightInk = Math.max(maxRightInk, flag.bbox.maxX);
      }

      const dotStartX = maxRightInk + 0.45 * sc;
      for (let dIdx = 0; dIdx < dotSteps.length; dIdx++) {
        const dStep = dotSteps[dIdx]!;
        const nTag = sortedDesc[dIdx]?.pitch.highlight ?? ev.highlight;
        const nColor = resolveHighlightColor(nTag, palette);
        for (let k = 0; k < ev.dots; k++) {
          colItems.push(
            makeGlyphBox(
              'augmentationDot',
              dotStartX + k * (dotWidth + 0.35 * sc),
              dStep * 0.5,
              'dot',
              metrics,
              sc,
              ev.id,
              nColor,
              nTag
            )
          );
        }
      }
    }

    let leftExt = runByCol[colIdx] ? stemX - stemT / 2 : Infinity;
    let rightExt = runByCol[colIdx] ? stemX + stemT / 2 : -Infinity;
    for (const it of colItems) {
      const b = itemHorizontalBounds(it);
      leftExt = Math.min(leftExt, b.minX);
      rightExt = Math.max(rightExt, b.maxX);
    }

    return { ev, items: colItems, stemX, minY, maxY, leftExt, rightExt, sharedColor, sharedTag };
  });

  // Position local grace columns relative to grace origin 0
  const xs = new Array<number>(localCols.length).fill(0);
  for (let i = 1; i < localCols.length; i++) {
    xs[i] = xs[i - 1]! + (localCols[i - 1]!.rightExt - localCols[i]!.leftExt) + GRACE_CONSTANTS.colGap;
  }

  const localGroupItems: LayoutItem[] = [];
  for (let i = 0; i < localCols.length; i++) {
    const gx = xs[i]!;
    for (const it of localCols[i]!.items) localGroupItems.push(shiftItemX(it, gx));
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
      const clampedDy = Math.max(-0.35 * xSpan, Math.min(0.35 * xSpan, rawDy * 0.5));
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
        localGroupItems.push({
          kind: 'line',
          x1: sx,
          y1: gc.minY + anchorY,
          x2: sx,
          y2: topY - bThick / 2,
          thickness: stemT,
          role: 'stem',
          color: gc.sharedColor,
          highlightTag: gc.sharedTag,
          sourceId: gc.ev.id,
        });
      }

      const firstRunTag = run[0]?.ev.notes[0]?.highlight ?? run[0]!.ev.highlight;
      const beamSharedTag =
        firstRunTag !== undefined &&
        run.every((gc) =>
          gc.ev.notes.every((p) => (p.highlight ?? gc.ev.highlight) === firstRunTag)
        )
          ? firstRunTag
          : undefined;
      const beamSharedColor = resolveHighlightColor(beamSharedTag, palette);

      const segments = buildBeamSegmentsFromCounts(
        run.map((c) => c.ev.beamCount),
        runStemXs,
        BEAM_CONSTANTS.idealBeamletLength * sc
      );
      for (const seg of segments) {
        const shiftY = -seg.level * bStride;
        const o0 = outerY0 + slope * (seg.xStart - x0) + shiftY;
        const o1 = outerY0 + slope * (seg.xEnd - x0) + shiftY;
        const p: PolygonShape = {
          kind: 'polygon',
          points: [
            { x: seg.xStart, y: o0 },
            { x: seg.xEnd, y: o1 },
            { x: seg.xEnd, y: o1 - bThick },
            { x: seg.xStart, y: o0 - bThick },
          ],
          role: 'beam',
          color: beamSharedColor,
          highlightTag: beamSharedTag,
        };
        localGroupItems.push(p);
      }

      if (runSpec.slash) {
        localGroupItems.push(
          mkSlash(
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
  let groupRight = -Infinity;
  for (const item of localGroupItems) {
    groupRight = Math.max(groupRight, itemHorizontalBounds(item).maxX);
  }
  const shiftToHost = hostLeftInkX - GRACE_CONSTANTS.toHostGap - groupRight;

  const items: LayoutItem[] = [];
  let minLeft = hostLeftInkX;
  for (const item of localGroupItems) {
    const shifted = shiftItemX(item, shiftToHost);
    items.push(shifted);
    minLeft = Math.min(minLeft, itemHorizontalBounds(shifted).minX);
  }

  return { items, leftExtent: minLeft };
}
