import {
  cmp,
  ZERO,
  toNumber,
  tryAdd,
  trySub,
  type Rational,
  rational,
} from '../core/rational.js';

function safeAddR(a: Rational, b: Rational): Rational {
  return tryAdd(a, b) ?? rational(1, 4);
}

function safeSubDur(a: Rational, b: Rational): Rational {
  const diff = trySub(a, b);
  if (diff && diff.num > 0) return diff;
  const numDiff = toNumber(a) - toNumber(b);
  if (Number.isFinite(numDiff) && numDiff > 0) {
    const num = Math.max(1, Math.min(4096, Math.round(numDiff * 1024)));
    return rational(num, 1024);
  }
  return rational(1, 8);
}
import type { BarlineKind } from '../dsl/ast.js';
import type {
  BeamGroupIR,
  HairpinIR,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  RestEventIR,
  ScoreIR,
  StaffIR,
} from '../ir/types.js';
import { BRAVURA_METRICS, type SmuflMetrics } from '../metrics/bravura-metrics.js';
import {
  layoutFingerings,
  layoutTextAnnotations,
  PEDAGOGY_CONSTANTS,
  resolveHighlightColor,
} from './annotations.js';
import {
  ARTICULATION_CONSTANTS,
  buildDynamicLocalSpec,
  HAIRPIN_CONSTANTS,
  layoutDynamicsAndHairpins,
  layoutInnerArticulations,
  layoutOuterArticulations,
  type DynamicAnchorInput,
  type HairpinFragmentInput,
} from './articulations.js';
import { chooseGroupStemDirection, layoutBeamGroup } from './beaming.js';
import { layoutGracePrefix } from './grace.js';
import { buildGrandStaffBrace, resolveVoicePairCollision } from './polyphony.js';
import {
  buildBarlineShapes,
  buildConnectedBarlineShapes,
  computeIdealSpace,
  computeLedgerRodExtra,
  computeOpticalDelta,
  computeSMin,
  resolveScoreDMin,
  SPACING_CONSTANTS,
} from './spacing.js';
import {
  buildKeySignatureGlyphSequence,
  buildSynchronizedPreamble,
  diatonicToStaffStep,
  PREAMBLE_CONSTANTS,
  type SyncPreambleInput,
} from './staff.js';
import { layoutNoteColumn, layoutRestColumn } from './stems-chords.js';
import {
  computeSlurDirection,
  computeTieGroupDirections,
  CROSS_SYSTEM_CONSTANTS,
  layoutCrossSystemSlurHalf,
  layoutCrossSystemTieHalf,
  layoutSlurs,
  layoutTies,
  TIE_SLUR_CONSTANTS,
} from './ties-slurs.js';
import { layoutTuplets } from './tuplets.js';
import {
  shiftItemX,
  shiftItemY,
  type BBox,
  type ColumnLayout,
  type DebugColumnInfo,
  type DynamicLocalSpec,
  type GlyphBox,
  type LayoutItem,
  type LayoutOptions,
  type LayoutTree,
  type LineShape,
  type PolygonShape,
  type SystemBounds,
} from './types.js';

export const SYSTEM_CONSTANTS = {
  grandStaffMarginLeft: 1.5,
  braceGapToBarline: 0.4,
  minInterStaffDistance: 10.0,
  interStaffInkClearance: 1.4,
  defaultSystemGap: 3.5,
  raggedLastRatio: 0.65,
} as const;

function ratKey(r: Rational): string {
  return `${r.num}/${r.den}`;
}

interface BuiltColSlot {
  readonly staffIdx: number;
  readonly voiceIdx: number;
  readonly col: ColumnLayout;
}

interface SpacerDynamicSlot {
  readonly staffIdx: number;
  readonly spec: DynamicLocalSpec;
}

interface SliceEventRef {
  readonly staffIdx: number;
  readonly eventId: string;
}

interface MeasureBeatSlice {
  readonly time: Rational;
  readonly slots: readonly BuiltColSlot[];
  readonly spacerDynamics: readonly SpacerDynamicSlot[];
  readonly staffEvents: readonly SliceEventRef[];
  readonly maxSpacerEnd: Rational;
}

interface PreparedMeasureStaff {
  readonly measure: MeasureIR;
  readonly beatSlices: Map<string, ColumnLayout[]>;
  readonly spacerDynamicsByBeat: ReadonlyMap<string, DynamicLocalSpec>;
  readonly allEventsSpanEnd: Rational;
}

interface PreparedStaff {
  readonly staff: StaffIR;
  readonly measures: PreparedMeasureStaff[];
}

function attachDynamicLocal(
  col: ColumnLayout,
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): ColumnLayout {
  if (!col.event.dynamic) return col;
  const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
  const color = resolveHighlightColor(evHl, palette);
  return {
    ...col,
    dynamicLocal: buildDynamicLocalSpec(col.event.dynamic, col.event.id, color, evHl, metrics),
  };
}

function dynamicAnchorRelX(col: ColumnLayout | undefined, metrics: SmuflMetrics): number {
  if (col) {
    if (col.heads.length > 0) {
      return (col.heads[0]!.glyph.bbox.minX + col.heads[0]!.glyph.bbox.maxX) / 2;
    }
    if (col.restGlyph) {
      return (col.restGlyph.bbox.minX + col.restGlyph.bbox.maxX) / 2;
    }
  }
  return metrics.glyphs.noteheadBlack.width / 2;
}

function measureEndFromEvents(m: MeasureIR): Rational {
  let maxEnd: Rational = ZERO;
  for (const ev of m.events) {
    const end = tryAdd(ev.beatStart, ev.duration);
    if (end) {
      if (cmp(end, maxEnd) > 0) maxEnd = end;
    } else {
      const approx = toNumber(ev.beatStart) + toNumber(ev.duration);
      if (Number.isFinite(approx) && approx > toNumber(maxEnd)) {
        const clampedNum = Math.max(1, Math.min(4096, Math.round(approx * 256)));
        maxEnd = rational(clampedNum, 256);
      }
    }
  }
  return maxEnd.num > 0 ? maxEnd : (m.capacityOverride ?? m.time.measureCapacity);
}

function buildPreparedStaves(
  ir: ScoreIR,
  metrics: SmuflMetrics,
  palette?: Readonly<Record<string, string>>
): PreparedStaff[] {
  return ir.staves.map((staff) => {
    const measures: PreparedMeasureStaff[] = staff.measures.map((m) => {
      const hasTwoVoices =
        m.voices.length >= 2 && m.voices.some((v, idx) => idx > 0 && v.events.length > 0);
      const beamedStemDir = new Map<string, 'up' | 'down'>();
      const beamedIds = new Set<string>();

      for (const v of m.voices) {
        const evMap = new Map(v.events.map((e) => [e.id, e] as const));
        const forcedDir =
          hasTwoVoices && v.voiceIndex === 0
            ? 'up'
            : hasTwoVoices && v.voiceIndex === 1
              ? 'down'
              : undefined;

        for (const bg of v.beamGroups) {
          const noteEvs = bg.eventIds
            .map((id) => evMap.get(id))
            .filter((e): e is NoteOrChordEventIR => e !== undefined && e.kind === 'notes');
          if (noteEvs.length >= 2) {
            const dir =
              forcedDir ??
              (v.stemRole === 'up' || v.stemRole === 'down'
                ? v.stemRole
                : chooseGroupStemDirection(noteEvs, (dp) => diatonicToStaffStep(dp, m.clef)));
            for (const ev of noteEvs) {
              beamedIds.add(ev.id);
              beamedStemDir.set(ev.id, dir);
            }
          }
        }
      }

      // Build local columns grouped by (voiceIndex, beatStart)
      const voiceBuckets = new Map<string, { v1?: ColumnLayout; v2?: ColumnLayout }>();
      const spacerDynamicsByBeat = new Map<string, DynamicLocalSpec>();

      for (const v of m.voices) {
        const defaultRole =
          hasTwoVoices && v.voiceIndex === 0
            ? 'up'
            : hasTwoVoices && v.voiceIndex === 1
              ? 'down'
              : v.stemRole;

        for (const ev of v.events) {
          if (ev.kind === 'spacer') {
            if (ev.dynamic && !spacerDynamicsByBeat.has(ratKey(ev.beatStart))) {
              spacerDynamicsByBeat.set(
                ratKey(ev.beatStart),
                buildDynamicLocalSpec(ev.dynamic, ev.id, undefined, undefined, metrics)
              );
            }
            continue;
          }
          const role =
            hasTwoVoices && v.voiceIndex === 0
              ? 'up'
              : hasTwoVoices && v.voiceIndex === 1
                ? 'down'
                : (ev as NoteOrChordEventIR | RestEventIR).stemRole ?? defaultRole;

          let col: ColumnLayout;
          if (ev.kind === 'rest') {
            col = layoutRestColumn(ev, m.index, metrics, role);
          } else {
            const baseCol = layoutNoteColumn(
              ev,
              m.index,
              m.clef,
              metrics,
              beamedIds.has(ev.id),
              beamedStemDir.get(ev.id),
              palette,
              role
            );
            if (ev.gracePrefix && ev.gracePrefix.length > 0) {
              const graceRes = layoutGracePrefix(ev.gracePrefix, baseCol.leftExtent, m.clef, metrics);
              col = {
                ...baseCol,
                graceItems: graceRes.items,
                leftExtent: Math.min(baseCol.leftExtent, graceRes.leftExtent),
              };
            } else {
              col = baseCol;
            }
          }

          col = { ...col, voiceIndex: v.voiceIndex };
          const key = ratKey(ev.beatStart);
          const bucket = voiceBuckets.get(key) ?? {};
          if (v.voiceIndex === 0) bucket.v1 = col;
          else bucket.v2 = col;
          voiceBuckets.set(key, bucket);
        }
      }

      const beatSlices = new Map<string, ColumnLayout[]>();
      for (const [k, bucket] of voiceBuckets.entries()) {
        if (bucket.v1 && bucket.v2) {
          const resolved = resolveVoicePairCollision(bucket.v1, bucket.v2, metrics);
          beatSlices.set(k, [
            attachDynamicLocal(resolved.v1, palette, metrics),
            attachDynamicLocal(resolved.v2, palette, metrics),
          ]);
        } else if (bucket.v1) {
          beatSlices.set(k, [attachDynamicLocal(bucket.v1, palette, metrics)]);
        } else if (bucket.v2) {
          beatSlices.set(k, [attachDynamicLocal(bucket.v2, palette, metrics)]);
        }
      }

      return {
        measure: m,
        beatSlices,
        spacerDynamicsByBeat,
        allEventsSpanEnd: measureEndFromEvents(m),
      };
    });

    return { staff, measures };
  });
}

