import { pushMapArray } from '../shared.js';
import {
  cmp,
  ZERO,
  toNumber,
  tryAdd,
  trySub,
  type Rational,
  rational,
} from '../core/rational.js';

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
import { tremoloStrokeCount } from '../ir/analyze.js';
import type { BarlineKind } from '../dsl/ast.js';
import type {
  BeamGroupIR,
  HairpinIR,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  OttavaSpanIR,
  RestEventIR,
  ScoreIR,
  StaffIR,
  TempoMarkIR,
  VoltaRegionIR,
} from '../ir/types.js';
import { BRAVURA_METRICS, type SmuflGlyphName, type SmuflMetrics } from '../metrics/bravura-metrics.js';
import {
  BRACKET_CONSTANTS,
  buildChordSymbolLocalSpec,
  buildTempoMarkLocalItems,
  collectObstacleBoxes,
  estimateTextWidthSp,
  getItemBBox,
  layoutFingerings,
  layoutSystemAnalysisBrackets,
  layoutTempoMarks,
  layoutTextAnnotations,
  makeTextBox,
  overlapYRangeAtX,
  PEDAGOGY_CONSTANTS,
  resolveHighlightColor,
  TEMPO_CONSTANTS,
  type SystemBracketInput,
  type TempoAnchorInput,
  type TempoLocalSpec,
} from './annotations.js';
import {
  ARTICULATION_CONSTANTS,
  buildDynamicLocalSpec,
  HAIRPIN_CONSTANTS,
  layoutDynamicsAndHairpins,
  layoutInnerArticulations,
  layoutOuterArticulations,
  layoutSystemPedals,
  type DynamicAnchorInput,
  type HairpinFragmentInput,
} from './articulations.js';
import {
  CROSS_STAFF_BEAM_ROD,
  layoutBeamGroup,
  layoutCrossStaffBeamGroup,
  prepareCrossStaffBeamGroup,
  stackCrossStaffBeamGroups,
} from './beaming.js';
import { layoutAcciaccaturaSlurs, layoutGracePrefix } from './grace.js';
import {
  buildGrandStaffBrace, placeSimultaneousGracePrefixes, resolveVoicePairCollision,
  resolveVisualStaffCollisions, shiftColumnForLink, shiftPolyphonicRest,
} from './polyphony.js';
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
import {
  BREATH_CONSTANTS,
  chooseStemDirection,
  layoutNoteColumn,
  layoutRestColumn,
  TREMOLO_CONSTANTS,
  tremoloGlyphForStrokes,
} from './stems-chords.js';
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
  shiftItem,
  makeGlyphBox,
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

export const VOLTA_CONSTANTS = {
  hookLength: 1.5,
  minClearance: 1.0,
  fontSizeSp: 1.2,
  labelPadLeft: 0.35,
  labelPadTop: 0.18,
  sameSystemOpenGap: 0.35,
  afterBarStartGap: 0.25,
  afterPreambleStartGap: 0.35,
} as const;

export const OTTAVA_CONSTANTS = {
  glyphScale: 0.85,
  minClearance: 0.75,
  parenGap: 0.04,
  labelToLineGap: 0.35,
  endRightPad: 0.25,
  hookLength: 0.85,
  dashArray: [0.55, 0.45] as const,
  minDashSpan: 0.45,
} as const;

function ratKey(r: Rational): string {
  return `${r.num}/${r.den}`;
}


function bboxCenterX(b: { readonly minX: number; readonly maxX: number }): number {
  return (b.minX + b.maxX) / 2;
}

function barRightX(bp: { readonly kind: BarlineKind; readonly leftX: number }, metrics: SmuflMetrics): number {
  return buildBarlineShapes(bp.kind, bp.leftX, metrics).rightEdgeX;
}

function clampColBelowLabelX(x: number, col: ColumnLayout, staffStartX: number): number {
  if (col.belowLabelLocal && x + col.belowLabelLocal.minX < staffStartX + 0.2) {
    return staffStartX + 0.2 - col.belowLabelLocal.minX;
  }
  return x;
}

function calcIncomingHairpinReqX(
  preRight: number,
  hairpinCapR: number,
  endOffset: number,
  endAnchorRelX: number
): number {
  return (
    preRight +
    CROSS_SYSTEM_CONSTANTS.incomingEdgePad +
    hairpinCapR +
    endOffset +
    HAIRPIN_CONSTANTS.minFragSpan -
    endAnchorRelX
  );
}

function resolveCrossSlurDirection(
  orderedCols: readonly ColumnLayout[],
  fromCol: ColumnLayout,
  fromIdx: number,
  toCol: ColumnLayout,
  toIdx: number
): 1 | -1 {
  const lo = Math.min(fromIdx, toIdx);
  const hi = Math.max(fromIdx, toIdx);
  const rawSpanned = orderedCols.slice(lo, hi + 1);
  const anchorVoiceId = fromCol.event.voiceId ?? toCol.event.voiceId;
  const spanned =
    anchorVoiceId !== undefined
      ? rawSpanned.filter((c) => c.event.voiceId === anchorVoiceId)
      : rawSpanned;
  const fallback =
    fromCol.stemRole === 'up' || fromCol.stemRole === 'down'
      ? [fromCol, toCol]
      : [toCol, fromCol];
  return computeSlurDirection(spanned.length > 0 ? spanned : fallback);
}

function measureItemsExtent(
  items: readonly LayoutItem[],
  staffThickness: number,
  baseWidth = 0
): { totalWidth: number; minX: number; minY: number; maxY: number } {
  let totalWidth = baseWidth;
  let minX = 0;
  let minY = -2.0 - staffThickness / 2;
  let maxY = 2.0 + staffThickness / 2;
  for (const item of items) {
    const b = getItemBBox(item);
    minY = Math.min(minY, b.minY);
    maxY = Math.max(maxY, b.maxY);
    if (item.kind !== 'polygon') totalWidth = Math.max(totalWidth, b.maxX);
    if (item.role === 'slur') minX = Math.min(minX, b.minX);
  }
  return { totalWidth, minX, minY, maxY };
}

function makeSysLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  thickness: number,
  role: LineShape['role'],
  dashArray?: readonly [number, number]
): LineShape {
  return {
    kind: 'line',
    x1,
    y1,
    x2,
    y2,
    thickness,
    role,
    ...(dashArray ? { dashArray } : {}),
  };
}

function maxGlyphMaxX(
  items: readonly GlyphBox[],
  initMax: number,
  start = 0,
  end = items.length
): number {
  let maxX = initMax;
  for (let i = start; i < end; i++) {
    maxX = Math.max(maxX, items[i]!.bbox.maxX);
  }
  return maxX;
}

function hasSecondaryVoice(m: MeasureIR): boolean {
  return m.voices.length >= 2 && m.voices.some((v, idx) => idx > 0 && v.events.length > 0);
}

function resolveEndBarlineKind(kind: BarlineKind, isSystemEndBeforeScoreEnd: boolean): BarlineKind {
  if (!isSystemEndBeforeScoreEnd) return kind;
  return kind === ':|:' ? ':|' : kind === '|:' ? '|' : kind;
}

interface SystemSolveOptions {
  readonly isCompact: boolean;
  readonly suppressTempos: boolean;
  readonly hideTimeSig: boolean;
  readonly suppressFinalImplicitBarline: boolean;
  readonly targetWidth?: number;
}

interface BuiltColSlot {
  readonly staffIdx: number;
  readonly ownerStaffIdx: number;
  readonly voiceIdx: number;
  readonly col: ColumnLayout;
}

const visualStaff = (ev: MeasureEventIR, owner: number): number =>
  ev.kind === 'notes' ? ev.visualStaffIndex ?? owner : owner;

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

function attachPostCollisionLocals(
  col: ColumnLayout,
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): ColumnLayout {
  const dyn = col.event.dynamic;
  const ch = col.event.annotations?.chordSymbol;
  if (!dyn && !ch) return col;
  const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
  const color = resolveHighlightColor(evHl, palette);
  const headCenterRelX =
    col.heads.length > 0
      ? bboxCenterX(col.heads[0]!.glyph.bbox)
      : metrics.glyphs.noteheadBlack.width / 2;
  return {
    ...col,
    ...(dyn ? { dynamicLocal: buildDynamicLocalSpec(dyn, col.event.id, color, evHl, metrics) } : {}),
    ...(ch
      ? { chordSymbolLocal: buildChordSymbolLocalSpec(ch, headCenterRelX, color, evHl, metrics) }
      : {}),
  };
}

function dynamicAnchorRelX(col: ColumnLayout | undefined, metrics: SmuflMetrics): number {
  if (col) {
    if (col.heads.length > 0) return bboxCenterX(col.heads[0]!.glyph.bbox);
    if (col.restGlyph) return bboxCenterX(col.restGlyph.bbox);
  }
  return metrics.glyphs.noteheadBlack.width / 2;
}

function isFullMeasureRestCol(col: ColumnLayout): boolean {
  return col.event.kind === 'rest' && col.event.fullMeasure === true;
}

function restCenterRelX(col: ColumnLayout, metrics: SmuflMetrics): number {
  return col.restGlyph ? bboxCenterX(col.restGlyph.bbox) : metrics.glyphs.restWhole.width / 2;
}

