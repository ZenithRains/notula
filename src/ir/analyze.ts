import {
  add,
  cmp,
  eq,
  minR,
  mul,
  ONE,
  rational,
  tryAdd,
  tryMul,
  tryRational,
  trySub,
  ZERO,
  type Rational,
} from '../core/rational.js';
import type {
  Alteration,
  ArticulationAst,
  AstDocument,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  DynamicAst,
  DynamicKind,
  HairpinKind,
  MarkPlacement,
  PitchLetter,
  Span,
  TimeSignatureSymbol,
} from '../dsl/ast.js';
import type {
  ArticulationIR,
  ArticulationKind,
  BeamGroupIR,
  DynamicIR,
  GraceEventIR,
  HairpinIR,
  KeySignatureIR,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  PitchIR,
  ScoreIR,
  SlurLinkIR,
  StaffGroupKind,
  StaffIR,
  TempoMarkIR,
  TieLinkIR,
  TimeSignatureIR,
  TupletIR,
  VoiceIR,
  VoiceStemRole,
} from './types.js';

function pushDiag(list: Diagnostic[], severity: 'error' | 'warning', code: string, message: string, span: Span): void { list.push({ severity, code, message, span }); }

export const MAX_MEASURES = 256;
export const MAX_EVENTS_PER_STAFF = 4096;
export const MAX_NOTES_PER_CHORD = 16;
export const MAX_GRACE_PER_HOST = 16;
export const MAX_STAVES = 8;
export const MIN_RELATIVE_OCTAVE = -2;
export const MAX_RELATIVE_OCTAVE = 9;
const MAX_BEAT_BOUNDARIES = 128;

const LETTER_INDEX: Record<PitchLetter, number> = {
  c: 0,
  d: 1,
  e: 2,
  f: 3,
  g: 4,
  a: 5,
  b: 6,
};

const LETTER_SEMITONE: Record<PitchLetter, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

const MAJOR_BASE_FIFTHS: Record<PitchLetter, number> = {
  f: -1,
  c: 0,
  g: 1,
  d: 2,
  a: 3,
  e: 4,
  b: 5,
};

const SHARP_ORDER: readonly PitchLetter[] = ['f', 'c', 'g', 'd', 'a', 'e', 'b'];
const FLAT_ORDER: readonly PitchLetter[] = ['b', 'e', 'a', 'd', 'g', 'c', 'f'];

const BARLINE_RANK: Readonly<Record<BarlineKind, number>> = {
  '|': 1,
  '||': 2,
  '|:': 3,
  ':|': 4,
  '|.': 5,
  ':|:': 6,
};

const ARTICULATION_ORDER: Readonly<Record<ArticulationKind, number>> = {
  staccato: 0,
  tenuto: 1,
  accent: 2,
  marcato: 3,
  fermata: 4,
};

function normalizeArticulations(
  raw: readonly ArticulationAst[] | undefined,
  diagnostics: Diagnostic[]
): ArticulationIR[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const byKind = new Map<ArticulationKind, ArticulationIR>();
  for (const item of raw) {
    const existing = byKind.get(item.kind);
    if (!existing) {
      byKind.set(item.kind, { kind: item.kind, placement: item.placement });
      continue;
    }
    if (existing.placement !== 'auto' && item.placement !== 'auto' && existing.placement !== item.placement) {
      pushDiag(diagnostics, 'warning', 'IR_CONFLICTING_ARTICULATION', `Conflicting placement for articulation "${item.kind}"; keeping first occurrence (${existing.placement})`, item.span);
    } else if (existing.placement === 'auto' && item.placement !== 'auto') {
      byKind.set(item.kind, { kind: item.kind, placement: item.placement });
    }
  }
  const list = Array.from(byKind.values()).sort(
    (a, b) => ARTICULATION_ORDER[a.kind] - ARTICULATION_ORDER[b.kind]
  );
  return list.length > 0 ? list : undefined;
}

function normalizeDynamics(
  raw: readonly DynamicAst[] | undefined,
  diagnostics: Diagnostic[]
): DynamicIR | undefined {
  if (!raw || raw.length === 0) return undefined;
  let chosen: DynamicIR = { kind: raw[0]!.kind, placement: raw[0]!.placement };
  for (let i = 1; i < raw.length; i++) {
    const item = raw[i]!;
    if (item.kind !== chosen.kind) {
      pushDiag(diagnostics, 'warning', 'IR_CONFLICTING_DYNAMIC', `Multiple conflicting dynamics ("\\${chosen.kind}" vs "\\${item.kind}") on the same event; keeping "\\${chosen.kind}"`, item.span);
      continue;
    }
    if (chosen.placement !== 'auto' && item.placement !== 'auto' && chosen.placement !== item.placement) {
      pushDiag(diagnostics, 'warning', 'IR_CONFLICTING_DYNAMIC', `Conflicting placement for dynamic "\\${item.kind}"; keeping first occurrence (${chosen.placement})`, item.span);
    } else if (chosen.placement === 'auto' && item.placement !== 'auto') {
      chosen = { kind: chosen.kind, placement: item.placement };
    }
  }
  return chosen;
}

interface RawHairpinDraft {
  readonly eventId: string;
  readonly kind: HairpinKind;
  readonly placement: MarkPlacement;
  readonly span: Span;
  readonly sourceOrder: number;
}

const HAIRPIN_STEADY_VELOCITIES: Readonly<Record<DynamicKind, number>> = {
  ppp: 0.24,
  pp: 0.35,
  p: 0.46,
  mp: 0.59,
  mf: 0.72,
  f: 0.84,
  ff: 0.92,
  fff: 1.0,
  sfz: 0.98,
  fp: 0.88,
};
const HAIRPIN_STEADY_DYNAMICS = new Set<DynamicKind>(['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff']);
const HAIRPIN_FALLBACK_DELTA = 0.18;

function isRepeatBarline(barline: BarlineKind): boolean {
  return barline === '|:' || barline === ':|' || barline === ':|:';
}

function doesSpanCrossRepeat(
  measures: readonly MeasureIR[],
  startMeasure: number,
  endMeasure: number
): boolean {
  if (endMeasure <= startMeasure) return false;
  for (let m = startMeasure; m < endMeasure; m++) {
    if (isRepeatBarline(measures[m]!.barline) || measures[m + 1]!.openingBarline === '|:') {
      return true;
    }
  }
  return false;
}

function resolveStaffHairpins(
  measures: readonly MeasureIR[],
  rawMarks: readonly RawHairpinDraft[],
  diagnostics: Diagnostic[],
  hairpinCounter: { next: number }
): HairpinIR[] {
  if (rawMarks.length === 0) return [];

  interface IndexedEvent {
    readonly event: MeasureEventIR;
    readonly measureIndex: number;
    readonly voiceIndex: number;
  }

  const evLookup = new Map<string, IndexedEvent>();
  const marksByEvent = new Map<string, RawHairpinDraft[]>();
  for (const mark of rawMarks) {
    const arr = marksByEvent.get(mark.eventId) ?? [];
    arr.push(mark);
    marksByEvent.set(mark.eventId, arr);
  }

  interface OnsetSlot {
    readonly measureIndex: number;
    readonly beatStart: Rational;
    readonly events: IndexedEvent[];
  }
  const slots: OnsetSlot[] = [];

  for (let mIdx = 0; mIdx < measures.length; mIdx++) {
    const m = measures[mIdx]!;
    const slotMap = new Map<string, OnsetSlot>();
    for (let vIdx = 0; vIdx < m.voices.length; vIdx++) {
      for (const ev of m.voices[vIdx]!.events) {
        const indexed: IndexedEvent = { event: ev, measureIndex: mIdx, voiceIndex: vIdx };
        evLookup.set(ev.id, indexed);
        const bKey = `${ev.beatStart.num}/${ev.beatStart.den}`;
        let slot = slotMap.get(bKey);
        if (!slot) {
          slot = { measureIndex: mIdx, beatStart: ev.beatStart, events: [] };
          slotMap.set(bKey, slot);
        }
        slot.events.push(indexed);
      }
    }
    const measureSlots = Array.from(slotMap.values()).sort((a, b) => cmp(a.beatStart, b.beatStart));
    for (const sl of measureSlots) {
      sl.events.sort((a, b) => a.voiceIndex - b.voiceIndex);
      slots.push(sl);
    }
  }

  interface ActiveHairpin {
    readonly kind: 'cresc' | 'dim';
    readonly placement: MarkPlacement;
    readonly startMeasure: number;
    readonly startEventId: string;
    readonly startBeat: Rational;
    readonly startDynamic?: DynamicKind;
    readonly startVel: number;
    readonly highlightTag?: string;
    readonly span: Span;
  }

  const out: HairpinIR[] = [];
  let steadyVel = HAIRPIN_STEADY_VELOCITIES.mf;
  let active: ActiveHairpin | null = null;
  let repeatEntryVel = steadyVel;
  let lastMeasure = -1;

  for (const slot of slots) {
    if (slot.measureIndex !== lastMeasure) {
      for (let m = lastMeasure + 1; m <= slot.measureIndex; m++) {
        if (m === 0 || measures[m]?.openingBarline === '|:') {
          repeatEntryVel = steadyVel;
        }
        if (measures[m]?.barline === ':|' || measures[m]?.barline === ':|:') {
          // Track entry baseline across repeat markers cleanly without altering current pass flow
          void repeatEntryVel;
        }
      }
      lastMeasure = slot.measureIndex;
    }

    let dynIndexed: IndexedEvent | null = null;
    for (const item of slot.events) {
      if (item.event.dynamic) {
        dynIndexed = item;
        break;
      }
    }
    const beatDyn = dynIndexed?.event.dynamic;

    const slotStops: Array<{ mark: RawHairpinDraft; item: IndexedEvent }> = [];
    const slotStarts: Array<{ mark: RawHairpinDraft; item: IndexedEvent }> = [];
    for (const item of slot.events) {
      const evMarks = marksByEvent.get(item.event.id);
      if (!evMarks) continue;
      for (const mark of evMarks) {
        if (mark.kind === 'stop') {
          slotStops.push({ mark, item });
        } else {
          slotStarts.push({ mark, item });
        }
      }
    }
    slotStops.sort((a, b) => a.item.voiceIndex - b.item.voiceIndex || a.mark.sourceOrder - b.mark.sourceOrder);
    slotStarts.sort((a, b) => a.item.voiceIndex - b.item.voiceIndex || a.mark.sourceOrder - b.mark.sourceOrder);

    let consumedStop = false;

    // Step A: Close an active hairpin if open
    if (active) {
      const crossesRepeat = doesSpanCrossRepeat(measures, active.startMeasure, slot.measureIndex);
      if (crossesRepeat) {
        pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_CROSSES_REPEAT', 'Hairpin crossing a repeat barline boundary is unsupported and was ignored', slotStops[0]?.mark.span ?? active.span);
        active = null;
        if (slotStops.length > 0) consumedStop = true;
      } else if (beatDyn?.kind === 'fp') {
        if (slotStops.length > 0) {
          consumedStop = true;
          const endEv = slotStops[0]!.item.event;
          const fallbackEndVel = Math.max(
            0.24,
            Math.min(1.0, active.startVel + (active.kind === 'cresc' ? HAIRPIN_FALLBACK_DELTA : -HAIRPIN_FALLBACK_DELTA))
          );
          const resolvedSide: 'above' | 'below' =
            active.placement !== 'auto' ? active.placement : 'below';
          out.push({
            id: `hp-${hairpinCounter.next++}`,
            kind: active.kind,
            placement: resolvedSide,
            startMeasure: active.startMeasure,
            startEventId: active.startEventId,
            startBeat: active.startBeat,
            endMeasure: slot.measureIndex,
            endEventId: endEv.id,
            endBeat: slot.beatStart,
            startDynamic: active.startDynamic,
            endReason: 'stop',
            highlightTag: active.highlightTag,
          });
          steadyVel = fallbackEndVel;
          active = null;
        } else {
          pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_FP_CONFLICT', '\\fp cannot appear inside an active hairpin without explicit "\\!" stop first; hairpin ignored', dynIndexed!.event.span);
          active = null;
        }
      } else if (slotStops.length > 0 || (beatDyn && HAIRPIN_STEADY_DYNAMICS.has(beatDyn.kind))) {
        const hasStop = slotStops.length > 0;
        if (hasStop) consumedStop = true;
        const isSteadyEnd = Boolean(beatDyn && HAIRPIN_STEADY_DYNAMICS.has(beatDyn.kind));
        const endEv = hasStop ? slotStops[0]!.item.event : dynIndexed!.event;
        const endPlacement: MarkPlacement = isSteadyEnd ? beatDyn!.placement : 'auto';

        if (
          active.placement !== 'auto' &&
          endPlacement !== 'auto' &&
          active.placement !== endPlacement
        ) {
          pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_SIDE_CONFLICT', `Hairpin start (${active.placement}) conflicts with closing dynamic placement (${endPlacement}); hairpin ignored`, hasStop ? slotStops[0]!.mark.span : dynIndexed!.event.span);
          active = null;
        } else if (isSteadyEnd) {
          const targetVel = HAIRPIN_STEADY_VELOCITIES[beatDyn!.kind];
          const contradicts =
            active.kind === 'cresc'
              ? targetVel < active.startVel - 1e-9
              : targetVel > active.startVel + 1e-9;
          if (contradicts) {
            pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_CONTRADICTORY_DYNAMIC', `Hairpin "\\${active.kind === 'cresc' ? '<' : '>'}" contradicts target dynamic "\\${beatDyn!.kind}"`, dynIndexed!.event.span);
            active = null;
          } else {
            const resolvedSide: 'above' | 'below' =
              active.placement !== 'auto'
                ? active.placement
                : endPlacement !== 'auto'
                  ? endPlacement
                  : 'below';
            out.push({
              id: `hp-${hairpinCounter.next++}`,
              kind: active.kind,
              placement: resolvedSide,
              startMeasure: active.startMeasure,
              startEventId: active.startEventId,
              startBeat: active.startBeat,
              endMeasure: slot.measureIndex,
              endEventId: endEv.id,
              endBeat: slot.beatStart,
              startDynamic: active.startDynamic,
              endDynamic: beatDyn!.kind,
              endReason: 'dynamic',
              highlightTag: active.highlightTag,
            });
            steadyVel = targetVel;
            active = null;
          }
        } else {
          const fallbackEndVel = Math.max(
            0.24,
            Math.min(1.0, active.startVel + (active.kind === 'cresc' ? HAIRPIN_FALLBACK_DELTA : -HAIRPIN_FALLBACK_DELTA))
          );
          const resolvedSide: 'above' | 'below' =
            active.placement !== 'auto' ? active.placement : 'below';
          out.push({
            id: `hp-${hairpinCounter.next++}`,
            kind: active.kind,
            placement: resolvedSide,
            startMeasure: active.startMeasure,
            startEventId: active.startEventId,
            startBeat: active.startBeat,
            endMeasure: slot.measureIndex,
            endEventId: endEv.id,
            endBeat: slot.beatStart,
            startDynamic: active.startDynamic,
            endReason: 'stop',
            highlightTag: active.highlightTag,
          });
          steadyVel = fallbackEndVel;
          active = null;
        }
      }
    } else if (slotStops.length > 0 && slotStarts.length === 0) {
      pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_UNMATCHED_STOP', 'Hairpin stop "\\!" without an active hairpin was ignored', slotStops[0]!.mark.span);
      consumedStop = true;
    }

    // Step B: Update steady dynamic state from beat's own dynamic
    if (beatDyn) {
      if (HAIRPIN_STEADY_DYNAMICS.has(beatDyn.kind)) {
        steadyVel = HAIRPIN_STEADY_VELOCITIES[beatDyn.kind];
      } else if (beatDyn.kind === 'fp') {
        steadyVel = HAIRPIN_STEADY_VELOCITIES.p;
      }
    }

    // Step C: Start new hairpin on this onset if present
    if (slotStarts.length > 0) {
      const winner = slotStarts[0]!;
      for (let i = 1; i < slotStarts.length; i++) {
        const other = slotStarts[i]!;
        if (
          other.mark.kind === winner.mark.kind &&
          other.item.voiceIndex !== winner.item.voiceIndex
        ) {
          if (
            winner.mark.placement !== 'auto' &&
            other.mark.placement !== 'auto' &&
            winner.mark.placement !== other.mark.placement
          ) {
            pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_SIDE_CONFLICT', `Simultaneous conflicting hairpin placements across voices; keeping voice 1 (${winner.mark.placement})`, other.mark.span);
          }
        } else {
          pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_OVERLAP', 'Overlapping hairpin start on the same onset ignored', other.mark.span);
        }
      }
      const inheritedCrossVoiceSide: MarkPlacement =
        winner.mark.placement !== 'auto'
          ? winner.mark.placement
          : slotStarts.find(
              (s, idx) =>
                idx > 0 &&
                s.mark.kind === winner.mark.kind &&
                s.item.voiceIndex !== winner.item.voiceIndex &&
                s.mark.placement !== 'auto'
            )?.mark.placement ?? 'auto';

      if (active !== null) {
        pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_OVERLAP', 'Cannot start a new hairpin while an earlier hairpin is still open', winner.mark.span);
      } else if (beatDyn?.kind === 'fp') {
        pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_FP_CONFLICT', 'Hairpin cannot start on an \\fp onset; hairpin ignored', winner.mark.span);
      } else if (slotStops.length > 0 && !consumedStop) {
        pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_ZERO_DURATION', 'Zero-duration hairpin ending on its start onset was ignored', winner.mark.span);
      } else {
        const startDyn =
          beatDyn && HAIRPIN_STEADY_DYNAMICS.has(beatDyn.kind) ? beatDyn.kind : undefined;
        const dynSide: MarkPlacement = startDyn ? beatDyn!.placement : 'auto';
        if (
          inheritedCrossVoiceSide !== 'auto' &&
          dynSide !== 'auto' &&
          inheritedCrossVoiceSide !== dynSide
        ) {
          pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_SIDE_CONFLICT', `Hairpin start (${inheritedCrossVoiceSide}) conflicts with dynamic placement (${dynSide}); hairpin ignored`, winner.mark.span);
        } else {
          const effSide: MarkPlacement =
            inheritedCrossVoiceSide !== 'auto' ? inheritedCrossVoiceSide : dynSide;
          active = {
            kind: winner.mark.kind as 'cresc' | 'dim',
            placement: effSide,
            startMeasure: slot.measureIndex,
            startEventId: winner.item.event.id,
            startBeat: slot.beatStart,
            startDynamic: startDyn,
            startVel: steadyVel,
            highlightTag: winner.item.event.kind === 'notes' ? winner.item.event.highlight : undefined,
            span: winner.mark.span,
          };
        }
      }
    }
  }

  if (active !== null) {
    pushDiag(diagnostics, 'warning', 'IR_HAIRPIN_UNCLOSED', 'Unclosed hairpin was ignored', active.span);
  }

  return out;
}