interface PlacedSliceEntry {
  readonly staffIdx: number;
  readonly col: ColumnLayout;
  readonly x: number;
  readonly springWidth: number;
}

interface SolvedBarline {
  readonly measureIdx: number;
  readonly leftX: number;
  readonly kind: BarlineKind;
  readonly suppress: boolean;
}

interface PlacedDynamicAnchor {
  readonly staffIdx: number;
  readonly anchorX: number;
  readonly spec: DynamicLocalSpec;
}

interface SolvedSystemGeometry {
  readonly startM: number;
  readonly endM: number;
  readonly naturalWidth: number;
  readonly finalWidth: number;
  readonly totalSpringWeight: number;
  readonly overflowed: boolean;
  readonly preambleItemsByStaff: GlyphBox[][];
  readonly preambleInkRightByStaff: number[];
  readonly openingBarlines: Array<{ measureIdx: number; leftX: number; kind: '|:' }>;
  readonly placedColumns: PlacedSliceEntry[];
  readonly placedDynamics: readonly PlacedDynamicAnchor[];
  readonly sliceXByEventId: ReadonlyMap<string, number>;
  readonly anchorXByEventId: ReadonlyMap<string, number>;
  readonly barlines: SolvedBarline[];
  readonly staffRightX: number;
}

interface IndexedHairpin {
  readonly hp: HairpinIR;
  readonly staffIdx: number;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly minAnchorSpan: number;
  readonly startDynEventId?: string;
  readonly endDynEventId?: string;
  readonly startShared: boolean;
  readonly endShared: boolean;
}

interface StaffHairpinIndex {
  readonly all: readonly IndexedHairpin[];
  readonly byEndEventId: ReadonlyMap<string, readonly IndexedHairpin[]>;
}

function preindexHairpins(
  ir: ScoreIR,
  preparedStaves: readonly PreparedStaff[],
  metrics: SmuflMetrics
): StaffHairpinIndex[] {
  const capR = metrics.engravingDefaults.hairpinThickness / 2;

  return ir.staves.map((staffIr, sIdx) => {
    const hairpins = staffIr.hairpins ?? [];
    if (hairpins.length === 0) {
      return { all: [], byEndEventId: new Map() };
    }

    const ps = preparedStaves[sIdx]!;
    const dynByBeatSide = new Map<string, DynamicLocalSpec>();
    for (let mIdx = 0; mIdx < ps.measures.length; mIdx++) {
      const pm = ps.measures[mIdx]!;
      for (const [bKey, cols] of pm.beatSlices.entries()) {
        for (const col of cols) {
          if (col.dynamicLocal) {
            const dk = `${mIdx}:${bKey}:${col.dynamicLocal.placement}`;
            if (!dynByBeatSide.has(dk)) dynByBeatSide.set(dk, col.dynamicLocal);
          }
        }
      }
      for (const [bKey, spec] of pm.spacerDynamicsByBeat.entries()) {
        const dk = `${mIdx}:${bKey}:${spec.placement}`;
        if (!dynByBeatSide.has(dk)) dynByBeatSide.set(dk, spec);
      }
    }

    const startBeats = new Set<string>();
    const endBeats = new Set<string>();
    for (const hp of hairpins) {
      startBeats.add(`${hp.startMeasure}:${ratKey(hp.startBeat)}:${hp.placement}`);
      endBeats.add(`${hp.endMeasure}:${ratKey(hp.endBeat)}:${hp.placement}`);
    }

    const all: IndexedHairpin[] = [];
    const byEndEventId = new Map<string, IndexedHairpin[]>();

    for (const hp of hairpins) {
      const startKey = `${hp.startMeasure}:${ratKey(hp.startBeat)}:${hp.placement}`;
      const endKey = `${hp.endMeasure}:${ratKey(hp.endBeat)}:${hp.placement}`;
      const startDyn = dynByBeatSide.get(startKey);
      const endDyn = dynByBeatSide.get(endKey);
      const startShared = startBeats.has(startKey) && endBeats.has(startKey) && !startDyn;
      const endShared = startBeats.has(endKey) && endBeats.has(endKey) && !endDyn;

      const startOffset = startDyn
        ? startDyn.rightInkRel + HAIRPIN_CONSTANTS.dynGap + capR
        : startShared
          ? HAIRPIN_CONSTANTS.sharedOnsetGap / 2 + capR
          : 0;
      const endOffset = endDyn
        ? -endDyn.leftInkRel + HAIRPIN_CONSTANTS.dynGap + capR
        : endShared
          ? HAIRPIN_CONSTANTS.sharedOnsetGap / 2 + capR
          : 0;
      const minAnchorSpan = HAIRPIN_CONSTANTS.minSpan + startOffset + endOffset;

      const indexed: IndexedHairpin = {
        hp,
        staffIdx: sIdx,
        startOffset,
        endOffset,
        minAnchorSpan,
        startDynEventId: startDyn?.eventId,
        endDynEventId: endDyn?.eventId,
        startShared,
        endShared,
      };
      all.push(indexed);
      const list = byEndEventId.get(hp.endEventId) ?? [];
      list.push(indexed);
      byEndEventId.set(hp.endEventId, list);
    }

    return { all, byEndEventId };
  });
}

interface CrossMeasureIncomingInfo {
  readonly tieTargetIds: ReadonlySet<string>;
  readonly outgoingTieEventIds: ReadonlySet<string>;
  readonly slurTargetIds: ReadonlySet<string>;
  readonly outgoingSlurEventIds: ReadonlySet<string>;
  readonly slurDownStemTargetIds: ReadonlySet<string>;
}

function precomputeCrossMeasureIncoming(
  ir: ScoreIR,
  preparedStaves: readonly PreparedStaff[]
): CrossMeasureIncomingInfo[][] {
  return ir.staves.map((staffIr, sIdx) => {
    const ps = preparedStaves[sIdx]!;
    const mCount = ps.measures.length;
    const perMeasure = Array.from({ length: mCount }, () => ({
      tieTargetIds: new Set<string>(),
      outgoingTieEventIds: new Set<string>(),
      slurTargetIds: new Set<string>(),
      outgoingSlurEventIds: new Set<string>(),
      slurDownStemTargetIds: new Set<string>(),
    }));

    const eventMeta = new Map<string, { measureIdx: number; col?: ColumnLayout; orderIdx: number }>();
    const colsInOrder: ColumnLayout[] = [];
    for (let mIdx = 0; mIdx < mCount; mIdx++) {
      const pm = ps.measures[mIdx]!;
      for (const ev of pm.measure.events) {
        eventMeta.set(ev.id, { measureIdx: mIdx, orderIdx: colsInOrder.length });
      }
      const sliceKeys = Array.from(pm.beatSlices.entries()).sort((a, b) => {
        const ra = a[1][0]?.event.beatStart ?? ZERO;
        const rb = b[1][0]?.event.beatStart ?? ZERO;
        return cmp(ra, rb);
      });
      for (const [, cols] of sliceKeys) {
        for (const col of cols) {
          eventMeta.set(col.event.id, { measureIdx: mIdx, col, orderIdx: colsInOrder.length });
          colsInOrder.push(col);
        }
      }
    }

    for (const tie of staffIr.ties) {
      const f = eventMeta.get(tie.fromEventId);
      const t = eventMeta.get(tie.toEventId);
      if (f && t && f.measureIdx < t.measureIdx) {
        perMeasure[t.measureIdx]!.tieTargetIds.add(tie.toEventId);
        perMeasure[f.measureIdx]!.outgoingTieEventIds.add(tie.fromEventId);
      }
    }

    for (const slur of staffIr.slurs) {
      const f = eventMeta.get(slur.fromEventId);
      const t = eventMeta.get(slur.toEventId);
      if (f && t && f.measureIdx < t.measureIdx) {
        perMeasure[t.measureIdx]!.slurTargetIds.add(slur.toEventId);
        perMeasure[f.measureIdx]!.outgoingSlurEventIds.add(slur.fromEventId);
        if (f.col && t.col) {
          const lo = Math.min(f.orderIdx, t.orderIdx);
          const hi = Math.max(f.orderIdx, t.orderIdx);
          const spanned = colsInOrder.slice(lo, hi + 1);
          const dir = computeSlurDirection(spanned.length > 0 ? spanned : [f.col, t.col]);
          if (dir === -1 && t.col.stemDir === 'down' && t.col.stemCenterXRel !== null) {
            perMeasure[t.measureIdx]!.slurDownStemTargetIds.add(slur.toEventId);
          }
        }
      }
    }

    return perMeasure;
  });
}

