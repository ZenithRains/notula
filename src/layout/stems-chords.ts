import type { BaseDurationDen, BreathMarkKind, ClefName } from '../dsl/ast.js';
import { tremoloStrokeCount } from '../ir/analyze.js';
import type { NoteOrChordEventIR, PitchIR, RestEventIR, VoiceStemRole } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { layoutChordAccidentals } from './accidentals.js';
import { buildBelowAnnotationLocalItems, getItemBBox, resolveHighlightColor } from './annotations.js';
import { buildLedgerLines, diatonicToStaffStep } from './staff.js';
import {
  shiftItem,
  makeGlyphBox,
  type BBox,
  type ColumnLayout,
  type GlyphBox,
  type LineShape,
  type PositionedHead,
} from './types.js';

export const PAREN_CONSTANTS = {
  opticalGapSp: 0.12,
} as const;

export function layoutNoteheadParentheses(
  heads: readonly PositionedHead[],
  parenthesizedFlags: readonly boolean[],
  ledgerLines: readonly LineShape[],
  stemObstacle: BBox | null,
  flag: GlyphBox | null,
  metrics: SmuflMetrics,
  scale = 1
): PositionedHead[] {
  if (!parenthesizedFlags.some(Boolean)) return [...heads];
  const g = PAREN_CONSTANTS.opticalGapSp * scale;
  const lm = metrics.glyphs.noteheadParenthesisLeft;
  const rm = metrics.glyphs.noteheadParenthesisRight;

  const baseObs: BBox[] = heads.map((h) => h.glyph.bbox);
  for (const ll of ledgerLines) baseObs.push(getItemBBox(ll));
  if (stemObstacle) baseObs.push(stemObstacle);
  if (flag) baseObs.push(flag.bbox);

  const placedParens: BBox[] = [];
  const sweepParen = (
    gName: 'noteheadParenthesisLeft' | 'noteheadParenthesisRight',
    initX: number,
    head: PositionedHead,
    isLeft: boolean
  ): GlyphBox => {
    let cur = makeGlyphBox(
      gName,
      initX,
      head.y,
      'noteheadParenthesis',
      metrics,
      scale,
      head.glyph.sourceId,
      head.glyph.color,
      head.glyph.highlightTag
    );
    if (head.glyph.sourceIds) cur = { ...cur, sourceIds: head.glyph.sourceIds };
    const maxIter = baseObs.length + placedParens.length + 2;
    for (let iter = 0; iter < maxIter; iter++) {
      let shift = 0;
      const checkObs = (obs: BBox): void => {
        if (cur.bbox.maxY <= obs.minY || cur.bbox.minY >= obs.maxY) return;
        if (cur.bbox.maxX <= obs.minX - g + 1e-9 || cur.bbox.minX >= obs.maxX + g - 1e-9) return;
        const delta = isLeft ? obs.minX - g - cur.bbox.maxX : obs.maxX + g - cur.bbox.minX;
        if (isLeft ? delta < shift : delta > shift) shift = delta;
      };
      for (const obs of baseObs) checkObs(obs);
      for (const obs of placedParens) checkObs(obs);
      if (Math.abs(shift) <= 1e-9) break;
      cur = shiftItem(cur, 'x', shift);
    }
    placedParens.push(cur.bbox);
    return cur;
  };

  return heads.map((h, i) => {
    if (!parenthesizedFlags[i]) return h;
    const left = sweepParen(
      'noteheadParenthesisLeft',
      h.glyph.bbox.minX - g - scale * lm.bBoxNE[0],
      h,
      true
    );
    const right = sweepParen(
      'noteheadParenthesisRight',
      h.glyph.bbox.maxX + g - scale * rm.bBoxSW[0],
      h,
      false
    );
    return { ...h, parentheses: [left, right] as const };
  });
}

export const ARPEGGIO_CONSTANTS = {
  scale: 1.0,
  toObstacleGap: 0.35,
  verticalOverhang: 0.45,
} as const;