function pickStrongerBarline(
  a: { barline: BarlineKind; explicit: boolean },
  b: { barline: BarlineKind; explicit: boolean }
): { barline: BarlineKind; explicit: boolean } {
  if (a.explicit !== b.explicit) return a.explicit ? a : b;
  return BARLINE_RANK[a.barline] >= BARLINE_RANK[b.barline] ? a : b;
}

export function computeKeyMap(fifths: number): Record<PitchLetter, -1 | 0 | 1> {
  const map: Record<PitchLetter, -1 | 0 | 1> = {
    c: 0,
    d: 0,
    e: 0,
    f: 0,
    g: 0,
    a: 0,
    b: 0,
  };
  if (fifths > 0) {
    for (let i = 0; i < Math.min(7, fifths); i++) {
      map[SHARP_ORDER[i]!] = 1;
    }
  } else if (fifths < 0) {
    for (let i = 0; i < Math.min(7, -fifths); i++) {
      map[FLAT_ORDER[i]!] = -1;
    }
  }
  return map;
}

export function beamCountForBaseDen(baseDen: BaseDurationDen): 0 | 1 | 2 | 3 {
  if (baseDen === 8) return 1;
  if (baseDen === 16) return 2;
  if (baseDen === 32) return 3;
  return 0;
}

function durationToRational(baseDen: BaseDurationDen, dots: 0 | 1 | 2): Rational {
  const base = rational(1, baseDen);
  if (dots === 0) return base;
  if (dots === 1) return mul(base, rational(3, 2));
  return mul(base, rational(7, 4));
}

function makeTimeSig(
  numerator: number,
  denominator: number,
  symbol: TimeSignatureSymbol = 'numeric'
): TimeSignatureIR {
  const cap = tryRational(numerator, denominator);
  if (!cap) {
    return {
      numerator: 4,
      denominator: 4,
      measureCapacity: rational(4, 4),
      symbol,
    };
  }
  return {
    numerator,
    denominator,
    measureCapacity: cap,
    symbol,
  };
}

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

function getBeatBoundaries(time: TimeSignatureIR): Rational[] {
  const cap = time.measureCapacity;
  const { numerator, denominator } = time;

  if (denominator === 8 && numerator % 3 === 0 && numerator >= 3) {
    const beat = rational(3, 8);
    const bounds: Rational[] = [];
    let cur: Rational | null = beat;
    while (cur && cmp(cur, cap) < 0 && bounds.length < MAX_BEAT_BOUNDARIES) {
      bounds.push(cur);
      cur = tryAdd(cur, beat);
    }
    return bounds;
  }

  if (numerator === 4 && denominator === 4) {
    return [rational(1, 4), rational(1, 2), rational(3, 4)];
  }

  const beatDen = isPowerOfTwo(denominator) ? denominator : cap.den;
  const beat = tryRational(1, beatDen);
  if (!beat) return [];
  const bounds: Rational[] = [];
  let cur: Rational | null = beat;
  while (cur && cmp(cur, cap) < 0 && bounds.length < MAX_BEAT_BOUNDARIES) {
    bounds.push(cur);
    cur = tryAdd(cur, beat);
  }
  return bounds;
}

function computeMeasureBeams(
  events: readonly MeasureEventIR[],
  manualRanges: ReadonlyArray<{ startIdx: number; endIdx: number }>,
  time: TimeSignatureIR,
  cadenzaEventIds: ReadonlySet<string>,
  partialCapacity?: Rational
): BeamGroupIR[] {
  const manualSet = new Set<number>();
  const groups: BeamGroupIR[] = [];

  for (const r of manualRanges) {
    if (r.endIdx - r.startIdx >= 1) {
      const ids: string[] = [];
      let valid = true;
      for (let i = r.startIdx; i <= r.endIdx; i++) {
        const ev = events[i];
        if (!ev || ev.kind !== 'notes' || ev.beamCount === 0 || manualSet.has(i)) {
          valid = false;
          break;
        }
        ids.push(ev.id);
      }
      if (valid && ids.length >= 2) {
        for (let i = r.startIdx; i <= r.endIdx; i++) manualSet.add(i);
        groups.push({ eventIds: ids, manual: true });
      }
    }
  }

  const isFourFour = time.numerator === 4 && time.denominator === 4;
  const halfBar = rational(1, 2);
  const boundaries = getBeatBoundaries(time);
  const beatOffset =
    partialCapacity && cmp(partialCapacity, ZERO) > 0 && cmp(partialCapacity, time.measureCapacity) < 0
      ? (trySub(time.measureCapacity, partialCapacity) ?? ZERO)
      : ZERO;

  const beatIndexAt = (pos: Rational): number => {
    let idx = 0;
    for (const b of boundaries) {
      if (cmp(pos, b) >= 0) idx += 1;
    }
    return idx;
  };

  const tupletKey = (ev: MeasureEventIR): string => (ev.tupletIds ?? []).join(',');

  const emitContiguousRuns = (indices: readonly number[], cadenzaLimit = false): void => {
    let run: string[] = [];
    let prevIdx = -2;
    let prevKey = '';
    for (const idx of indices) {
      const ev = events[idx]!;
      const tKey = tupletKey(ev);
      const maxLen = cadenzaLimit && tKey === '' ? 4 : Infinity;
      if (idx === prevIdx + 1 && tKey === prevKey && run.length < maxLen) {
        run.push(ev.id);
      } else {
        if (run.length >= 2) groups.push({ eventIds: run, manual: false });
        run = [ev.id];
      }
      prevIdx = idx;
      prevKey = tKey;
    }
    if (run.length >= 2) groups.push({ eventIds: run, manual: false });
  };

  const cadenzaIndices: number[] = [];
  const beatBuckets = new Map<number, number[]>();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (manualSet.has(i) || ev.kind !== 'notes' || ev.beamCount === 0) continue;
    if (cadenzaEventIds.has(ev.id)) {
      cadenzaIndices.push(i);
      continue;
    }
    const shiftedPos = tryAdd(ev.beatStart, beatOffset) ?? ev.beatStart;
    const bIdx = beatIndexAt(shiftedPos);
    const arr = beatBuckets.get(bIdx) ?? [];
    arr.push(i);
    beatBuckets.set(bIdx, arr);
  }

  if (cadenzaIndices.length > 0) {
    emitContiguousRuns(cadenzaIndices, true);
  }

  const mergedBeats = new Set<number>();
  if (isFourFour) {
    for (const [bA, bB] of [
      [0, 1],
      [2, 3],
    ] as const) {
      const a = beatBuckets.get(bA) ?? [];
      const b = beatBuckets.get(bB) ?? [];
      if (a.length === 2 && b.length === 2 && a[1]! + 1 === b[0]!) {
        const combined = [...a, ...b];
        const allPureEighths = combined.every((idx) => {
          const ev = events[idx]!;
          return ev.kind === 'notes' && ev.baseDen === 8 && ev.dots === 0 && tupletKey(ev) === '';
        });
        const firstEv = events[combined[0]!]!;
        const lastEv = events[combined[3]!]!;
        const firstStart = tryAdd(firstEv.beatStart, beatOffset) ?? firstEv.beatStart;
        const rawEndPos = tryAdd(lastEv.beatStart, lastEv.duration);
        const endPos = rawEndPos ? tryAdd(rawEndPos, beatOffset) : null;
        if (!endPos) continue;
        const crossesHalf = cmp(firstStart, halfBar) < 0 && cmp(endPos, halfBar) > 0;
        if (allPureEighths && !crossesHalf) {
          emitContiguousRuns(combined);
          mergedBeats.add(bA);
          mergedBeats.add(bB);
        }
      }
    }
  }

  for (const [bIdx, idxs] of Array.from(beatBuckets.entries()).sort((x, y) => x[0] - y[0])) {
    if (mergedBeats.has(bIdx)) continue;
    emitContiguousRuns(idxs);
  }

  const orderMap = new Map<string, number>();
  events.forEach((ev, idx) => orderMap.set(ev.id, idx));
  groups.sort((a, b) => (orderMap.get(a.eventIds[0]!) ?? 0) - (orderMap.get(b.eventIds[0]!) ?? 0));
  return groups;
}