function buildMeasureSlices(
  preparedStaves: readonly PreparedStaff[],
  mIdx: number
): MeasureBeatSlice[] {
  const timeMap = new Map<
    string,
    {
      time: Rational;
      slots: BuiltColSlot[];
      spacerDynamics: SpacerDynamicSlot[];
      staffEvents: SliceEventRef[];
      maxSpacerEnd: Rational;
    }
  >();

  for (let s = 0; s < preparedStaves.length; s++) {
    const pm = preparedStaves[s]!.measures[mIdx]!;
    for (const ev of pm.measure.events) {
      const k = ratKey(ev.beatStart);
      if (!timeMap.has(k)) {
        timeMap.set(k, {
          time: ev.beatStart,
          slots: [],
          spacerDynamics: [],
          staffEvents: [],
          maxSpacerEnd: ev.beatStart,
        });
      }
      const entry = timeMap.get(k)!;
      entry.staffEvents.push({ staffIdx: s, eventId: ev.id });
      const evEnd = safeAddR(ev.beatStart, ev.duration);
      if (cmp(evEnd, entry.maxSpacerEnd) > 0) entry.maxSpacerEnd = evEnd;
    }

    for (const [k, cols] of pm.beatSlices.entries()) {
      const entry = timeMap.get(k)!;
      for (const col of cols) {
        entry.slots.push({ staffIdx: s, voiceIdx: col.voiceIndex ?? 0, col });
      }
    }

    for (const [k, spec] of pm.spacerDynamicsByBeat.entries()) {
      const entry = timeMap.get(k);
      if (!entry) continue;
      const hasColDyn = entry.slots.some((sl) => sl.staffIdx === s && sl.col.dynamicLocal);
      if (!hasColDyn) {
        entry.spacerDynamics.push({ staffIdx: s, spec });
      }
    }
  }

  return Array.from(timeMap.values()).sort((a, b) => cmp(a.time, b.time));
}