function barlineLeftInkX(kind: BarlineKind, leftX: number, metrics: SmuflMetrics): number {
  const built = buildBarlineShapes(kind, leftX, metrics);
  let minInk = Infinity;
  for (const sh of built.shapes) {
    minInk = Math.min(minInk, sh.x1 - sh.thickness / 2, sh.x2 - sh.thickness / 2);
  }
  for (const dot of built.dots) {
    minInk = Math.min(minInk, dot.bbox.minX);
  }
  return Number.isFinite(minInk) ? minInk : leftX;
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
  const routedMeasures = new Set<number>();
  for (const staff of ir.staves) {
    for (const m of staff.measures) {
      if (m.events.some((ev) => visualStaff(ev, staff.index) !== staff.index)) routedMeasures.add(m.index);
    }
  }
  return ir.staves.map((staff) => {
    const measures: PreparedMeasureStaff[] = staff.measures.map((m) => {
      const routed = routedMeasures.has(m.index);
      const hasTwoVoices = hasSecondaryVoice(m);
      const voiceDir = (vIdx: number): 'up' | 'down' | undefined =>
        hasTwoVoices ? (vIdx === 0 ? 'up' : vIdx === 1 ? 'down' : undefined) : undefined;
      const beamedStemDir = new Map<string, 'up' | 'down'>();
      const beamedIds = new Set<string>();

      for (const v of m.voices) {
        const evMap = new Map(v.events.map((e) => [e.id, e] as const));
        const forcedDir = voiceDir(v.voiceIndex);

        for (const bg of v.beamGroups) {
          const noteEvs = bg.eventIds
            .map((id) => evMap.get(id))
            .filter((e): e is NoteOrChordEventIR => e !== undefined && e.kind === 'notes');
          if (noteEvs.length >= 2) {
            const beamClef = ir.staves[visualStaff(noteEvs[0]!, staff.index)]!.measures[m.index]!.clef;
            const dir =
              forcedDir ??
              (v.stemRole === 'up' || v.stemRole === 'down'
                ? v.stemRole
                : chooseStemDirection(
                    noteEvs.flatMap((ev) =>
                      ev.notes.map((n) =>
                        diatonicToStaffStep(n.diatonicPitch - 7 * (ev.ottavaShift ?? 0), beamClef)
                      )
                    )
                  ));
            for (const ev of noteEvs) {
              beamedIds.add(ev.id);
              beamedStemDir.set(ev.id, bg.crossStaff ? (visualStaff(ev, staff.index) === 0 ? 'down' : 'up') : dir);
            }
          }
        }
      }

      // Build local columns grouped by (voiceIndex, beatStart)
      const voiceBuckets = new Map<string, { v1?: ColumnLayout; v2?: ColumnLayout }>();
      const spacerDynamicsByBeat = new Map<string, DynamicLocalSpec>();

      for (const v of m.voices) {
        const defaultRole = voiceDir(v.voiceIndex) ?? v.stemRole;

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
            voiceDir(v.voiceIndex) ??
            (ev as NoteOrChordEventIR | RestEventIR).stemRole ??
            defaultRole;

          let col: ColumnLayout;
          if (ev.kind === 'rest') {
            col = layoutRestColumn(ev, m.index, metrics, role);
          } else {
            const clef = ir.staves[visualStaff(ev, staff.index)]!.measures[m.index]!.clef;
            const baseCol = layoutNoteColumn(
              ev,
              m.index,
              clef,
              metrics,
              beamedIds.has(ev.id),
              beamedStemDir.get(ev.id),
              palette,
              role
            );
            if (ev.gracePrefix && ev.gracePrefix.length > 0) {
              const graceRes = layoutGracePrefix(
                ev.gracePrefix,
                baseCol.leftExtent,
                clef,
                metrics,
                palette
              );
              col = {
                ...baseCol,
                graceItems: graceRes.items,
                ...(graceRes.acciaccaturaSlurSource
                  ? { acciaccaturaSlurSource: graceRes.acciaccaturaSlurSource }
                  : {}),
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
        let rawCols: readonly ColumnLayout[];
        if (bucket.v1 && bucket.v2 && !routed) {
          const resolved = resolveVoicePairCollision(bucket.v1, bucket.v2, metrics);
          rawCols = placeSimultaneousGracePrefixes([resolved.v1, resolved.v2], metrics);
        } else {
          rawCols = [bucket.v1, bucket.v2].filter((col) => col !== undefined);
        }
        beatSlices.set(k, rawCols.map((c) => attachPostCollisionLocals(c, palette, metrics)));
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

interface PreparedTempo {
  readonly tempo: TempoMarkIR;
  readonly local: TempoLocalSpec;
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
  readonly topStartTimeSigMinX: number | undefined;
  readonly openingBarlines: Array<{ measureIdx: number; leftX: number; kind: '|:' }>;
  readonly placedColumns: PlacedSliceEntry[];
  readonly placedDynamics: readonly PlacedDynamicAnchor[];
  readonly sliceXByEventId: ReadonlyMap<string, number>;
  readonly anchorXByEventId: ReadonlyMap<string, number>;
  readonly headBoundsByEventId: ReadonlyMap<string, { readonly minX: number; readonly maxX: number }>;
  readonly measureSlicesX: ReadonlyMap<number, ReadonlyArray<{ readonly time: Rational; readonly x: number }>>;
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
      const addBeatDyn = (bKey: string, dl: DynamicLocalSpec): void => {
        const dk = `${mIdx}:${bKey}:${dl.placement}`;
        if (!dynByBeatSide.has(dk)) dynByBeatSide.set(dk, dl);
      };
      for (const [bKey, cols] of pm.beatSlices.entries()) {
        for (const col of cols) {
          if (col.dynamicLocal) addBeatDyn(bKey, col.dynamicLocal);
        }
      }
      for (const [bKey, spec] of pm.spacerDynamicsByBeat.entries()) {
        addBeatDyn(bKey, spec);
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

      const hpEdgeOffset = (dyn: DynamicLocalSpec | undefined, shared: boolean, isStart: boolean): number =>
        dyn
          ? (isStart ? dyn.rightInkRel : -dyn.leftInkRel) + HAIRPIN_CONSTANTS.dynGap + capR
          : shared
            ? HAIRPIN_CONSTANTS.sharedOnsetGap / 2 + capR
            : 0;
      const startOffset = hpEdgeOffset(startDyn, startShared, true);
      const endOffset = hpEdgeOffset(endDyn, endShared, false);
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
      pushMapArray(byEndEventId, hp.endEventId, indexed);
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
  readonly sameMeasureTiePrevIds: ReadonlyMap<string, ReadonlySet<string>>;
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
      sameMeasureTiePrevIds: new Map<string, Set<string>>(),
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
      if (!f || !t) continue;
      if (f.measureIdx < t.measureIdx) {
        perMeasure[t.measureIdx]!.tieTargetIds.add(tie.toEventId);
        perMeasure[f.measureIdx]!.outgoingTieEventIds.add(tie.fromEventId);
      } else if (f.measureIdx === t.measureIdx) {
        let prevSet = perMeasure[t.measureIdx]!.sameMeasureTiePrevIds.get(tie.toEventId);
        if (!prevSet) {
          prevSet = new Set<string>();
          perMeasure[t.measureIdx]!.sameMeasureTiePrevIds.set(tie.toEventId, prevSet);
        }
        prevSet.add(tie.fromEventId);
      }
    }

    for (const slur of staffIr.slurs) {
      const f = eventMeta.get(slur.fromEventId);
      const t = eventMeta.get(slur.toEventId);
      if (f && t && f.measureIdx < t.measureIdx) {
        perMeasure[t.measureIdx]!.slurTargetIds.add(slur.toEventId);
        perMeasure[f.measureIdx]!.outgoingSlurEventIds.add(slur.fromEventId);
        if (f.col && t.col) {
          const dir = resolveCrossSlurDirection(colsInOrder, f.col, f.orderIdx, t.col, t.orderIdx);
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
  mIdx: number,
  metrics: SmuflMetrics
): MeasureBeatSlice[] {
  const timeMap = new Map<
    string,
    {
      time: Rational;
      slots: BuiltColSlot[];
      spacerDynamics: SpacerDynamicSlot[];
      staffEvents: SliceEventRef[];
    }
  >();

  for (let s = 0; s < preparedStaves.length; s++) {
    const pm = preparedStaves[s]!.measures[mIdx]!;
    for (const ev of pm.measure.events) {
      const k = ratKey(ev.beatStart);
      let entry = timeMap.get(k);
      if (!entry) {
        entry = { time: ev.beatStart, slots: [], spacerDynamics: [], staffEvents: [] };
        timeMap.set(k, entry);
      }
      entry.staffEvents.push({ staffIdx: s, eventId: ev.id });
    }

    for (const [k, cols] of pm.beatSlices.entries()) {
      const entry = timeMap.get(k)!;
      for (const col of cols) {
        entry.slots.push({ staffIdx: s, ownerStaffIdx: s, voiceIdx: col.voiceIndex ?? 0, col });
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

  const slices = Array.from(timeMap.values()).sort((a, b) => cmp(a.time, b.time));
  const receivingStaves = new Set<number>();
  for (const slice of slices) {
    for (const slot of slice.slots) {
      const target = visualStaff(slot.col.event, slot.staffIdx);
      if (target !== slot.staffIdx) receivingStaves.add(target);
    }
  }
  if (receivingStaves.size === 0) return slices;
  for (const slice of slices) {
    const buckets = new Map<number, BuiltColSlot[]>();
    for (const slot of slice.slots) {
      const staffIdx = visualStaff(slot.col.event, slot.staffIdx);
      let col = slot.col;
      if (receivingStaves.has(staffIdx) && col.event.kind === 'rest' && col.event.fullMeasure) {
        // A receiving staff has pitched ink. Keep a whole rest in its onset slice.
        col = { ...col, event: { ...col.event, fullMeasure: false } };
      }
      pushMapArray(buckets, staffIdx, { ...slot, col, staffIdx, voiceIdx: slot.staffIdx * 2 + slot.voiceIdx });
    }
    slice.slots = Array.from(buckets.values()).flatMap((slots) =>
      resolveVisualStaffCollisions(slots.map((sl) => sl.col), metrics)
        .map((col, i) => ({ ...slots[i]!, col }))
    );
  }
  return slices;
}

function solveSystemMeasures(
  preparedStaves: readonly PreparedStaff[],
  incomingByStaffMeasure: readonly CrossMeasureIncomingInfo[][],
  hairpinIndexByStaff: readonly StaffHairpinIndex[],
  bracketSpansById: ReadonlyMap<string, { readonly startMeasure: number; readonly endMeasure: number }>,
  temposByMeasure: ReadonlyMap<number, readonly PreparedTempo[]>,
  startM: number,
  endM: number,
  totalMeasureCount: number,
  staffStartX: number,
  dMin: Rational,
  sMin: number,
  metrics: SmuflMetrics,
  options: SystemSolveOptions
): SolvedSystemGeometry {
  const staffCount = preparedStaves.length;
  const preambleItemsByStaff: GlyphBox[][] = Array.from({ length: staffCount }, () => []);
  const preambleInkRightByStaff = new Array<number>(staffCount).fill(staffStartX);
  let topStartTimeSigMinX: number | undefined;
  const openingBarlines: Array<{ measureIdx: number; leftX: number; kind: '|:' }> = [];
  const barlines: SolvedBarline[] = [];
  const trailingTempoWidthByMeasure = new Map<number, number>();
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
    readonly time: Rational;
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
  const lastChordByStaff = new Array<{ x: number; relMaxX: number } | null>(staffCount).fill(null);
  const lastDynByStaffSide = new Map<string, { anchorX: number; rightInkRel: number }>();
  const beat0DynTimelineSides = new Set<string>();
  const hasBeat0Side = (m: number, s: number, side: string): boolean =>
    beat0DynTimelineSides.has(`${m}:${s}:${side}`);
  const forEachStaffSliceDyn = (
    col: ColumnLayout,
    slice: MeasureBeatSlice,
    staffIdx: number,
    fn: (dl: DynamicLocalSpec) => void
  ): void => {
    if (col.dynamicLocal) fn(col.dynamicLocal);
    for (const sd of slice.spacerDynamics) {
      if (sd.staffIdx === staffIdx) fn(sd.spec);
    }
  };
  const setFullRestBeat0Anchors = (
    sliceMap: Map<string, number>,
    anchorMap: Map<string, number>,
    mIdx: number,
    staffIdx: number,
    evId: string,
    midX: number
  ): void => {
    for (const side of ['above', 'below'] as const) {
      if (!hasBeat0Side(mIdx, staffIdx, side)) {
        sliceMap.set(`${evId}:${side}`, midX - commonSharedRelX);
        anchorMap.set(`${evId}:${side}`, midX);
      }
    }
  };
  const preBarlineGap = options.isCompact ? 0.45 : SPACING_CONSTANTS.preBarlineGap;
  const resolveHairpinStartX = (ihp: {
    readonly startDynEventId?: string;
    readonly startShared: boolean;
    readonly hp: { readonly startEventId: string; readonly placement: 'above' | 'below' };
  }): number | undefined => {
    const id = ihp.startDynEventId ?? ihp.hp.startEventId;
    const k = `${id}:${ihp.hp.placement}`;
    if (!ihp.startDynEventId && ihp.startShared) {
      const sx = runningSliceXByEventId.get(k) ?? runningSliceXByEventId.get(id);
      return sx !== undefined ? sx + commonSharedRelX : undefined;
    }
    return runningAnchorXByEventId.get(k) ?? runningAnchorXByEventId.get(id);
  };
  const resolveEndAnchorRelX = (
    ihp: IndexedHairpin,
    fallbackRelX: number,
    staffEvents: readonly SlicePlacementEventRef[]
  ): number =>
    ihp.endDynEventId !== undefined
      ? (staffEvents.find((r) => r.eventId === ihp.endDynEventId)?.anchorRelX ?? fallbackRelX)
      : ihp.endShared
        ? commonSharedRelX
        : fallbackRelX;
  let lastTempoRightX: number | null = null;
  const bumpTempoRightX = (rx: number): void => {
    lastTempoRightX = lastTempoRightX === null ? rx : Math.max(lastTempoRightX, rx);
  };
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
        p.showTime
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
    const prevMeasure = mIdx > 0 ? preparedStaves[0]!.measures[mIdx - 1]!.measure : undefined;
    const effectiveOpeningBarline: '|:' | undefined =
      refMeasure.openingBarline ??
      (isSystemStart && startM > 0 && (prevMeasure?.barline === ':|:' || prevMeasure?.barline === '|:')
        ? '|:'
        : undefined);
    if (effectiveOpeningBarline) {
      openingBarlines.push({ measureIdx: mIdx, leftX: cursorX, kind: effectiveOpeningBarline });
      const openBuilt = buildBarlineShapes(effectiveOpeningBarline, cursorX, metrics);
      openBuiltRightEdgeX = openBuilt.rightEdgeX;
      cursorX = openBuilt.rightEdgeX + SPACING_CONSTANTS.postBarlineGap;
    }

    if (isSystemStart) {
      for (let s = 0; s < staffCount; s++) {
        let inkRight = maxGlyphMaxX(preambleItemsByStaff[s]!, staffStartX);
        if (openBuiltRightEdgeX !== undefined) {
          inkRight = Math.max(inkRight, openBuiltRightEdgeX);
        }
        preambleInkRightByStaff[s] = inkRight;
      }
      let tsMinX = Infinity;
      for (const item of preambleItemsByStaff[0]!) {
        if (item.role === 'timeSig') {
          tsMinX = Math.min(tsMinX, item.bbox.minX);
        }
      }
      if (Number.isFinite(tsMinX)) {
        topStartTimeSigMinX = tsMinX;
      }
    }

    const slices = buildMeasureSlices(preparedStaves, mIdx, metrics);
    const measureTempos = options.suppressTempos ? [] : (temposByMeasure.get(mIdx) ?? []);
    const sliceTempos = new Map<number, PreparedTempo[]>();
    const emptyMeasureTempos: PreparedTempo[] = [];
    const trailingTempos: PreparedTempo[] = [];

    for (const pt of measureTempos) {
      if (isSystemStart && topStartTimeSigMinX !== undefined && cmp(pt.tempo.beatStart, ZERO) === 0) {
        bumpTempoRightX(topStartTimeSigMinX + pt.local.width);
        continue;
      }
      if (slices.length === 0) {
        emptyMeasureTempos.push(pt);
        continue;
      }
      const targetIdx = slices.findIndex((sl) => cmp(sl.time, pt.tempo.beatStart) >= 0);
      if (targetIdx < 0) {
        trailingTempos.push(pt);
        continue;
      }
      pushMapArray(sliceTempos, targetIdx, pt);
    }

    const hasPolyOrMulti =
      staffCount > 1 ||
      preparedStaves.some((ps) => hasSecondaryVoice(ps.measures[mIdx]!.measure));

    const measureLeftBoundNat =
      mIdx === startM
        ? Math.max(staffStartX, ...preambleInkRightByStaff)
        : Math.max(
            prevBarRightX,
            measurePreambleRightX ?? -Infinity,
            openBuiltRightEdgeX ?? -Infinity
          );
    const fullRestPad = Math.max(
      preBarlineGap,
      options.isCompact ? 0.65 : SPACING_CONSTANTS.postBarlineGap
    );
    if (slices.length > 1) {
      const s0 = slices[0]!;
      const beat0Sides = new Set<string>();
      const addSliceSides = (sl: (typeof slices)[number], fn: (s: number, side: string) => void): void => {
        for (const sd of sl.spacerDynamics) fn(sd.staffIdx, sd.spec.placement);
        for (const slot of sl.slots) {
          if (slot.col.dynamicLocal) fn(slot.staffIdx, slot.col.dynamicLocal.placement);
        }
        for (const se of sl.staffEvents) {
          for (const h of hairpinIndexByStaff[se.staffIdx]?.all ?? []) {
            if (h.hp.startEventId === se.eventId || h.hp.endEventId === se.eventId) fn(se.staffIdx, h.hp.placement);
          }
        }
      };
      addSliceSides(s0, (sIdx, side) => beat0Sides.add(`${sIdx}:${side}`));
      const markSide = (sIdx: number, side: string): void => {
        const k = `${sIdx}:${side}`;
        if (beat0Sides.has(k)) beat0DynTimelineSides.add(`${mIdx}:${k}`);
      };
      for (const se of s0.staffEvents) {
        for (const h of hairpinIndexByStaff[se.staffIdx]?.all ?? []) {
          if (h.hp.endMeasure === mIdx && h.hp.startEventId === se.eventId) {
            markSide(se.staffIdx, h.hp.placement);
          }
        }
      }
      for (let i = 1; i < slices.length; i++) addSliceSides(slices[i]!, markSide);
    }
    const fullRestEntries: Array<{ slot: BuiltColSlot; slice: MeasureBeatSlice }> = [];
    for (const sl of slices) {
      for (const slot of sl.slots) {
        if (isFullMeasureRestCol(slot.col)) {
          fullRestEntries.push({ slot, slice: sl });
        }
      }
    }
    let minMeasureSpanWidth = 0;
    const needSpan = (w: number): void => {
      if (w > minMeasureSpanWidth) minMeasureSpanWidth = w;
    };
    const needHalfSpan = (leftGap: number): void => needSpan(2 * (leftGap - measureLeftBoundNat));
    for (const { slot, slice: restSlice } of fullRestEntries) {
      const col = slot.col;
      const restW = col.restGlyph
        ? col.restGlyph.bbox.maxX - col.restGlyph.bbox.minX
        : metrics.glyphs.restWhole.width;
      const centerRel = restCenterRelX(col, metrics);
      const spanW = col.breathGlyph
        ? Math.max(restW, 2 * Math.max(centerRel - col.leftExtent, col.rightExtent - centerRel))
        : restW;
      needSpan(spanW + 2 * fullRestPad);
      for (const label of col.event.annotations?.above ?? []) {
        needSpan(estimateTextWidthSp(label, PEDAGOGY_CONSTANTS.aboveFontSizeSp) + 2 * fullRestPad);
      }
      if (col.belowLabelLocal) {
        const bl = col.belowLabelLocal;
        needSpan(2 * Math.max(centerRel - bl.minX, bl.maxX - centerRel) + 2 * fullRestPad);
        const prevBelow = lastBelowByStaff[slot.staffIdx];
        if (prevBelow) {
          needHalfSpan(prevBelow.x + prevBelow.relMaxX + PEDAGOGY_CONSTANTS.textColumnGap + centerRel - bl.minX);
        }
      }
      const needDynSpan = (dl: DynamicLocalSpec): void => {
        if (hasBeat0Side(mIdx, slot.staffIdx, dl.placement)) return;
        needSpan(2 * Math.max(-dl.leftInkRel, dl.rightInkRel) + 2 * fullRestPad);
        const prevDyn = lastDynByStaffSide.get(`${slot.staffIdx}:${dl.placement}`);
        if (prevDyn) {
          needHalfSpan(prevDyn.anchorX + prevDyn.rightInkRel + ARTICULATION_CONSTANTS.dynamicHorizontalGap - dl.leftInkRel);
        }
      };
      forEachStaffSliceDyn(col, restSlice, slot.staffIdx, needDynSpan);
      const restEventIds = new Set<string>([col.event.id]);
      for (const se of restSlice.staffEvents) {
        if (se.staffIdx === slot.staffIdx) restEventIds.add(se.eventId);
      }
      for (const ihp of hairpinIndexByStaff[slot.staffIdx]?.all ?? []) {
        if (hasBeat0Side(mIdx, slot.staffIdx, ihp.hp.placement)) continue;
        if (ihp.hp.startMeasure === mIdx || ihp.hp.endMeasure === mIdx) {
          needSpan(HAIRPIN_CONSTANTS.minSpan + 2 * fullRestPad);
        }
        if (ihp.hp.startMeasure === mIdx && ihp.hp.endMeasure === mIdx) {
          needSpan(ihp.minAnchorSpan + 2 * fullRestPad);
        } else if (
          restEventIds.has(ihp.hp.endEventId) &&
          ihp.hp.startMeasure >= startM &&
          ihp.hp.startMeasure < mIdx
        ) {
          const startAnchorX = resolveHairpinStartX(ihp);
          if (startAnchorX !== undefined) needHalfSpan(startAnchorX + ihp.minAnchorSpan);
        } else if (restEventIds.has(ihp.hp.endEventId) && ihp.hp.startMeasure < startM) {
          needSpan(2 * calcIncomingHairpinReqX(0, hairpinCapR, ihp.endOffset, 0));
        } else if (restEventIds.has(ihp.hp.startEventId) && ihp.hp.endMeasure > mIdx) {
          needSpan(2 * (ihp.startOffset + HAIRPIN_CONSTANTS.minFragSpan + CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad));
        }
      }
    }
    if (slices.length === 0) {
      for (let s = 0; s < staffCount; s++) {
        if ((hairpinIndexByStaff[s]?.all ?? []).some((h) => h.hp.startMeasure === mIdx || h.hp.endMeasure === mIdx)) {
          needSpan(HAIRPIN_CONSTANTS.minSpan + 2 * fullRestPad);
        }
      }
    }

    const effectiveClosingBarline = resolveEndBarlineKind(
      refMeasure.barline,
      mIdx === endM && endM < totalMeasureCount - 1
    );

    if (slices.length === 0) {
      for (const pt of emptyMeasureTempos) {
        if (lastTempoRightX !== null) {
          cursorX = Math.max(cursorX, lastTempoRightX + TEMPO_CONSTANTS.horizontalGap);
        }
        lastTempoRightX = cursorX + pt.local.width;
      }
      cursorX = Math.max(
        cursorX + SPACING_CONSTANTS.emptyMeasureMinWidth,
        measureLeftBoundNat + minMeasureSpanWidth
      );
    } else {
      // Track latest placed column per staff & per lane within this measure
      const previousBeamMember = new Map<string, string | undefined>();
      for (const staff of preparedStaves) {
        for (const group of staff.measures[mIdx]!.measure.beamGroups) {
          if (!group.crossStaff) continue;
          group.eventIds.forEach((id, i) => previousBeamMember.set(id, group.eventIds[i - 1]));
        }
      }
      const placedBeamStems = new Map<string, number>();
      const activeByLane = new Map<string, { col: ColumnLayout; x: number }>();

      for (let sIdx = 0; sIdx < slices.length; sIdx++) {
        const slice = slices[sIdx]!;
        let x: number;
        let springW: number;

        if (sIdx === 0) {
          let minLeft = Infinity;
          for (const sl of slice.slots) {
            if (isFullMeasureRestCol(sl.col)) continue;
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

          if (isSystemStart && startM > 0) {
            for (const sl of slice.slots) {
              const inc = incomingByStaffMeasure[sl.ownerStaffIdx]?.[mIdx];
              if (!inc || sl.col.heads.length === 0) continue;
              const preRight = preambleInkRightByStaff[sl.staffIdx] ?? staffStartX;
              const evId = sl.col.event.id;
              const hasIncomingTie = inc.tieTargetIds.has(evId) || inc.tieTargetIds.size > 0;
              const hasIncomingSlur = inc.slurTargetIds.has(evId) || inc.slurTargetIds.size > 0;

              if (hasIncomingTie) {
                let minHeadLeftRel = Infinity;
                for (const h of sl.col.heads) {
                  minHeadLeftRel = Math.min(minHeadLeftRel, h.glyph.bbox.minX);
                  if (h.parentheses) minHeadLeftRel = Math.min(minHeadLeftRel, h.parentheses[0].bbox.minX);
                }
                const reqX =
                  preRight +
                  CROSS_SYSTEM_CONSTANTS.incomingEdgePad +
                  CROSS_SYSTEM_CONSTANTS.minIncomingTieSpan +
                  TIE_SLUR_CONSTANTS.tieHorizontalGap -
                  minHeadLeftRel;
                if (x < reqX) x = reqX;
              } else if (hasIncomingSlur) {
                const headCenterRel = bboxCenterX(sl.col.heads[0]!.glyph.bbox);
                const anchorRel =
                  inc.slurDownStemTargetIds.has(evId) && sl.col.stemCenterXRel !== null
                    ? Math.min(headCenterRel, sl.col.stemCenterXRel)
                    : headCenterRel;
                const reqX =
                  preRight +
                  CROSS_SYSTEM_CONSTANTS.incomingEdgePad +
                  CROSS_SYSTEM_CONSTANTS.minIncomingSlurSpan -
                  anchorRel;
                if (x < reqX) x = reqX;
              }
              const thinT = metrics.engravingDefaults.thinBarlineThickness;
              const minUsableX = preRight + BRACKET_CONSTANTS.seamInsetSp + thinT / 2;
              const brackets = preparedStaves[sl.ownerStaffIdx]?.staff.analysisBrackets ?? [];
              for (const brk of brackets) {
                if (brk.endEventId !== evId) continue;
                const spInfo = bracketSpansById.get(brk.id);
                if (!spInfo || spInfo.startMeasure >= startM) continue;
                let maxHeadRightRel = -Infinity;
                for (const h of sl.col.heads) {
                  maxHeadRightRel = Math.max(maxHeadRightRel, h.glyph.bbox.maxX);
                }
                if (Number.isFinite(maxHeadRightRel)) {
                  const reqX =
                    minUsableX + BRACKET_CONSTANTS.minFragmentWidthSp - maxHeadRightRel;
                  if (x < reqX) x = reqX;
                }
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
            const prevId = previousBeamMember.get(currSlot.col.event.id);
            const prevStemX = prevId === undefined ? undefined : placedBeamStems.get(prevId);
            if (prevStemX !== undefined) {
              reqX = Math.max(reqX, prevStemX + CROSS_STAFF_BEAM_ROD - currSlot.col.stemCenterXRel!);
            }
            const lowerChord = lastChordByStaff[1];
            if (lowerChord && currSlot.staffIdx === 0 && previousBeamMember.has(currSlot.col.event.id)) {
              // Preserve room above the lower staff for chord symbols before the next down-stem.
              reqX = Math.max(reqX, lowerChord.x + lowerChord.relMaxX + PEDAGOGY_CONSTANTS.textColumnGap +
                metrics.engravingDefaults.stemThickness / 2 - currSlot.col.stemCenterXRel!);
            }
            // Check clearance against all recently placed columns on the SAME staff
            for (const [laneKey, prevPlaced] of activeByLane.entries()) {
              const laneStaff = Number.parseInt(laneKey.split(':')[0]!, 10);
              if (laneStaff !== currSlot.staffIdx) continue;
              const inkRod =
                prevPlaced.col.rightExtent - currSlot.col.leftExtent + SPACING_CONSTANTS.minInterColumnGap;
              const ledgerRod = computeLedgerRodExtra(prevPlaced.col, currSlot.col);
              let tieRod = 0;
              const inc = incomingByStaffMeasure[currSlot.ownerStaffIdx]?.[mIdx];
              if (
                inc?.sameMeasureTiePrevIds.get(currSlot.col.event.id)?.has(prevPlaced.col.event.id) &&
                (prevPlaced.col.heads.some((h) => h.parentheses) ||
                  currSlot.col.heads.some((h) => h.parentheses))
              ) {
                let prevEdge = -Infinity;
                for (const h of prevPlaced.col.heads) {
                  prevEdge = Math.max(prevEdge, h.glyph.bbox.maxX);
                  if (h.parentheses) prevEdge = Math.max(prevEdge, h.parentheses[1].bbox.maxX);
                }
                for (const d of prevPlaced.col.dots) prevEdge = Math.max(prevEdge, d.bbox.maxX);
                let currEdge = Infinity;
                for (const h of currSlot.col.heads) {
                  currEdge = Math.min(currEdge, h.glyph.bbox.minX);
                  if (h.parentheses) currEdge = Math.min(currEdge, h.parentheses[0].bbox.minX);
                }
                if (Number.isFinite(prevEdge) && Number.isFinite(currEdge)) {
                  tieRod = prevEdge - currEdge + 2 * TIE_SLUR_CONSTANTS.tieHorizontalGap + 0.5;
                }
              }
              const rodReq = prevPlaced.x + Math.max(inkRod, ledgerRod, tieRod);
              if (rodReq > reqX) reqX = rodReq;
            }
          }
          x = reqX;
        }

        // PED-04 / CHORD-SYM-01 cross-column & cross-bar rod + left-edge clamp per staff
        for (const sl of slice.slots) {
          if (isFullMeasureRestCol(sl.col)) continue;
          x = clampColBelowLabelX(x, sl.col, staffStartX);
          const prevBelow = lastBelowByStaff[sl.staffIdx];
          if (sl.col.belowLabelLocal && prevBelow) {
            const minXForLabel =
              prevBelow.x +
              prevBelow.relMaxX -
              sl.col.belowLabelLocal.minX +
              PEDAGOGY_CONSTANTS.textColumnGap;
            if (x < minXForLabel) x = minXForLabel;
          }
          if (sl.col.chordSymbolLocal) {
            if (x + sl.col.chordSymbolLocal.minX < staffStartX + 0.2) {
              x = staffStartX + 0.2 - sl.col.chordSymbolLocal.minX;
            }
            const prevChord = lastChordByStaff[sl.staffIdx];
            if (prevChord) {
              const minXForChord =
                prevChord.x +
                prevChord.relMaxX -
                sl.col.chordSymbolLocal.minX +
                PEDAGOGY_CONSTANTS.textColumnGap;
              if (x < minXForChord) x = minXForChord;
            }
          }
        }

        // Dynamic horizontal rods (columns + spacers) across columns, barlines, and system edges
        const sliceDynamics: SliceDynamicRef[] = [];
        for (const sl of slice.slots) {
          if (
            sl.col.dynamicLocal &&
            (!isFullMeasureRestCol(sl.col) ||
              hasBeat0Side(mIdx, sl.staffIdx, sl.col.dynamicLocal.placement))
          ) {
            sliceDynamics.push({
              staffIdx: sl.ownerStaffIdx,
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
          const isFullRestEv = slice.slots.some(
            (sl) => sl.staffIdx === se.staffIdx && isFullMeasureRestCol(sl.col)
          );
          const endingHps = hairpinIndexByStaff[se.staffIdx]?.byEndEventId.get(se.eventId);
          if (!endingHps) continue;
          for (const ihp of endingHps) {
            if (isFullRestEv && !hasBeat0Side(mIdx, se.staffIdx, ihp.hp.placement)) continue;
            const endAnchorRelX = resolveEndAnchorRelX(ihp, se.anchorRelX, sliceEventRefs);
            if (ihp.hp.startMeasure < startM) {
              if (sIdx === 0 && isSystemStart && isFullRestEv) {
                const preRight = preambleInkRightByStaff[se.staffIdx] ?? staffStartX;
                const reqX = calcIncomingHairpinReqX(preRight, hairpinCapR, ihp.endOffset, endAnchorRelX);
                if (x < reqX) x = reqX;
              }
              continue;
            }
            const startAnchorX = resolveHairpinStartX(ihp);
            if (startAnchorX === undefined) continue;
            const reqX = startAnchorX + ihp.minAnchorSpan - endAnchorRelX;
            if (x < reqX) x = reqX;
          }
        }

        const sTempos = sliceTempos.get(sIdx);
        if (sTempos && sTempos.length > 0 && lastTempoRightX !== null) {
          const minXForTempo = lastTempoRightX + TEMPO_CONSTANTS.horizontalGap;
          if (x < minXForTempo) x = minXForTempo;
        }

        if (sIdx > 0) {
          springSlots.push({ index: slicePlacements.length, weight: springW });
        }
        slicePlacements.push({
          measureIdx: mIdx,
          time: slice.time,
          x,
          springWidth: springW,
          slots: slice.slots,
          dynamics: sliceDynamics,
          staffEvents: sliceEventRefs,
        });

        if (sTempos && sTempos.length > 0) {
          for (const pt of sTempos) bumpTempoRightX(x + pt.local.width);
        }

        for (const se of sliceEventRefs) {
          runningSliceXByEventId.set(se.eventId, x);
          runningAnchorXByEventId.set(se.eventId, x + se.anchorRelX);
        }

        for (const sl of slice.slots) {
          if (isFullMeasureRestCol(sl.col)) continue;
          if (previousBeamMember.size && sl.col.isBeamed) {
            placedBeamStems.set(sl.col.event.id, x + sl.col.stemCenterXRel!);
          }
          activeByLane.set(`${sl.staffIdx}:${sl.voiceIdx}`, { col: sl.col, x });
          if (sl.col.belowLabelLocal) {
            lastBelowByStaff[sl.staffIdx] = { x, relMaxX: sl.col.belowLabelLocal.maxX };
          }
          if (sl.col.chordSymbolLocal) {
            lastChordByStaff[sl.staffIdx] = { x, relMaxX: sl.col.chordSymbolLocal.maxX };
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
          if (sl.col.chordSymbolLocal) {
            const chRight = sp.x + sl.col.chordSymbolLocal.maxX;
            maxRightAfterLast = Math.max(maxRightAfterLast, chRight);
            maxDynRightWithGap = Math.max(maxDynRightWithGap, chRight + preBarlineGap);
          }
          const incInfo = incomingByStaffMeasure[sl.ownerStaffIdx]?.[mIdx];
          if (!incInfo) continue;
          const pad = incInfo.outgoingTieEventIds.has(sl.col.event.id)
            ? TIE_SLUR_CONSTANTS.tieHorizontalGap
            : incInfo.outgoingSlurEventIds.has(sl.col.event.id)
              ? 0
              : -1;
          if (pad >= 0) {
            maxRightAfterLast = Math.max(
              maxRightAfterLast,
              sp.x + sl.col.rightExtent + pad + 0.65 + CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad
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
            const endAnchorRelX = resolveEndAnchorRelX(ihp, se.anchorRelX, sp.staffEvents);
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
        effectiveClosingBarline === ':|' || effectiveClosingBarline === ':|:'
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
      if (minMeasureSpanWidth > 0) {
        cursorX = Math.max(cursorX, measureLeftBoundNat + minMeasureSpanWidth);
      }
    }

    if (mIdx === endM && lastTempoRightX !== null) {
      cursorX = Math.max(cursorX, lastTempoRightX + preBarlineGap);
    }

    if (mIdx === endM) {
      const thinT = metrics.engravingDefaults.thinBarlineThickness;
      const seamPad = BRACKET_CONSTANTS.seamInsetSp + thinT / 2;
      for (let sIdx = 0; sIdx < staffCount; sIdx++) {
        const brackets = preparedStaves[sIdx]!.staff.analysisBrackets;
        if (!brackets || brackets.length === 0) continue;
        const minUsableX =
          Math.max(staffStartX, preambleInkRightByStaff[sIdx] ?? staffStartX) + seamPad;
        for (const brk of brackets) {
          const spInfo = bracketSpansById.get(brk.id);
          if (!spInfo || spInfo.endMeasure < startM || spInfo.startMeasure > endM) continue;
          const isStartSys = spInfo.startMeasure >= startM && spInfo.startMeasure <= endM;
          const reqW = isStartSys
            ? Math.max(
                BRACKET_CONSTANTS.minFragmentWidthSp,
                estimateTextWidthSp(brk.label, BRACKET_CONSTANTS.labelFontSizeSp) +
                  BRACKET_CONSTANTS.labelPadSp
              )
            : BRACKET_CONSTANTS.minFragmentWidthSp;
          const reqCloseBarX = minUsableX + reqW + seamPad;
          if (cursorX < reqCloseBarX) cursorX = reqCloseBarX;
        }
      }
    }

    const isScoreLast = mIdx === totalMeasureCount - 1;
    const suppressBar =
      options.suppressFinalImplicitBarline && isScoreLast && effectiveClosingBarline === '|';
    const closeBarLeftX = cursorX;
    if (suppressBar) {
      barlines.push({ measureIdx: mIdx, leftX: closeBarLeftX, kind: effectiveClosingBarline, suppress: true });
    } else {
      const barInfo = buildBarlineShapes(effectiveClosingBarline, closeBarLeftX, metrics);
      barlines.push({ measureIdx: mIdx, leftX: closeBarLeftX, kind: effectiveClosingBarline, suppress: false });
      cursorX = barInfo.rightEdgeX;
    }
    if (fullRestEntries.length > 0) {
      const provMidX = (measureLeftBoundNat + closeBarLeftX) / 2;
      for (const { slot, slice: restSlice } of fullRestEntries) {
        const provColX = provMidX - restCenterRelX(slot.col, metrics);
        for (const se of restSlice.staffEvents) {
          if (se.staffIdx === slot.staffIdx) {
            setFullRestBeat0Anchors(
              runningSliceXByEventId,
              runningAnchorXByEventId,
              mIdx,
              slot.staffIdx,
              se.eventId,
              provMidX
            );
          }
        }
        forEachStaffSliceDyn(slot.col, restSlice, slot.staffIdx, (dl) => {
          if (!hasBeat0Side(mIdx, slot.staffIdx, dl.placement)) {
            lastDynByStaffSide.set(`${slot.staffIdx}:${dl.placement}`, {
              anchorX: provMidX,
              rightInkRel: dl.rightInkRel,
            });
          }
        });
        if (slot.col.belowLabelLocal) {
          lastBelowByStaff[slot.staffIdx] = {
            x: provColX,
            relMaxX: slot.col.belowLabelLocal.maxX,
          };
        }
      }
    }
    for (const pt of trailingTempos) {
      bumpTempoRightX(closeBarLeftX + pt.local.width);
      const prevW = trailingTempoWidthByMeasure.get(mIdx) ?? 0;
      trailingTempoWidthByMeasure.set(mIdx, Math.max(prevW, pt.local.width));
    }
    prevBarRightX = cursorX;
  }

  const naturalWidth = lastTempoRightX !== null ? Math.max(cursorX, lastTempoRightX) : cursorX;
  const totalSpringWeight = springSlots.reduce((acc, s) => acc + s.weight, 0);
  let overflowed = false;
  const targetW = options.targetWidth;

  const hasSprings = springSlots.length > 0 && totalSpringWeight > 0;
  const hasFullRest = slicePlacements.some((sp) =>
    sp.slots.some((sl) => isFullMeasureRestCol(sl.col))
  );
  let justifiedTargetW = 0;
  if (targetW !== undefined && Number.isFinite(targetW) && targetW > 0) {
    if (naturalWidth > targetW + 1e-6) {
      overflowed = true;
    } else if (targetW > naturalWidth && slicePlacements.length > 0 && (hasSprings || hasFullRest)) {
      justifiedTargetW = targetW;
      const extra = targetW - naturalWidth;
      const bCount = Math.max(1, barlines.length);
      let shiftAtMeasure: (targetMIdx: number, inclusive: boolean) => number;
      if (hasSprings) {
        const slotMap = new Map<number, number>();
        for (const s of springSlots) slotMap.set(s.index, (extra * s.weight) / totalSpringWeight);
        const extraShift = new Array<number>(slicePlacements.length).fill(0);
        let running = 0;
        for (let i = 0; i < slicePlacements.length; i++) {
          running += slotMap.get(i) ?? 0;
          extraShift[i] = running;
          slicePlacements[i] = { ...slicePlacements[i]!, x: slicePlacements[i]!.x + running };
        }
        shiftAtMeasure = (targetMIdx: number, inclusive: boolean): number => {
          let shift = 0;
          for (let i = 0; i < slicePlacements.length; i++) {
            const pmIdx = slicePlacements[i]!.measureIdx;
            if (inclusive ? pmIdx <= targetMIdx : pmIdx < targetMIdx) shift = extraShift[i]!;
          }
          return shift;
        };
      } else {
        for (let i = 0; i < slicePlacements.length; i++) {
          const mRel = slicePlacements[i]!.measureIdx - startM;
          if (mRel > 0) {
            slicePlacements[i] = {
              ...slicePlacements[i]!,
              x: slicePlacements[i]!.x + (extra * mRel) / bCount,
            };
          }
        }
        shiftAtMeasure = (targetMIdx: number, inclusive: boolean): number =>
          (extra * (targetMIdx - startM + (inclusive ? 1 : 0))) / bCount;
      }

      for (let bIdx = 0; bIdx < barlines.length; bIdx++) {
        barlines[bIdx] = {
          ...barlines[bIdx]!,
          leftX: barlines[bIdx]!.leftX + shiftAtMeasure(barlines[bIdx]!.measureIdx, true),
        };
      }
      if (barlines.length > 0) {
        const lastBar = barlines[barlines.length - 1]!;
        if (!lastBar.suppress) {
          const lastTrailingW = trailingTempoWidthByMeasure.get(lastBar.measureIdx) ?? 0;
          const rem = targetW - Math.max(barRightX(lastBar, metrics), lastBar.leftX + lastTrailingW);
          if (rem > 0) {
            barlines[barlines.length - 1] = { ...lastBar, leftX: lastBar.leftX + rem };
          }
        }
      }
      for (const batch of inlinePreambleBatches) {
        const dx = shiftAtMeasure(batch.measureIdx, false);
        if (dx === 0) continue;
        const stItems = preambleItemsByStaff[batch.staffIdx]!;
        for (let j = 0; j < batch.count; j++) {
          stItems[batch.startIdx + j] = shiftItem(stItems[batch.startIdx + j]!, 'x', dx) as GlyphBox;
        }
      }
      for (let oIdx = 0; oIdx < openingBarlines.length; oIdx++) {
        const ob = openingBarlines[oIdx]!;
        if (ob.measureIdx > startM) {
          const dx = shiftAtMeasure(ob.measureIdx, false);
          if (dx !== 0) openingBarlines[oIdx] = { ...ob, leftX: ob.leftX + dx };
        }
      }
    }
  }

  let staffRightX = cursorX;
  for (const bp of barlines) {
    if (!bp.suppress) staffRightX = Math.max(staffRightX, barRightX(bp, metrics));
  }
  if (barlines[barlines.length - 1]?.suppress && hasFullRest && justifiedTargetW > 0) {
    staffRightX = Math.max(staffRightX, justifiedTargetW);
  }

  const measureBounds = new Map<number, { leftBoundX: number; rightBoundX: number }>();
  for (let mIdx = startM; mIdx <= endM; mIdx++) {
    let leftBoundX = staffStartX;
    if (mIdx === startM) {
      for (let s = 0; s < staffCount; s++) {
        leftBoundX = Math.max(leftBoundX, preambleInkRightByStaff[s] ?? staffStartX);
      }
    } else {
      const prevBar = barlines[mIdx - 1 - startM];
      if (prevBar) leftBoundX = Math.max(leftBoundX, barRightX(prevBar, metrics));
      for (const batch of inlinePreambleBatches) {
        if (batch.measureIdx !== mIdx) continue;
        leftBoundX = maxGlyphMaxX(
          preambleItemsByStaff[batch.staffIdx]!,
          leftBoundX,
          batch.startIdx,
          batch.startIdx + batch.count
        );
      }
    }
    for (const ob of openingBarlines) {
      if (ob.measureIdx === mIdx) leftBoundX = Math.max(leftBoundX, barRightX(ob, metrics));
    }

    const closeBar = barlines[mIdx - startM]!;
    measureBounds.set(mIdx, {
      leftBoundX,
      rightBoundX: closeBar.suppress
        ? Math.max(closeBar.leftX, staffRightX)
        : barlineLeftInkX(closeBar.kind, closeBar.leftX, metrics),
    });
  }

  const placedColumns: PlacedSliceEntry[] = [];
  const placedDynamics: PlacedDynamicAnchor[] = [];
  const sliceXByEventId = new Map<string, number>();
  const anchorXByEventId = new Map<string, number>();
  const measureSlicesX = new Map<number, Array<{ time: Rational; x: number }>>();
  for (const sp of slicePlacements) {
    pushMapArray(measureSlicesX, sp.measureIdx, { time: sp.time, x: sp.x });
    const bounds = measureBounds.get(sp.measureIdx);
    const fullRestMidByStaff = new Map<number, number>();
    for (const sl of sp.slots) {
      let colX = sp.x;
      if (bounds && isFullMeasureRestCol(sl.col)) {
        const midX = (bounds.leftBoundX + bounds.rightBoundX) / 2;
        colX = midX - restCenterRelX(sl.col, metrics);
        fullRestMidByStaff.set(sl.staffIdx, midX);
        if (sl.col.dynamicLocal && !hasBeat0Side(sp.measureIdx, sl.staffIdx, sl.col.dynamicLocal.placement)) {
          placedDynamics.push({ staffIdx: sl.staffIdx, anchorX: midX, spec: sl.col.dynamicLocal });
        }
      }
      placedColumns.push({ staffIdx: sl.staffIdx, col: sl.col, x: colX, springWidth: sp.springWidth });
    }
    for (const dyn of sp.dynamics) {
      const midX = fullRestMidByStaff.get(dyn.staffIdx);
      const useMid = midX !== undefined && !hasBeat0Side(sp.measureIdx, dyn.staffIdx, dyn.spec.placement);
      placedDynamics.push({ staffIdx: dyn.staffIdx, anchorX: useMid ? midX : sp.x + dyn.anchorRelX, spec: dyn.spec });
    }
    for (const se of sp.staffEvents) {
      sliceXByEventId.set(se.eventId, sp.x);
      anchorXByEventId.set(se.eventId, sp.x + se.anchorRelX);
      const midX = fullRestMidByStaff.get(se.staffIdx);
      if (midX !== undefined) {
        setFullRestBeat0Anchors(
          sliceXByEventId,
          anchorXByEventId,
          sp.measureIdx,
          se.staffIdx,
          se.eventId,
          midX
        );
      }
    }
  }

  let finalWidth = staffRightX;
  for (const bp of barlines) {
    const tw = trailingTempoWidthByMeasure.get(bp.measureIdx);
    if (tw !== undefined) {
      finalWidth = Math.max(finalWidth, bp.leftX + tw);
    }
  }

  return {
    startM,
    endM,
    naturalWidth,
    finalWidth,
    totalSpringWeight,
    overflowed,
    preambleItemsByStaff,
    preambleInkRightByStaff,
    topStartTimeSigMinX,
    openingBarlines,
    placedColumns,
    placedDynamics,
    sliceXByEventId,
    anchorXByEventId,
    headBoundsByEventId: (() => {
      const m = new Map<string, { readonly minX: number; readonly maxX: number }>();
      for (const pc of placedColumns) {
        m.set(pc.col.event.id, colHeadBoundsX(pc, metrics));
      }
      return m;
    })(),
    measureSlicesX,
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
  refMeasures: readonly MeasureIR[],
  solveRange: (startM: number, endM: number, targetWidth?: number) => SolvedSystemGeometry,
  targetWidth: number | undefined,
  maxWidth: number | undefined
): SystemPlan[] {
  const M = refMeasures.length;
  const hasExplicitBreak = refMeasures.some((m) => m.breakAfter);
  const maxW = maxWidth !== undefined && Number.isFinite(maxWidth) && maxWidth > 0 ? maxWidth : undefined;

  if (maxW === undefined && !hasExplicitBreak) {
    return [{ startM: 0, endM: M - 1, targetWidth }];
  }

  if (maxW === undefined) {
    const out: SystemPlan[] = [];
    let s = 0;
    for (let i = 0; i < M; i++) {
      if (refMeasures[i]!.breakAfter || i === M - 1) {
        out.push({ startM: s, endM: i, targetWidth });
        s = i + 1;
      }
    }
    return out;
  }

  // Exact O(M^2) DP single-page system breaker (SYS-02)
  const dpCost = new Array<number>(M + 1).fill(Infinity);
  const dpNext = Array.from({ length: M + 1 }, (_, i) => (i < M ? i + 1 : M));
  const natWidthCache = new Map<string, { w: number; springW: number }>();

  const measureSpanDry = (i: number, j: number): { w: number; springW: number } => {
    const key = `${i}:${j}`;
    let hit = natWidthCache.get(key);
    if (!hit) {
      const solved = solveRange(i, j, targetWidth);
      hit = { w: solved.naturalWidth, springW: solved.totalSpringWeight };
      natWidthCache.set(key, hit);
    }
    return hit;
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

function layoutSystemVoltas(
  voltas: readonly VoltaRegionIR[],
  sys: SolvedSystemGeometry,
  staffStartX: number,
  existingStaff0Items: readonly LayoutItem[],
  metrics: SmuflMetrics
): LayoutItem[] {
  if (voltas.length === 0) return [];
  const obstacleBoxes = collectObstacleBoxes(existingStaff0Items);
  const staffThickness = metrics.engravingDefaults.staffLineThickness;
  const thickness = metrics.engravingDefaults.repeatEndingLineThickness;
  const ht = thickness / 2;
  const baseStaffTopY = 2.0 + staffThickness / 2;

  const resolveSliceStartX = (sliceStartM: number): number => {
    if (sliceStartM === sys.startM) {
      return (
        Math.max(staffStartX, sys.preambleInkRightByStaff[0] ?? staffStartX) +
        VOLTA_CONSTANTS.afterPreambleStartGap
      );
    }
    const prevBar = sys.barlines[sliceStartM - 1 - sys.startM];
    if (!prevBar || prevBar.suppress) {
      return (prevBar?.leftX ?? staffStartX) + VOLTA_CONSTANTS.afterBarStartGap;
    }
    const gap =
      prevBar.kind === ':|' ? VOLTA_CONSTANTS.sameSystemOpenGap : VOLTA_CONSTANTS.afterBarStartGap;
    return barRightX(prevBar, metrics) + gap;
  };

  const resolveSliceEndX = (sliceEndM: number): number => {
    const closeBar = sys.barlines[sliceEndM - sys.startM];
    if (!closeBar) return sys.staffRightX;
    if (closeBar.suppress) {
      return sliceEndM === sys.endM ? sys.staffRightX : closeBar.leftX;
    }
    return barRightX(closeBar, metrics);
  };

  const computeReqRoofY = (x0: number, x1: number): number =>
    overlapYRangeAtX(obstacleBoxes, x0, x1, Infinity, baseStaffTopY).maxY +
    VOLTA_CONSTANTS.minClearance +
    VOLTA_CONSTANTS.hookLength;

  const out: LayoutItem[] = [];
  for (const volta of voltas) {
    const slices: Array<{
      readonly startX: number;
      readonly endX: number;
      readonly drawLeftHook: boolean;
      readonly drawRightHook: boolean;
      readonly label: '1.' | '2.';
      readonly reqRoofY: number;
    }> = [];

    const endings: Array<{
      readonly startM: number;
      readonly endM: number;
      readonly closed: boolean;
      readonly label: '1.' | '2.';
    }> = [
      { startM: volta.ending1Start, endM: volta.ending1End, closed: true, label: '1.' },
      {
        startM: volta.ending2Start,
        endM: volta.ending2End,
        closed: volta.ending2Closed,
        label: '2.',
      },
    ];

    for (const ed of endings) {
      const sliceStartM = Math.max(ed.startM, sys.startM);
      const sliceEndM = Math.min(ed.endM, sys.endM);
      if (sliceStartM > sliceEndM) continue;

      const startX = resolveSliceStartX(sliceStartM);
      const endX = Math.max(startX + 1.5, resolveSliceEndX(sliceEndM));
      slices.push({
        startX,
        endX,
        drawLeftHook: sliceStartM === ed.startM,
        drawRightHook: sliceEndM === ed.endM && ed.closed,
        label: ed.label,
        reqRoofY: computeReqRoofY(startX, endX),
      });
    }

    if (slices.length === 0) continue;
    const sharedRoofY = Math.max(...slices.map((s) => s.reqRoofY));

    for (const sl of slices) {
      const pushVolta = (x1: number, y1: number, x2: number, y2: number): number =>
        out.push(makeSysLine(x1, y1, x2, y2, thickness, 'voltaBracket'));
      pushVolta(sl.startX, sharedRoofY, sl.endX, sharedRoofY);

      const pushHook = (hx: number): number =>
        pushVolta(hx, sharedRoofY - VOLTA_CONSTANTS.hookLength, hx, sharedRoofY + ht);
      if (sl.drawLeftHook) pushHook(sl.startX + ht);
      if (sl.drawRightHook) pushHook(sl.endX - ht);

      const labelX =
        sl.startX +
        (sl.drawLeftHook ? thickness + VOLTA_CONSTANTS.labelPadLeft : VOLTA_CONSTANTS.labelPadLeft);
      const labelMaxY = sharedRoofY - ht - VOLTA_CONSTANTS.labelPadTop;
      const ascent = VOLTA_CONSTANTS.fontSizeSp * 0.78;
      out.push(
        makeTextBox(
          sl.label,
          labelX,
          labelMaxY - ascent,
          VOLTA_CONSTANTS.fontSizeSp,
          'start',
          'voltaLabel',
          { bold: true }
        )
      );
    }
  }

  return out;
}

function colHeadBoundsX(
  entry: { col: ColumnLayout; x: number },
  metrics: SmuflMetrics
): { minX: number; maxX: number } {
  if (entry.col.heads.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    for (const h of entry.col.heads) {
      minX = Math.min(minX, entry.x + h.glyph.bbox.minX);
      maxX = Math.max(maxX, entry.x + h.glyph.bbox.maxX);
    }
    if (Number.isFinite(minX)) return { minX, maxX };
  }
  return { minX: entry.x, maxX: entry.x + metrics.glyphs.noteheadBlack.width };
}

function layoutSystemOttavas(
  ottavas: readonly OttavaSpanIR[],
  sysIdx: number,
  sys: SolvedSystemGeometry,
  staffIdx: number,
  staffStartX: number,
  closingBarlineLeftInkX: number,
  eventSystemLookup: ReadonlyMap<
    string,
    { systemIdx: number; staffIdx: number; col: ColumnLayout; x: number; staffOrderIdx: number }
  >,
  existingItems: readonly LayoutItem[],
  metrics: SmuflMetrics
): LayoutItem[] {
  if (ottavas.length === 0) return [];
  const obstacleBoxes = collectObstacleBoxes(existingItems);
  const staffThickness = metrics.engravingDefaults.staffLineThickness;
  const thickness = metrics.engravingDefaults.octaveLineThickness ?? 0.16;
  const scale = OTTAVA_CONSTANTS.glyphScale;
  const out: LayoutItem[] = [];

  for (const ott of ottavas) {
    const startLoc = eventSystemLookup.get(ott.startEventId);
    const endLoc = eventSystemLookup.get(ott.endEventId);
    if (!startLoc || !endLoc) continue;
    const sysA = startLoc.systemIdx;
    const sysB = endLoc.systemIdx;
    if (sysIdx < sysA || sysIdx > sysB) continue;

    const mainName: SmuflGlyphName = ott.shift === 1 ? 'ottavaAlta' : 'ottavaBassaVb';
    const mainGm = metrics.glyphs[mainName];
    const isSingleNote = ott.startEventId === ott.endEventId && sysIdx === sysA;
    const isContinuation = sysIdx > sysA;
    const glyphNames: readonly SmuflGlyphName[] = isContinuation
      ? ['octaveParensLeft', mainName, 'octaveParensRight']
      : [mainName];

    let minRelY = Infinity;
    let maxRelY = -Infinity;
    for (const gName of glyphNames) {
      const gm = metrics.glyphs[gName];
      minRelY = Math.min(minRelY, gm.bBoxSW[1]);
      maxRelY = Math.max(maxRelY, gm.bBoxNE[1]);
    }

    const startBounds = colHeadBoundsX(startLoc, metrics);
    const endBounds = colHeadBoundsX(endLoc, metrics);

    const labelSpecs: Array<{ glyphName: SmuflGlyphName; x: number }> = [];
    let labelMinX: number;
    let labelMaxX: number;

    if (isSingleNote) {
      const headCenterX = (startBounds.minX + startBounds.maxX) / 2;
      const gx = headCenterX - ((mainGm.bBoxSW[0] + mainGm.bBoxNE[0]) / 2) * scale;
      labelSpecs.push({ glyphName: mainName, x: gx });
      labelMinX = gx + mainGm.bBoxSW[0] * scale;
      labelMaxX = gx + mainGm.bBoxNE[0] * scale;
    } else {
      const startLeftInk =
        sysIdx === sysA
          ? Math.max(staffStartX, startBounds.minX)
          : sys.preambleInkRightByStaff[staffIdx]! + CROSS_SYSTEM_CONSTANTS.incomingEdgePad;
      const parenGap = OTTAVA_CONSTANTS.parenGap * scale;
      let curLeftInk = startLeftInk;
      let maxRightInk = startLeftInk;
      for (let i = 0; i < glyphNames.length; i++) {
        const gName = glyphNames[i]!;
        const gm = metrics.glyphs[gName];
        const gx = curLeftInk - gm.bBoxSW[0] * scale;
        labelSpecs.push({ glyphName: gName, x: gx });
        maxRightInk = gx + gm.bBoxNE[0] * scale;
        curLeftInk = maxRightInk + parenGap;
      }
      labelMinX = startLeftInk;
      labelMaxX = maxRightInk;
    }

    const endX = isSingleNote
      ? labelMaxX
      : sysIdx === sysB
        ? endBounds.maxX + OTTAVA_CONSTANTS.endRightPad
        : closingBarlineLeftInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad;

    const spanLeftMinX = labelMinX;
    const spanRightMaxX = Math.max(labelMaxX, endX);
    const { minY: minObsY, maxY: maxObsY } = overlapYRangeAtX(
      obstacleBoxes,
      spanLeftMinX,
      spanRightMaxX
    );

    let glyphY: number;
    let lineY: number;
    if (ott.shift === 1) {
      const floorMinY = 2.0 + staffThickness / 2 + OTTAVA_CONSTANTS.minClearance;
      glyphY = Math.max(floorMinY, maxObsY + OTTAVA_CONSTANTS.minClearance) - minRelY * scale;
      lineY = glyphY + mainGm.bBoxNE[1] * 0.78 * scale;
    } else {
      const floorMaxY = -2.0 - staffThickness / 2 - OTTAVA_CONSTANTS.minClearance;
      glyphY = Math.min(floorMaxY, minObsY - OTTAVA_CONSTANTS.minClearance) - maxRelY * scale;
      lineY = glyphY + mainGm.bBoxNE[1] * 0.12 * scale;
    }

    const placedForSpan: LayoutItem[] = labelSpecs.map((sp) =>
      makeGlyphBox(sp.glyphName, sp.x, glyphY, 'ottava', metrics, scale)
    );

    if (!isSingleNote) {
      const dashStartX = labelMaxX + OTTAVA_CONSTANTS.labelToLineGap;
      if (endX - dashStartX >= OTTAVA_CONSTANTS.minDashSpan) {
        placedForSpan.push(
          makeSysLine(dashStartX, lineY, endX, lineY, thickness, 'ottavaBracket', OTTAVA_CONSTANTS.dashArray)
        );
        if (sysIdx === sysB) {
          const hookX = endX - thickness / 2;
          const hookEndY =
            ott.shift === 1
              ? lineY - OTTAVA_CONSTANTS.hookLength
              : lineY + OTTAVA_CONSTANTS.hookLength;
          placedForSpan.push(makeSysLine(hookX, lineY, hookX, hookEndY, thickness, 'ottavaBracket'));
        }
      }
    }

    for (const item of placedForSpan) {
      out.push(item);
      obstacleBoxes.push(getItemBBox(item));
    }
  }

  return out;
}

export function layoutScoreMultiSystem(ir: ScoreIR, options: LayoutOptions = {}): LayoutTree {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const mode = options.mode === 'compact' ? 'compact' : 'display';
  const isCompact = mode === 'compact';
  const suppressTempos = isCompact || options.mode === 'micro';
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
  const bracketSpansById = new Map<string, { readonly startMeasure: number; readonly endMeasure: number }>();
  for (let sIdx = 0; sIdx < ir.staves.length; sIdx++) {
    const brackets = ir.staves[sIdx]!.analysisBrackets;
    if (!brackets || brackets.length === 0) continue;
    const evMeasure = new Map<string, number>();
    for (const m of ir.staves[sIdx]!.measures) {
      for (const ev of m.events) evMeasure.set(ev.id, m.index);
    }
    for (const brk of brackets) {
      const mA = evMeasure.get(brk.startEventId);
      const mB = evMeasure.get(brk.endEventId);
      if (mA !== undefined && mB !== undefined) {
        bracketSpansById.set(brk.id, {
          startMeasure: Math.min(mA, mB),
          endMeasure: Math.max(mA, mB),
        });
      }
    }
  }
  const totalMeasures = preparedStaves[0]!.measures.length;

  const preparedTempos: PreparedTempo[] = [];
  const temposByMeasure = new Map<number, PreparedTempo[]>();
  if (!suppressTempos && ir.tempos && ir.tempos.length > 0) {
    for (const tempo of ir.tempos) {
      const local = buildTempoMarkLocalItems(tempo, metrics);
      if (local.items.length === 0) continue;
      const pt: PreparedTempo = { tempo, local };
      preparedTempos.push(pt);
      pushMapArray(temposByMeasure, tempo.measureIndex, pt);
    }
  }

  const baseSolveOpts: SystemSolveOptions = {
    isCompact,
    suppressTempos,
    hideTimeSig,
    suppressFinalImplicitBarline,
  };
  const solveRange = (startM: number, endM: number, sysTargetW?: number): SolvedSystemGeometry =>
    solveSystemMeasures(
      preparedStaves,
      incomingByStaffMeasure,
      hairpinIndexByStaff,
      bracketSpansById,
      temposByMeasure,
      startM,
      endM,
      totalMeasures,
      staffStartX,
      dMin,
      sMin,
      metrics,
      { ...baseSolveOpts, targetWidth: sysTargetW }
    );
  const plans = partitionMeasuresIntoSystems(
    preparedStaves[0]!.measures.map((pm) => pm.measure),
    solveRange,
    targetWidth,
    maxWidth
  );

  const solvedSystems = plans.map((plan) => solveRange(plan.startM, plan.endM, plan.targetWidth));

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
  const eventOwner = new Map<string, number>();
  for (const staff of ir.staves) {
    for (const m of staff.measures) for (const ev of m.events) eventOwner.set(ev.id, staff.index);
  }
  solvedSystems.forEach((sys, sysIdx) => {
    for (const [evId, sliceX] of sys.sliceXByEventId.entries()) {
      const anchorX = sys.anchorXByEventId.get(evId) ?? sliceX;
      allEventAnchorLookup.set(evId, { systemIdx: sysIdx, sliceX, anchorX });
    }
    for (const pc of sys.placedColumns) {
      const list = allColsByStaff[eventOwner.get(pc.col.event.id)!]!;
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

    const localStaffOffsets = new Array<number>(staffCount).fill(0);
    const systemColumns = new Map(sys.placedColumns.map((pc) => [pc.col.event.id, pc]));
    const routed = sys.placedColumns.some((pc) => eventOwner.get(pc.col.event.id) !== pc.staffIdx);
    const beamGroupsByStaff: BeamGroupIR[][] = ir.staves.map(() => []);
    const crossGroups: Array<{ group: BeamGroupIR; entries: PlacedSliceEntry[] }> = [];
    for (const staff of ir.staves) {
      for (let mi = sys.startM; mi <= sys.endM; mi++) {
        for (const group of staff.measures[mi]!.beamGroups) {
          const first = systemColumns.get(group.eventIds[0]!);
          if (group.crossStaff) {
            const entries = group.eventIds.map((id) => systemColumns.get(id)!);
            crossGroups.push({ group, entries });
          } else if (first) beamGroupsByStaff[first.staffIdx]!.push(group);
        }
      }
    }
    const crossPolygons: PolygonShape[] = [];
    const crossStems: LineShape[] = [];
    let preliminary: StaffSystemLocal[] = [];
    let preliminaryBoxes: BBox[][] = [];
    const activeBars: Array<{ kind: BarlineKind; leftX: number }> = [
      ...sys.openingBarlines,
      ...sys.barlines.filter((bp) => !bp.suppress),
    ];

    const layoutStaff = (sIdx: number, final: boolean): StaffSystemLocal => {
      const staffIr = ir.staves[sIdx]!;
      const columnsById = new Map<string, { col: ColumnLayout; x: number }>();
      const staffCols = sys.placedColumns.filter((pc) => pc.staffIdx === sIdx).map((pc) => ({ ...pc }));
      const colItems: LayoutItem[] = [];
      const anchors: Array<{ x: number; y: number; label: string }> = [];
      const debugCols: StaffSystemLocal['debugCols'] = [];

      for (const pc of staffCols) columnsById.set(pc.col.event.id, pc);
      const sysBeamGroups = beamGroupsByStaff[sIdx]!;
      const staffHeads = staffCols.flatMap(({ col, x }) => [
        ...col.graceItems.filter((item): item is GlyphBox => item.kind === 'glyph' && item.role === 'notehead'),
        ...(col.unisonMergedIntoV1 ? [] : col.heads.map((head) => head.glyph)),
      ].map((head) => shiftItem(head, 'x', x)));
      const localBeams: PolygonShape[] = [];
      const beamedStems: LineShape[] = [];
      for (const group of sysBeamGroups) {
        const res = layoutBeamGroup(group, columnsById, staffHeads, metrics, options.palette);
        beamedStems.push(...res.stems);
        localBeams.push(...res.polygons);
      }
      const staffOffset = localStaffOffsets[sIdx]!;
      const crossBeamObstacles = crossPolygons.map((p) => shiftItem(p, 'y', -staffOffset));
      const crossBeamBoxes = crossBeamObstacles.map(getItemBBox);
      const beamPolygons = [...localBeams, ...crossBeamObstacles];
      const localizedCrossStems = crossStems.map((stem) => shiftItem(stem, 'y', -staffOffset));
      const linkStems = [...beamedStems, ...localizedCrossStems];
      beamedStems.push(...localizedCrossStems.filter((stem) => columnsById.has(stem.sourceId!)));

      // POLY-06: Resolve rests against the finished stems before placing other obstacles.
      const restObstacles: Partial<Record<'up' | 'down', BBox[]>> = {};
      for (const pc of staffCols) {
        const { col, x } = pc;
        const role = col.stemRole;
        if (!col.restGlyph || (role !== 'up' && role !== 'down')) continue;
        const opposite = role === 'up' ? 'down' : 'up';
        const boxes = restObstacles[opposite] ??= beamedStems.flatMap((stem) => {
          const other = columnsById.get(stem.sourceId!)!;
          if (other.col.stemRole !== opposite) return [];
          return [getItemBBox(stem), ...other.col.heads.map(({ glyph }) => shiftItem(glyph, 'x', other.x).bbox)];
        });
        pc.col = shiftPolyphonicRest(col, boxes, role === 'up' ? 1 : -1, metrics, x);
      }

      for (const pc of staffCols) {
        const { col, x, springWidth } = pc;

        const pushShifted = (arr: readonly LayoutItem[]): void => {
          for (const it of arr) colItems.push(shiftItem(it, 'x', x));
        };
        for (const arr of [col.graceItems, col.arpeggios, col.ledgerLines, col.accidentals, col.dots]) {
          pushShifted(arr);
        }
        if (!col.unisonMergedIntoV1) {
          for (const h of col.heads) {
            colItems.push(shiftItem(h.glyph, 'x', x));
            if (h.parentheses) {
              colItems.push(shiftItem(h.parentheses[0], 'x', x), shiftItem(h.parentheses[1], 'x', x));
            }
          }
        }
        for (const opt of [
          col.restGlyph,
          col.breathGlyph,
          col.tremoloGlyph,
          col.unBeamedStem,
          col.unBeamedFlag,
        ]) {
          if (opt) colItems.push(shiftItem(opt, 'x', x));
        }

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

      const staffLines: LayoutItem[] = [-2, -1, 0, 1, 2].map((y) =>
        makeSysLine(staffStartX, y, sys.staffRightX, y, staffThickness, 'staffLine')
      );

      // Per-staff barlines only when single staff or unjoined stacked staves
      const localBarlineItems: LayoutItem[] = [];
      if (ir.groupKind !== 'grandStaff') {
        for (const b of activeBars) {
          const built = buildBarlineShapes(b.kind, b.leftX, metrics);
          localBarlineItems.push(...built.shapes, ...built.dots);
        }
      }

      const linkColumns = final && routed ? new Map(columnsById) : columnsById;
      if (linkColumns !== columnsById) {
        for (const pc of sys.placedColumns) {
          if (pc.staffIdx === sIdx || eventOwner.get(pc.col.event.id) !== sIdx) continue;
          linkColumns.set(pc.col.event.id, {
            x: pc.x,
            col: shiftColumnForLink(pc.col, localStaffOffsets[pc.staffIdx]! - staffOffset),
          });
        }
      }
      const linkCols = linkColumns.size === columnsById.size ? staffCols
        : Array.from(linkColumns.values()).sort((a, b) => a.x - b.x);

      // TREM-02: Position beamed note/chord tremolos centered between outer notehead and innermost beam
      for (const { col } of staffCols) {
        if (!col.isBeamed || col.event.kind !== 'notes' || !col.event.tremolo) continue;
        const bs = beamedStems.find((s) => s.sourceId === col.event.id);
        if (!bs) continue;
        const strokes = tremoloStrokeCount(col.event.baseDen, col.event.tremolo);
        if (strokes <= 0) continue;
        const dirSign = bs.y2 >= bs.y1 ? 1 : -1;
        let beamStackH =
          col.event.beamCount * metrics.engravingDefaults.beamThickness +
          Math.max(0, col.event.beamCount - 1) * metrics.engravingDefaults.beamSpacing;
        if (localizedCrossStems.includes(bs)) {
          beamStackH = 0;
          for (const polygon of crossBeamObstacles) {
            const [a, b, , d] = polygon.points;
            if (bs.x1 < a!.x - 1e-6 || bs.x1 > b!.x + 1e-6) continue;
            const top = a!.y + (b!.y - a!.y) * (bs.x1 - a!.x) / (b!.x - a!.x);
            const near = dirSign === 1 ? top + d!.y - a!.y : top;
            beamStackH = Math.max(beamStackH, dirSign * (bs.y2 - near));
          }
        }
        const beamInnerY = bs.y2 - dirSign * beamStackH;
        const headOuterY =
          col.heads.length > 0
            ? dirSign === 1
              ? col.heads[col.heads.length - 1]!.y + 0.5
              : col.heads[0]!.y - 0.5
            : 0;
        const tremY = (headOuterY + beamInnerY) / 2;
        const evColor = resolveHighlightColor(col.event.highlight, options.palette);
        colItems.push(
          makeGlyphBox(
            tremoloGlyphForStrokes(strokes),
            bs.x1,
            tremY,
            'tremolo',
            metrics,
            TREMOLO_CONSTANTS.scale,
            col.event.id,
            evColor,
            col.event.highlight
          )
        );
      }

      // PHR-02: Lift interior beamed breath marks above colliding beam polygons
      if (beamPolygons.length > 0) {
        for (let idx = 0; idx < colItems.length; idx++) {
          const item = colItems[idx]!;
          if (item.kind !== 'glyph' || item.role !== 'breathMark') continue;
          let reqMinY = item.bbox.minY;
          for (const poly of beamPolygons) {
            if (poly.points.length === 0) continue;
            const pb = getItemBBox(poly);
            if (pb.maxX >= item.bbox.minX - 0.1 && pb.minX <= item.bbox.maxX + 0.1) {
              let localBeamTopY = pb.maxY;
              if (poly.points.length === 4) {
                const xA = poly.points[0]!.x;
                const xB = poly.points[1]!.x;
                const topA = Math.max(poly.points[0]!.y, poly.points[3]!.y);
                const topB = Math.max(poly.points[1]!.y, poly.points[2]!.y);
                if (Math.abs(xB - xA) > 1e-6) {
                  const ovMin = Math.max(Math.min(xA, xB), item.bbox.minX - 0.1);
                  const ovMax = Math.min(Math.max(xA, xB), item.bbox.maxX + 0.1);
                  const yAt = (qx: number) => topA + ((topB - topA) * (qx - xA)) / (xB - xA);
                  localBeamTopY = Math.max(yAt(ovMin), yAt(ovMax));
                } else {
                  localBeamTopY = Math.max(topA, topB);
                }
              }
              if (item.bbox.minY < localBeamTopY + BREATH_CONSTANTS.beamClearGap) {
                reqMinY = Math.max(reqMinY, localBeamTopY + BREATH_CONSTANTS.beamClearGap);
              }
            }
          }
          if (reqMinY > item.bbox.minY + 1e-9) {
            colItems[idx] = shiftItem(item, 'y', reqMinY - item.bbox.minY);
          }
        }
      }

      // Compute leftmost closing barline ink X so outgoing ties/slurs never cross :| repeat dots
      const lastBar = sys.barlines[sys.barlines.length - 1];
      const closingBarlineLeftInkX =
        lastBar && !lastBar.suppress
          ? barlineLeftInkX(lastBar.kind, lastBar.leftX, metrics)
          : sys.staffRightX;

      // Ties: intra-system + SYS-04 split halves
      const sameSysTies = staffIr.ties.filter(
        (t) => linkColumns.has(t.fromEventId) && linkColumns.has(t.toEventId)
      );
      const tieShapes = layoutTies(sameSysTies, linkColumns, metrics, options.palette, crossBeamBoxes);
      const tieDirs = staffTieGroupDirs[sIdx]!;
      for (const t of staffIr.ties) {
        const f = eventSystemLookup.get(t.fromEventId);
        const to = eventSystemLookup.get(t.toEventId);
        if (!f || !to || f.systemIdx === to.systemIdx || (f.systemIdx !== sysIdx && to.systemIdx !== sysIdx)) {
          continue;
        }
        const tieDir = tieDirs.get(`${t.fromEventId}->${t.toEventId}:${t.diatonicPitch}`);
        const pitchHl = (col: ColumnLayout): string | undefined =>
          col.event.kind === 'notes'
            ? col.event.notes.find((n) => n.diatonicPitch === t.diatonicPitch)?.highlight
            : undefined;
        const fromHl = pitchHl(f.col);
        const sharedTieHighlight = fromHl && fromHl === pitchHl(to.col) ? fromHl : undefined;
        const isOut = f.systemIdx === sysIdx;
        const end = isOut ? f : to;
        if (!final && end.staffIdx !== sIdx) continue;
        const endCol = linkColumns.get(end.col.event.id)?.col ?? end.col;
        const half = layoutCrossSystemTieHalf(
          t,
          isOut ? 'outgoing' : 'incoming',
          { col: endCol, x: end.x },
          isOut ? closingBarlineLeftInkX : sys.preambleInkRightByStaff[end.staffIdx]!,
          metrics,
          options.palette,
          tieDir,
          sharedTieHighlight,
          crossBeamBoxes
        );
        if (half) tieShapes.push(half);
      }

      // Stage A: Inner Articulations (staccato, tenuto)
      const preInnerItems: LayoutItem[] = [
        ...colItems,
        ...beamedStems,
        ...localBeams,
        ...tieShapes,
      ];
      const stageA = layoutInnerArticulations(staffCols, [...preInnerItems, ...crossBeamObstacles], options.palette, metrics);

      // Tuplets clear neighboring staff ink and inner articulations.
      const sysTuplets = staffIr.tuplets.filter((t) =>
        t.eventIds.some((id) => linkColumns.has(id)) &&
        (final || !t.eventIds.some((id) => systemColumns.has(id) && !columnsById.has(id)))
      );
      const tupletObstacles = sysTuplets.length ? [
        ...stageA.boxes.map((b) => b.bbox),
        ...preInnerItems.flatMap((item) => item.kind === 'bezierPath'
          ? collectObstacleBoxes([item])
          : [{ ...getItemBBox(item), sourceId: 'sourceId' in item ? item.sourceId : undefined }]),
      ] : [];
      const tupletRes = layoutTuplets(
        sysTuplets,
        routed ? [...beamGroupsByStaff.flat(), ...crossGroups.map(({ group }) => group)] : sysBeamGroups,
        linkColumns,
        beamPolygons,
        linkStems,
        metrics,
        tupletObstacles
      );

      // Slurs: intra-system + SYS-04 split halves (non-exempt inner articulation clearance)
      const crossSlurSide = (from: string, to: string): 1 | -1 | 'between' | undefined => {
        const a = systemColumns.get(from);
        const b = systemColumns.get(to);
        if (!a || !b) return undefined;
        if (a.staffIdx !== b.staffIdx) return 'between';
        const crossesBeam = crossGroups.some(({ entries }) => entries[0]!.x <= b.x &&
          entries[entries.length - 1]!.x >= a.x);
        return crossesBeam ? (a.staffIdx === 0 ? 1 : -1) : undefined;
      };
      const sameSysSlurs = staffIr.slurs.filter(
        (sl) => linkColumns.has(sl.fromEventId) && linkColumns.has(sl.toEventId)
      );
      const slurShapes = layoutSlurs(
        sameSysSlurs,
        linkCols,
        beamPolygons,
        linkStems,
        tupletRes.boxes,
        metrics,
        stageA.boxes,
        routed ? crossSlurSide : undefined
      );
      const staffOrderedCols = allColsByStaff[sIdx]!;
      for (const sl of staffIr.slurs) {
        const f = eventSystemLookup.get(sl.fromEventId);
        const to = eventSystemLookup.get(sl.toEventId);
        if (!f || !to || f.systemIdx === to.systemIdx || sysIdx < f.systemIdx || sysIdx > to.systemIdx) {
          continue;
        }
        const dir = resolveCrossSlurDirection(
          staffOrderedCols,
          f.col,
          f.staffOrderIdx,
          to.col,
          to.staffOrderIdx
        );
        const isOut = f.systemIdx === sysIdx;
        const isIn = to.systemIdx === sysIdx;
        const end = isOut ? f : to;
        if (!final && end.staffIdx !== sIdx) continue;
        const endCol = linkColumns.get(end.col.event.id)?.col ?? end.col;
        const preRight = sys.preambleInkRightByStaff[isIn ? to.staffIdx : sIdx]!;
        const half = layoutCrossSystemSlurHalf(
          isOut ? 'outgoing' : isIn ? 'incoming' : 'bridge',
          isOut || isIn ? { col: endCol, x: end.x } : null,
          isIn ? preRight : closingBarlineLeftInkX,
          linkStems,
          metrics,
          dir,
          linkCols,
          tieShapes,
          isOut || isIn ? undefined : [preRight, closingBarlineLeftInkX],
          stageA.boxes,
          beamPolygons,
          tupletRes.boxes
        );
        if (half) slurShapes.push(half);
      }

      const accSlurShapes = layoutAcciaccaturaSlurs(
        staffCols,
        [...preInnerItems, ...stageA.items, ...tupletRes.lines, ...tupletRes.glyphs, ...slurShapes],
        metrics
      );
      if (accSlurShapes.length > 0) {
        slurShapes.push(...accSlurShapes);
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

      // Fingerings -> Ottava -> Dynamics & Hairpins -> Text Annotations (Roman numerals & above labels)
      const fingRes = layoutFingerings(staffCols, postOuterItems, options.palette, metrics);
      const postFingItems = [...postOuterItems, ...fingRes.fingerings];
      const crossObstacles = [...crossBeamObstacles, ...localizedCrossStems];
      const placeMarkings = (place: (obstacles: LayoutItem[]) => LayoutItem[]): LayoutItem[] => {
        const items = place([]);
        if (!crossObstacles.length || !items.length) return items;
        const boxes = crossObstacles.map(getItemBBox);
        if (!items.some((item) => {
          const b = getItemBBox(item);
          return boxes.some((c) => c.minX <= b.maxX && c.maxX >= b.minX &&
            c.minY <= b.maxY + 0.3 && c.maxY >= b.minY - 0.3);
        })) return items;
        // If the band blocks this lane, clear the receiving staff as well.
        const other = 1 - sIdx;
        const dy = localStaffOffsets[other]! - staffOffset;
        return place([...crossObstacles, ...preliminary[other]!.items.map((item) =>
          shiftItem(item.kind === 'line' && item.role === 'staffLine' ? { ...item, role: 'barline' } : item, 'y', dy))]);
      };
      const ottavaItems = placeMarkings((obstacles) => layoutSystemOttavas(
        staffIr.ottavas ?? [],
        sysIdx,
        sys,
        sIdx,
        staffStartX,
        closingBarlineLeftInkX,
        eventSystemLookup,
        [...postFingItems, ...obstacles],
        metrics
      ));
      const staffDynAnchors: DynamicAnchorInput[] = sys.placedDynamics
        .filter((d) => d.staffIdx === sIdx)
        .map((d) => ({ spec: d.spec, anchorX: d.anchorX }));

      const hairpinCapR = metrics.engravingDefaults.hairpinThickness / 2;
      const commonSharedRelX = metrics.glyphs.noteheadBlack.width / 2;
      const resolveHpAnchor = (
        evId: string,
        dynId: string | undefined,
        shared: boolean,
        side: 'above' | 'below',
        fallbackLoc: { sliceX: number; anchorX: number }
      ): number => {
        const id = dynId ?? evId;
        const loc = allEventAnchorLookup.get(`${id}:${side}`) ?? allEventAnchorLookup.get(id) ?? fallbackLoc;
        return !dynId && shared ? loc.sliceX + commonSharedRelX : loc.anchorX;
      };
      const staffHairpinFrags: HairpinFragmentInput[] = [];
      for (const ihp of hairpinIndexByStaff[sIdx]?.all ?? []) {
        const hp = ihp.hp;
        const startLoc = allEventAnchorLookup.get(hp.startEventId);
        const endLoc = allEventAnchorLookup.get(hp.endEventId);
        if (!startLoc || !endLoc) continue;
        const sysA = startLoc.systemIdx;
        const sysB = endLoc.systemIdx;
        if (sysIdx < sysA || sysIdx > sysB) continue;

        const startAnchorX = resolveHpAnchor(hp.startEventId, ihp.startDynEventId, ihp.startShared, hp.placement, startLoc);
        const endAnchorX = resolveHpAnchor(hp.endEventId, ihp.endDynEventId, ihp.endShared, hp.placement, endLoc);
        const seamFrac = (seamIdx: number): number => {
          const crescFrac = Math.max(0.35, Math.min(0.65, seamIdx / (sysB - sysA + 1)));
          return hp.kind === 'cresc' ? crescFrac : 1 - crescFrac;
        };
        const preInX = sys.preambleInkRightByStaff[sIdx]! + CROSS_SYSTEM_CONSTANTS.incomingEdgePad + hairpinCapR;
        const barOutX = closingBarlineLeftInkX - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad - hairpinCapR;
        const x0 = sysIdx === sysA ? startAnchorX + ihp.startOffset : preInX;
        const x1 = sysIdx === sysB ? endAnchorX - ihp.endOffset : barOutX;
        const leftFraction = sysIdx === sysA ? (hp.kind === 'cresc' ? 0 : 1) : seamFrac(sysIdx - sysA);
        const rightFraction = sysIdx === sysB ? (hp.kind === 'cresc' ? 1 : 0) : seamFrac(sysIdx - sysA + 1);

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

      const preDynItems = [...postFingItems, ...ottavaItems];
      const dynHpRes = layoutDynamicsAndHairpins(
        staffDynAnchors,
        staffHairpinFrags,
        [...preDynItems, ...crossObstacles],
        options.palette,
        metrics,
        crossPolygons.length ? {
          side: sIdx === 0 ? 'below' : 'above',
          oppositeEdge: (x0, x1) => {
            const other = 1 - sIdx;
            const env = overlapYRangeAtX(preliminaryBoxes[other]!, x0, x1, -2.2, 2.2);
            return (sIdx === 0 ? env.maxY : env.minY) + localStaffOffsets[other]! - staffOffset;
          },
        } : undefined
      );
      const preTextItems = [
        ...preDynItems,
        ...dynHpRes.dynamicItems,
        ...dynHpRes.hairpinItems,
      ];
      const textAnnRes = layoutTextAnnotations(
        staffCols,
        preTextItems,
        fingRes.colFingeringBounds,
        options.palette,
        metrics,
        staffStartX,
        crossObstacles
      );

      const staffItems: LayoutItem[] = [
        ...preTextItems,
        ...textAnnRes.belowItems,
        ...textAnnRes.aboveItems,
      ];

      const pedals = staffIr.pedals;
      if (pedals?.length) {
        staffItems.push(
          ...placeMarkings((obstacles) => layoutSystemPedals(
            pedals,
            { startM: sys.startM, endM: sys.endM },
            sys.anchorXByEventId,
            [...staffItems, ...obstacles],
            staffStartX,
            metrics,
            sys.measureSlicesX
          ))
        );
      }

      if (sIdx === 0 && ir.voltas && ir.voltas.length > 0) {
        staffItems.push(...layoutSystemVoltas(ir.voltas, sys, staffStartX, staffItems, metrics));
      }

      if (sIdx === 0 && !suppressTempos && preparedTempos.length > 0) {
        const sysTempos: TempoAnchorInput[] = [];
        for (const pt of preparedTempos) {
          const t = pt.tempo;
          if (t.measureIndex < sys.startM || t.measureIndex > sys.endM) continue;
          let anchorX: number | undefined;
          if (
            cmp(t.beatStart, ZERO) === 0 &&
            t.measureIndex === sys.startM &&
            sys.topStartTimeSigMinX !== undefined
          ) {
            anchorX = sys.topStartTimeSigMinX;
          } else {
            const mSlices = sys.measureSlicesX.get(t.measureIndex);
            if (mSlices && mSlices.length > 0) {
              const match = mSlices.find((sl) => cmp(sl.time, t.beatStart) >= 0);
              if (match) {
                anchorX = match.x;
              } else {
                const closeBar = sys.barlines.find((b) => b.measureIdx === t.measureIndex);
                anchorX = closeBar ? closeBar.leftX : mSlices[mSlices.length - 1]!.x;
              }
            } else {
              const bar = sys.barlines.find((b) => b.measureIdx === t.measureIndex - 1);
              anchorX = bar ? bar.leftX + 1.0 : staffStartX;
            }
          }
          sysTempos.push({ tempo: t, anchorX, local: pt.local });
        }
        if (sysTempos.length > 0) {
          staffItems.push(...layoutTempoMarks(sysTempos, staffItems, metrics));
        }
      }

      const env = measureItemsExtent(staffItems, staffThickness);

      return {
        items: staffItems,
        minY: env.minY,
        maxY: env.maxY,
        anchors,
        debugCols,
      };
    };

    // GRAND-02: Compute local vertical center offsets across staves in this system
    preliminary = ir.staves.map((_, s) => layoutStaff(s, false));
    if (crossGroups.length) preliminaryBoxes = preliminary.map((staff) => collectObstacleBoxes(staff.items));
    const crossLayout = stackCrossStaffBeamGroups(
      crossGroups.map(({ entries }) => prepareCrossStaffBeamGroup(entries, preliminaryBoxes, metrics))
    );
    for (let sIdx = 1; sIdx < staffCount; sIdx++) {
      const topEnv = preliminary[sIdx - 1]!;
      const botEnv = preliminary[sIdx]!;
      const dist = Math.max(
        SYSTEM_CONSTANTS.minInterStaffDistance,
        crossLayout.distance,
        -topEnv.minY + botEnv.maxY + SYSTEM_CONSTANTS.interStaffInkClearance
      );
      localStaffOffsets[sIdx] = localStaffOffsets[sIdx - 1]! - dist;
    }

    for (const plan of crossLayout.plans) {
      const result = layoutCrossStaffBeamGroup(plan, localStaffOffsets, options.palette);
      crossPolygons.push(...result.polygons);
      crossStems.push(...result.stems);
    }
    const staffLocals = routed ? ir.staves.map((_, s) => layoutStaff(s, true)) : preliminary;
    const sysItemsLocal: LayoutItem[] = [...crossPolygons];
    for (let sIdx = 0; sIdx < staffCount; sIdx++) {
      const yOff = localStaffOffsets[sIdx]!;
      for (const it of staffLocals[sIdx]!.items) {
        sysItemsLocal.push(yOff === 0 ? it : shiftItem(it, 'y', yOff));
      }
    }

    // GRAND-03: Grand staff brace, left connector line, and continuous connected barlines
    if (staffCount >= 2) {
      const yTop = localStaffOffsets[0]! + 2.0 + staffThickness / 2;
      const yBot = localStaffOffsets[staffCount - 1]! - 2.0 - staffThickness / 2;
      const leftConnX = staffStartX + thinThickness / 2;
      sysItemsLocal.push(makeSysLine(leftConnX, yBot, leftConnX, yTop, thinThickness, 'barline'));

      if (ir.groupKind === 'grandStaff') {
        sysItemsLocal.push(
          buildGrandStaffBrace(
            staffStartX - SYSTEM_CONSTANTS.braceGapToBarline,
            yTop,
            yBot
          )
        );
        for (const b of activeBars) {
          const built = buildConnectedBarlineShapes(b.kind, b.leftX, localStaffOffsets, metrics);
          sysItemsLocal.push(...built.shapes, ...built.dots);
        }
      }
    }

    // BRK-01: Post-system Grand Staff analysis brackets above/below entire system
    const sysBrackets: SystemBracketInput[] = [];
    for (let sIdx = 0; sIdx < staffCount; sIdx++) {
      for (const brk of ir.staves[sIdx]!.analysisBrackets ?? []) {
        const startLoc = eventSystemLookup.get(brk.startEventId);
        const endLoc = eventSystemLookup.get(brk.endEventId);
        if (!startLoc || !endLoc) continue;
        const sysA = startLoc.systemIdx;
        const sysB = endLoc.systemIdx;
        if (sysIdx < sysA || sysIdx > sysB) continue;
        const startBounds = solvedSystems[sysA]!.headBoundsByEventId.get(brk.startEventId);
        const endBounds = solvedSystems[sysB]!.headBoundsByEventId.get(brk.endEventId);
        if (!startBounds || !endBounds) continue;
        sysBrackets.push({
          bracket: brk,
          staffIdx: sIdx,
          startSystemIdx: sysA,
          endSystemIdx: sysB,
          startMinX: startBounds.minX,
          endMaxX: endBounds.maxX,
        });
      }
    }
    if (sysBrackets.length > 0) {
      const lastSysBar = sys.barlines[sys.barlines.length - 1];
      const sysClosingBarLeftInkX =
        lastSysBar && !lastSysBar.suppress
          ? barlineLeftInkX(lastSysBar.kind, lastSysBar.leftX, metrics)
          : sys.staffRightX;
      const topStaffTopInkY = localStaffOffsets[0]! + 2.0 + staffThickness / 2;
      const botStaffBotInkY = localStaffOffsets[staffCount - 1]! - 2.0 - staffThickness / 2;
      sysItemsLocal.push(
        ...layoutSystemAnalysisBrackets(
          sysBrackets,
          sysIdx,
          staffStartX,
          sys.preambleInkRightByStaff,
          sysClosingBarLeftInkX,
          topStaffTopInkY,
          botStaffBotInkY,
          sysItemsLocal,
          metrics
        )
      );
    }

    const sysEnvLocal = measureItemsExtent(sysItemsLocal, staffThickness, sys.finalWidth);

    // SYS-05: Compute system global Y offset
    let sysOffsetY = 0;
    if (sysIdx > 0) {
      const candidateByGap = prevSysAbsMinY - systemGap - sysEnvLocal.maxY;
      const candidateByStaffFloor = prevSysBottomStaffAbsY - SYSTEM_CONSTANTS.minInterStaffDistance;
      sysOffsetY = Math.min(candidateByGap, candidateByStaffFloor);
    }

    for (const it of sysItemsLocal) {
      allItems.push(sysOffsetY === 0 ? it : shiftItem(it, 'y', sysOffsetY));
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

    const sysWidthFromItems = sysEnvLocal.totalWidth;
    const effectiveWidthLimit = plans[sysIdx]?.targetWidth ?? maxWidth ?? targetWidth;
    if (effectiveWidthLimit !== undefined && sysWidthFromItems - sysEnvLocal.minX > effectiveWidthLimit + 1e-6) {
      anyOverflowed = true;
    }

    systemBounds.push({
      index: sysIdx,
      measureIndices,
      width: sysWidthFromItems,
      minX: sysEnvLocal.minX,
      minY: sysAbsMinY,
      maxY: sysAbsMaxY,
      staffCenterYs: absStaffYs,
    });

    globalMaxWidth = Math.max(globalMaxWidth, sysWidthFromItems);
    prevSysAbsMinY = sysAbsMinY;
    prevSysBottomStaffAbsY = absStaffYs[absStaffYs.length - 1]!;
  }

  const bounds = measureItemsExtent(allItems, staffThickness, globalMaxWidth);

  return {
    width: bounds.totalWidth,
    minX: bounds.minX,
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