function resolveNearestOctave(letterIdx: number, explicitDelta: number, prevDiatonic: number): number {
  const prevMod = ((prevDiatonic % 7) + 7) % 7;
  const diff = (((letterIdx - prevMod + 3) % 7) + 7) % 7 - 3;
  const targetDiatonicBase = prevDiatonic + diff;
  const octBase = Math.round((targetDiatonicBase - letterIdx) / 7);
  return octBase + explicitDelta;
}

interface IdCounters {
  event: number;
  grace: number;
  graceBlock: number;
  graceBeamGroup: number;
  tuplet: number;
  tempo: number;
}

interface StaffBudget {
  events: number;
  eventsStopped: boolean;
  eventWarned: boolean;
  measureWarned: boolean;
}

interface StreamContextConfig {
  readonly staffId: string;
  readonly staffIndex?: number;
  readonly inPolyphony?: boolean;
  readonly voiceId: string;
  readonly voiceIndex: number;
  readonly initialStemRole: VoiceStemRole;
  readonly startMeasureIndex: number;
  readonly startClef: ClefName;
  readonly startKey: KeySignatureIR;
  readonly startLastCommittedClef?: ClefName;
  readonly startLastCommittedKey?: KeySignatureIR;
  readonly startPendingClef?: ClefName | null;
  readonly startPendingKey?: KeySignatureIR | null;
  readonly overrideSignatures?: readonly { readonly clef: ClefName; readonly key: KeySignatureIR }[];
  readonly overrideTailSignature?: { readonly clef: ClefName; readonly key: KeySignatureIR };
  readonly startTime: TimeSignatureIR;
  readonly startDurationDen: BaseDurationDen;
  readonly startDots: 0 | 1 | 2;
  readonly startShowClef: boolean;
  readonly startShowKey: boolean;
  readonly startShowTime: boolean;
  readonly startExplicitTimeSeen: boolean;
  readonly startCadenzaActive: boolean;
  readonly startPartialCapacity?: Rational | null;
  readonly startPendingPartial?: { readonly capacity: Rational; readonly span: Span } | null;
  readonly startBarPos?: Rational;
  readonly allowPartialDeclaration?: boolean;
  readonly startRelativeStack: readonly number[];
  readonly startHighlightStack: readonly string[];
  readonly counters: IdCounters;
  readonly staffBudget: StaffBudget;
  readonly allowEmptyMeasureFallback: boolean;
}

interface VoiceStreamResult {
  readonly measures: MeasureIR[];
  readonly ties: TieLinkIR[];
  readonly slurs: SlurLinkIR[];
  readonly tuplets: TupletIR[];
  readonly rawHairpins: RawHairpinDraft[];
  readonly tempos: TempoMarkIR[];
  readonly diagnostics: Diagnostic[];
  readonly minEventDuration: Rational | null;
  readonly endClef: ClefName;
  readonly endKey: KeySignatureIR;
  readonly endLastCommittedClef: ClefName;
  readonly endLastCommittedKey: KeySignatureIR;
  readonly endPendingClef: ClefName | null;
  readonly endPendingKey: KeySignatureIR | null;
  readonly endShowClef: boolean;
  readonly endShowKey: boolean;
  readonly endOpeningBarline?: '|:';
  readonly endTime: TimeSignatureIR;
  readonly endDurationDen: BaseDurationDen;
  readonly endDots: 0 | 1 | 2;
  readonly endExplicitTimeSeen: boolean;
  readonly endCadenzaActive: boolean;
  readonly cadenzaEventIds: ReadonlySet<string>;
}