function solveSystemMeasures(
  preparedStaves: readonly PreparedStaff[],
  incomingByStaffMeasure: readonly CrossMeasureIncomingInfo[][],
  hairpinIndexByStaff: readonly StaffHairpinIndex[],
  startM: number,
  endM: number,
  totalMeasureCount: number,
  staffStartX: number,
  dMin: Rational,
  sMin: number,
  metrics: SmuflMetrics,
  options: {
    readonly isCompact: boolean;
    readonly hideTimeSig: boolean;
    readonly suppressFinalImplicitBarline: boolean;
    readonly targetWidth?: number;
  }
): SolvedSystemGeometry {
  const staffCount = preparedStaves.length;
  const preambleItemsByStaff: GlyphBox[][] = Array.from({ length: staffCount }, () => []);
  const preambleInkRightByStaff = new Array<number>(staffCount).fill(staffStartX);
  const openingBarlines: Array<{ measureIdx: number; leftX: number; kind: '|:' }> = [];
  const barlines: SolvedBarline[] = [];
  const inlinePreambleBatches: Array<{
    readonly measureIdx: number;
    readonly staffIdx: number;
    readonly startIdx: number;
    readonly count: number;
  }> = [];

  interface SliceDynamicRef {
    readonly staffIdx: number;
    readonly anchorRelX: number;
    readonly spec: DynamicLocalSpec;
  }

  interface SlicePlacementEventRef {
    readonly staffIdx: number;
    readonly eventId: string;
    readonly anchorRelX: number;
  }

  interface SlicePlacement {
    readonly measureIdx: number;
    readonly x: number;
    readonly springWidth: number;
    readonly slots: readonly BuiltColSlot[];
    readonly dynamics: readonly SliceDynamicRef[];
    readonly staffEvents: readonly SlicePlacementEventRef[];
  }
  const slicePlacements: SlicePlacement[] = [];
  const springSlots: Array<{ index: number; weight: number }> = [];
  const runningSliceXByEventId = new Map<string, number>();
  const runningAnchorXByEventId = new Map<string, number>();
  const hairpinCapR = metrics.engravingDefaults.hairpinThickness / 2;
  const commonSharedRelX = metrics.glyphs.noteheadBlack.width / 2;

  const lastBelowByStaff = new Array<{ x: number; relMaxX: number } | null>(staffCount).fill(null);
  const lastDynByStaffSide = new Map<string, { anchorX: number; rightInkRel: number }>();
  const preBarlineGap = options.isCompact ? 0.45 : SPACING_CONSTANTS.preBarlineGap;
  let cursorX = staffStartX;
  let prevBarRightX = staffStartX;

  for (let mIdx = startM; mIdx <= endM; mIdx++) {
    const isSystemStart = mIdx === startM;
    const isScoreInitial = mIdx === 0;
    const preInputs: SyncPreambleInput[] = preparedStaves.map((ps) => {
      const m = ps.measures[mIdx]!.measure;
      const showClef = isSystemStart ? true : m.showClef;
      const showKey = isSystemStart
        ? m.key.fifths !== 0 ||
          (m.showKey && m.previousKey !== undefined && m.previousKey.fifths !== m.key.fifths)
        : m.showKey;
      const showTime = m.showTime && !options.hideTimeSig;
      return {
        clef: m.clef,
        key: m.key,
        previousKey: m.previousKey,
        time: m.time,
        showClef,
        showKey,
        showTime,
      };
    });

    let measurePreambleRightX: number | undefined;
    const anyPreamble = preInputs.some(
      (p) =>
        p.showClef ||
        (p.showKey && buildKeySignatureGlyphSequence(p.clef, p.key, p.previousKey, metrics).length > 0) ||
        (p.showTime && !options.hideTimeSig)
    );
    if (anyPreamble) {
      const pre = buildSynchronizedPreamble(
        preInputs,
        cursorX,
        isSystemStart || isScoreInitial,
        metrics,
        options.isCompact
      );
      measurePreambleRightX = pre.rightEdgeX;
      for (let s = 0; s < staffCount; s++) {
        const stItems = preambleItemsByStaff[s]!;
        const startIdx = stItems.length;
        const added = pre.perStaffItems[s]!;
        stItems.push(...added);
        if (!isSystemStart && added.length > 0) {
          inlinePreambleBatches.push({
            measureIdx: mIdx,
            staffIdx: s,
            startIdx,
            count: added.length,
          });
        }
      }
      const gap =
        isSystemStart || isScoreInitial
          ? options.isCompact
            ? PREAMBLE_CONSTANTS.compactPreambleToFirstNoteGap
            : PREAMBLE_CONSTANTS.preambleToFirstNoteGap
          : PREAMBLE_CONSTANTS.inlineChangeToNoteGap;
      cursorX = pre.rightEdgeX + gap;
    } else if (!isSystemStart) {
      cursorX += options.isCompact ? 0.65 : SPACING_CONSTANTS.postBarlineGap;
    }

    let openBuiltRightEdgeX: number | undefined;
    const refMeasure = preparedStaves[0]!.measures[mIdx]!.measure;
    if (refMeasure.openingBarline) {
      openingBarlines.push({ measureIdx: mIdx, leftX: cursorX, kind: refMeasure.openingBarline });
      const openBuilt = buildBarlineShapes(refMeasure.openingBarline, cursorX, metrics);
      openBuiltRightEdgeX = openBuilt.rightEdgeX;
      cursorX = openBuilt.rightEdgeX + SPACING_CONSTANTS.postBarlineGap;
    }

    if (isSystemStart) {
      for (let s = 0; s < staffCount; s++) {
        let inkRight = staffStartX;
        for (const item of preambleItemsByStaff[s]!) {
          inkRight = Math.max(inkRight, item.bbox.maxX);
        }
        if (openBuiltRightEdgeX !== undefined) {
          inkRight = Math.max(inkRight, openBuiltRightEdgeX);
        }
        preambleInkRightByStaff[s] = inkRight;
      }
    }

    const slices = buildMeasureSlices(preparedStaves, mIdx);
    const hasPolyOrMulti =
      staffCount > 1 ||
      preparedStaves.some((ps) => {
        const m = ps.measures[mIdx]!.measure;
        return m.voices.length >= 2 && m.voices.some((v, idx) => idx > 0 && v.events.length > 0);
      });

    if (slices.length === 0) {
      cursorX += SPACING_CONSTANTS.emptyMeasureMinWidth;
    } else {
      // Track latest placed column per staff & per lane within this measure
      const activeByLane = new Map<string, { col: ColumnLayout; x: number }>();

      for (let sIdx = 0; sIdx < slices.length; sIdx++) {
        const slice = slices[sIdx]!;
        let x: number;
        let springW: number;

        if (sIdx === 0) {
          let minLeft = Infinity;
          for (const sl of slice.slots) {
            minLeft = Math.min(minLeft, sl.col.leftExtent);
          }
          if (!Number.isFinite(minLeft)) minLeft = 0;
          x = cursorX - minLeft;

          const firstDur =
            slices.length > 1
              ? safeSubDur(slices[1]!.time, slice.time)
              : safeSubDur(
                  preparedStaves[0]!.measures[mIdx]!.allEventsSpanEnd,
                  slice.time
                );
          springW = computeIdealSpace(firstDur, dMin, sMin);

          for (const sl of slice.slots) {
            if (sl.col.belowLabelLocal && x + sl.col.belowLabelLocal.minX < staffStartX + 0.2) {
              x = staffStartX + 0.2 - sl.col.belowLabelLocal.minX;
            }
          }

          if (isSystemStart && startM > 0) {
            for (const sl of slice.slots) {
              const inc = incomingByStaffMeasure[sl.staffIdx]?.[mIdx];
              if (!inc) continue;
              const preRight = preambleInkRightByStaff[sl.staffIdx] ?? staffStartX;
              const hasIncomingTie =
                inc.tieTargetIds.has(sl.col.event.id) ||
                (inc.tieTargetIds.size > 0 && sl.col.heads.length > 0);
              const hasIncomingSlur =
                inc.slurTargetIds.has(sl.col.event.id) ||
                (inc.slurTargetIds.size > 0 && sl.col.heads.length > 0);

              if (hasIncomingTie && sl.col.heads.length > 0) {
                let minHeadLeftRel = Infinity;
                for (const h of sl.col.heads) {
                  minHeadLeftRel = Math.min(minHeadLeftRel, h.glyph.bbox.minX);
                }
                const reqX =
                  preRight +
                  CROSS_SYSTEM_CONSTANTS.incomingEdgePad +
                  CROSS_SYSTEM_CONSTANTS.minIncomingTieSpan +
                  TIE_SLUR_CONSTANTS.tieHorizontalGap -
                  minHeadLeftRel;
                if (x < reqX) x = reqX;
              } else if (hasIncomingSlur) {
                const headCenterRel =
                  sl.col.heads.length > 0
                    ? (sl.col.heads[0]!.glyph.bbox.minX + sl.col.heads[0]!.glyph.bbox.maxX) / 2
                    : 0.59;
                const anchorRel =
                  inc.slurDownStemTargetIds.has(sl.col.event.id) && sl.col.stemCenterXRel !== null
                    ? Math.min(headCenterRel, sl.col.stemCenterXRel)
                    : headCenterRel;
                const reqX =
                  preRight +
                  CROSS_SYSTEM_CONSTANTS.incomingEdgePad +
                  CROSS_SYSTEM_CONSTANTS.minIncomingSlurSpan -
                  anchorRel;
                if (x < reqX) x = reqX;
              }
            }
          }
        } else {
          const prevSlice = slices[sIdx - 1]!;
          const prevSliceX = slicePlacements[slicePlacements.length - 1]!.x;
          const dt = safeSubDur(slice.time, prevSlice.time);
          const ideal = computeIdealSpace(dt, dMin, sMin);

          let optical = 0;
          if (!hasPolyOrMulti && prevSlice.slots.length === 1 && slice.slots.length === 1) {
            optical = computeOpticalDelta(prevSlice.slots[0]!.col.stemDir, slice.slots[0]!.col.stemDir);
          }
          springW = Math.max(sMin * 0.5, ideal + optical);

          let reqX = prevSliceX + springW;
          for (const currSlot of slice.slots) {
            // Check clearance against all recently placed columns on the SAME staff
            for (const [laneKey, prevPlaced] of activeByLane.entries()) {
              const laneStaff = Number.parseInt(laneKey.split(':')[0]!, 10);
              if (laneStaff !== currSlot.staffIdx) continue;
              const inkRod =
                prevPlaced.col.rightExtent - currSlot.col.leftExtent + SPACING_CONSTANTS.minInterColumnGap;
              const ledgerRod = computeLedgerRodExtra(prevPlaced.col, currSlot.col);
              const rodReq = prevPlaced.x + Math.max(inkRod, ledgerRod);
              if (rodReq > reqX) reqX = rodReq;
            }
          }
          x = reqX;
        }

        // PED-04 cross-column & cross-bar below-label Rod per staff
        for (const sl of slice.slots) {
          const prevBelow = lastBelowByStaff[sl.staffIdx];
          if (sl.col.belowLabelLocal && prevBelow) {
            const minXForLabel =
              prevBelow.x +
              prevBelow.relMaxX -
              sl.col.belowLabelLocal.minX +
              PEDAGOGY_CONSTANTS.textColumnGap;
            if (x < minXForLabel) x = minXForLabel;
          }
        }

        // Dynamic horizontal rods (columns + spacers) across columns, barlines, and system edges
        const sliceDynamics: SliceDynamicRef[] = [];
        for (const sl of slice.slots) {
          if (sl.col.dynamicLocal) {
            sliceDynamics.push({
              staffIdx: sl.staffIdx,
              anchorRelX: dynamicAnchorRelX(sl.col, metrics),
              spec: sl.col.dynamicLocal,
            });
          }
        }
        for (const sd of slice.spacerDynamics) {
          const matchCol = slice.slots.find((sl) => sl.staffIdx === sd.staffIdx)?.col;
          sliceDynamics.push({
            staffIdx: sd.staffIdx,
            anchorRelX: dynamicAnchorRelX(matchCol, metrics),
            spec: sd.spec,
          });
        }

        const leftBaseBound =
          mIdx === startM ? staffStartX + 0.2 : prevBarRightX + 0.2;
        const dynLeftBound =
          openBuiltRightEdgeX !== undefined
            ? Math.max(leftBaseBound, openBuiltRightEdgeX + 0.2)
            : leftBaseBound;

        for (const dyn of sliceDynamics) {
          const staffLeftInk =
            mIdx === startM
              ? (preambleInkRightByStaff[dyn.staffIdx] ?? staffStartX)
              : measurePreambleRightX !== undefined
                ? measurePreambleRightX
                : prevBarRightX;
          const effDynLeftBound = Math.max(dynLeftBound, staffLeftInk + 0.2);
          const minXForLeft = effDynLeftBound - dyn.anchorRelX - dyn.spec.leftInkRel;
          if (x < minXForLeft) x = minXForLeft;

          const prevDyn = lastDynByStaffSide.get(`${dyn.staffIdx}:${dyn.spec.placement}`);
          if (prevDyn) {
            const minXForDyn =
              prevDyn.anchorX +
              prevDyn.rightInkRel -
              dyn.spec.leftInkRel +
              ARTICULATION_CONSTANTS.dynamicHorizontalGap -
              dyn.anchorRelX;
            if (x < minXForDyn) x = minXForDyn;
          }
        }

        const sliceEventRefs: SlicePlacementEventRef[] = slice.staffEvents.map((se) => {
          const matchCol =
            slice.slots.find((sl) => sl.col.event.id === se.eventId)?.col ??
            slice.slots.find((sl) => sl.staffIdx === se.staffIdx)?.col;
          return {
            staffIdx: se.staffIdx,
            eventId: se.eventId,
            anchorRelX: dynamicAnchorRelX(matchCol, metrics),
          };
        });

        for (const se of sliceEventRefs) {
          const endingHps = hairpinIndexByStaff[se.staffIdx]?.byEndEventId.get(se.eventId);
          if (!endingHps) continue;
          for (const ihp of endingHps) {
            if (ihp.hp.startMeasure < startM) continue;
            const startAnchorX = ihp.startDynEventId
              ? runningAnchorXByEventId.get(ihp.startDynEventId)
              : ihp.startShared
                ? (() => {
                    const sx = runningSliceXByEventId.get(ihp.hp.startEventId);
                    return sx !== undefined ? sx + commonSharedRelX : undefined;
                  })()
                : runningAnchorXByEventId.get(ihp.hp.startEventId);
            if (startAnchorX === undefined) continue;
            const endAnchorRelX =
              ihp.endDynEventId !== undefined
                ? (sliceEventRefs.find((r) => r.eventId === ihp.endDynEventId)?.anchorRelX ?? se.anchorRelX)
                : ihp.endShared
                  ? commonSharedRelX
                  : se.anchorRelX;
            const reqX = startAnchorX + ihp.minAnchorSpan - endAnchorRelX;
            if (x < reqX) x = reqX;
          }
        }

        if (sIdx > 0) {
          springSlots.push({ index: slicePlacements.length, weight: springW });
        }
        slicePlacements.push({
          measureIdx: mIdx,
          x,
          springWidth: springW,
          slots: slice.slots,
          dynamics: sliceDynamics,
          staffEvents: sliceEventRefs,
        });

        for (const se of sliceEventRefs) {
          runningSliceXByEventId.set(se.eventId, x);
          runningAnchorXByEventId.set(se.eventId, x + se.anchorRelX);
        }

        for (const sl of slice.slots) {
          activeByLane.set(`${sl.staffIdx}:${sl.voiceIdx}`, { col: sl.col, x });
          if (sl.col.belowLabelLocal) {
            lastBelowByStaff[sl.staffIdx] = { x, relMaxX: sl.col.belowLabelLocal.maxX };
          }
        }
        for (const dyn of sliceDynamics) {
          lastDynByStaffSide.set(`${dyn.staffIdx}:${dyn.spec.placement}`, {
            anchorX: x + dyn.anchorRelX,
            rightInkRel: dyn.spec.rightInkRel,
          });
        }
      }

      const lastSlice = slices[slices.length - 1]!;
      const lastSliceX = slicePlacements[slicePlacements.length - 1]!.x;
      let maxMeasureEnd = ZERO;
      for (const ps of preparedStaves) {
        const end = ps.measures[mIdx]!.allEventsSpanEnd;
        if (cmp(end, maxMeasureEnd) > 0) maxMeasureEnd = end;
      }
      const tailDur = cmp(maxMeasureEnd, lastSlice.time) > 0
        ? safeSubDur(maxMeasureEnd, lastSlice.time)
        : rational(1, 4);
      const lastDurIdeal = computeIdealSpace(tailDur, dMin, sMin);

      let maxRightAfterLast = -Infinity;
      let maxDynRightWithGap = -Infinity;
      for (const sl of lastSlice.slots) {
        maxRightAfterLast = Math.max(maxRightAfterLast, lastSliceX + sl.col.rightExtent);
      }
      for (const sp of slicePlacements) {
        if (sp.measureIdx !== mIdx) continue;
        for (const sl of sp.slots) {
          const incInfo = incomingByStaffMeasure[sl.staffIdx]?.[mIdx];
          if (!incInfo) continue;
          if (incInfo.outgoingTieEventIds.has(sl.col.event.id)) {
            maxRightAfterLast = Math.max(
              maxRightAfterLast,
              sp.x + sl.col.rightExtent + TIE_SLUR_CONSTANTS.tieHorizontalGap + 0.65 + CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad
            );
          } else if (incInfo.outgoingSlurEventIds.has(sl.col.event.id)) {
            maxRightAfterLast = Math.max(
              maxRightAfterLast,
              sp.x + sl.col.rightExtent + 0.65 + CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad
            );
          }
        }
        for (const dyn of sp.dynamics) {
          const dynRight = sp.x + dyn.anchorRelX + dyn.spec.rightInkRel;
          maxRightAfterLast = Math.max(maxRightAfterLast, dynRight);
          maxDynRightWithGap = Math.max(maxDynRightWithGap, dynRight + preBarlineGap);
        }
        for (const se of sp.staffEvents) {
          const endingHps = hairpinIndexByStaff[se.staffIdx]?.byEndEventId.get(se.eventId);
          if (!endingHps) continue;
          for (const ihp of endingHps) {
            const endAnchorRelX =
              ihp.endDynEventId !== undefined
                ? (sp.staffEvents.find((r) => r.eventId === ihp.endDynEventId)?.anchorRelX ?? se.anchorRelX)
                : ihp.endShared
                  ? commonSharedRelX
                  : se.anchorRelX;
            const hpRightInk = sp.x + endAnchorRelX - ihp.endOffset + hairpinCapR;
            maxRightAfterLast = Math.max(
              maxRightAfterLast,
              hpRightInk + CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad
            );
            maxDynRightWithGap = Math.max(maxDynRightWithGap, hpRightInk + preBarlineGap);
          }
        }
      }
      if (!Number.isFinite(maxRightAfterLast)) maxRightAfterLast = lastSliceX;
      // Compute closing barline dot overhang when repeat dots sit left of the main line (e.g. ':|' or ':|:')
      const repeatBarDotAllowance =
        refMeasure.barline === ':|' || refMeasure.barline === ':|:'
          ? metrics.engravingDefaults.repeatBarlineDotSeparation + metrics.glyphs.repeatDot.width
          : 0;
      const minEndAfterLast = Math.max(
        maxRightAfterLast + repeatBarDotAllowance,
        lastSliceX + Math.max(...lastSlice.slots.map((s) => s.col.rightExtent), 0) + preBarlineGap,
        maxDynRightWithGap
      );
      cursorX = options.isCompact
        ? minEndAfterLast
        : Math.max(minEndAfterLast, lastSliceX + lastDurIdeal);
    }

    const isScoreLast = mIdx === totalMeasureCount - 1;
    const suppressBar =
      options.suppressFinalImplicitBarline && isScoreLast && refMeasure.barline === '|';
    if (suppressBar) {
      barlines.push({ measureIdx: mIdx, leftX: cursorX, kind: refMeasure.barline, suppress: true });
    } else {
      const barInfo = buildBarlineShapes(refMeasure.barline, cursorX, metrics);
      barlines.push({ measureIdx: mIdx, leftX: cursorX, kind: refMeasure.barline, suppress: false });
      cursorX = barInfo.rightEdgeX;
    }
    prevBarRightX = cursorX;
  }

  const naturalWidth = cursorX;
  const totalSpringWeight = springSlots.reduce((acc, s) => acc + s.weight, 0);
  let overflowed = false;
  const targetW = options.targetWidth;

  if (targetW !== undefined && Number.isFinite(targetW) && targetW > 0) {
    if (naturalWidth > targetW + 1e-6) {
      overflowed = true;
    } else if (targetW > naturalWidth && springSlots.length > 0 && totalSpringWeight > 0) {
      const extra = targetW - naturalWidth;
      const slotMap = new Map<number, number>();
      for (const s of springSlots) {
        slotMap.set(s.index, (extra * s.weight) / totalSpringWeight);
      }
      const extraShift = new Array<number>(slicePlacements.length).fill(0);
      let running = 0;
      for (let i = 0; i < slicePlacements.length; i++) {
        running += slotMap.get(i) ?? 0;
        extraShift[i] = running;
      }
      for (let i = 0; i < slicePlacements.length; i++) {
        slicePlacements[i] = {
          ...slicePlacements[i]!,
          x: slicePlacements[i]!.x + extraShift[i]!,
        };
      }
      for (let bIdx = 0; bIdx < barlines.length; bIdx++) {
        const mIdx = barlines[bIdx]!.measureIdx;
        let lastSliceIdx = -1;
        for (let i = 0; i < slicePlacements.length; i++) {
          if (slicePlacements[i]!.measureIdx <= mIdx) lastSliceIdx = i;
        }
        const shift = lastSliceIdx >= 0 ? extraShift[lastSliceIdx]! : 0;
        barlines[bIdx] = { ...barlines[bIdx]!, leftX: barlines[bIdx]!.leftX + shift };
      }
      if (barlines.length > 0 && slicePlacements.length > 0) {
        const lastBar = barlines[barlines.length - 1]!;
        if (!lastBar.suppress) {
          const built = buildBarlineShapes(lastBar.kind, lastBar.leftX, metrics);
          const rem = targetW - built.rightEdgeX;
          if (rem > 0) {
            barlines[barlines.length - 1] = { ...lastBar, leftX: lastBar.leftX + rem };
          }
        }
      }
      const shiftBeforeMeasure = (targetMIdx: number): number => {
        let prevIdx = -1;
        for (let i = 0; i < slicePlacements.length; i++) {
          if (slicePlacements[i]!.measureIdx < targetMIdx) prevIdx = i;
        }
        return prevIdx >= 0 ? extraShift[prevIdx]! : 0;
      };
      for (const batch of inlinePreambleBatches) {
        const dx = shiftBeforeMeasure(batch.measureIdx);
        if (dx === 0) continue;
        const stItems = preambleItemsByStaff[batch.staffIdx]!;
        for (let j = 0; j < batch.count; j++) {
          stItems[batch.startIdx + j] = shiftItemX(stItems[batch.startIdx + j]!, dx) as GlyphBox;
        }
      }
      for (let oIdx = 0; oIdx < openingBarlines.length; oIdx++) {
        const ob = openingBarlines[oIdx]!;
        if (ob.measureIdx > startM) {
          const dx = shiftBeforeMeasure(ob.measureIdx);
          if (dx !== 0) {
            openingBarlines[oIdx] = { ...ob, leftX: ob.leftX + dx };
          }
        }
      }
    }
  }

  let staffRightX = cursorX;
  for (const bp of barlines) {
    if (bp.suppress) continue;
    const built = buildBarlineShapes(bp.kind, bp.leftX, metrics);
    staffRightX = Math.max(staffRightX, built.rightEdgeX);
  }

  const placedColumns: PlacedSliceEntry[] = [];
  const placedDynamics: PlacedDynamicAnchor[] = [];
  const sliceXByEventId = new Map<string, number>();
  const anchorXByEventId = new Map<string, number>();
  for (const sp of slicePlacements) {
    for (const sl of sp.slots) {
      placedColumns.push({
        staffIdx: sl.staffIdx,
        col: sl.col,
        x: sp.x,
        springWidth: sp.springWidth,
      });
    }
    for (const dyn of sp.dynamics) {
      placedDynamics.push({
        staffIdx: dyn.staffIdx,
        anchorX: sp.x + dyn.anchorRelX,
        spec: dyn.spec,
      });
    }
    for (const se of sp.staffEvents) {
      sliceXByEventId.set(se.eventId, sp.x);
      anchorXByEventId.set(se.eventId, sp.x + se.anchorRelX);
    }
  }

  return {
    startM,
    endM,
    naturalWidth,
    finalWidth: staffRightX,
    totalSpringWeight,
    overflowed,
    preambleItemsByStaff,
    preambleInkRightByStaff,
    openingBarlines,
    placedColumns,
    placedDynamics,
    sliceXByEventId,
    anchorXByEventId,
    barlines,
    staffRightX,
  };
}