export const BREATH_CONSTANTS = {
  commaY: 2.1,
  caesuraY: 0.9,
  commaGap: 0.45,
  caesuraGap: 0.5,
  scale: 1.0,
  beamClearGap: 0.35,
} as const;

export const TREMOLO_CONSTANTS = {
  stemTipPad: 0.45,
  headPad: 0.45,
  flagStemExtra: 1.0,
  wholeNoteGap: 0.55,
  scale: 1.0,
} as const;

export function tremoloGlyphForStrokes(strokes: number): SmuflGlyphName {
  if (strokes <= 1) return 'tremolo1';
  if (strokes === 2) return 'tremolo2';
  return 'tremolo3';
}

/**
 * PHR-02: Build a breath mark (`breathMarkComma` or `caesura`) right of `anchorRightX`
 * with no `sourceId` so playback highlighting never toggles phrase marks.
 */
export function buildBreathGlyph(
  kind: BreathMarkKind,
  anchorRightX: number,
  metrics: SmuflMetrics
): GlyphBox {
  const glyphName: SmuflGlyphName = kind === 'caesura' ? 'caesura' : 'breathMarkComma';
  const gap = kind === 'caesura' ? BREATH_CONSTANTS.caesuraGap : BREATH_CONSTANTS.commaGap;
  const y = kind === 'caesura' ? BREATH_CONSTANTS.caesuraY : BREATH_CONSTANTS.commaY;
  const scale = BREATH_CONSTANTS.scale;
  const m = metrics.glyphs[glyphName];
  const x = anchorRightX + gap - m.bBoxSW[0] * scale;
  return makeGlyphBox(glyphName, x, y, 'breathMark', metrics, scale);
}

export function chooseStemDirection(steps: readonly number[]): 'up' | 'down' {
  if (steps.length === 0) return 'down';
  if (steps.length === 1) {
    return steps[0]! >= 0 ? 'down' : 'up';
  }

  let sMin = Infinity;
  let sMax = -Infinity;
  let sum = 0;
  for (const s of steps) {
    if (s < sMin) sMin = s;
    if (s > sMax) sMax = s;
    sum += s;
  }

  const absMax = Math.abs(sMax);
  const absMin = Math.abs(sMin);
  if (absMax > absMin) return 'down';
  if (absMin > absMax) return 'up';

  const mean = sum / steps.length;
  if (mean > 0) return 'down';
  if (mean < 0) return 'up';
  return 'down';
}

export function noteheadGlyphForBaseDen(baseDen: BaseDurationDen): SmuflGlyphName {
  if (baseDen === 1) return 'noteheadWhole';
  if (baseDen === 2) return 'noteheadHalf';
  return 'noteheadBlack';
}

export function flagGlyphForBaseDen(baseDen: BaseDurationDen, dir: 'up' | 'down'): SmuflGlyphName | null {
  if (baseDen === 8) return dir === 'up' ? 'flag8thUp' : 'flag8thDown';
  if (baseDen === 16) return dir === 'up' ? 'flag16thUp' : 'flag16thDown';
  if (baseDen === 128) return dir === 'up' ? 'flag128thUp' : 'flag128thDown';
  if (baseDen === 64) return dir === 'up' ? 'flag64thUp' : 'flag64thDown';
  if (baseDen === 32) return dir === 'up' ? 'flag32ndUp' : 'flag32ndDown';
  return null;
}

export function restGlyphForBaseDen(baseDen: BaseDurationDen): SmuflGlyphName {
  switch (baseDen) {
    case 1:
      return 'restWhole';
    case 2:
      return 'restHalf';
    case 4:
      return 'restQuarter';
    case 8:
      return 'rest8th';
    case 16:
      return 'rest16th';
    case 32:
      return 'rest32nd';
    case 64:
      return 'rest64th';
    case 128:
      return 'rest128th';
  }
}