function analyzeVoiceStream(
  stmts: readonly AstStatement[],
  cfg: StreamContextConfig
): VoiceStreamResult {
  const diagnostics: Diagnostic[] = [];
  const diag = (severity: 'error' | 'warning', code: string, message: string, span: Span): void => pushDiag(diagnostics, severity, code, message, span);
  const measures: MeasureIR[] = [];
  const ties: TieLinkIR[] = [];
  const slurs: SlurLinkIR[] = [];
  const tuplets: TupletIR[] = [];
  const rawHairpins: RawHairpinDraft[] = [];
  const tempos: TempoMarkIR[] = [];
  const seenTempoKeys = new Set<string>();
  let hairpinSourceCounter = 0;

  let lastCommittedClef: ClefName = cfg.startLastCommittedClef ?? cfg.startClef;
  let lastCommittedKey: KeySignatureIR = cfg.startLastCommittedKey ?? cfg.startKey;
  let pendingNextClef: ClefName | null = cfg.startPendingClef ?? null;
  let pendingNextKey: KeySignatureIR | null = cfg.startPendingKey ?? null;

  let currentClef: ClefName = cfg.startClef;
  let currentKey: KeySignatureIR = cfg.startKey;
  let currentTime: TimeSignatureIR = cfg.startTime;

  let currentDurationDen: BaseDurationDen = cfg.startDurationDen;
  let currentDots: 0 | 1 | 2 = cfg.startDots;
  let currentStemRole: VoiceStemRole = cfg.initialStemRole;

  let measureClef: ClefName = currentClef;
  let measureKey: KeySignatureIR = currentKey;
  let measureKeyMap = computeKeyMap(measureKey.fifths);
  let measureTime: TimeSignatureIR = currentTime;
  let showClef = cfg.startShowClef;
  let showKey = cfg.startShowKey;
  let showTime = cfg.startShowTime;
  let explicitTimeSeen = cfg.startExplicitTimeSeen;
  let openingBarline: '|:' | undefined;

  let events: MeasureEventIR[] = [];
  let manualBeamRanges: Array<{ startIdx: number; endIdx: number }> = [];
  let openBeamStartIdx: number | null = null;
  let openBeamSpan: Span | null = null;
  let barPos: Rational = cfg.startBarPos ?? ZERO;
  let pendingAutoClose = false;
  let pendingBreakAfter = false;
  let barState = new Map<number, number>();
  let minEventDuration: Rational | null = null;

  let cadenzaActive = cfg.startCadenzaActive;
  const cadenzaEventIds = new Set<string>();
  const relativeStack: number[] = [...cfg.startRelativeStack];
  const highlightStack: string[] = [...cfg.startHighlightStack];

  interface PendingGraceDraft {
    readonly acciaccatura: boolean;
    readonly graceBlockId: number;
    graceBeamGroup?: number;
    readonly rawPitches: readonly AstPitch[];
    readonly baseDen: BaseDurationDen;
    readonly dots: 0 | 1 | 2;
    readonly highlight?: string;
    readonly span: Span;
  }
  let pendingGrace: PendingGraceDraft[] = [];
  let graceOverflowWarned = false;

  interface PendingTie {
    readonly fromEventId: string;
    readonly fromMeasureIndex: number;
    readonly pitches: readonly PitchIR[];
    readonly span: Span;
  }
  let pendingTie: PendingTie | null = null;
  let activeSlurStartId: string | null = null;
  let activeSlurStartSpan: Span | null = null;
  let ignoredNestedSlurDepth = 0;
  let lastNoteEventId: string | null = null;

  const currentMeasureGlobalIndex = (): number => cfg.startMeasureIndex + measures.length;
  let measureStopped = false;
  let pendingPartial: { readonly capacity: Rational; readonly span: Span } | null =
    cfg.startPendingPartial ?? null;
  let activePartialCap: Rational | null = cfg.startPartialCapacity ?? null;
  let activePartialSpan: Span | null = null;

  const effectiveCapacity = (): Rational => activePartialCap ?? measureTime.measureCapacity;

  const resolvePendingPartial = (): void => {
    if (!pendingPartial) return;
    const { capacity, span } = pendingPartial;
    pendingPartial = null;
    if (cmp(capacity, ZERO) <= 0 || cmp(capacity, measureTime.measureCapacity) >= 0) {
      diag('error', 'IR_INVALID_PARTIAL', `Pickup duration (${capacity.num}/${capacity.den}) must be strictly less than time signature capacity (${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den})`, span);
      activePartialCap = null;
      activePartialSpan = null;
    } else {
      activePartialCap = capacity;
      activePartialSpan = span;
    }
  };

  const getOverrideSignature = (
    localMeasureIdx: number
  ): { readonly clef: ClefName; readonly key: KeySignatureIR } | undefined => {
    if (!cfg.overrideSignatures) return undefined;
    if (localMeasureIdx < cfg.overrideSignatures.length) {
      return cfg.overrideSignatures[localMeasureIdx];
    }
    return cfg.overrideTailSignature;
  };

  const applyOverrideForCurrentMeasure = (): void => {
    const ov = getOverrideSignature(measures.length);
    if (!ov) return;
    measureClef = ov.clef;
    measureKey = ov.key;
    measureKeyMap = computeKeyMap(ov.key.fifths);
    currentClef = ov.clef;
    currentKey = ov.key;
  };
  applyOverrideForCurrentMeasure();

  const isCurrentBarEmpty = (): boolean =>
    events.length === 0 && !(measures.length === 0 && cmp(cfg.startBarPos ?? ZERO, ZERO) > 0);

  const resetForNextMeasure = (): void => {
    events = [];
    manualBeamRanges = [];
    openBeamStartIdx = null;
    openBeamSpan = null;
    barPos = ZERO;
    pendingAutoClose = false;
    pendingBreakAfter = false;
    barState = new Map<number, number>();
    measureClef = pendingNextClef ?? lastCommittedClef;
    measureKey = pendingNextKey ?? lastCommittedKey;
    measureKeyMap = computeKeyMap(measureKey.fifths);
    currentClef = measureClef;
    currentKey = measureKey;
    pendingNextClef = null;
    pendingNextKey = null;
    measureTime = currentTime;
    showClef = measureClef !== lastCommittedClef;
    showKey = measureKey.fifths !== lastCommittedKey.fifths;
    showTime = false;
    openingBarline = undefined;
    pendingPartial = null;
    activePartialCap = null;
    activePartialSpan = null;
    applyOverrideForCurrentMeasure();
  };

  const commitMeasure = (
    barline: BarlineKind,
    capacityReached: boolean,
    explicitBarline = false,
    triggerSpan?: Span
  ): void => {
    if (currentMeasureGlobalIndex() >= MAX_MEASURES) {
      if (!cfg.staffBudget.measureWarned) {
        cfg.staffBudget.measureWarned = true;
        diag('error', 'IR_BUDGET_EXCEEDED', `Measure count exceeds maximum (${MAX_MEASURES}); remaining measures skipped`,
          triggerSpan ?? events[0]?.span ?? {
            start: { line: 1, column: 1, offset: 0 },
            end: { line: 1, column: 1, offset: 0 },
          }
        );
      }
      measureStopped = true;
      lastCommittedClef = measureClef;
      lastCommittedKey = measureKey;
      resetForNextMeasure();
      return;
    }

    if (openBeamStartIdx !== null && openBeamSpan !== null) {
      diag('warning', 'IR_UNCLOSED_BEAM', 'Unclosed manual beam "[" auto-closed at measure boundary', openBeamSpan);
      if (events.length - 1 > openBeamStartIdx) {
        manualBeamRanges.push({ startIdx: openBeamStartIdx, endIdx: events.length - 1 });
      }
      openBeamStartIdx = null;
      openBeamSpan = null;
    }

    const partialCap = activePartialCap ?? undefined;
    const beamGroups = computeMeasureBeams(
      events,
      manualBeamRanges,
      measureTime,
      cadenzaEventIds,
      partialCap
    );
    const voice: VoiceIR = {
      voiceId: cfg.voiceId,
      voiceIndex: cfg.voiceIndex,
      stemRole: currentStemRole,
      events,
      beamGroups,
    };

    const mGlobalIdx = currentMeasureGlobalIndex();
    const isKeyTransition =
      mGlobalIdx > 0 && showKey && lastCommittedKey.fifths !== measureKey.fifths;

    measures.push({
      index: mGlobalIdx,
      clef: measureClef,
      key: measureKey,
      ...(isKeyTransition ? { previousKey: lastCommittedKey } : {}),
      time: measureTime,
      showClef,
      showKey,
      showTime,
      openingBarline,
      voices: [voice],
      events,
      beamGroups,
      barline,
      explicitBarline,
      capacityReached,
      ...(partialCap ? { isPartial: true, capacityOverride: partialCap } : {}),
      breakAfter: pendingBreakAfter || undefined,
    });
    lastCommittedClef = measureClef;
    lastCommittedKey = measureKey;
    resetForNextMeasure();
  };

  const flushPendingIfAny = (): void => {
    if (pendingAutoClose) {
      commitMeasure('|', true);
    }
  };

  const discardOrphanGrace = (): void => {
    if (pendingGrace.length > 0) {
      diag('warning', 'IR_ORPHAN_GRACE', 'Grace note group without following host note/chord was skipped', pendingGrace[0]!.span);
      pendingGrace = [];
      graceOverflowWarned = false;
    }
  };

  let extremePitchWarned = false;
  const resolveAstPitch = (p: AstPitch, updateRel: boolean): AstPitch => {
    if (relativeStack.length === 0) {
      if (p.octave < MIN_RELATIVE_OCTAVE || p.octave > MAX_RELATIVE_OCTAVE) {
        const clampedOct = Math.max(MIN_RELATIVE_OCTAVE, Math.min(MAX_RELATIVE_OCTAVE, p.octave));
        if (!extremePitchWarned) {
          extremePitchWarned = true;
          diag('warning', 'IR_EXTREME_PITCH_CLAMPED', `Pitch octave (${p.octave}) clamped to [${MIN_RELATIVE_OCTAVE}, ${MAX_RELATIVE_OCTAVE}]`, p.span);
        }
        return { ...p, octave: clampedOct };
      }
      return p;
    }
    const prevDiatonic = relativeStack[relativeStack.length - 1]!;
    const explicitDelta = p.octave - 3;
    const rawOct = resolveNearestOctave(LETTER_INDEX[p.letter], explicitDelta, prevDiatonic);
    const oct = Math.max(MIN_RELATIVE_OCTAVE, Math.min(MAX_RELATIVE_OCTAVE, rawOct));
    if (oct !== rawOct && !extremePitchWarned) {
      extremePitchWarned = true;
      diag('warning', 'IR_EXTREME_PITCH_CLAMPED', `Relative pitch octave (${rawOct}) clamped to [${MIN_RELATIVE_OCTAVE}, ${MAX_RELATIVE_OCTAVE}]`, p.span);
    }
    const resolvedDiatonic = oct * 7 + LETTER_INDEX[p.letter];
    if (updateRel) {
      relativeStack[relativeStack.length - 1] = resolvedDiatonic;
    }
    return { ...p, octave: oct };
  };

  const dedupChordPitches = (rawPitches: readonly AstPitch[]): AstPitch[] => {
    let boundedRaw = rawPitches;
    if (rawPitches.length > MAX_NOTES_PER_CHORD) {
      diag('error', 'IR_BUDGET_EXCEEDED', `Chord note count (${rawPitches.length}) exceeds maximum (${MAX_NOTES_PER_CHORD}); extra notes skipped`, rawPitches[MAX_NOTES_PER_CHORD]!.span);
      boundedRaw = rawPitches.slice(0, MAX_NOTES_PER_CHORD);
    }

    let resolvedList: AstPitch[];
    if (relativeStack.length > 0 && boundedRaw.length > 0) {
      const firstResolved = resolveAstPitch(boundedRaw[0]!, true);
      resolvedList = [firstResolved];
      for (let i = 1; i < boundedRaw.length; i++) {
        resolvedList.push(resolveAstPitch(boundedRaw[i]!, true));
      }
      relativeStack[relativeStack.length - 1] =
        firstResolved.octave * 7 + LETTER_INDEX[firstResolved.letter];
    } else {
      resolvedList = [...boundedRaw];
    }

    const deduped: AstPitch[] = [];
    const seenDiatonic = new Map<number, Alteration>();
    for (const p of resolvedList) {
      const dp = p.octave * 7 + LETTER_INDEX[p.letter];
      const existingAlter = seenDiatonic.get(dp);
      if (existingAlter !== undefined) {
        if (existingAlter === p.alter) {
          diag('warning', 'IR_DUPLICATE_CHORD_NOTE', 'Duplicate pitch in chord collapsed to single notehead', p.span);
        } else {
          diag('error', 'IR_CONFLICTING_CHORD_ALTER', 'Conflicting alterations on same diatonic pitch inside single-voice chord', p.span);
        }
        continue;
      }
      seenDiatonic.set(dp, p.alter);
      deduped.push(p);
    }
    return deduped;
  };

  const buildPitchIR = (p: AstPitch, isCrossBarTied: boolean, fallbackHighlight?: string): PitchIR => {
    const diatonicPitch = p.octave * 7 + LETTER_INDEX[p.letter];
    const midi = (p.octave + 1) * 12 + LETTER_SEMITONE[p.letter] + p.alter;
    const expectedAlter = barState.has(diatonicPitch)
      ? barState.get(diatonicPitch)!
      : measureKeyMap[p.letter];

    let displayedAccidental: Alteration | null = null;
    let cautionary: boolean | undefined;

    if (p.forcedAccidental === '!' || p.forcedAccidental === '?') {
      displayedAccidental = p.alter;
      cautionary = p.forcedAccidental === '?' ? true : undefined;
      barState.set(diatonicPitch, p.alter);
    } else if (isCrossBarTied) {
      displayedAccidental = null;
    } else if (p.alter !== expectedAlter) {
      displayedAccidental = p.alter;
      barState.set(diatonicPitch, p.alter);
    }

    return {
      letter: p.letter,
      alter: p.alter,
      octave: p.octave,
      diatonicPitch,
      midi,
      displayedAccidental,
      cautionary,
      highlight: p.highlight ?? fallbackHighlight,
    };
  };

  interface GraceBlockState {
    readonly blockId: number;
    readonly blockStartIdx: number;
    gDen: BaseDurationDen;
    gDots: 0 | 1 | 2;
    openStartIdx: number | null;
    openSpan: Span | null;
    readonly manualRanges: Array<{ startIdx: number; endIdx: number }>;
  }

  const processGraceBlock = (
    acciaccatura: boolean,
    body: readonly AstStatement[],
    state: GraceBlockState
  ): void => {
    const activeHl = highlightStack[highlightStack.length - 1];

    for (const st of body) {
      if (st.kind === 'note') {
        if (
          (st.articulations && st.articulations.length > 0) ||
          (st.dynamics && st.dynamics.length > 0) ||
          (st.hairpins && st.hairpins.length > 0)
        ) {
          diag('warning', 'IR_UNSUPPORTED_GRACE_MARK', 'Articulations, dynamics, and hairpins on grace notes are not supported in MVP and were ignored', st.span);
        }
        if (st.duration) {
          state.gDen = st.duration.baseDen;
          state.gDots = st.duration.dots;
        }
        if (pendingGrace.length >= MAX_GRACE_PER_HOST) {
          if (!graceOverflowWarned) {
            graceOverflowWarned = true;
            diag('error', 'IR_BUDGET_EXCEEDED', `Grace note count per host exceeds maximum (${MAX_GRACE_PER_HOST}); extra grace notes skipped`, st.span);
          }
          continue;
        }
        const resolved = resolveAstPitch(st.pitch, true);
        pendingGrace.push({
          acciaccatura,
          graceBlockId: state.blockId,
          rawPitches: [resolved],
          baseDen: state.gDen,
          dots: state.gDots,
          highlight: st.highlight ?? activeHl,
          span: st.span,
        });
      } else if (st.kind === 'chord') {
        if (
          (st.articulations && st.articulations.length > 0) ||
          (st.dynamics && st.dynamics.length > 0) ||
          (st.hairpins && st.hairpins.length > 0)
        ) {
          diag('warning', 'IR_UNSUPPORTED_GRACE_MARK', 'Articulations, dynamics, and hairpins on grace chords are not supported in MVP and were ignored', st.span);
        }
        if (st.duration) {
          state.gDen = st.duration.baseDen;
          state.gDots = st.duration.dots;
        }
        if (pendingGrace.length >= MAX_GRACE_PER_HOST) {
          if (!graceOverflowWarned) {
            graceOverflowWarned = true;
            diag('error', 'IR_BUDGET_EXCEEDED', `Grace note count per host exceeds maximum (${MAX_GRACE_PER_HOST}); extra grace notes skipped`, st.span);
          }
          continue;
        }
        const deduped = dedupChordPitches(st.pitches);
        if (deduped.length > 0) {
          pendingGrace.push({
            acciaccatura,
            graceBlockId: state.blockId,
            rawPitches: deduped,
            baseDen: state.gDen,
            dots: state.gDots,
            highlight: st.highlight ?? activeHl,
            span: st.span,
          });
        }
      } else if (st.kind === 'highlight') {
        highlightStack.push(st.colorOrRole);
        processGraceBlock(acciaccatura, st.body, state);
        highlightStack.pop();
      } else if (st.kind === 'beamOpen') {
        if (pendingGrace.length <= state.blockStartIdx) {
          diag('error', 'IR_BEAM_OPEN_WITHOUT_NOTE', 'Manual beam "[" inside grace block must follow the first grace note', st.span);
        } else if (state.openStartIdx !== null) {
          diag('error', 'IR_NESTED_BEAM', 'Nested manual beam "[" inside grace block is not supported', st.span);
        } else {
          const anchor = pendingGrace[pendingGrace.length - 1]!;
          if (beamCountForBaseDen(anchor.baseDen) === 0) {
            diag('error', 'IR_BEAM_INVALID_START', 'Manual beam "[" inside grace block can only start on an 8th, 16th, or 32nd grace note', st.span);
          } else {
            state.openStartIdx = pendingGrace.length - 1;
            state.openSpan = st.span;
          }
        }
      } else if (st.kind === 'beamClose') {
        if (state.openStartIdx === null) {
          diag('error', 'IR_UNMATCHED_BEAM_CLOSE', 'Unmatched manual beam "]" inside grace block', st.span);
        } else {
          const endIdx = pendingGrace.length - 1;
          if (endIdx <= state.openStartIdx) {
            diag('warning', 'IR_SINGLE_NOTE_BEAM', 'Single-note manual beam group inside grace block ignored', st.span);
          } else {
            state.manualRanges.push({ startIdx: state.openStartIdx, endIdx });
          }
          state.openStartIdx = null;
          state.openSpan = null;
        }
      } else if (st.kind === 'tempo') {
        diag('warning', 'IR_TEMPO_INVALID_CONTEXT', '\\tempo cannot be placed inside \\grace or \\acciaccatura; ignored', st.span);
      } else {
        diag('warning', 'IR_INVALID_GRACE_CONTENT', 'Only notes and chords are allowed inside \\grace / \\acciaccatura', st.span);
      }
    }
  };

  const finalizeGraceBlockBeams = (state: GraceBlockState, fallbackSpan: Span): void => {
    if (state.openStartIdx !== null) {
      diag('error', 'IR_UNCLOSED_BEAM', 'Unclosed manual beam "[" inside grace block', state.openSpan ?? fallbackSpan);
    }
    const blockEnd = pendingGrace.length - 1;
    if (blockEnd < state.blockStartIdx) return;

    const manualClaimed = new Set<number>();
    const assignEligibleRuns = (lo: number, hi: number, skipClaimed: boolean): void => {
      let i = lo;
      while (i <= hi) {
        if (
          (skipClaimed && manualClaimed.has(i)) ||
          beamCountForBaseDen(pendingGrace[i]!.baseDen) === 0
        ) {
          i += 1;
          continue;
        }
        let j = i;
        while (
          j + 1 <= hi &&
          !(skipClaimed && manualClaimed.has(j + 1)) &&
          beamCountForBaseDen(pendingGrace[j + 1]!.baseDen) >= 1
        ) {
          j += 1;
        }
        if (j > i) {
          const groupId = ++cfg.counters.graceBeamGroup;
          for (let k = i; k <= j; k++) {
            pendingGrace[k]!.graceBeamGroup = groupId;
          }
        }
        i = j + 1;
      }
    };

    for (const r of state.manualRanges) {
      for (let k = r.startIdx; k <= r.endIdx; k++) {
        manualClaimed.add(k);
      }
      assignEligibleRuns(r.startIdx, r.endIdx, false);
    }
    assignEligibleRuns(state.blockStartIdx, blockEnd, true);
  };

  const handlePolyphony = (stmt: Extract<AstStatement, { kind: 'polyphony' }>): void => {
    discardOrphanGrace();
    flushPendingIfAny();

    let prefixEvents: MeasureEventIR[] = [];
    let prefixBeatPos = ZERO;
    if (events.length > 0) {
      resolvePendingPartial();
      prefixEvents = [...events];
      prefixBeatPos = barPos;
    }

    const branches = stmt.voices.slice(0, 2);
    if (stmt.voices.length > 2) {
      diag('warning', 'IR_MAX_VOICES_EXCEEDED', `At most 2 simultaneous voices per staff are supported in Phase 3 (got ${stmt.voices.length})`, stmt.span);
    }

    const v1Branch = branches[0] ?? [];
    const v2Branch = branches[1] ?? [];
    const baseMeasureIdx = currentMeasureGlobalIndex();
    const inheritedPartial = baseMeasureIdx === 0 ? activePartialCap : null;
    const inheritedPendingPartial =
      baseMeasureIdx === 0 && prefixEvents.length === 0 ? pendingPartial : null;

    const sub1 = analyzeVoiceStream(v1Branch, {
      staffId: cfg.staffId,
      staffIndex: cfg.staffIndex,
      inPolyphony: true,
      voiceId: 'v1',
      voiceIndex: 0,
      initialStemRole: 'up',
      startMeasureIndex: baseMeasureIdx,
      startClef: measureClef,
      startKey: measureKey,
      startLastCommittedClef: lastCommittedClef,
      startLastCommittedKey: lastCommittedKey,
      startPendingClef: pendingNextClef,
      startPendingKey: pendingNextKey,
      startTime: measureTime,
      startDurationDen: currentDurationDen,
      startDots: currentDots,
      startShowClef: showClef,
      startShowKey: showKey,
      startShowTime: showTime,
      startExplicitTimeSeen: explicitTimeSeen,
      startCadenzaActive: cadenzaActive,
      startPartialCapacity: inheritedPartial,
      startPendingPartial: inheritedPendingPartial,
      startBarPos: prefixBeatPos,
      allowPartialDeclaration: false,
      startRelativeStack: relativeStack,
      startHighlightStack: highlightStack,
      counters: cfg.counters,
      staffBudget: cfg.staffBudget,
      allowEmptyMeasureFallback: false,
    });

    const hasVoice1Auth =
      v1Branch.length > 0 ||
      sub1.measures.length > 0 ||
      prefixEvents.length > 0 ||
      pendingNextClef !== null ||
      pendingNextKey !== null;
    const sub1TailClef = sub1.endPendingClef ?? sub1.endClef;
    const sub1TailKey = sub1.endPendingKey ?? sub1.endKey;
    const overrideSignatures =
      sub1.measures.length > 0
        ? sub1.measures.map((m) => ({ clef: m.clef, key: m.key }))
        : hasVoice1Auth
          ? [{ clef: sub1.endClef, key: sub1.endKey }]
          : undefined;
    const sub2 = analyzeVoiceStream(v2Branch, {
      staffId: cfg.staffId,
      staffIndex: cfg.staffIndex,
      inPolyphony: true,
      voiceId: 'v2',
      voiceIndex: 1,
      initialStemRole: 'down',
      startMeasureIndex: baseMeasureIdx,
      startClef: overrideSignatures?.[0]?.clef ?? measureClef,
      startKey: overrideSignatures?.[0]?.key ?? measureKey,
      startLastCommittedClef: lastCommittedClef,
      startLastCommittedKey: lastCommittedKey,
      overrideSignatures,
      overrideTailSignature: hasVoice1Auth ? { clef: sub1TailClef, key: sub1TailKey } : undefined,
      startTime: measureTime,
      startDurationDen: currentDurationDen,
      startDots: currentDots,
      startShowClef: false,
      startShowKey: false,
      startShowTime: false,
      startExplicitTimeSeen: explicitTimeSeen,
      startCadenzaActive: cadenzaActive,
      startPartialCapacity: inheritedPartial,
      startPendingPartial: inheritedPendingPartial,
      startBarPos: ZERO,
      allowPartialDeclaration: false,
      startRelativeStack: relativeStack,
      startHighlightStack: highlightStack,
      counters: cfg.counters,
      staffBudget: cfg.staffBudget,
      allowEmptyMeasureFallback: false,
    });

    if (prefixEvents.length === 0 && sub1.measures.length === 0 && sub2.measures.length === 0) {
      diagnostics.push(...sub1.diagnostics, ...sub2.diagnostics);
      const auth = hasVoice1Auth ? sub1 : sub2;
      currentClef = auth.endClef;
      currentKey = auth.endKey;
      measureClef = auth.endPendingClef ?? auth.endClef;
      measureKey = auth.endPendingKey ?? auth.endKey;
      measureKeyMap = computeKeyMap(measureKey.fifths);
      pendingNextClef = null;
      pendingNextKey = null;
      showClef =
        baseMeasureIdx === 0
          ? true
          : Boolean(auth.endShowClef || measureClef !== lastCommittedClef);
      showKey =
        baseMeasureIdx === 0
          ? measureKey.fifths !== 0
          : Boolean(auth.endShowKey || measureKey.fifths !== lastCommittedKey.fifths);
      openingBarline = openingBarline ?? sub1.endOpeningBarline ?? sub2.endOpeningBarline;
      return;
    }

    pendingPartial = null;
    diagnostics.push(...sub1.diagnostics, ...sub2.diagnostics);
    ties.push(...sub1.ties, ...sub2.ties);
    slurs.push(...sub1.slurs, ...sub2.slurs);
    tuplets.push(...sub1.tuplets, ...sub2.tuplets);
    rawHairpins.push(...sub1.rawHairpins, ...sub2.rawHairpins);
    if (sub1.minEventDuration) {
      minEventDuration = minEventDuration ? minR(minEventDuration, sub1.minEventDuration) : sub1.minEventDuration;
    }
    if (sub2.minEventDuration) {
      minEventDuration = minEventDuration ? minR(minEventDuration, sub2.minEventDuration) : sub2.minEventDuration;
    }

    if (sub1.measures.length !== sub2.measures.length && branches.length === 2) {
      diag('warning', 'IR_POLYPHONY_MEASURE_MISMATCH', `Polyphonic voices have different measure counts (${sub1.measures.length} vs ${sub2.measures.length})`, stmt.span);
    }

    const partialRejectedInBranch =
      sub1.diagnostics.some(
        (d) => d.code === 'IR_INVALID_PARTIAL' || d.code === 'IR_PARTIAL_IN_CADENZA'
      ) ||
      sub2.diagnostics.some(
        (d) => d.code === 'IR_INVALID_PARTIAL' || d.code === 'IR_PARTIAL_IN_CADENZA'
      );

    const v1BarSpan = Math.max(sub1.measures.length, prefixEvents.length > 0 ? 1 : 0);
    const totalMerged = Math.max(v1BarSpan, sub2.measures.length);
    const sigAuth = hasVoice1Auth ? sub1 : sub2;
    const sigAuthBarSpan = hasVoice1Auth ? v1BarSpan : sub2.measures.length;
    for (let k = 0; k < totalMerged; k++) {
      if (currentMeasureGlobalIndex() >= MAX_MEASURES) {
        if (!cfg.staffBudget.measureWarned) {
          cfg.staffBudget.measureWarned = true;
          diag('error', 'IR_BUDGET_EXCEEDED', `Measure count exceeds maximum (${MAX_MEASURES}); remaining measures skipped`, stmt.span);
        }
        measureStopped = true;
        break;
      }
      const m1 = sub1.measures[k];
      const m2 = sub2.measures[k];
      const refM = m1 ?? m2;
      const authSig = hasVoice1Auth
        ? (overrideSignatures?.[k] ?? { clef: sub1TailClef, key: sub1TailKey })
        : undefined;
      const refClef = m1?.clef ?? authSig?.clef ?? m2?.clef ?? measureClef;
      const refKey = m1?.key ?? authSig?.key ?? m2?.key ?? measureKey;
      const refTime = refM?.time ?? measureTime;

      let v1Events = k === 0 && prefixEvents.length > 0 ? [...prefixEvents, ...(m1?.events ?? [])] : (m1?.events ?? []);
      let v2Events = m2?.events ?? [];

      // Collapse or warn on simultaneous dynamics across v1 and v2 on the same staff
      const v1DynIdxByBeat = new Map<string, number>();
      v1Events.forEach((ev, idx) => {
        if (ev.dynamic) {
          v1DynIdxByBeat.set(`${ev.beatStart.num}/${ev.beatStart.den}`, idx);
        }
      });
      if (v1DynIdxByBeat.size > 0 && v2Events.some((ev) => ev.dynamic !== undefined)) {
        const nextV1 = [...v1Events];
        v2Events = v2Events.map((ev) => {
          if (!ev.dynamic) return ev;
          const bKey = `${ev.beatStart.num}/${ev.beatStart.den}`;
          const v1Idx = v1DynIdxByBeat.get(bKey);
          if (v1Idx === undefined) return ev;
          const v1Ev = nextV1[v1Idx]!;
          const v1Dyn = v1Ev.dynamic!;
          const v2Dyn = ev.dynamic;
          if (v1Dyn.kind !== v2Dyn.kind) {
            diag('warning', 'IR_CONFLICTING_DYNAMIC', `Simultaneous conflicting dynamics ("\\${v1Dyn.kind}" vs "\\${v2Dyn.kind}") on the same staff; keeping "\\${v1Dyn.kind}"`, ev.span);
          } else if (
            v1Dyn.placement !== 'auto' &&
            v2Dyn.placement !== 'auto' &&
            v1Dyn.placement !== v2Dyn.placement
          ) {
            diag('warning', 'IR_CONFLICTING_DYNAMIC', `Simultaneous conflicting dynamic placements for "\\${v1Dyn.kind}" on the same staff; keeping ${v1Dyn.placement}`, ev.span);
          } else if (v1Dyn.placement === 'auto' && v2Dyn.placement !== 'auto') {
            nextV1[v1Idx] = { ...v1Ev, dynamic: v2Dyn };
          }
          const { dynamic: _removed, ...rest } = ev;
          return rest as MeasureEventIR;
        });
        v1Events = nextV1;
      }
      let effPartialCap =
        k === 0 && !partialRejectedInBranch
          ? (prefixEvents.length > 0
              ? activePartialCap ?? undefined
              : m1
                ? m1.capacityOverride
                : m2?.capacityOverride)
          : undefined;
      if (effPartialCap && cmp(effPartialCap, refTime.measureCapacity) >= 0) {
        effPartialCap = undefined;
      }

      let v1Beams = m1?.beamGroups ?? [];
      if (k === 0 && prefixEvents.length > 0) {
        const combinedManualRanges = [...manualBeamRanges];
        const v1IdxById = new Map(v1Events.map((ev, idx) => [ev.id, idx]));
        for (const bg of m1?.beamGroups ?? []) {
          if (!bg.manual || bg.eventIds.length < 2) continue;
          const mapped = bg.eventIds
            .map((id) => v1IdxById.get(id))
            .filter((idx): idx is number => idx !== undefined);
          if (mapped.length >= 2) {
            combinedManualRanges.push({
              startIdx: Math.min(...mapped),
              endIdx: Math.max(...mapped),
            });
          }
        }
        const combinedCadenzaIds = new Set([...cadenzaEventIds, ...sub1.cadenzaEventIds]);
        v1Beams = computeMeasureBeams(
          v1Events,
          combinedManualRanges,
          refTime,
          combinedCadenzaIds,
          effPartialCap
        );
      }
      const v2Beams = m2?.beamGroups ?? [];

      const voices: VoiceIR[] = [
        {
          voiceId: 'v1',
          voiceIndex: 0,
          stemRole: 'up',
          events: v1Events,
          beamGroups: v1Beams,
        },
      ];
      if (branches.length >= 2) {
        voices.push({
          voiceId: 'v2',
          voiceIndex: 1,
          stemRole: 'down',
          events: v2Events,
          beamGroups: v2Beams,
        });
      }

      const chosenBar = pickStrongerBarline(
        { barline: m1?.barline ?? '|', explicit: m1?.explicitBarline ?? false },
        { barline: m2?.barline ?? '|', explicit: m2?.explicitBarline ?? false }
      );

      const isPartialMeas = k === 0 && effPartialCap !== undefined;

      const mGlobalIdx = currentMeasureGlobalIndex();
      const terminalShowClef = k === sigAuthBarSpan && sigAuth.endShowClef;
      const effShowClef =
        k === 0
          ? mGlobalIdx === 0
            ? true
            : Boolean(refM?.showClef || showClef || terminalShowClef || refClef !== lastCommittedClef)
          : Boolean(refM?.showClef || terminalShowClef || refClef !== lastCommittedClef);
      const terminalShowKey = k === sigAuthBarSpan && sigAuth.endShowKey;
      const effShowKey =
        mGlobalIdx === 0
          ? refKey.fifths !== 0
          : k === 0
            ? Boolean(refM?.showKey || showKey || terminalShowKey || refKey.fifths !== lastCommittedKey.fifths)
            : Boolean(refM?.showKey || terminalShowKey || refKey.fifths !== lastCommittedKey.fifths);
      const effPrevKey =
        mGlobalIdx > 0 && effShowKey && refKey.fifths !== lastCommittedKey.fifths
          ? lastCommittedKey
          : undefined;

      const m1TerminalOpen = k === v1BarSpan ? sub1.endOpeningBarline : undefined;
      const m2TerminalOpen = k === sub2.measures.length ? sub2.endOpeningBarline : undefined;
      const mergedOpeningBarline =
        m1?.openingBarline ?? m1TerminalOpen ?? m2?.openingBarline ?? m2TerminalOpen;
      measures.push({
        index: mGlobalIdx,
        clef: refClef,
        key: refKey,
        ...(effPrevKey ? { previousKey: effPrevKey } : {}),
        time: refTime,
        showClef: effShowClef,
        showKey: effShowKey,
        showTime: k === 0 ? Boolean(refM?.showTime || showTime) : Boolean(refM?.showTime),
        openingBarline: k === 0 ? openingBarline ?? mergedOpeningBarline : mergedOpeningBarline,
        voices,
        events: [...v1Events, ...v2Events],
        beamGroups: [...v1Beams, ...v2Beams],
        barline: chosenBar.barline,
        explicitBarline: chosenBar.explicit,
        capacityReached: Boolean((m1?.capacityReached ?? true) && (m2?.capacityReached ?? true)),
        ...(isPartialMeas ? { isPartial: true, capacityOverride: effPartialCap } : {}),
        breakAfter: Boolean(m1?.breakAfter || m2?.breakAfter) || undefined,
      });
      lastCommittedClef = refClef;
      lastCommittedKey = refKey;
    }

    currentClef = sigAuth.endClef;
    currentKey = sigAuth.endKey;
    pendingNextClef =
      sigAuth.endPendingClef ??
      (sigAuth.endClef !== lastCommittedClef
        ? sigAuth.endClef
        : sigAuth.measures.length === 0
          ? pendingNextClef
          : null);
    pendingNextKey =
      sigAuth.endPendingKey ??
      (sigAuth.endKey.fifths !== lastCommittedKey.fifths || sigAuth.endKey.mode !== lastCommittedKey.mode
        ? sigAuth.endKey
        : sigAuth.measures.length === 0
          ? pendingNextKey
          : null);
    currentTime = sub1.endTime;
    currentDurationDen = sub1.endDurationDen;
    currentDots = sub1.endDots;
    explicitTimeSeen = sub1.endExplicitTimeSeen;
    cadenzaActive = sub1.endCadenzaActive;
    resetForNextMeasure();
    const v1ReachedEnd = v1BarSpan === totalMerged;
    const v2ReachedEnd = sub2.measures.length === totalMerged;
    const sigAuthReachedEnd = hasVoice1Auth ? v1ReachedEnd : v2ReachedEnd;
    if (sigAuthReachedEnd && sigAuth.endShowClef) {
      showClef = true;
    }
    if (sigAuthReachedEnd && sigAuth.endShowKey) {
      showKey = true;
    }
    openingBarline =
      (v1ReachedEnd ? sub1.endOpeningBarline : undefined) ??
      (v2ReachedEnd ? sub2.endOpeningBarline : undefined);
  };

  const processStatements = (
    list: readonly AstStatement[],
    ratioMult: Rational,
    activeTuplets: Array<{ id: string; num: number; den: number; eventIds: string[] }>
  ): void => {
    for (const stmt of list) {
      if (measureStopped || cfg.staffBudget.eventsStopped) break;
      switch (stmt.kind) {
        case 'clef': {
          discardOrphanGrace();
          flushPendingIfAny();
          if (isCurrentBarEmpty()) {
            const ov = getOverrideSignature(measures.length);
            if (ov && ov.clef !== stmt.clef) {
              diag('warning', 'IR_POLYPHONY_SIGNATURE_CONFLICT', `Voice 2 \\clef "${stmt.clef}" conflicts with Voice 1 ("${ov.clef}"); keeping "${ov.clef}"`, stmt.span);
            } else {
              measureClef = stmt.clef;
              currentClef = stmt.clef;
              pendingNextClef = null;
              showClef = true;
            }
          } else {
            diag('warning', 'IR_MID_MEASURE_CLEF', 'Mid-measure \\clef change takes effect on the next measure in MVP', stmt.span);
            const nextOv = getOverrideSignature(measures.length + 1);
            if (nextOv && nextOv.clef !== stmt.clef) {
              diag('warning', 'IR_POLYPHONY_SIGNATURE_CONFLICT', `Voice 2 deferred \\clef "${stmt.clef}" conflicts with Voice 1 ("${nextOv.clef}"); keeping "${nextOv.clef}"`, stmt.span);
            } else {
              pendingNextClef = stmt.clef;
            }
          }
          break;
        }

        case 'key': {
          discardOrphanGrace();
          flushPendingIfAny();
          const majorFifths = MAJOR_BASE_FIFTHS[stmt.tonicLetter] + stmt.tonicAlter * 7;
          let fifths = stmt.mode === 'minor' ? majorFifths - 3 : majorFifths;
          if (fifths < -7 || fifths > 7) {
            diag('error', 'IR_KEY_OUT_OF_RANGE', `Key signature fifths (${fifths}) exceeds standard [-7, +7] range; clamped`, stmt.span);
            fifths = Math.max(-7, Math.min(7, fifths));
          }
          const nextKey: KeySignatureIR = { fifths, mode: stmt.mode };
          if (isCurrentBarEmpty()) {
            const ov = getOverrideSignature(measures.length);
            if (ov && (ov.key.fifths !== nextKey.fifths || ov.key.mode !== nextKey.mode)) {
              diag('warning', 'IR_POLYPHONY_SIGNATURE_CONFLICT', `Voice 2 \\key change conflicts with Voice 1 signature; keeping Voice 1 key`, stmt.span);
            } else {
              measureKey = nextKey;
              measureKeyMap = computeKeyMap(fifths);
              currentKey = nextKey;
              pendingNextKey = null;
              showKey =
                currentMeasureGlobalIndex() === 0
                  ? fifths !== 0
                  : fifths !== 0 || fifths !== lastCommittedKey.fifths;
            }
          } else {
            diag('warning', 'IR_MID_MEASURE_KEY', 'Mid-measure \\key change takes effect on the next measure in MVP', stmt.span);
            const nextOv = getOverrideSignature(measures.length + 1);
            if (nextOv && (nextOv.key.fifths !== nextKey.fifths || nextOv.key.mode !== nextKey.mode)) {
              diag('warning', 'IR_POLYPHONY_SIGNATURE_CONFLICT', `Voice 2 deferred \\key change conflicts with Voice 1 signature; keeping Voice 1 key`, stmt.span);
            } else {
              pendingNextKey = nextKey;
            }
          }
          break;
        }

        case 'time': {
          discardOrphanGrace();
          if (pendingAutoClose) {
            commitMeasure('|', true);
          } else if (events.length > 0) {
            diag('warning', 'IR_MID_MEASURE_TIME', 'Time signature change inside non-empty measure closed the partial measure', stmt.span);
            commitMeasure('|', false);
          }
          currentTime = makeTimeSig(stmt.numerator, stmt.denominator, stmt.symbol ?? 'numeric');
          measureTime = currentTime;
          showTime = true;
          explicitTimeSeen = true;
          if (activePartialCap !== null && events.length === 0) {
            if (cmp(activePartialCap, ZERO) <= 0 || cmp(activePartialCap, measureTime.measureCapacity) >= 0) {
              diag('error', 'IR_INVALID_PARTIAL', `Pickup duration (${activePartialCap.num}/${activePartialCap.den}) must be strictly less than time signature capacity (${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den})`, activePartialSpan ?? stmt.span);
              activePartialCap = null;
              activePartialSpan = null;
            }
          }
          break;
        }

        case 'partial': {
          discardOrphanGrace();
          flushPendingIfAny();
          if (cfg.allowPartialDeclaration === false) {
            diag('error', 'IR_PARTIAL_IN_POLYPHONY', '\\partial must be declared on the staff before polyphonic << ... >> voices', stmt.span);
            break;
          }
          if (cadenzaActive) {
            diag('error', 'IR_PARTIAL_IN_CADENZA', '\\partial cannot be used inside \\cadenzaOn', stmt.span);
            break;
          }
          if (currentMeasureGlobalIndex() > 0 || events.length > 0) {
            diag('error', 'IR_PARTIAL_NOT_AT_START', '\\partial is only allowed at measure 0 before the first rhythmic event', stmt.span);
            break;
          }
          if (pendingPartial !== null || activePartialCap !== null) {
            diag('error', 'IR_DUPLICATE_PARTIAL', 'Only a single \\partial is allowed at the beginning of the score', stmt.span);
            break;
          }
          pendingPartial = {
            capacity: durationToRational(stmt.duration.baseDen, stmt.duration.dots),
            span: stmt.span,
          };
          break;
        }

        case 'cadenza': {
          discardOrphanGrace();
          if (stmt.on) {
            if (pendingPartial !== null || (events.length === 0 && activePartialCap !== null)) {
              diag('error', 'IR_PARTIAL_IN_CADENZA', '\\partial cannot be used with \\cadenzaOn', pendingPartial?.span ?? activePartialSpan ?? stmt.span);
              pendingPartial = null;
              activePartialCap = null;
              activePartialSpan = null;
            }
            cadenzaActive = true;
            if (currentMeasureGlobalIndex() === 0 && events.length === 0 && !explicitTimeSeen) {
              showTime = false;
            }
          } else {
            cadenzaActive = false;
            if (events.length > 0 && cmp(barPos, effectiveCapacity()) >= 0) {
              pendingAutoClose = true;
            }
          }
          break;
        }

        case 'voiceDir': {
          currentStemRole = stmt.dir;
          break;
        }

        case 'break': {
          if (pendingAutoClose) {
            pendingBreakAfter = true;
            commitMeasure('|', true);
          } else if (events.length === 0 && measures.length > 0) {
            const prev = measures[measures.length - 1]!;
            measures[measures.length - 1] = { ...prev, breakAfter: true };
          } else {
            pendingBreakAfter = true;
          }
          break;
        }

        case 'bar': {
          discardOrphanGrace();
          if (pendingAutoClose) {
            commitMeasure(stmt.barline, true, true);
          } else if (events.length > 0) {
            const cap = effectiveCapacity();
            const capCmp = cmp(barPos, cap);
            if (capCmp < 0 && !cadenzaActive) {
              diag('warning', 'IR_INCOMPLETE_MEASURE', `Bar check "${stmt.barline}" closed an incomplete measure (${barPos.num}/${barPos.den} < ${cap.num}/${cap.den})`, stmt.span);
            }
            commitMeasure(stmt.barline, cadenzaActive || capCmp === 0, true);
          } else if (stmt.barline === '|:') {
            openingBarline = '|:';
          } else {
            if (measures.length > 0 && stmt.barline !== '|') {
              const prev = measures[measures.length - 1]!;
              measures[measures.length - 1] = { ...prev, barline: stmt.barline, explicitBarline: true };
            } else {
              diag('warning', 'IR_STRAY_BARLINE', `Ignored stray barline "${stmt.barline}" on empty measure`, stmt.span);
            }
          }
          break;
        }

        case 'polyphony': {
          handlePolyphony(stmt);
          break;
        }

        case 'highlight': {
          highlightStack.push(stmt.colorOrRole);
          processStatements(stmt.body, ratioMult, activeTuplets);
          highlightStack.pop();
          break;
        }

        case 'grace': {
          const graceState: GraceBlockState = {
            blockId: ++cfg.counters.graceBlock,
            blockStartIdx: pendingGrace.length,
            gDen: 8,
            gDots: 0,
            openStartIdx: null,
            openSpan: null,
            manualRanges: [],
          };
          processGraceBlock(stmt.acciaccatura, stmt.body, graceState);
          finalizeGraceBlockBeams(graceState, stmt.span);
          break;
        }

        case 'tempo': {
          if ((cfg.staffIndex ?? 0) > 0) {
            diag('warning', 'IR_TEMPO_NON_TOP_STAFF', '\\tempo is only allowed on the top staff and was ignored', stmt.span);
            break;
          }
          if (cfg.inPolyphony || activeTuplets.length > 0) {
            diag('warning', 'IR_TEMPO_INVALID_CONTEXT', '\\tempo cannot appear inside simultaneous voices or tuplets; ignored', stmt.span);
            break;
          }
          const mIdx = currentMeasureGlobalIndex() + (pendingAutoClose ? 1 : 0);
          const beatStart = pendingAutoClose ? ZERO : barPos;
          const beatKey = `${mIdx}:${beatStart.num}/${beatStart.den}`;
          if (seenTempoKeys.has(beatKey)) {
            diag('warning', 'IR_TEMPO_CONFLICT', `Conflicting \\tempo marking at measure ${mIdx + 1}, beat ${beatStart.num}/${beatStart.den}; keeping the first`, stmt.span);
            break;
          }
          seenTempoKeys.add(beatKey);
          const quarterBpm =
            stmt.bpm !== undefined && stmt.beatUnit !== undefined
              ? stmt.bpm * (4 / stmt.beatUnit) * (stmt.beatDots === 1 ? 1.5 : 1)
              : undefined;
          tempos.push({
            id: `tmp-${++cfg.counters.tempo}`,
            measureIndex: mIdx,
            beatStart,
            ...(stmt.text !== undefined ? { text: stmt.text } : {}),
            ...(stmt.beatUnit !== undefined
              ? {
                  beatUnit: stmt.beatUnit,
                  beatDots: stmt.beatDots,
                  bpm: stmt.bpm,
                  quarterBpm,
                }
              : {}),
            span: stmt.span,
          });
          break;
        }

        case 'relative': {
          const ref = stmt.refPitch
            ? stmt.refPitch.octave * 7 + LETTER_INDEX[stmt.refPitch.letter]
            : 4 * 7 + 0;
          relativeStack.push(ref);
          processStatements(stmt.body, ratioMult, activeTuplets);
          relativeStack.pop();
          break;
        }

        case 'tuplet': {
          if (stmt.body.length === 0) {
            diag('warning', 'IR_EMPTY_TUPLET', 'Empty \\tuplet block ignored', stmt.span);
            break;
          }
          const ratio = tryRational(stmt.den, stmt.num);
          const nextMult = ratio ? tryMul(ratioMult, ratio) : null;
          if (!nextMult) {
            diag('error', 'IR_RATIONAL_OVERFLOW', `Tuplet ratio ${stmt.num}/${stmt.den} caused rational precision overflow`, stmt.span);
            break;
          }
          if (activeTuplets.length > 0) {
            diag('warning', 'IR_NESTED_TUPLET', 'Nested tuplet ratios multiply in IR; outer bracket is displayed', stmt.span);
          }
          const tup = {
            id: `tup-${++cfg.counters.tuplet}`,
            num: stmt.num,
            den: stmt.den,
            eventIds: [] as string[],
          };
          activeTuplets.push(tup);
          processStatements(stmt.body, nextMult, activeTuplets);
          activeTuplets.pop();
          if (tup.eventIds.length > 0) {
            tuplets.push(tup);
          }
          break;
        }

        case 'note':
        case 'chord': {
          flushPendingIfAny();
          if (measureStopped || cfg.staffBudget.eventsStopped) break;
          resolvePendingPartial();

          if (cfg.staffBudget.events >= MAX_EVENTS_PER_STAFF) {
            if (!cfg.staffBudget.eventWarned) {
              cfg.staffBudget.eventWarned = true;
              diag('error', 'IR_BUDGET_EXCEEDED', `Event count per staff exceeds maximum (${MAX_EVENTS_PER_STAFF}); remaining events skipped`, stmt.span);
            }
            cfg.staffBudget.eventsStopped = true;
            pendingGrace = [];
            graceOverflowWarned = false;
            break;
          }

          if (stmt.duration) {
            currentDurationDen = stmt.duration.baseDen;
            currentDots = stmt.duration.dots;
          }
          const dur = tryMul(durationToRational(currentDurationDen, currentDots), ratioMult);
          const nextBarPos = dur ? tryAdd(barPos, dur) : null;
          if (!dur || !nextBarPos) {
            diag('error', 'IR_RATIONAL_OVERFLOW', 'Event duration or measure position exceeded rational safe integer precision', stmt.span);
            pendingGrace = [];
            graceOverflowWarned = false;
            break;
          }
          minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

          let gracePrefix: GraceEventIR[] | undefined;
          if (pendingGrace.length > 0) {
            gracePrefix = pendingGrace.map((gd) => ({
              kind: 'grace',
              id: `grc-${++cfg.counters.grace}`,
              acciaccatura: gd.acciaccatura,
              notes: gd.rawPitches.map((gp) => buildPitchIR(gp, false, gd.highlight)),
              baseDen: gd.baseDen,
              dots: gd.dots,
              beamCount: beamCountForBaseDen(gd.baseDen),
              graceBlockId: gd.graceBlockId,
              ...(gd.graceBeamGroup !== undefined ? { graceBeamGroup: gd.graceBeamGroup } : {}),
              highlight: gd.highlight,
              span: gd.span,
            }));
            pendingGrace = [];
            graceOverflowWarned = false;
          }

          const eventHl = stmt.highlight ?? highlightStack[highlightStack.length - 1];
          const rawPitches: readonly AstPitch[] =
            stmt.kind === 'note' ? [resolveAstPitch(stmt.pitch, true)] : dedupChordPitches(stmt.pitches);
          const evId = `ev-${++cfg.counters.event}`;

          const matchedTieKeys = new Set<string>();
          let isCrossBarTie = false;
          if (pendingTie) {
            isCrossBarTie = pendingTie.fromMeasureIndex < currentMeasureGlobalIndex();
            let matchedAny = false;
            for (const tp of pendingTie.pitches) {
              for (const hp of rawPitches) {
                const hpDp = hp.octave * 7 + LETTER_INDEX[hp.letter];
                if (tp.diatonicPitch === hpDp && tp.alter === hp.alter) {
                  ties.push({
                    fromEventId: pendingTie.fromEventId,
                    toEventId: evId,
                    diatonicPitch: hpDp,
                    alter: hp.alter,
                  });
                  matchedTieKeys.add(`${hpDp}:${hp.alter}`);
                  matchedAny = true;
                }
              }
            }
            if (!matchedAny) {
              diag('warning', 'IR_UNMATCHED_TIE', 'Tie "~" target note does not match source pitch/alteration', pendingTie.span);
            }
            pendingTie = null;
          }

          const notes = rawPitches.map((hp) => {
            const hpDp = hp.octave * 7 + LETTER_INDEX[hp.letter];
            const isTied = matchedTieKeys.has(`${hpDp}:${hp.alter}`);
            return buildPitchIR(hp, isCrossBarTie && isTied, eventHl);
          });

          const tupIds = activeTuplets.length > 0 ? activeTuplets.map((t) => t.id) : undefined;
          for (const t of activeTuplets) t.eventIds.push(evId);

          const hasAnns =
            (stmt.aboveLabels && stmt.aboveLabels.length > 0) ||
            (stmt.belowLabels && stmt.belowLabels.length > 0) ||
            (stmt.fingerings && stmt.fingerings.length > 0);
          const annotations = hasAnns
            ? {
                above: stmt.aboveLabels ?? [],
                below: stmt.belowLabels ?? [],
                fingerings: (stmt.fingerings ?? []).map((f) => ({
                  digit: f.digit,
                  placement: f.placement,
                })),
              }
            : undefined;

          const articulations = normalizeArticulations(stmt.articulations, diagnostics);
          const dynamic = normalizeDynamics(stmt.dynamics, diagnostics);

          const ev: NoteOrChordEventIR = {
            kind: 'notes',
            id: evId,
            notes,
            baseDen: currentDurationDen,
            dots: currentDots,
            duration: dur,
            beatStart: barPos,
            beamCount: beamCountForBaseDen(currentDurationDen),
            highlight: eventHl,
            annotations,
            articulations,
            dynamic,
            gracePrefix,
            tupletIds: tupIds,
            voiceId: cfg.voiceId,
            staffId: cfg.staffId,
            stemRole: currentStemRole !== 'neutral' ? currentStemRole : undefined,
            span: stmt.span,
          };
          events.push(ev);
          if (stmt.hairpins) {
            for (const hp of stmt.hairpins) {
              rawHairpins.push({
                eventId: evId,
                kind: hp.kind,
                placement: hp.placement,
                span: hp.span,
                sourceOrder: hairpinSourceCounter++,
              });
            }
          }
          cfg.staffBudget.events += 1;
          lastNoteEventId = evId;
          if (cadenzaActive) cadenzaEventIds.add(evId);
          barPos = nextBarPos;

          if (stmt.slurStart) {
            if (activeSlurStartId !== null) {
              diag('warning', 'IR_NESTED_SLUR', 'Nested slur "(" ignored in MVP', stmt.span);
              ignoredNestedSlurDepth += 1;
            } else {
              activeSlurStartId = evId;
              activeSlurStartSpan = stmt.span;
            }
          }
          if (stmt.slurEnd) {
            if (ignoredNestedSlurDepth > 0) {
              ignoredNestedSlurDepth -= 1;
            } else if (activeSlurStartId === null) {
              diag('warning', 'IR_UNMATCHED_SLUR_END', 'Unmatched closing slur ")" ignored', stmt.span);
            } else if (activeSlurStartId === evId) {
              diag('warning', 'IR_SINGLE_NOTE_SLUR', 'Single-note slur "()" ignored', stmt.span);
              activeSlurStartId = null;
              activeSlurStartSpan = null;
            } else {
              slurs.push({ fromEventId: activeSlurStartId, toEventId: evId });
              activeSlurStartId = null;
              activeSlurStartSpan = null;
            }
          }

          if (stmt.tie) {
            pendingTie = {
              fromEventId: evId,
              fromMeasureIndex: currentMeasureGlobalIndex(),
              pitches: notes,
              span: stmt.span,
            };
          }

          if (!cadenzaActive) {
            const cap = effectiveCapacity();
            const capCmp = cmp(barPos, cap);
            if (capCmp === 0) {
              pendingAutoClose = true;
            } else if (capCmp > 0) {
              diag('warning', 'IR_MEASURE_OVERFLOW', `Measure duration (${barPos.num}/${barPos.den}) exceeded time signature capacity (${cap.num}/${cap.den})`, stmt.span);
              commitMeasure('|', false);
            }
          }
          break;
        }

        case 'rest': {
          discardOrphanGrace();
          if (pendingTie) {
            diag('warning', 'IR_UNMATCHED_TIE', 'Tie "~" cannot connect into a rest', pendingTie.span);
            pendingTie = null;
          }
          flushPendingIfAny();
          if (measureStopped || cfg.staffBudget.eventsStopped) break;
          resolvePendingPartial();

          if (cfg.staffBudget.events >= MAX_EVENTS_PER_STAFF) {
            if (!cfg.staffBudget.eventWarned) {
              cfg.staffBudget.eventWarned = true;
              diag('error', 'IR_BUDGET_EXCEEDED', `Event count per staff exceeds maximum (${MAX_EVENTS_PER_STAFF}); remaining events skipped`, stmt.span);
            }
            cfg.staffBudget.eventsStopped = true;
            break;
          }

          if (stmt.duration) {
            currentDurationDen = stmt.duration.baseDen;
            currentDots = stmt.duration.dots;
          }
          const dur = tryMul(durationToRational(currentDurationDen, currentDots), ratioMult);
          const nextBarPos = dur ? tryAdd(barPos, dur) : null;
          if (!dur || !nextBarPos) {
            diag('error', 'IR_RATIONAL_OVERFLOW', 'Rest duration or measure position exceeded rational safe integer precision', stmt.span);
            break;
          }
          minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

          const evId = `ev-${++cfg.counters.event}`;
          const tupIds = activeTuplets.length > 0 ? activeTuplets.map((t) => t.id) : undefined;
          for (const t of activeTuplets) t.eventIds.push(evId);

          const restHasAnns =
            (stmt.aboveLabels && stmt.aboveLabels.length > 0) ||
            (stmt.belowLabels && stmt.belowLabels.length > 0);
          const restAnnotations = restHasAnns
            ? {
                above: stmt.aboveLabels ?? [],
                below: stmt.belowLabels ?? [],
                fingerings: [],
              }
            : undefined;

          const restArticulations = normalizeArticulations(stmt.articulations, diagnostics);
          const restDynamic = normalizeDynamics(stmt.dynamics, diagnostics);

          events.push({
            kind: 'rest',
            id: evId,
            baseDen: currentDurationDen,
            dots: currentDots,
            duration: dur,
            beatStart: barPos,
            beamCount: 0,
            annotations: restAnnotations,
            articulations: restArticulations,
            dynamic: restDynamic,
            tupletIds: tupIds,
            voiceId: cfg.voiceId,
            staffId: cfg.staffId,
            stemRole: currentStemRole !== 'neutral' ? currentStemRole : undefined,
            span: stmt.span,
          });
          if (stmt.hairpins) {
            for (const hp of stmt.hairpins) {
              rawHairpins.push({
                eventId: evId,
                kind: hp.kind,
                placement: hp.placement,
                span: hp.span,
                sourceOrder: hairpinSourceCounter++,
              });
            }
          }
          cfg.staffBudget.events += 1;
          barPos = nextBarPos;

          if (!cadenzaActive) {
            const cap = effectiveCapacity();
            const capCmp = cmp(barPos, cap);
            if (capCmp === 0) {
              pendingAutoClose = true;
            } else if (capCmp > 0) {
              diag('warning', 'IR_MEASURE_OVERFLOW', `Measure duration (${barPos.num}/${barPos.den}) exceeded time signature capacity (${cap.num}/${cap.den})`, stmt.span);
              commitMeasure('|', false, false, stmt.span);
            }
          }
          break;
        }

        case 'spacer': {
          discardOrphanGrace();
          if (pendingTie) {
            diag('warning', 'IR_UNMATCHED_TIE', 'Tie "~" cannot connect into a spacer rest', pendingTie.span);
            pendingTie = null;
          }
          flushPendingIfAny();
          if (measureStopped || cfg.staffBudget.eventsStopped) break;
          resolvePendingPartial();

          if (cfg.staffBudget.events >= MAX_EVENTS_PER_STAFF) {
            if (!cfg.staffBudget.eventWarned) {
              cfg.staffBudget.eventWarned = true;
              diag('error', 'IR_BUDGET_EXCEEDED', `Event count per staff exceeds maximum (${MAX_EVENTS_PER_STAFF}); remaining events skipped`, stmt.span);
            }
            cfg.staffBudget.eventsStopped = true;
            break;
          }

          if (stmt.duration) {
            currentDurationDen = stmt.duration.baseDen;
            currentDots = stmt.duration.dots;
          }
          const dur = tryMul(durationToRational(currentDurationDen, currentDots), ratioMult);
          const nextBarPos = dur ? tryAdd(barPos, dur) : null;
          if (!dur || !nextBarPos) {
            diag('error', 'IR_RATIONAL_OVERFLOW', 'Spacer duration or measure position exceeded rational safe integer precision', stmt.span);
            break;
          }
          const evId = `ev-${++cfg.counters.event}`;
          const tupIds = activeTuplets.length > 0 ? activeTuplets.map((t) => t.id) : undefined;
          for (const t of activeTuplets) t.eventIds.push(evId);

          const spacerDynamic = normalizeDynamics(stmt.dynamics, diagnostics);

          events.push({
            kind: 'spacer',
            id: evId,
            baseDen: currentDurationDen,
            dots: currentDots,
            duration: dur,
            beatStart: barPos,
            beamCount: 0,
            dynamic: spacerDynamic,
            tupletIds: tupIds,
            voiceId: cfg.voiceId,
            staffId: cfg.staffId,
            span: stmt.span,
          });
          if (stmt.hairpins) {
            for (const hp of stmt.hairpins) {
              rawHairpins.push({
                eventId: evId,
                kind: hp.kind,
                placement: hp.placement,
                span: hp.span,
                sourceOrder: hairpinSourceCounter++,
              });
            }
          }
          cfg.staffBudget.events += 1;
          barPos = nextBarPos;

          if (!cadenzaActive) {
            const cap = effectiveCapacity();
            const capCmp = cmp(barPos, cap);
            if (capCmp === 0) {
              pendingAutoClose = true;
            } else if (capCmp > 0) {
              diag('warning', 'IR_MEASURE_OVERFLOW', `Measure duration (${barPos.num}/${barPos.den}) exceeded time signature capacity (${cap.num}/${cap.den})`, stmt.span);
              commitMeasure('|', false, false, stmt.span);
            }
          }
          break;
        }

        case 'beamOpen': {
          if (events.length === 0) {
            diag('error', 'IR_BEAM_OPEN_WITHOUT_NOTE', 'Manual beam "[" must follow the first note or chord of the group', stmt.span);
            break;
          }
          if (openBeamStartIdx !== null) {
            diag('error', 'IR_NESTED_BEAM', 'Nested manual beam "[" is not supported', stmt.span);
            break;
          }
          const anchorIdx = events.length - 1;
          const anchorEv = events[anchorIdx]!;
          if (anchorEv.kind !== 'notes' || anchorEv.beamCount === 0) {
            diag('error', 'IR_BEAM_INVALID_START', 'Manual beam "[" can only start on an 8th, 16th, or 32nd note/chord', stmt.span);
            break;
          }
          openBeamStartIdx = anchorIdx;
          openBeamSpan = stmt.span;
          break;
        }

        case 'beamClose': {
          if (openBeamStartIdx === null) {
            diag('error', 'IR_UNMATCHED_BEAM_CLOSE', 'Unmatched manual beam "]"', stmt.span);
            break;
          }
          const endIdx = events.length - 1;
          if (endIdx === openBeamStartIdx) {
            diag('warning', 'IR_SINGLE_NOTE_BEAM', 'Single-note manual beam group ignored', stmt.span);
          } else {
            manualBeamRanges.push({ startIdx: openBeamStartIdx, endIdx });
          }
          openBeamStartIdx = null;
          openBeamSpan = null;
          break;
        }

        case 'staff':
        case 'grandStaff': {
          diag('error', 'IR_NESTED_STAFF_BLOCK', `\\${stmt.kind} cannot be nested inside a voice stream`, stmt.span);
          break;
        }
      }
    }
  };

  processStatements(stmts, ONE, []);

  discardOrphanGrace();
  const trailingTie = pendingTie as PendingTie | null;
  if (trailingTie) {
    diag('warning', 'IR_UNMATCHED_TIE', 'Trailing tie "~" at end of score has no target note', trailingTie.span);
  }
  if (activeSlurStartId !== null && activeSlurStartSpan !== null) {
    diag('warning', 'IR_UNCLOSED_SLUR', 'Unclosed slur "(" auto-closed at end of score', activeSlurStartSpan);
    if (lastNoteEventId && lastNoteEventId !== activeSlurStartId) {
      slurs.push({ fromEventId: activeSlurStartId, toEventId: lastNoteEventId });
    }
  }

  if (pendingAutoClose || events.length > 0) {
    resolvePendingPartial();
    commitMeasure('|', cadenzaActive || pendingAutoClose || eq(barPos, effectiveCapacity()));
  } else if (measures.length === 0 && cfg.allowEmptyMeasureFallback) {
    resolvePendingPartial();
    measures.push({
      index: currentMeasureGlobalIndex(),
      clef: measureClef,
      key: measureKey,
      time: measureTime,
      showClef,
      showKey,
      showTime,
      openingBarline,
      voices: [
        {
          voiceId: cfg.voiceId,
          voiceIndex: cfg.voiceIndex,
          stemRole: currentStemRole,
          events: [],
          beamGroups: [],
        },
      ],
      events: [],
      beamGroups: [],
      barline: '|',
      explicitBarline: false,
      capacityReached: false,
      ...(activePartialCap ? { isPartial: true, capacityOverride: activePartialCap } : {}),
    });
  }

  return {
    measures,
    ties,
    slurs,
    tuplets,
    rawHairpins,
    tempos,
    diagnostics,
    minEventDuration,
    endClef: currentClef,
    endKey: currentKey,
    endLastCommittedClef: lastCommittedClef,
    endLastCommittedKey: lastCommittedKey,
    endPendingClef: pendingNextClef,
    endPendingKey: pendingNextKey,
    endShowClef: showClef,
    endShowKey: showKey,
    endOpeningBarline: openingBarline,
    endTime: currentTime,
    endDurationDen: currentDurationDen,
    endDots: currentDots,
    endExplicitTimeSeen: explicitTimeSeen,
    endCadenzaActive: cadenzaActive,
    cadenzaEventIds,
  };
}