interface SystemPlan {
  readonly startM: number;
  readonly endM: number;
  readonly targetWidth?: number;
}

function partitionMeasuresIntoSystems(
  preparedStaves: readonly PreparedStaff[],
  incomingByStaffMeasure: readonly CrossMeasureIncomingInfo[][],
  hairpinIndexByStaff: readonly StaffHairpinIndex[],
  staffStartX: number,
  dMin: Rational,
  sMin: number,
  metrics: SmuflMetrics,
  options: {
    readonly isCompact: boolean;
    readonly hideTimeSig: boolean;
    readonly suppressFinalImplicitBarline: boolean;
    readonly targetWidth?: number;
    readonly maxWidth?: number;
  }
): SystemPlan[] {
  const M = preparedStaves[0]!.measures.length;
  const refMeasures = preparedStaves[0]!.measures.map((pm) => pm.measure);
  const hasExplicitBreak = refMeasures.some((m) => m.breakAfter);
  const maxW = options.maxWidth !== undefined && Number.isFinite(options.maxWidth) && options.maxWidth > 0
    ? options.maxWidth
    : undefined;

  if (maxW === undefined && !hasExplicitBreak) {
    return [{ startM: 0, endM: M - 1, targetWidth: options.targetWidth }];
  }

  if (maxW === undefined) {
    const out: SystemPlan[] = [];
    let s = 0;
    for (let i = 0; i < M; i++) {
      if (refMeasures[i]!.breakAfter || i === M - 1) {
        out.push({ startM: s, endM: i, targetWidth: options.targetWidth });
        s = i + 1;
      }
    }
    return out;
  }

  // Exact O(M^2) DP single-page system breaker (SYS-02)
  const dpCost = new Array<number>(M + 1).fill(Infinity);
  const dpNext = new Array<number>(M + 1).fill(M);
  for (let i = 0; i < M; i++) {
    dpNext[i] = i + 1;
  }
  const natWidthCache = new Map<string, { w: number; springW: number }>();

  const measureSpanDry = (i: number, j: number): { w: number; springW: number } => {
    const key = `${i}:${j}`;
    const hit = natWidthCache.get(key);
    if (hit) return hit;
    const solved = solveSystemMeasures(
      preparedStaves,
      incomingByStaffMeasure,
      hairpinIndexByStaff,
      i,
      j,
      M,
      staffStartX,
      dMin,
      sMin,
      metrics,
      {
        isCompact: options.isCompact,
        hideTimeSig: options.hideTimeSig,
        suppressFinalImplicitBarline: options.suppressFinalImplicitBarline,
      }
    );
    const res = { w: solved.naturalWidth, springW: solved.totalSpringWeight };
    natWidthCache.set(key, res);
    return res;
  };

  dpCost[M] = 0;
  for (let i = M - 1; i >= 0; i--) {
    for (let j = i; j < M; j++) {
      if (j > i && refMeasures[j - 1]!.breakAfter) break;
      const dry = measureSpanDry(i, j);
      if (j > i && dry.w > maxW) break;

      const isLast = j === M - 1;
      const fillRatio = dry.w / maxW;
      const spare = Math.max(0, maxW - dry.w);
      const stretchRatio = spare / Math.max(1, dry.springW);
      const singlePenalty = i === j && M > 1 ? 12 : 0;

      let lineCost: number;
      if (!isLast) {
        lineCost =
          100 * (1 - fillRatio) * (1 - fillRatio) +
          25 * stretchRatio * stretchRatio +
          singlePenalty;
      } else {
        const underBalanced = Math.max(0, 0.72 - fillRatio);
        lineCost =
          40 * underBalanced * underBalanced +
          10 * stretchRatio * stretchRatio +
          (i === j && M > 2 ? 12 : 0);
      }

      const candidate = lineCost + dpCost[j + 1]!;
      if (candidate < dpCost[i]!) {
        dpCost[i] = candidate;
        dpNext[i] = j + 1;
      }
    }
  }

  const plans: SystemPlan[] = [];
  let cur = 0;
  while (cur < M) {
    const nxt = dpNext[cur]!;
    const endM = Math.max(cur, nxt - 1);
    const isLast = endM === M - 1;
    const dry = measureSpanDry(cur, endM);
    const justifyLast = isLast && dry.w >= SYSTEM_CONSTANTS.raggedLastRatio * maxW;
    plans.push({
      startM: cur,
      endM,
      targetWidth: !isLast || justifyLast || dry.w > maxW ? maxW : undefined,
    });
    cur = endM + 1;
  }

  return plans;
}