export function allocateChordDotSteps(sortedStepsDesc: readonly number[]): number[] {
  const occupied = new Set<number>();
  const result: number[] = [];

  for (const s of sortedStepsDesc) {
    const pref = s % 2 === 0 ? s + 1 : s;
    if (!occupied.has(pref)) {
      occupied.add(pref);
      result.push(pref);
      continue;
    }

    let k = 1;
    while (true) {
      const candDown = pref - 2 * k;
      if (!occupied.has(candDown)) {
        occupied.add(candDown);
        result.push(candDown);
        break;
      }
      const candUp = pref + 2 * k;
      if (!occupied.has(candUp)) {
        occupied.add(candUp);
        result.push(candUp);
        break;
      }
      k += 1;
    }
  }

  return result;
}

export function layoutRestColumn(
  event: RestEventIR,
  measureIndex: number,
  metrics: SmuflMetrics,
  stemRole: VoiceStemRole = 'neutral'
): ColumnLayout {
  const gName = event.fullMeasure ? 'restWhole' : restGlyphForBaseDen(event.baseDen);
  let restY = event.fullMeasure || event.baseDen === 1 ? 1.0 : 0.0;
  if (!event.fullMeasure) {
    if (stemRole === 'up') {
      restY = event.baseDen <= 2 ? 2.0 : 1.5;
    } else if (stemRole === 'down') {
      if (event.baseDen === 1) restY = -1.0;
      else if (event.baseDen === 2) restY = -2.0;
      else restY = -1.5;
    }
  }
  const restGlyph = makeGlyphBox(gName, 0, restY, 'rest', metrics, 1, event.id);

  const dots: GlyphBox[] = [];
  if (event.dots > 0) {
    const dotWidth = metrics.glyphs.augmentationDot.width;
    let dotX = restGlyph.bbox.maxX + 0.4;
    const dotStep = Math.round(restY * 2);
    const dotY = (dotStep % 2 === 0 ? dotStep + 1 : dotStep) * 0.5;
    for (let i = 0; i < event.dots; i++) {
      dots.push(makeGlyphBox('augmentationDot', dotX, dotY, 'dot', metrics, 1));
      dotX += dotWidth + 0.35;
    }
  }

  let leftExtent = restGlyph.bbox.minX;
  let rightExtent = restGlyph.bbox.maxX;
  for (const d of dots) {
    leftExtent = Math.min(leftExtent, d.bbox.minX);
    rightExtent = Math.max(rightExtent, d.bbox.maxX);
  }

  const breathGlyph = event.breathMark
    ? buildBreathGlyph(event.breathMark, rightExtent, metrics)
    : null;
  if (breathGlyph) {
    rightExtent = Math.max(rightExtent, breathGlyph.bbox.maxX);
  }

  const restCenterX = (restGlyph.bbox.minX + restGlyph.bbox.maxX) / 2;
  const belowLabelLocal =
    event.annotations &&
    (event.annotations.below.length > 0 ||
      (event.annotations.scaleDegrees?.some((d) => d.placement === 'below') ?? false))
      ? buildBelowAnnotationLocalItems(
          event.annotations.below,
          restCenterX,
          undefined,
          undefined,
          metrics,
          event.annotations.scaleDegrees
        )
      : null;

  return {
    event,
    measureIndex,
    stemRole,
    isBeamed: false,
    stemDir: null,
    stemCenterXRel: null,
    heads: [],
    ledgerLines: [],
    accidentals: [],
    arpeggios: [],
    dots,
    restGlyph,
    breathGlyph,
    tremoloGlyph: null,
    unBeamedStem: null,
    unBeamedFlag: null,
    graceItems: [],
    belowLabelLocal,
    leftExtent,
    rightExtent,
    anchors: [],
  };
}

type ChordPitch = { readonly pitch: PitchIR; readonly step: number };