function analyzeSingleStaffStatements(
  stmts: readonly AstStatement[],
  staffId: string,
  staffIndex: number,
  counters: IdCounters
): {
  staff: StaffIR;
  rawHairpins: readonly RawHairpinDraft[];
  tempos: readonly TempoMarkIR[];
  diagnostics: Diagnostic[];
  minEventDuration: Rational | null;
} {
  const staffBudget: StaffBudget = {
    events: 0,
    eventsStopped: false,
    eventWarned: false,
    measureWarned: false,
  };
  const res = analyzeVoiceStream(stmts, {
    staffId,
    staffIndex,
    voiceId: 'v1',
    voiceIndex: 0,
    initialStemRole: 'neutral',
    startMeasureIndex: 0,
    startClef: 'treble',
    startKey: { fifths: 0, mode: 'major' },
    startTime: makeTimeSig(4, 4),
    startDurationDen: 4,
    startDots: 0,
    startShowClef: true,
    startShowKey: false,
    startShowTime: true,
    startExplicitTimeSeen: false,
    startCadenzaActive: false,
    startRelativeStack: [],
    startHighlightStack: [],
    counters,
    staffBudget,
    allowEmptyMeasureFallback: true,
  });

  return {
    staff: {
      id: staffId,
      index: staffIndex,
      measures: res.measures,
      ties: res.ties,
      slurs: res.slurs,
      tuplets: res.tuplets,
    },
    rawHairpins: res.rawHairpins,
    tempos: res.tempos,
    diagnostics: res.diagnostics,
    minEventDuration: res.minEventDuration,
  };
}