function measureItemsVerticalEnvelope(
  items: readonly LayoutItem[],
  staffThickness: number
): { minY: number; maxY: number } {
  let minY = -2.0 - staffThickness / 2;
  let maxY = 2.0 + staffThickness / 2;
  for (const item of items) {
    if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
      minY = Math.min(minY, item.bbox.minY);
      maxY = Math.max(maxY, item.bbox.maxY);
    } else if (item.kind === 'line') {
      const ht = item.thickness / 2;
      minY = Math.min(minY, item.y1 - ht, item.y2 - ht);
      maxY = Math.max(maxY, item.y1 + ht, item.y2 + ht);
    } else if (item.kind === 'polygon') {
      for (const pt of item.points) {
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
    } else {
      for (const pt of [...item.outer, ...item.inner]) {
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
    }
  }
  return { minY, maxY };
}

function computeItemsFullBBox(
  items: readonly LayoutItem[],
  staffRightX: number,
  staffThickness: number
): { totalWidth: number; minY: number; maxY: number } {
  let totalWidth = staffRightX;
  const env = measureItemsVerticalEnvelope(items, staffThickness);
  for (const item of items) {
    if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
      totalWidth = Math.max(totalWidth, item.bbox.maxX);
    } else if (item.kind === 'line') {
      const capPad = item.role === 'hairpin' ? item.thickness / 2 : 0;
      totalWidth = Math.max(totalWidth, item.x1 + capPad, item.x2 + capPad);
    }
  }
  return { totalWidth, minY: env.minY, maxY: env.maxY };
}