export function sortStaffPitches(
  event: { readonly notes: readonly PitchIR[]; readonly ottavaShift?: -1 | 1 },
  clef: ClefName
): ChordPitch[] {
  return event.notes.map((pitch) => ({
    pitch,
    step: diatonicToStaffStep(pitch.diatonicPitch - 7 * (event.ottavaShift ?? 0), clef),
  })).sort((a, b) => a.step - b.step);
}

export function buildChordHeads(
  notes: readonly ChordPitch[],
  dir: 'up' | 'down' | null,
  offset: number,
  glyphName: SmuflGlyphName,
  metrics: SmuflMetrics,
  sourceId: string,
  palette?: Readonly<Record<string, string>>,
  scale = 1,
  fallbackTag?: string
): PositionedHead[] {
  const dxs = new Array<number>(notes.length).fill(0);
  const step = dir === 'down' ? -1 : 1;
  const first = step === 1 ? 0 : notes.length - 1;
  let displaced = false;
  for (let i = first + step; i >= 0 && i < notes.length; i += step) {
    displaced = !displaced && step * (notes[i]!.step - notes[i - step]!.step) <= 1;
    if (displaced) dxs[i] = step * offset;
  }
  return notes.map(({ pitch, step: staffStep }, i) => {
    const dx = dxs[i]!;
    const y = staffStep * 0.5;
    const tag = pitch.highlight ?? fallbackTag;
    const glyph = makeGlyphBox(glyphName, dx, y, 'notehead', metrics, scale, sourceId,
      resolveHighlightColor(tag, palette), tag);
    return { staffStep, dx, y, glyph };
  });
}

export function buildChordDots(
  notes: readonly ChordPitch[],
  heads: readonly PositionedHead[],
  event: { readonly id: string; readonly dots: number },
  flag: GlyphBox | null,
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>,
  grace?: { readonly scale: number; readonly stem: LineShape | null; readonly fallbackTag?: string }
): GlyphBox[] {
  if (event.dots === 0) return [];
  let right = grace?.stem ? grace.stem.x1 + grace.stem.thickness / 2 : -Infinity;
  for (const h of heads) {
    right = Math.max(right, h.glyph.bbox.maxX);
    if (h.parentheses) right = Math.max(right, h.parentheses[0].bbox.maxX, h.parentheses[1].bbox.maxX);
  }
  const descending = [...notes].sort((a, b) => b.step - a.step);
  const steps = allocateChordDotSteps(descending.map((n) => n.step));
  const dot = metrics.glyphs.augmentationDot;
  const scale = grace?.scale ?? 1;
  if (flag && (!grace || steps.some((step) =>
    step * 0.5 + dot.bBoxNE[1] * scale >= flag.bbox.minY &&
    step * 0.5 + dot.bBoxSW[1] * scale <= flag.bbox.maxY))) {
    right = Math.max(right, flag.bbox.maxX);
  }
  const start = right + 0.45 * scale;
  const stride = dot.width * scale + 0.35 * scale;
  return steps.flatMap((step, i) => {
    const tag = descending[i]?.pitch.highlight ?? grace?.fallbackTag;
    const color = resolveHighlightColor(tag, palette);
    return Array.from({ length: event.dots }, (_, k) =>
      makeGlyphBox('augmentationDot', start + k * stride, step * 0.5, 'dot', metrics, scale, event.id, color, tag));
  });
}