export function analyze(ast: AstDocument): ScoreIR {
  const diagnostics: Diagnostic[] = [...ast.diagnostics];
  const counters: IdCounters = {
    event: 0,
    grace: 0,
    graceBlock: 0,
    graceBeamGroup: 0,
    tuplet: 0,
    tempo: 0,
  };

  const grandNode = ast.statements.find(
    (s): s is Extract<AstStatement, { kind: 'grandStaff' }> => s.kind === 'grandStaff'
  );
  const topStaves = ast.statements.filter(
    (s): s is Extract<AstStatement, { kind: 'staff' }> => s.kind === 'staff'
  );

  let groupKind: StaffGroupKind = 'single';
  let staffNodes: readonly Extract<AstStatement, { kind: 'staff' }>[] = [];

  if (grandNode) {
    groupKind = 'grandStaff';
    staffNodes = grandNode.staves;
  } else if (topStaves.length > 0) {
    groupKind = topStaves.length > 1 ? 'stacked' : 'single';
    staffNodes = topStaves;
  }

  if (staffNodes.length > MAX_STAVES) {
    pushDiag(diagnostics, 'error', 'IR_BUDGET_EXCEEDED', `Staff count (${staffNodes.length}) exceeds maximum (${MAX_STAVES}); extra staves skipped`, staffNodes[MAX_STAVES]!.span);
    staffNodes = staffNodes.slice(0, MAX_STAVES);
  }

  let staves: StaffIR[];
  let staffRawHairpins: Array<readonly RawHairpinDraft[]>;
  let rawScoreTempos: readonly TempoMarkIR[];
  let globalMinDuration: Rational | null = null;

  if (staffNodes.length > 0) {
    const analyzed = staffNodes.map((st, idx) => {
      const staffId = st.id ?? `s${idx + 1}`;
      const res = analyzeSingleStaffStatements(st.body, staffId, idx, counters);
      diagnostics.push(...res.diagnostics);
      if (res.minEventDuration) {
        globalMinDuration = globalMinDuration
          ? minR(globalMinDuration, res.minEventDuration)
          : res.minEventDuration;
      }
      return res;
    });
    staves = analyzed.map((a) => a.staff);
    staffRawHairpins = analyzed.map((a) => a.rawHairpins);
    rawScoreTempos = analyzed[0]?.tempos ?? [];

    // Synchronize measure count, breakAfter, openingBarline, and barline strength across staves
    if (staves.length > 1) {
      const effCap = (m: MeasureIR | undefined): Rational | null =>
        m ? (m.capacityOverride ?? m.time.measureCapacity) : null;
      const anyPartial = staves.some((s) => Boolean(s.measures[0]?.isPartial));
      const firstM0 = staves[0]!.measures[0];
      const firstCap = effCap(firstM0);
      const firstIsPartial = Boolean(firstM0?.isPartial);
      const partialMismatch =
        anyPartial &&
        staves.some((s) => {
          const m0 = s.measures[0];
          const cap = effCap(m0);
          if (!m0 || !cap || !firstCap) return true;
          return !eq(cap, firstCap) || Boolean(m0.isPartial) !== firstIsPartial;
        });
      if (partialMismatch) {
        pushDiag(diagnostics, 'warning', 'IR_STAFF_PARTIAL_MISMATCH', 'Staves have mismatched measure-0 \\partial pickup capacities across multi-staff score', staffNodes[0]!.span);
      }
    }

    const maxMeasures = Math.min(MAX_MEASURES, Math.max(...staves.map((s) => s.measures.length)));
    const hasMismatch = staves.some((s) => s.measures.length !== maxMeasures);
    if (hasMismatch) {
      pushDiag(diagnostics, 'warning', 'IR_STAFF_MEASURE_MISMATCH', `Staves have unequal measure counts (${staves.map((s) => s.measures.length).join(' vs ')}); shorter staves padded`, staffNodes[0]!.span);
    }

    const paddedStaves: StaffIR[] = staves.map((s) => {
      if (s.measures.length >= maxMeasures) return s;
      const last = s.measures[s.measures.length - 1]!;
      const padded = [...s.measures];
      while (padded.length < maxMeasures) {
        padded.push({
          index: padded.length,
          clef: last.clef,
          key: last.key,
          time: last.time,
          showClef: false,
          showKey: false,
          showTime: false,
          voices: [{ voiceId: 'v1', voiceIndex: 0, stemRole: 'neutral', events: [], beamGroups: [] }],
          events: [],
          beamGroups: [],
          barline: '|',
          explicitBarline: false,
          capacityReached: true,
        });
      }
      return { ...s, measures: padded };
    });

    const syncedMeasuresByStaff: MeasureIR[][] = paddedStaves.map((s) => [...s.measures]);
    for (let mIdx = 0; mIdx < maxMeasures; mIdx++) {
      let chosenBar = { barline: '|' as BarlineKind, explicit: false };
      let anyBreak = false;
      let sharedOpening: '|:' | undefined;
      for (const sMeasures of syncedMeasuresByStaff) {
        const m = sMeasures[mIdx]!;
        chosenBar = pickStrongerBarline(chosenBar, { barline: m.barline, explicit: m.explicitBarline });
        if (m.breakAfter) anyBreak = true;
        if (m.openingBarline) sharedOpening = m.openingBarline;
      }
      for (let sIdx = 0; sIdx < syncedMeasuresByStaff.length; sIdx++) {
        const prev = syncedMeasuresByStaff[sIdx]![mIdx]!;
        syncedMeasuresByStaff[sIdx]![mIdx] = {
          ...prev,
          barline: chosenBar.barline,
          explicitBarline: chosenBar.explicit,
          openingBarline: sharedOpening,
          breakAfter: anyBreak || undefined,
        };
      }
    }

    staves = paddedStaves.map((s, idx) => ({
      ...s,
      measures: syncedMeasuresByStaff[idx]!,
    }));
  } else {
    const res = analyzeSingleStaffStatements(ast.statements, 's1', 0, counters);
    diagnostics.push(...res.diagnostics);
    globalMinDuration = res.minEventDuration;
    staves = [res.staff];
    staffRawHairpins = [res.rawHairpins];
    rawScoreTempos = res.tempos;
  }

  const hasTimedPosAtOrAfter = (mIndex: number, beat: Rational): boolean => {
    for (const st of staves) {
      for (let mi = mIndex; mi < st.measures.length; mi++) {
        const m = st.measures[mi];
        if (!m) continue;
        if (mi > mIndex) {
          if (m.events.length > 0) return true;
        } else {
          for (const ev of m.events) {
            if (cmp(ev.beatStart, beat) >= 0) return true;
          }
        }
      }
    }
    return false;
  };
  const scoreTempos: TempoMarkIR[] = [];
  for (const t of rawScoreTempos) {
    if (!hasTimedPosAtOrAfter(t.measureIndex, t.beatStart)) {
      pushDiag(diagnostics, 'warning', 'IR_STRAY_TEMPO', '\\tempo has no following timed event and was ignored', t.span);
    } else {
      scoreTempos.push(t);
    }
  }
  scoreTempos.sort((a, b) => a.measureIndex - b.measureIndex || cmp(a.beatStart, b.beatStart));

  const hairpinCounter = { next: 1 };
  staves = staves.map((s, idx) => {
    const resolvedHairpins = resolveStaffHairpins(
      s.measures,
      staffRawHairpins[idx] ?? [],
      diagnostics,
      hairpinCounter
    );
    return {
      ...s,
      ...(resolvedHairpins.length > 0 ? { hairpins: resolvedHairpins } : {}),
    };
  });

  const outPrimary = staves[0]!;
  return {
    groupKind,
    staves,
    measures: outPrimary.measures,
    ties: outPrimary.ties,
    slurs: outPrimary.slurs,
    tuplets: outPrimary.tuplets,
    ...(scoreTempos.length > 0 ? { tempos: scoreTempos } : {}),
    minEventDuration: globalMinDuration ?? rational(1, 8),
    diagnostics,
  };
}