export function layoutScoreMultiSystem(ir: ScoreIR, options: LayoutOptions = {}): LayoutTree {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const mode = options.mode === 'compact' ? 'compact' : 'display';
  const isCompact = mode === 'compact';
  const hideTimeSig = options.hideTimeSig ?? isCompact;
  const suppressFinalImplicitBarline = options.suppressFinalImplicitBarline ?? isCompact;
  const systemGap =
    options.systemGap !== undefined && Number.isFinite(options.systemGap) && options.systemGap > 0
      ? Math.max(1.0, Math.min(20.0, options.systemGap))
      : SYSTEM_CONSTANTS.defaultSystemGap;
  const maxWidth =
    options.maxWidth !== undefined && Number.isFinite(options.maxWidth) && options.maxWidth > 0
      ? Math.max(16, Math.min(600, options.maxWidth))
      : undefined;
  const targetWidth =
    options.targetWidth !== undefined && Number.isFinite(options.targetWidth) && options.targetWidth > 0
      ? Math.max(12, Math.min(600, options.targetWidth))
      : undefined;

  const dMin = resolveScoreDMin(ir.minEventDuration);
  const sMin = computeSMin(dMin);

  const staffStartX =
    ir.groupKind === 'grandStaff' ? SYSTEM_CONSTANTS.grandStaffMarginLeft : 0;
  const preparedStaves = buildPreparedStaves(ir, metrics, options.palette);
  const incomingByStaffMeasure = precomputeCrossMeasureIncoming(ir, preparedStaves);
  const hairpinIndexByStaff = preindexHairpins(ir, preparedStaves, metrics);
  const totalMeasures = preparedStaves[0]!.measures.length;

  const plans = partitionMeasuresIntoSystems(
    preparedStaves,
    incomingByStaffMeasure,
    hairpinIndexByStaff,
    staffStartX,
    dMin,
    sMin,
    metrics,
    {
      isCompact,
      hideTimeSig,
      suppressFinalImplicitBarline,
      targetWidth,
      maxWidth,
    }
  );

  const solvedSystems = plans.map((plan) =>
    solveSystemMeasures(
      preparedStaves,
      incomingByStaffMeasure,
      hairpinIndexByStaff,
      plan.startM,
      plan.endM,
      totalMeasures,
      staffStartX,
      dMin,
      sMin,
      metrics,
      {
        isCompact,
        hideTimeSig,
        suppressFinalImplicitBarline,
        targetWidth: plan.targetWidth,
      }
    )
  );

  // Map every event to its system & system-local X for cross-system tie/slur/hairpin lookup
  const eventSystemLookup = new Map<
    string,
    { systemIdx: number; staffIdx: number; col: ColumnLayout; x: number; staffOrderIdx: number }
  >();
  const allEventAnchorLookup = new Map<
    string,
    { systemIdx: number; sliceX: number; anchorX: number }
  >();
  const allColumnsById = new Map<string, { col: ColumnLayout; x: number }>();
  const allColsByStaff: ColumnLayout[][] = ir.staves.map(() => []);
  solvedSystems.forEach((sys, sysIdx) => {
    for (const [evId, sliceX] of sys.sliceXByEventId.entries()) {
      const anchorX = sys.anchorXByEventId.get(evId) ?? sliceX;
      allEventAnchorLookup.set(evId, { systemIdx: sysIdx, sliceX, anchorX });
    }
    for (const pc of sys.placedColumns) {
      const list = allColsByStaff[pc.staffIdx]!;
      const staffOrderIdx = list.length;
      list.push(pc.col);
      eventSystemLookup.set(pc.col.event.id, {
        systemIdx: sysIdx,
        staffIdx: pc.staffIdx,
        col: pc.col,
        x: pc.x,
        staffOrderIdx,
      });
      allColumnsById.set(pc.col.event.id, { col: pc.col, x: pc.x });
    }
  });

  const staffTieGroupDirs = ir.staves.map((staffIr) =>
    computeTieGroupDirections(staffIr.ties, allColumnsById)
  );

  const staffThickness = metrics.engravingDefaults.staffLineThickness;
  const thinThickness = metrics.engravingDefaults.thinBarlineThickness;
  const staffCount = ir.staves.length;

  interface StaffSystemLocal {
    readonly items: LayoutItem[];
    readonly minY: number;
    readonly maxY: number;
    readonly anchors: Array<{ x: number; y: number; label: string }>;
    readonly debugCols: Array<{
      eventId: string;
      time: Rational;
      x: number;
      rodLeft: number;
      rodRight: number;
      springWidth: number;
    }>;
  }

  const allItems: LayoutItem[] = [];
  const allAnchors: Array<{ x: number; y: number; label: string }> = [];
  const allDebugCols: DebugColumnInfo[] = [];
  const systemBounds: SystemBounds[] = [];

  let anyOverflowed = false;
  let globalMaxWidth = 0;
  let prevSysAbsMinY = Infinity;
  let prevSysBottomStaffAbsY = Infinity;

  for (let sysIdx = 0; sysIdx < solvedSystems.length; sysIdx++) {
    const sys = solvedSystems[sysIdx]!;
    if (sys.overflowed) anyOverflowed = true;

    const staffLocals: StaffSystemLocal[] = [];

    for (let sIdx = 0; sIdx < staffCount; sIdx++) {
      const staffIr = ir.staves[sIdx]!;
      const columnsById = new Map<string, { col: ColumnLayout; x: number }>();
      const staffCols: Array<{ col: ColumnLayout; x: number }> = [];
      const colItems: LayoutItem[] = [];
      const anchors: Array<{ x: number; y: number; label: string }> = [];
      const debugCols: StaffSystemLocal['debugCols'] = [];

      for (const pc of sys.placedColumns) {
        if (pc.staffIdx !== sIdx) continue;
        const { col, x, springWidth } = pc;
        const placed = { col, x };
        columnsById.set(col.event.id, placed);
        staffCols.push(placed);

        for (const gi of col.graceItems) colItems.push(shiftItemX(gi, x));
        for (const ll of col.ledgerLines) colItems.push(shiftItemX(ll, x));
        for (const h of col.heads) colItems.push(shiftItemX(h.glyph, x));
        for (const acc of col.accidentals) colItems.push(shiftItemX(acc, x));
        for (const d of col.dots) colItems.push(shiftItemX(d, x));
        if (col.restGlyph) colItems.push(shiftItemX(col.restGlyph, x));
        if (col.unBeamedStem) colItems.push(shiftItemX(col.unBeamedStem, x));
        if (col.unBeamedFlag) colItems.push(shiftItemX(col.unBeamedFlag, x));

        for (const a of col.anchors) {
          anchors.push({ x: a.x + x, y: a.y, label: a.label });
        }
        debugCols.push({
          eventId: col.event.id,
          time: col.event.beatStart,
          x,
          rodLeft: x + col.leftExtent,
          rodRight: x + col.rightExtent,
          springWidth,
        });
      }

      const staffLines: LayoutItem[] = [-2, -1, 0, 1, 2].map((y) => ({
        kind: 'line',
        x1: staffStartX,
        y1: y,
        x2: sys.staffRightX,
        y2: y,
        thickness: staffThickness,
        role: 'staffLine',
      }));

      // Per-staff barlines only when single staff or unjoined stacked staves
      const localBarlineItems: LayoutItem[] = [];
      if (ir.groupKind !== 'grandStaff') {
        for (const ob of sys.openingBarlines) {
          const built = buildBarlineShapes(ob.kind, ob.leftX, metrics);
          localBarlineItems.push(...built.shapes, ...built.dots);
        }
        for (const bp of sys.barlines) {
          if (bp.suppress) continue;
          const built = buildBarlineShapes(bp.kind, bp.leftX, metrics);
          localBarlineItems.push(...built.shapes, ...built.dots);
        }
      }

      const sysBeamGroups: BeamGroupIR[] = [];
      const beamPolygons: PolygonShape[] = [];
      const beamedStems: LineShape[] = [];
      for (let mIdx = sys.startM; mIdx <= sys.endM; mIdx++) {
        for (const bg of staffIr.measures[mIdx]!.beamGroups) {
          sysBeamGroups.push(bg);
          const res = layoutBeamGroup(bg, columnsById, metrics, options.palette);
          beamedStems.push(...res.stems);
          beamPolygons.push(...res.polygons);
        }
      }

      // Compute leftmost closing barline ink X so outgoing ties/slurs never cross :| repeat dots
      let closingBarlineLeftInkX = sys.staffRightX;
      const lastBar = sys.barlines[sys.barlines.length - 1];
      if (lastBar && !lastBar.suppress) {
        const builtBar =
          ir.groupKind === 'grandStaff' && staffCount >= 2
            ? buildConnectedBarlineShapes(lastBar.kind, lastBar.leftX, [0], metrics)
            : buildBarlineShapes(lastBar.kind, lastBar.leftX, metrics);
        let minBarX = Infinity;
        for (const s of builtBar.shapes) {
          minBarX = Math.min(minBarX, s.x1 - s.thickness / 2, s.x2 - s.thickness / 2);
        }
        for (const d of builtBar.dots) {
          minBarX = Math.min(minBarX, d.bbox.minX);
        }
        if (Number.isFinite(minBarX)) {
          closingBarlineLeftInkX = minBarX;
        }
      }

      // Ties: intra-system + SYS-04 split halves
      const sameSysTies = staffIr.ties.filter(
        (t) => columnsById.has(t.fromEventId) && columnsById.has(t.toEventId)
      );
      const tieShapes = layoutTies(sameSysTies, columnsById, metrics, options.palette);
      const tieDirs = staffTieGroupDirs[sIdx]!;
      for (const t of staffIr.ties) {
        const f = eventSystemLookup.get(t.fromEventId);
        const to = eventSystemLookup.get(t.toEventId);
        if (!f || !to || f.systemIdx === to.systemIdx) continue;
        const tieDir = tieDirs.get(`${t.fromEventId}->${t.toEventId}:${t.diatonicPitch}`);
        const fromNotes = f.col.event.kind === 'notes' ? f.col.event.notes : [];
        const toNotes = to.col.event.kind === 'notes' ? to.col.event.notes : [];
        const fromPitch = fromNotes.find((n) => n.diatonicPitch === t.diatonicPitch);
        const toPitch = toNotes.find((n) => n.diatonicPitch === t.diatonicPitch);
        const sharedTieHighlight =
          fromPitch?.highlight && fromPitch.highlight === toPitch?.highlight
            ? fromPitch.highlight
            : undefined;
        if (f.systemIdx === sysIdx) {
          const half = layoutCrossSystemTieHalf(
            t,
            'outgoing',
            { col: f.col, x: f.x },
            closingBarlineLeftInkX,
            metrics,
            options.palette,
            tieDir,
            sharedTieHighlight
          );
          if (half) tieShapes.push(half);
        } else if (to.systemIdx === sysIdx) {
          const half = layoutCrossSystemTieHalf(
            t,
            'incoming',
            { col: to.col, x: to.x },
            sys.preambleInkRightByStaff[sIdx]!,
            metrics,
            options.palette,
            tieDir,
            sharedTieHighlight
          );
          if (half) tieShapes.push(half);
        }
      }

      // Stage A: Inner Articulations (staccato, tenuto)
      const preInnerItems: LayoutItem[] = [
        ...colItems,
        ...beamedStems,
        ...beamPolygons,
        ...tieShapes,
      ];
      const stageA = layoutInnerArticulations(staffCols, preInnerItems, options.palette, metrics);

      // Tuplets (clearing Stage A inner articulations)
      const sysTuplets = staffIr.tuplets.filter((t) =>
        t.eventIds.some((id) => columnsById.has(id))
      );
      const tupletRes = layoutTuplets(
        sysTuplets,
        sysBeamGroups,
        columnsById,
        beamPolygons,
        beamedStems,
        metrics,
        stageA.boxes.map((b) => b.bbox)
      );

      // Slurs: intra-system + SYS-04 split halves (non-exempt inner articulation clearance)
      const sameSysSlurs = staffIr.slurs.filter(
        (sl) => columnsById.has(sl.fromEventId) && columnsById.has(sl.toEventId)
      );
      const slurShapes = layoutSlurs(
        sameSysSlurs,
        staffCols,
        beamPolygons,
        beamedStems,
        tupletRes.boxes,
        metrics,
        stageA.boxes
      );
      const staffOrderedCols = allColsByStaff[sIdx]!;
      for (const sl of staffIr.slurs) {
        const f = eventSystemLookup.get(sl.fromEventId);
        const to = eventSystemLookup.get(sl.toEventId);
        if (!f || !to || f.systemIdx === to.systemIdx) continue;
        const lo = Math.min(f.staffOrderIdx, to.staffOrderIdx);
        const hi = Math.max(f.staffOrderIdx, to.staffOrderIdx);
        const spannedCols = staffOrderedCols.slice(lo, hi + 1);
        const dir = computeSlurDirection(spannedCols.length > 0 ? spannedCols : [f.col, to.col]);
        if (f.systemIdx === sysIdx) {
          const half = layoutCrossSystemSlurHalf(
            'outgoing',
            { col: f.col, x: f.x },
            closingBarlineLeftInkX,
            beamedStems,
            metrics,
            dir,
            staffCols,
            tieShapes,
            undefined,
            stageA.boxes
          );
          if (half) slurShapes.push(half);
        } else if (to.systemIdx === sysIdx) {
          const half = layoutCrossSystemSlurHalf(
            'incoming',
            { col: to.col, x: to.x },
            sys.preambleInkRightByStaff[sIdx]!,
            beamedStems,
            metrics,
            dir,
            staffCols,
            tieShapes,
            undefined,
            stageA.boxes
          );
          if (half) slurShapes.push(half);
        } else if (sysIdx > f.systemIdx && sysIdx < to.systemIdx) {
          const bridge = layoutCrossSystemSlurHalf(
            'bridge',
            null,
            closingBarlineLeftInkX,
            beamedStems,
            metrics,
            dir,
            staffCols,
            tieShapes,
            [sys.preambleInkRightByStaff[sIdx]!, closingBarlineLeftInkX],
            stageA.boxes
          );
          if (bridge) slurShapes.push(bridge);
        }
      }

      // Stage B: Outer Articulations (accent, marcato, fermata)
      const postSlurItems: LayoutItem[] = [
        ...preInnerItems,
        ...stageA.items,
        ...tupletRes.lines,
        ...tupletRes.glyphs,
        ...slurShapes,
      ];
      const stageB = layoutOuterArticulations(staffCols, postSlurItems, options.palette, metrics);

      const postOuterItems: LayoutItem[] = [
        ...staffLines,
        ...localBarlineItems,
        ...sys.preambleItemsByStaff[sIdx]!,
        ...postSlurItems,
        ...stageB.items,
      ];

      // Fingerings -> Dynamics & Hairpins -> Text Annotations (Roman numerals & above labels)
      const fingRes = layoutFingerings(staffCols, postOuterItems, options.palette, metrics);
      const staffDynAnchors: DynamicAnchorInput[] = sys.placedDynamics
        .filter((d) => d.staffIdx === sIdx)
        .map((d) => ({ spec: d.spec, anchorX: d.anchorX }));

      const hairpinCapR = metrics.engravingDefaults.hairpinThickness / 2;
      const commonSharedRelX = metrics.glyphs.noteheadBlack.width / 2;
      const staffHairpinFrags: HairpinFragmentInput[] = [];
      for (const ihp of hairpinIndexByStaff[sIdx]?.all ?? []) {
        const hp = ihp.hp;
        const startLoc = allEventAnchorLookup.get(hp.startEventId);
        const endLoc = allEventAnchorLookup.get(hp.endEventId);
        if (!startLoc || !endLoc) continue;
        const sysA = startLoc.systemIdx;
        const sysB = endLoc.systemIdx;
        if (sysIdx < sysA || sysIdx > sysB) continue;

        const startAnchorX = ihp.startDynEventId
          ? (allEventAnchorLookup.get(ihp.startDynEventId)?.anchorX ?? startLoc.anchorX)
          : ihp.startShared
            ? startLoc.sliceX + commonSharedRelX
            : startLoc.anchorX;
        const endAnchorX = ihp.endDynEventId
          ? (allEventAnchorLookup.get(ihp.endDynEventId)?.anchorX ?? endLoc.anchorX)
          : ihp.endShared
            ? endLoc.sliceX + commonSharedRelX
            : endLoc.anchorX;

        let x0: number;
        let x1: number;
        let leftFraction: number;
        let rightFraction: number;

        if (sysA === sysB) {
          x0 = startAnchorX + ihp.startOffset;
          x1 = endAnchorX - ihp.endOffset;
          leftFraction = hp.kind === 'cresc' ? 0 : 1;
          rightFraction = hp.kind === 'cresc' ? 1 : 0;
        } else {
          const k = sysB - sysA;
          const seamFrac = (seamIdx: number): number => {
            const crescFrac = Math.max(0.35, Math.min(0.65, seamIdx / (k + 1)));
            return hp.kind === 'cresc' ? crescFrac : 1 - crescFrac;
          };
          if (sysIdx === sysA) {
            x0 = startAnchorX + ihp.startOffset;
            x1 = closingBarlineLeftInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad - hairpinCapR;
            leftFraction = hp.kind === 'cresc' ? 0 : 1;
            rightFraction = seamFrac(1);
          } else if (sysIdx === sysB) {
            x0 = sys.preambleInkRightByStaff[sIdx]! + CROSS_SYSTEM_CONSTANTS.incomingEdgePad + hairpinCapR;
            x1 = endAnchorX - ihp.endOffset;
            leftFraction = seamFrac(k);
            rightFraction = hp.kind === 'cresc' ? 1 : 0;
          } else {
            const seamLeft = sysIdx - sysA;
            x0 = sys.preambleInkRightByStaff[sIdx]! + CROSS_SYSTEM_CONSTANTS.incomingEdgePad + hairpinCapR;
            x1 = closingBarlineLeftInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad - hairpinCapR;
            leftFraction = seamFrac(seamLeft);
            rightFraction = seamFrac(seamLeft + 1);
          }
        }

        if (x1 > x0 && x1 - x0 >= HAIRPIN_CONSTANTS.minFragSpan - 1e-9) {
          staffHairpinFrags.push({
            id: hp.id,
            kind: hp.kind,
            placement: hp.placement,
            x0,
            x1,
            leftFraction,
            rightFraction,
            hasIncomingSeam: sysIdx > sysA,
            hasOutgoingSeam: sysIdx < sysB,
            color: hp.color,
            highlightTag: hp.highlightTag,
          });
        }
      }

      const dynHpRes = layoutDynamicsAndHairpins(
        staffDynAnchors,
        staffHairpinFrags,
        [...postOuterItems, ...fingRes.fingerings],
        options.palette,
        metrics
      );
      const textAnnRes = layoutTextAnnotations(
        staffCols,
        [
          ...postOuterItems,
          ...fingRes.fingerings,
          ...dynHpRes.dynamicItems,
          ...dynHpRes.hairpinItems,
        ],
        fingRes.colFingeringBounds,
        options.palette,
        metrics
      );

      const staffItems: LayoutItem[] = [
        ...postOuterItems,
        ...fingRes.fingerings,
        ...dynHpRes.dynamicItems,
        ...dynHpRes.hairpinItems,
        ...textAnnRes.belowItems,
        ...textAnnRes.aboveItems,
      ];
      const env = measureItemsVerticalEnvelope(staffItems, staffThickness);

      staffLocals.push({
        items: staffItems,
        minY: env.minY,
        maxY: env.maxY,
        anchors,
        debugCols,
      });
    }

    // GRAND-02: Compute local vertical center offsets across staves in this system
    const localStaffOffsets = new Array<number>(staffCount).fill(0);
    for (let sIdx = 1; sIdx < staffCount; sIdx++) {
      const topEnv = staffLocals[sIdx - 1]!;
      const botEnv = staffLocals[sIdx]!;
      const dist = Math.max(
        SYSTEM_CONSTANTS.minInterStaffDistance,
        -topEnv.minY + botEnv.maxY + SYSTEM_CONSTANTS.interStaffInkClearance
      );
      localStaffOffsets[sIdx] = localStaffOffsets[sIdx - 1]! - dist;
    }

    const sysItemsLocal: LayoutItem[] = [];
    for (let sIdx = 0; sIdx < staffCount; sIdx++) {
      const yOff = localStaffOffsets[sIdx]!;
      for (const it of staffLocals[sIdx]!.items) {
        sysItemsLocal.push(yOff === 0 ? it : shiftItemY(it, yOff));
      }
    }

    // GRAND-03: Grand staff brace, left connector line, and continuous connected barlines
    if (staffCount >= 2) {
      const yTop = localStaffOffsets[0]! + 2.0 + staffThickness / 2;
      const yBot = localStaffOffsets[staffCount - 1]! - 2.0 - staffThickness / 2;
      const leftConnX = staffStartX + thinThickness / 2;
      sysItemsLocal.push({
        kind: 'line',
        x1: leftConnX,
        y1: yBot,
        x2: leftConnX,
        y2: yTop,
        thickness: thinThickness,
        role: 'barline',
      });

      if (ir.groupKind === 'grandStaff') {
        sysItemsLocal.push(
          buildGrandStaffBrace(
            staffStartX - SYSTEM_CONSTANTS.braceGapToBarline,
            yTop,
            yBot
          )
        );
        for (const ob of sys.openingBarlines) {
          const built = buildConnectedBarlineShapes(ob.kind, ob.leftX, localStaffOffsets, metrics);
          sysItemsLocal.push(...built.shapes, ...built.dots);
        }
        for (const bp of sys.barlines) {
          if (bp.suppress) continue;
          const built = buildConnectedBarlineShapes(bp.kind, bp.leftX, localStaffOffsets, metrics);
          sysItemsLocal.push(...built.shapes, ...built.dots);
        }
      }
    }

    const sysEnvLocal = measureItemsVerticalEnvelope(sysItemsLocal, staffThickness);

    // SYS-05: Compute system global Y offset
    let sysOffsetY = 0;
    if (sysIdx > 0) {
      const candidateByGap = prevSysAbsMinY - systemGap - sysEnvLocal.maxY;
      const candidateByStaffFloor = prevSysBottomStaffAbsY - SYSTEM_CONSTANTS.minInterStaffDistance;
      sysOffsetY = Math.min(candidateByGap, candidateByStaffFloor);
    }

    for (const it of sysItemsLocal) {
      allItems.push(sysOffsetY === 0 ? it : shiftItemY(it, sysOffsetY));
    }

    for (let sIdx = 0; sIdx < staffCount; sIdx++) {
      const absStaffY = localStaffOffsets[sIdx]! + sysOffsetY;
      for (const a of staffLocals[sIdx]!.anchors) {
        allAnchors.push({ x: a.x, y: a.y + absStaffY, label: a.label });
      }
      for (const c of staffLocals[sIdx]!.debugCols) {
        allDebugCols.push({
          ...c,
          staffCenterY: absStaffY,
        });
      }
    }

    const sysAbsMinY = sysEnvLocal.minY + sysOffsetY;
    const sysAbsMaxY = sysEnvLocal.maxY + sysOffsetY;
    const absStaffYs = localStaffOffsets.map((y) => y + sysOffsetY);
    const measureIndices: number[] = [];
    for (let m = sys.startM; m <= sys.endM; m++) measureIndices.push(m);

    systemBounds.push({
      index: sysIdx,
      measureIndices,
      width: sys.finalWidth,
      minY: sysAbsMinY,
      maxY: sysAbsMaxY,
      staffCenterYs: absStaffYs,
    });

    globalMaxWidth = Math.max(globalMaxWidth, sys.finalWidth);
    prevSysAbsMinY = sysAbsMinY;
    prevSysBottomStaffAbsY = absStaffYs[absStaffYs.length - 1]!;
  }

  const bounds = computeItemsFullBBox(allItems, globalMaxWidth, staffThickness);

  return {
    width: bounds.totalWidth,
    minY: bounds.minY,
    maxY: bounds.maxY,
    overflowed: anyOverflowed,
    mode,
    staffId: ir.staves[0]!.id,
    systems: systemBounds,
    items: allItems,
    debug: {
      anchors: allAnchors,
      columns: allDebugCols,
    },
  };
}