export function layoutNoteColumn(
  event: NoteOrChordEventIR,
  measureIndex: number,
  clef: ClefName,
  metrics: SmuflMetrics,
  isBeamed: boolean,
  forcedStemDir?: 'up' | 'down',
  palette?: Readonly<Record<string, string>>,
  stemRole: VoiceStemRole = 'neutral'
): ColumnLayout {
  const noteheadName = noteheadGlyphForBaseDen(event.baseDen);
  const headMetric = metrics.glyphs[noteheadName];
  const stemThickness = metrics.engravingDefaults.stemThickness;

  const sortedNotes = sortStaffPitches(event, clef);

  const steps = sortedNotes.map((n) => n.step);
  const roleDir = stemRole === 'up' || stemRole === 'down' ? stemRole : undefined;
  const stemDir: 'up' | 'down' | null =
    event.baseDen === 1 ? null : forcedStemDir ?? roleDir ?? chooseStemDirection(steps);

  const offset = stemDir === null ? headMetric.width : headMetric.width - stemThickness;
  const heads = buildChordHeads(sortedNotes, stemDir, offset, noteheadName, metrics, event.id, palette);

  // Shared event color iff all notes share identical non-empty highlight tag (PED-01)
  const firstTag = sortedNotes[0]?.pitch.highlight;
  const sharedTag =
    firstTag !== undefined && sortedNotes.every((n) => n.pitch.highlight === firstTag)
      ? firstTag
      : undefined;
  const sharedColor = resolveHighlightColor(sharedTag, palette);

  // STAFF-06: Ledger lines after displacement (using bare heads)
  const ledgerLines = buildLedgerLines(heads, metrics, sharedColor, sharedTag, event.id);

  // Stem & Flag (un-beamed) using bare heads
  let stemCenterXRel: number | null = null;
  let unBeamedStem: LineShape | null = null;
  let unBeamedFlag: GlyphBox | null = null;
  let stemRayObstacle: BBox | null = null;
  const anchors: Array<{ x: number; y: number; label: string }> = [];

  if (stemDir !== null) {
    const upAnchor = headMetric.anchors?.stemUpSE;
    const downAnchor = headMetric.anchors?.stemDownNW;
    if (!upAnchor || !downAnchor) {
      throw new Error(`Missing stem anchors on ${noteheadName}`);
    }
    stemCenterXRel =
      stemDir === 'up'
        ? upAnchor[0] - stemThickness / 2
        : downAnchor[0] + stemThickness / 2;

    const minY = heads[0]!.y;
    const maxY = heads[heads.length - 1]!.y;
    const startY = stemDir === 'up' ? minY + upAnchor[1] : maxY + downAnchor[1];
    anchors.push({
      x: stemDir === 'up' ? upAnchor[0] : downAnchor[0],
      y: startY,
      label: stemDir === 'up' ? 'stemUpSE' : 'stemDownNW',
    });

    if (!isBeamed) {
      const nominalLen = 3.5 + 0.75 * Math.max(0, event.beamCount - 2);
      const nominalEndY =
        stemDir === 'up'
          ? Math.max(0, maxY + nominalLen)
          : Math.min(0, minY - nominalLen);

      const flagName = flagGlyphForBaseDen(event.baseDen, stemDir);
      let actualEndY = nominalEndY;
      if (flagName) {
        const flagM = metrics.glyphs[flagName];
        const flagAnchor =
          stemDir === 'up' ? flagM.anchors?.stemUpNW : flagM.anchors?.stemDownSW;
        if (flagAnchor) {
          const stemLeftX = stemCenterXRel - stemThickness / 2;
          const flagX = stemLeftX - flagAnchor[0];
          const flagY = nominalEndY - flagAnchor[1];
          unBeamedFlag = makeGlyphBox(
            flagName,
            flagX,
            flagY,
            'flag',
            metrics,
            1,
            event.id,
            sharedColor,
            sharedTag
          );
          // Clamp stem end strictly within flag outer ink edge so stem never pokes out
          if (stemDir === 'up') {
            actualEndY = Math.min(nominalEndY, unBeamedFlag.bbox.maxY);
          } else {
            actualEndY = Math.max(nominalEndY, unBeamedFlag.bbox.minY);
          }
          anchors.push({
            x: flagX + flagAnchor[0],
            y: flagY + flagAnchor[1],
            label: stemDir === 'up' ? 'flag.stemUpNW' : 'flag.stemDownSW',
          });
        }
      }

      unBeamedStem = {
        kind: 'line',
        x1: stemCenterXRel,
        y1: startY,
        x2: stemCenterXRel,
        y2: actualEndY,
        thickness: stemThickness,
        role: 'stem',
        color: sharedColor,
        highlightTag: sharedTag,
        sourceId: event.id,
      };
    } else {
      stemRayObstacle = {
        minX: stemCenterXRel - stemThickness / 2,
        maxX: stemCenterXRel + stemThickness / 2,
        minY: stemDir === 'up' ? startY : -Infinity,
        maxY: stemDir === 'up' ? Infinity : startY,
      };
    }
  }

  const headCenterX =
    heads.length > 0 ? (heads[0]!.glyph.bbox.minX + heads[0]!.glyph.bbox.maxX) / 2 : 0.59;
  const evColor = resolveHighlightColor(event.highlight, palette);

  // TREM-02: Single-note & chord stem/whole-note tremolos (beamed tremolos deferred to systems.ts)
  let tremoloGlyph: GlyphBox | null = null;
  const strokes = event.tremolo ? tremoloStrokeCount(event.baseDen, event.tremolo) : 0;
  if (strokes > 0 && !isBeamed && unBeamedStem && stemDir !== null && stemCenterXRel !== null) {
    const dirSign = stemDir === 'up' ? 1 : -1;
    const headOuterY =
      stemDir === 'up'
        ? sortedNotes[sortedNotes.length - 1]!.step * 0.5 + 0.5
        : sortedNotes[0]!.step * 0.5 - 0.5;
    const tremGlyphName = tremoloGlyphForStrokes(strokes);
    const scale = TREMOLO_CONSTANTS.scale;
    const gH = metrics.glyphs[tremGlyphName].height * scale;
    const reqSpan =
      gH +
      TREMOLO_CONSTANTS.headPad +
      TREMOLO_CONSTANTS.stemTipPad +
      (unBeamedFlag ? TREMOLO_CONSTANTS.flagStemExtra : 0);
    if (Math.abs(unBeamedStem.y2 - headOuterY) < reqSpan) {
      const y2Old = unBeamedStem.y2;
      const y2New = headOuterY + dirSign * reqSpan;
      unBeamedStem = { ...unBeamedStem, y2: y2New };
      if (unBeamedFlag) {
        unBeamedFlag = shiftItem(unBeamedFlag, 'y', y2New - y2Old);
      }
    }
    const tremY = unBeamedFlag
      ? headOuterY + dirSign * (TREMOLO_CONSTANTS.headPad + gH / 2 + 0.15)
      : (headOuterY + unBeamedStem.y2) / 2;
    tremoloGlyph = makeGlyphBox(
      tremGlyphName,
      stemCenterXRel,
      tremY,
      'tremolo',
      metrics,
      scale,
      event.id,
      evColor,
      event.highlight
    );
  } else if (strokes > 0 && stemDir === null) {
    const dirSign =
      stemRole === 'up'
        ? 1
        : stemRole === 'down'
          ? -1
          : chooseStemDirection(steps) === 'up'
            ? 1
            : -1;
    let outerRefY =
      dirSign === 1
        ? (heads.length > 0 ? heads[heads.length - 1]!.y : 0) + 0.5
        : (heads.length > 0 ? heads[0]!.y : 0) - 0.5;
    for (const ll of ledgerLines) {
      const ht = ll.thickness / 2;
      if (dirSign === 1) {
        outerRefY = Math.max(outerRefY, ll.y1 + ht, ll.y2 + ht);
      } else {
        outerRefY = Math.min(outerRefY, ll.y1 - ht, ll.y2 - ht);
      }
    }
    const tremGlyphName = tremoloGlyphForStrokes(strokes);
    const scale = TREMOLO_CONSTANTS.scale;
    const gH = metrics.glyphs[tremGlyphName].height * scale;
    const tremY = outerRefY + dirSign * (TREMOLO_CONSTANTS.wholeNoteGap + gH / 2);
    tremoloGlyph = makeGlyphBox(
      tremGlyphName,
      headCenterX,
      tremY,
      'tremolo',
      metrics,
      scale,
      event.id,
      evColor,
      event.highlight
    );
  }

  // PAR-01: Parenthesized noteheads after bare heads, stems/rays, flags, and ledger lines
  const headsWithParens = layoutNoteheadParentheses(
    heads,
    sortedNotes.map((n) => Boolean(n.pitch.parenthesized)),
    ledgerLines,
    unBeamedStem ? getItemBBox(unBeamedStem) : stemRayObstacle,
    unBeamedFlag,
    metrics,
    1
  );

  // ACC-01..03: Accidentals clearing noteheads, parentheses, AND ledger lines
  const accidentals = layoutChordAccidentals(
    sortedNotes,
    headsWithParens,
    ledgerLines,
    metrics,
    event.id,
    1,
    palette
  );

  // ARP-02: Vertical arpeggio wave (with optional up/down arrow) clearing noteheads, parentheses, ledgers & accidentals
  const arpeggios: GlyphBox[] = [];
  if (event.arpeggio && headsWithParens.length >= 2) {
    const scale = ARPEGGIO_CONSTANTS.scale;
    const botY = headsWithParens[0]!.y;
    const topY = headsWithParens[headsWithParens.length - 1]!.y;
    const spanMinY = botY - ARPEGGIO_CONSTANTS.verticalOverhang;
    const spanMaxY = topY + ARPEGGIO_CONSTANTS.verticalOverhang;
    const targetSpan = spanMaxY - spanMinY;
    const overlapMinY = spanMinY - 0.1;
    const overlapMaxY = spanMaxY + 0.1;

    let obsLeftX = Infinity;
    const considerObs = (minX: number, minY: number, maxY: number): void => {
      if (maxY >= overlapMinY && minY <= overlapMaxY) {
        obsLeftX = Math.min(obsLeftX, minX);
      }
    };
    for (const h of headsWithParens) {
      considerObs(h.glyph.bbox.minX, h.glyph.bbox.minY, h.glyph.bbox.maxY);
      if (h.parentheses) {
        for (const p of h.parentheses) considerObs(p.bbox.minX, p.bbox.minY, p.bbox.maxY);
      }
    }
    for (const ll of ledgerLines) {
      const ht = ll.thickness / 2;
      considerObs(Math.min(ll.x1, ll.x2), Math.min(ll.y1, ll.y2) - ht, Math.max(ll.y1, ll.y2) + ht);
    }
    for (const acc of accidentals) considerObs(acc.bbox.minX, acc.bbox.minY, acc.bbox.maxY);
    if (!Number.isFinite(obsLeftX)) obsLeftX = headsWithParens[0]!.glyph.bbox.minX;

    const waveMaxX = obsLeftX - ARPEGGIO_CONSTANTS.toObstacleGap;
    const gmUp = metrics.glyphs.wiggleArpeggiatoUp;
    const repeatW = (gmUp.anchors?.repeatOffset?.[0] ?? gmUp.advanceWidth) * scale;
    const midY = (botY + topY) / 2;
    const segments: Array<{ glyphName: SmuflGlyphName; gy: number }> = [];

    if (event.arpeggio === 'normal') {
      const nW = Math.max(2, Math.ceil(targetSpan / repeatW));
      const y0 = midY - (nW * repeatW) / 2;
      for (let k = 0; k < nW; k++) {
        segments.push({ glyphName: 'wiggleArpeggiatoUp', gy: y0 + k * repeatW });
      }
    } else if (event.arpeggio === 'up') {
      const arrowLen = metrics.glyphs.wiggleArpeggiatoUpArrow.bBoxNE[0] * scale;
      const nW = Math.max(0, Math.ceil((targetSpan - arrowLen) / repeatW));
      const y0 = midY - (nW * repeatW + arrowLen) / 2;
      for (let k = 0; k < nW; k++) {
        segments.push({ glyphName: 'wiggleArpeggiatoUp', gy: y0 + k * repeatW });
      }
      segments.push({ glyphName: 'wiggleArpeggiatoUpArrow', gy: y0 + nW * repeatW });
    } else {
      const gmDownArrow = metrics.glyphs.wiggleArpeggiatoDownArrow;
      const arrowAdv = (gmDownArrow.anchors?.repeatOffset?.[0] ?? gmDownArrow.advanceWidth) * scale;
      const nW = Math.max(0, Math.ceil((targetSpan - arrowAdv) / repeatW));
      const y0 = midY - (arrowAdv + nW * repeatW) / 2;
      segments.push({ glyphName: 'wiggleArpeggiatoDownArrow', gy: y0 });
      for (let k = 0; k < nW; k++) {
        segments.push({ glyphName: 'wiggleArpeggiatoDown', gy: y0 + arrowAdv + k * repeatW });
      }
    }

    const maxRightOverhang = Math.max(
      0,
      ...segments.map((seg) => -metrics.glyphs[seg.glyphName].bBoxSW[1] * scale)
    );
    const originX = waveMaxX - maxRightOverhang;
    for (const seg of segments) {
      arpeggios.push(
        makeGlyphBox(
          seg.glyphName,
          originX,
          seg.gy,
          'arpeggio',
          metrics,
          scale,
          event.id,
          sharedColor,
          sharedTag,
          -90
        )
      );
    }
  }

  const dots = buildChordDots(sortedNotes, headsWithParens, event, unBeamedFlag, metrics, palette);

  // SPC-02: Compute exact local ink extents across ALL glyphs & ledger lines
  let leftExtent = Infinity;
  let rightExtent = -Infinity;
  const ext = (a: number, b: number) => {
    leftExtent = Math.min(leftExtent, a);
    rightExtent = Math.max(rightExtent, b);
  };
  for (const h of headsWithParens) {
    ext(h.glyph.bbox.minX, h.glyph.bbox.maxX);
    if (h.parentheses) {
      ext(h.parentheses[0].bbox.minX, h.parentheses[0].bbox.maxX);
      ext(h.parentheses[1].bbox.minX, h.parentheses[1].bbox.maxX);
    }
  }
  for (const ll of ledgerLines) ext(ll.x1, ll.x2);
  for (const acc of accidentals) ext(acc.bbox.minX, acc.bbox.maxX);
  for (const arp of arpeggios) ext(arp.bbox.minX, arp.bbox.maxX);
  for (const d of dots) ext(d.bbox.minX, d.bbox.maxX);
  if (unBeamedFlag) ext(unBeamedFlag.bbox.minX, unBeamedFlag.bbox.maxX);
  if (unBeamedStem) {
    ext(unBeamedStem.x1 - unBeamedStem.thickness / 2, unBeamedStem.x1 + unBeamedStem.thickness / 2);
  }
  if (tremoloGlyph) ext(tremoloGlyph.bbox.minX, tremoloGlyph.bbox.maxX);

  const breathGlyph = event.breathMark
    ? buildBreathGlyph(event.breathMark, rightExtent, metrics)
    : null;
  if (breathGlyph) {
    ext(breathGlyph.bbox.minX, breathGlyph.bbox.maxX);
  }

  const belowLabelLocal =
    event.annotations &&
    (event.annotations.below.length > 0 ||
      (event.annotations.scaleDegrees?.some((d) => d.placement === 'below') ?? false))
      ? buildBelowAnnotationLocalItems(
          event.annotations.below,
          headCenterX,
          evColor,
          event.highlight,
          metrics,
          event.annotations.scaleDegrees
        )
      : null;

  return {
    event,
    measureIndex,
    stemRole,
    isBeamed,
    stemDir,
    stemCenterXRel,
    heads: headsWithParens,
    ledgerLines,
    accidentals,
    arpeggios,
    dots,
    restGlyph: null,
    breathGlyph,
    tremoloGlyph,
    unBeamedStem,
    unBeamedFlag,
    graceItems: [],
    belowLabelLocal,
    leftExtent,
    rightExtent,
    anchors,
  };
}
