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
  ArpeggioAst,
  ArpeggioKind,
  ArticulationAst,
  AstDocument,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  BreathMarkKind,
  ClefName,
  Diagnostic,
  DynamicAst,
  DynamicKind,
  HairpinKind,
  MarkPlacement,
  OttavaShift,
  PedalKind,
  PitchLetter,
  Span,
  TimeSignatureSymbol,
  TremoloDiv,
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
  OrnamentIR,
  OttavaSpanIR,
  PedalMarkIR,
  PitchIR,
  RestEventIR,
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
  VoltaRegionIR,
} from './types.js';

function pushDiag(list: Diagnostic[], severity: 'error' | 'warning', code: string, message: string, span: Span): void { list.push({ severity, code, message, span }); }
function warnD(list: Diagnostic[], code: string, message: string, span: Span): void { pushDiag(list, 'warning', code, message, span); }

function makeEmptyMeasure(
  index: number,
  clef: ClefName,
  key: KeySignatureIR,
  time: TimeSignatureIR,
  voiceId = 'v1',
  voiceIndex = 0,
  stemRole: VoiceStemRole = 'neutral',
  capacityReached = true,
  extra?: {
    showClef?: boolean;
    showKey?: boolean;
    showTime?: boolean;
    openingBarline?: '|:';
    capacityOverride?: Rational;
  }
): MeasureIR {
  return {
    index,
    clef,
    key,
    time,
    showClef: extra?.showClef ?? false,
    showKey: extra?.showKey ?? false,
    showTime: extra?.showTime ?? false,
    ...(extra?.openingBarline ? { openingBarline: extra.openingBarline } : {}),
    voices: [{ voiceId, voiceIndex, stemRole, events: [], beamGroups: [] }],
    events: [],
    beamGroups: [],
    barline: '|',
    explicitBarline: false,
    capacityReached,
    ...(extra?.capacityOverride ? { isPartial: true, capacityOverride: extra.capacityOverride } : {}),
  };
}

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
      warnD(diagnostics, 'IR_CONFLICTING_ARTICULATION', `Conflicting "${item.kind}" placement; keeping ${existing.placement}`, item.span);
    } else if (existing.placement === 'auto' && item.placement !== 'auto') {
      byKind.set(item.kind, { kind: item.kind, placement: item.placement });
    }
  }
  const list = Array.from(byKind.values()).sort(
    (a, b) => ARTICULATION_ORDER[a.kind] - ARTICULATION_ORDER[b.kind]
  );
  return list.length > 0 ? list : undefined;
}

function normalizeSingleMark<K extends string>(
  raw: readonly { readonly kind: K; readonly placement: MarkPlacement; readonly span: Span }[] | undefined,
  code: string,
  pfx: string,
  diagnostics: Diagnostic[]
): { readonly kind: K; readonly placement: MarkPlacement } | undefined {
  if (!raw || raw.length === 0) return undefined;
  let chosen = { kind: raw[0]!.kind, placement: raw[0]!.placement };
  for (let i = 1; i < raw.length; i++) {
    const item = raw[i]!;
    if (item.kind !== chosen.kind) {
      warnD(diagnostics, code, `Conflicting "${pfx}${chosen.kind}" vs "${pfx}${item.kind}"`, item.span);
      continue;
    }
    if (chosen.placement !== 'auto' && item.placement !== 'auto' && chosen.placement !== item.placement) {
      warnD(diagnostics, code, `Conflicting "${pfx}${item.kind}" side; keeping ${chosen.placement}`, item.span);
    } else if (chosen.placement === 'auto' && item.placement !== 'auto') {
      chosen = { kind: chosen.kind, placement: item.placement };
    }
  }
  return chosen;
}

const normalizeDynamics = (raw: readonly DynamicAst[] | undefined, d: Diagnostic[]): DynamicIR | undefined =>
  normalizeSingleMark(raw, 'IR_CONFLICTING_DYNAMIC', '\\', d);

const normalizeOrnament = (
  raw: readonly { readonly kind: OrnamentIR['kind']; readonly placement: MarkPlacement; readonly span: Span }[] | undefined,
  d: Diagnostic[]
): OrnamentIR | undefined => normalizeSingleMark(raw, 'IR_CONFLICTING_ORNAMENT', '', d);

const normalizeSimpleKind = <T extends string | number>(
  raw: ReadonlyArray<{ readonly kind: T; readonly span: Span }> | undefined,
  code: string,
  msg: string,
  d: Diagnostic[]
): T | undefined => {
  if (!raw || raw.length === 0) return undefined;
  const kind = raw[0]!.kind;
  for (let i = 1; i < raw.length; i++) {
    if (raw[i]!.kind !== kind) warnD(d, code, msg, raw[i]!.span);
  }
  return kind;
};

const normalizeArpeggio = (
  raw: readonly ArpeggioAst[] | undefined,
  d: Diagnostic[]
): ArpeggioKind | undefined => normalizeSimpleKind(raw, 'IR_CONFLICTING_ARPEGGIO', 'Conflicting "\\arpeggio"', d);

const normalizeBreathMark = (
  raw: ReadonlyArray<{ readonly kind: BreathMarkKind; readonly span: Span }> | undefined,
  d: Diagnostic[]
): BreathMarkKind | undefined => normalizeSimpleKind(raw, 'IR_CONFLICTING_BREATH_MARK', 'Conflicting breath mark', d);

const normalizeTremolo = (
  raw: ReadonlyArray<{ readonly kind: TremoloDiv; readonly span: Span }> | undefined,
  d: Diagnostic[]
): TremoloDiv | undefined => normalizeSimpleKind(raw, 'IR_CONFLICTING_TREMOLO', 'Conflicting "\\tremolo"', d);

interface RawHairpinDraft {
  readonly eventId: string;
  readonly kind: HairpinKind;
  readonly placement: MarkPlacement;
  readonly span: Span;
  readonly sourceOrder: number;
}

interface RawPedalDraft {
  readonly eventId: string;
  readonly kind: PedalKind;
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

interface IndexedEvent {
  readonly event: MeasureEventIR;
  readonly measureIndex: number;
  readonly voiceIndex: number;
}

interface OnsetSlot {
  readonly measureIndex: number;
  readonly beatStart: Rational;
  readonly events: IndexedEvent[];
}

function buildOnsetSlots(measures: readonly MeasureIR[]): OnsetSlot[] {
  const slots: OnsetSlot[] = [];
  for (let mIdx = 0; mIdx < measures.length; mIdx++) {
    const m = measures[mIdx]!;
    const slotMap = new Map<string, OnsetSlot>();
    for (let vIdx = 0; vIdx < m.voices.length; vIdx++) {
      for (const ev of m.voices[vIdx]!.events) {
        const bKey = `${ev.beatStart.num}/${ev.beatStart.den}`;
        let slot = slotMap.get(bKey);
        if (!slot) {
          slot = { measureIndex: mIdx, beatStart: ev.beatStart, events: [] };
          slotMap.set(bKey, slot);
        }
        slot.events.push({ event: ev, measureIndex: mIdx, voiceIndex: vIdx });
      }
    }
    const measureSlots = Array.from(slotMap.values()).sort((a, b) => cmp(a.beatStart, b.beatStart));
    for (const sl of measureSlots) {
      sl.events.sort((a, b) => a.voiceIndex - b.voiceIndex);
      slots.push(sl);
    }
  }
  return slots;
}

function resolveStaffHairpins(
  measures: readonly MeasureIR[],
  rawMarks: readonly RawHairpinDraft[],
  diagnostics: Diagnostic[],
  hairpinCounter: { next: number },
  crossRepeatOut?: Array<{ startMeasure: number; endMeasure: number }>
): HairpinIR[] {
  if (rawMarks.length === 0) return [];

  const marksByEvent = new Map<string, RawHairpinDraft[]>();
  for (const mark of rawMarks) {
    const arr = marksByEvent.get(mark.eventId) ?? [];
    arr.push(mark);
    marksByEvent.set(mark.eventId, arr);
  }

  const slots = buildOnsetSlots(measures);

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
  const closeHairpin = (
    endEventId: string,
    endReason: 'stop' | 'dynamic',
    slot: OnsetSlot,
    endPlacement: MarkPlacement = 'auto',
    endDynamic?: DynamicKind,
    nextVel?: number
  ) => {
    const hp = active!;
    out.push({
      id: `hp-${hairpinCounter.next++}`,
      kind: hp.kind,
      placement: hp.placement !== 'auto' ? hp.placement : endPlacement !== 'auto' ? endPlacement : 'below',
      startMeasure: hp.startMeasure,
      startEventId: hp.startEventId,
      startBeat: hp.startBeat,
      endMeasure: slot.measureIndex,
      endEventId,
      endBeat: slot.beatStart,
      startDynamic: hp.startDynamic,
      ...(endDynamic !== undefined ? { endDynamic } : {}),
      endReason,
      highlightTag: hp.highlightTag,
    });
    steadyVel =
      nextVel ??
      Math.max(0.24, Math.min(1.0, hp.startVel + (hp.kind === 'cresc' ? HAIRPIN_FALLBACK_DELTA : -HAIRPIN_FALLBACK_DELTA)));
    active = null;
  };

  for (const slot of slots) {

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
        crossRepeatOut?.push({ startMeasure: active.startMeasure, endMeasure: slot.measureIndex });
        warnD(diagnostics, 'IR_HAIRPIN_CROSSES_REPEAT', 'Hairpin crosses repeat barline; ignored', slotStops[0]?.mark.span ?? active.span);
        active = null;
        if (slotStops.length > 0) consumedStop = true;
      } else if (beatDyn?.kind === 'fp') {
        if (slotStops.length > 0) {
          consumedStop = true;
          closeHairpin(slotStops[0]!.item.event.id, 'stop', slot);
        } else {
          warnD(diagnostics, 'IR_HAIRPIN_FP_CONFLICT', '\\fp inside hairpin without "\\!"', dynIndexed!.event.span);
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
          warnD(diagnostics, 'IR_HAIRPIN_SIDE_CONFLICT', `Hairpin (${active.placement}) != dynamic (${endPlacement})`, hasStop ? slotStops[0]!.mark.span : dynIndexed!.event.span);
          active = null;
        } else if (isSteadyEnd) {
          const targetVel = HAIRPIN_STEADY_VELOCITIES[beatDyn!.kind];
          const contradicts =
            active.kind === 'cresc'
              ? targetVel < active.startVel - 1e-9
              : targetVel > active.startVel + 1e-9;
          if (contradicts) {
            warnD(diagnostics, 'IR_HAIRPIN_CONTRADICTORY_DYNAMIC', `Hairpin "\\${active.kind === 'cresc' ? '<' : '>'}" opposes "\\${beatDyn!.kind}"`, dynIndexed!.event.span);
            active = null;
          } else {
            closeHairpin(endEv.id, 'dynamic', slot, endPlacement, beatDyn!.kind, targetVel);
          }
        } else {
          closeHairpin(endEv.id, 'stop', slot);
        }
      }
    } else if (slotStops.length > 0 && slotStarts.length === 0) {
      warnD(diagnostics, 'IR_HAIRPIN_UNMATCHED_STOP', 'Unmatched "\\!" ignored', slotStops[0]!.mark.span);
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
            warnD(diagnostics, 'IR_HAIRPIN_SIDE_CONFLICT', `Voice hairpin side conflict; keeping ${winner.mark.placement}`, other.mark.span);
          }
        } else {
          warnD(diagnostics, 'IR_HAIRPIN_OVERLAP', 'Overlapping hairpin ignored', other.mark.span);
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
        warnD(diagnostics, 'IR_HAIRPIN_OVERLAP', 'Hairpin already open', winner.mark.span);
      } else if (beatDyn?.kind === 'fp') {
        warnD(diagnostics, 'IR_HAIRPIN_FP_CONFLICT', 'Hairpin cannot start on \\fp', winner.mark.span);
      } else if (slotStops.length > 0 && !consumedStop) {
        warnD(diagnostics, 'IR_HAIRPIN_ZERO_DURATION', 'Zero-duration hairpin ignored', winner.mark.span);
      } else {
        const startDyn =
          beatDyn && HAIRPIN_STEADY_DYNAMICS.has(beatDyn.kind) ? beatDyn.kind : undefined;
        const dynSide: MarkPlacement = startDyn ? beatDyn!.placement : 'auto';
        if (
          inheritedCrossVoiceSide !== 'auto' &&
          dynSide !== 'auto' &&
          inheritedCrossVoiceSide !== dynSide
        ) {
          warnD(diagnostics, 'IR_HAIRPIN_SIDE_CONFLICT', `Hairpin (${inheritedCrossVoiceSide}) != dynamic (${dynSide})`, winner.mark.span);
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
    warnD(diagnostics, 'IR_HAIRPIN_UNCLOSED', 'Unclosed hairpin ignored', active.span);
  }

  return out;
}

function resolveStaffPedals(
  measures: readonly MeasureIR[],
  rawMarks: readonly RawPedalDraft[],
  diagnostics: Diagnostic[],
  pedalCounter: { next: number }
): PedalMarkIR[] {
  if (rawMarks.length === 0) return [];
  const marksByEvent = new Map<string, RawPedalDraft[]>();
  for (const mark of rawMarks) {
    const arr = marksByEvent.get(mark.eventId) ?? [];
    arr.push(mark);
    marksByEvent.set(mark.eventId, arr);
  }

  const out: PedalMarkIR[] = [];
  let pedalDown = false;

  for (const slot of buildOnsetSlots(measures)) {
    const rawSlot: Array<{ mark: RawPedalDraft; eventId: string; voiceIndex: number }> = [];
    for (const item of slot.events) {
      for (const mark of marksByEvent.get(item.event.id) ?? []) {
        rawSlot.push({ mark, eventId: item.event.id, voiceIndex: item.voiceIndex });
      }
    }
    if (rawSlot.length === 0) continue;
    rawSlot.sort((a, b) => a.voiceIndex - b.voiceIndex || a.mark.sourceOrder - b.mark.sourceOrder);

    const deduped: Array<{ mark: RawPedalDraft; eventId: string }> = [];
    const seenKinds = new Set<PedalKind>();
    for (const entry of rawSlot) {
      if (seenKinds.has(entry.mark.kind)) {
        warnD(diagnostics, 'IR_PEDAL_DUPLICATE', `Duplicate \\sustain${entry.mark.kind === 'on' ? 'On' : 'Off'} ignored`, entry.mark.span);
        continue;
      }
      seenKinds.add(entry.mark.kind);
      deduped.push(entry);
    }

    if (deduped.length === 2 && deduped[0]!.mark.kind === 'on' && deduped[1]!.mark.kind === 'off') {
      warnD(diagnostics, 'IR_PEDAL_ZERO_DURATION', 'Zero-duration sustain pedal ignored', deduped[0]!.mark.span);
      continue;
    }

    for (const { mark, eventId } of deduped) {
      if (mark.kind === 'off') {
        if (!pedalDown) {
          warnD(diagnostics, 'IR_PEDAL_UNMATCHED_OFF', 'Unmatched \\sustainOff ignored', mark.span);
          continue;
        }
        out.push({ id: `ped-${pedalCounter.next++}`, kind: 'off', measureIndex: slot.measureIndex, eventId, beatStart: slot.beatStart });
        pedalDown = false;
      } else {
        out.push({ id: `ped-${pedalCounter.next++}`, kind: 'on', measureIndex: slot.measureIndex, eventId, beatStart: slot.beatStart });
        pedalDown = true;
      }
    }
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
  const map = { c: 0, d: 0, e: 0, f: 0, g: 0, a: 0, b: 0 } as Record<PitchLetter, -1 | 0 | 1>;
  const order = fifths > 0 ? SHARP_ORDER : FLAT_ORDER;
  const val = fifths > 0 ? 1 : -1;
  for (let i = 0; i < Math.min(7, Math.abs(fifths)); i++) map[order[i]!] = val;
  return map;
}

export function beamCountForBaseDen(baseDen: BaseDurationDen): 0 | 1 | 2 | 3 {
  return baseDen === 8 ? 1 : baseDen === 16 ? 2 : baseDen === 32 ? 3 : 0;
}

export function tremoloStrokeCount(baseDen: BaseDurationDen, div: TremoloDiv): number {
  return (div === 8 ? 1 : div === 16 ? 2 : 3) - beamCountForBaseDen(baseDen);
}

function durationToRational(baseDen: BaseDurationDen, dots: 0 | 1 | 2): Rational {
  const base = rational(1, baseDen);
  return dots === 0 ? base : mul(base, dots === 1 ? rational(3, 2) : rational(7, 4));
}

function makeTimeSig(
  numerator: number,
  denominator: number,
  symbol: TimeSignatureSymbol = 'numeric'
): TimeSignatureIR {
  const cap = tryRational(numerator, denominator);
  return cap
    ? { numerator, denominator, measureCapacity: cap, symbol }
    : { numerator: 4, denominator: 4, measureCapacity: rational(4, 4), symbol };
}

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

function getBeatBoundaries(time: TimeSignatureIR): Rational[] {
  const cap = time.measureCapacity;
  const { numerator, denominator } = time;
  if (numerator === 4 && denominator === 4) {
    return [rational(1, 4), rational(1, 2), rational(3, 4)];
  }
  const beat =
    denominator === 8 && numerator % 3 === 0 && numerator >= 3
      ? rational(3, 8)
      : tryRational(1, isPowerOfTwo(denominator) ? denominator : cap.den);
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

type PitchAccMeta = '!' | '?' | 'crossBar' | 'sameBar';

function stepPitchAcc(
  rs: ReadonlyMap<number, number>,
  rc: ReadonlyMap<number, Alteration>,
  ws: Map<number, number>,
  wc: Map<number, Alteration>,
  keyMap: Record<PitchLetter, Alteration>,
  dp: number,
  letter: PitchLetter,
  alter: Alteration,
  meta: PitchAccMeta | undefined,
  conflict: boolean
): [Alteration | null, boolean | undefined] {
  if (meta === '!' || meta === '?') {
    ws.set(dp, alter);
    wc.delete(dp);
    return [alter, meta === '?' ? true : undefined];
  }
  if (meta === 'crossBar') {
    wc.set(dp, alter);
    return [null, undefined];
  }
  if (meta === 'sameBar') return [null, undefined];
  const car = rc.get(dp);
  wc.delete(dp);
  if (conflict) {
    ws.set(dp, 99);
    return [alter, undefined];
  }
  const exp = rs.get(dp) ?? keyMap[letter];
  if (alter !== exp || (car !== undefined && alter !== car)) {
    ws.set(dp, alter);
    return [alter, alter === exp ? true : undefined];
  }
  return [null, undefined];
}

function reconcilePolyphonyAccidentals(
  v1: MeasureEventIR[],
  v2: MeasureEventIR[],
  fifths: number,
  pitchMeta: WeakMap<PitchIR, PitchAccMeta>
): void {
  const keyMap = computeKeyMap(fifths);
  const barState = new Map<number, number>();
  const courtesy = new Map<number, Alteration>();
  const items: Array<{ arr: MeasureEventIR[]; idx: number; ev: NoteOrChordEventIR; v: number }> = [];
  const collect = (arr: MeasureEventIR[], v: number) =>
    arr.forEach((ev, idx) => ev.kind === 'notes' && items.push({ arr, idx, ev, v }));
  collect(v1, 0);
  collect(v2, 1);
  if (items.length === 0) return;
  items.sort((a, b) => cmp(a.ev.beatStart, b.ev.beatStart) || a.v - b.v);

  const upd = (p: PitchIR, rs: ReadonlyMap<number, number>, rc: ReadonlyMap<number, Alteration>, conflict: boolean): PitchIR => {
    const m = pitchMeta.get(p);
    const [d, c] = stepPitchAcc(rs, rc, barState, courtesy, keyMap, p.diatonicPitch, p.letter, p.alter, m, conflict);
    if (d === p.displayedAccidental && c === p.cautionary) return p;
    const np: PitchIR = { ...p, displayedAccidental: d, cautionary: c };
    if (m) pitchMeta.set(np, m);
    return np;
  };
  const markClash = (seen: Map<number, number>): void => {
    for (const [dp, v] of seen) {
      if (v === 99) {
        barState.set(dp, 99);
        courtesy.delete(dp);
      }
    }
  };
  const recordAlters = (seen: Map<number, number>, pitches: readonly PitchIR[]): void => {
    for (const p of pitches) {
      const dp = p.diatonicPitch;
      seen.set(dp, seen.has(dp) && seen.get(dp) !== p.alter ? 99 : p.alter);
    }
  };

  for (let i = 0; i < items.length; ) {
    const beat = items[i]!.ev.beatStart;
    let j = i + 1;
    while (j < items.length && eq(items[j]!.ev.beatStart, beat)) j++;

    let maxG = 0;
    const nextGrace = new Array<GraceEventIR[] | undefined>(j - i);
    for (let k = i; k < j; k++) {
      const gp = items[k]!.ev.gracePrefix;
      if (gp) {
        if (gp.length > maxG) maxG = gp.length;
        nextGrace[k - i] = [...gp];
      }
    }
    for (let step = 0; step < maxG; step++) {
      const seenG = new Map<number, number>();
      for (let k = i; k < j; k++) {
        const gpArr = nextGrace[k - i];
        const gIdx = gpArr ? gpArr.length - maxG + step : -1;
        if (gIdx >= 0) recordAlters(seenG, gpArr![gIdx]!.notes);
      }
      const grs = new Map(barState);
      const grc = new Map(courtesy);
      for (let k = i; k < j; k++) {
        const gpArr = nextGrace[k - i];
        const gIdx = gpArr ? gpArr.length - maxG + step : -1;
        if (gIdx >= 0) {
          const g = gpArr![gIdx]!;
          gpArr![gIdx] = { ...g, notes: g.notes.map((p) => upd(p, grs, grc, seenG.get(p.diatonicPitch) === 99)) };
        }
      }
      markClash(seenG);
    }

    const seen = new Map<number, number>();
    for (let k = i; k < j; k++) recordAlters(seen, items[k]!.ev.notes);
    const rs = new Map(barState);
    const rc = new Map(courtesy);
    for (let k = i; k < j; k++) {
      const it = items[k]!;
      const gp = nextGrace[k - i];
      it.arr[it.idx] = {
        ...it.ev,
        ...(gp ? { gracePrefix: gp } : {}),
        notes: it.ev.notes.map((p) => upd(p, rs, rc, seen.get(p.diatonicPitch) === 99)),
      };
    }
    markClash(seen);
    i = j;
  }
}

interface RawVoltaMarker {
  readonly measureIndex: number;
  readonly ending: 0 | 1 | 2;
  readonly span: Span;
}

function scanRepeatDepth(
  measures: readonly MeasureIR[],
  markNested: (msg: string) => void
): Array<number | null> {
  const startForMeasure: Array<number | null> = new Array(measures.length).fill(null);
  let depth = 0;
  let curStart: number | null = null;
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i]!;
    if (m.openingBarline === '|:') {
      if (depth > 0) markNested('Nested repeats unsupported');
      depth += 1;
      curStart = i;
    }
    startForMeasure[i] = depth > 0 ? curStart : null;
    if (m.barline === ':|') {
      if (depth > 0 && --depth === 0) curStart = null;
    } else if (m.barline === '|:' || m.barline === ':|:') {
      if (m.barline === '|:' && depth > 0) markNested('Nested repeats unsupported');
      if (m.barline === ':|:' && depth > 0) depth -= 1;
      depth += 1;
      curStart = i + 1;
    }
  }
  return startForMeasure;
}

function scanRepeatOverlap(
  measures: readonly MeasureIR[],
  validEnd2: ReadonlySet<number>,
  markNested: (msg: string) => void
): void {
  let hadClose = false;
  for (let i = 0; i < measures.length; i++) {
    const m = measures[i]!;
    if (m.openingBarline === '|:') hadClose = false;
    if (m.barline === ':|') {
      if (hadClose) markNested('Overlapping repeats unsupported');
      hadClose = true;
    } else if (m.barline === '|:') {
      hadClose = false;
    } else if (m.barline === ':|:') {
      if (hadClose && !validEnd2.has(i)) markNested('Overlapping repeats unsupported');
      hadClose = false;
    }
  }
}

function resolveScoreRepeats(
  staves: readonly StaffIR[],
  rawVoltas: readonly RawVoltaMarker[],
  diagnostics: Diagnostic[],
  rawTopCount: number,
  explicitSigMeasures: ReadonlySet<number>,
  crossRepeatHairpins: readonly { readonly startMeasure: number; readonly endMeasure: number }[],
  staffInvalidRepeat: boolean,
  authoredMeasures?: readonly (readonly MeasureIR[])[]
): { readonly voltas: readonly VoltaRegionIR[]; readonly hasInvalidRepeats: boolean } {
  const refMeasures = staves[0]?.measures ?? [];
  const mCount = refMeasures.length;
  if (mCount === 0) return { voltas: [], hasInvalidRepeats: staffInvalidRepeat };
  const topLimit = Math.min(mCount, rawTopCount);
  const fallbackSpan: Span = refMeasures[0]?.events[0]?.span ?? {
    start: { line: 1, column: 1, offset: 0 },
    end: { line: 1, column: 1, offset: 0 },
  };
  const warnV = (code: string, msg: string, sp: Span = fallbackSpan): null => {
    warnD(diagnostics, code, msg, sp);
    return null;
  };
  const isRepBar = (b: BarlineKind) => b === ':|' || b === '|:' || b === ':|:';
  const isCloseBar = (b: BarlineKind) => b === '||' || b === '|.' || b === ':|:';

  let hasInvalidRepeats = staffInvalidRepeat;
  let nestedWarned = staffInvalidRepeat;
  const markNested = (msg: string): void => {
    hasInvalidRepeats = true;
    if (!nestedWarned) {
      nestedWarned = true;
      warnV('IR_NESTED_REPEAT', msg);
    }
  };

  if (authoredMeasures) {
    for (const ms of authoredMeasures) scanRepeatDepth(ms, markNested);
  }
  const startForMeasure = scanRepeatDepth(refMeasures, markNested);

  const voltas: VoltaRegionIR[] = [];
  if (rawVoltas.length > 0) {
    const evM = new Map<string, number>();
    for (const st of staves) for (const m of st.measures) for (const ev of m.events) evM.set(ev.id, m.index);
    let voltaCounter = 1;

    const finalize = (s1: number, s2: number, e2: number, closed2: boolean, sp1: Span, sp2: Span): VoltaRegionIR | null => {
      if (s1 < 0 || s1 >= topLimit || s2 <= s1 || s2 >= topLimit || e2 < s2 || e2 >= topLimit) {
        return warnV('IR_VOLTA_EMPTY_ENDING', 'Volta ending needs >= 1 measure', sp2);
      }
      const rStart = startForMeasure[s1];
      if (rStart == null) return warnV('IR_VOLTA_MISSING_REPEAT_START', '\\volta 1 requires "|:" or ":|:"', sp1);
      if (rStart >= s1) return warnV('IR_VOLTA_NO_COMMON_BAR', 'Need >= 1 common bar before \\volta 1', sp1);
      const e1 = s2 - 1;
      if (refMeasures[e1]!.barline !== ':|') return warnV('IR_VOLTA_MISSING_REPEAT_END', '\\volta 1 must end with ":|"', sp1);

      for (let k = rStart; k <= e2; k++) {
        const mk = refMeasures[k]!;
        if (k > rStart && mk.openingBarline === '|:') return warnV('IR_VOLTA_NESTED_IN_ENDING', 'Nested "|:" in volta', sp1);
        if (k < e1 && isRepBar(mk.barline)) return warnV('IR_VOLTA_NESTED_IN_ENDING', 'Unexpected repeat bar in \\volta 1', sp1);
        if (k >= s2 && k < e2 && isRepBar(mk.barline)) return warnV('IR_VOLTA_NESTED_IN_ENDING', 'Unexpected repeat bar in \\volta 2', sp2);
        if (k === e2 && (mk.barline === ':|' || mk.barline === '|:')) return warnV('IR_VOLTA_NESTED_IN_ENDING', '\\volta 2 cannot end with ":|" or "|:"', sp2);
      }

      for (let k = s1; k <= e1; k++) {
        if (explicitSigMeasures.has(k)) return warnV('IR_VOLTA_SIG_CHANGE_IN_ENDING1', 'Sig change disallowed in \\volta 1', sp1);
      }

      const cross = (a: number | undefined, b: number | undefined) =>
        a !== undefined && b !== undefined && a >= s1 && a <= e1 && b >= s2;

      if (crossRepeatHairpins.some((h) => cross(h.startMeasure, h.endMeasure))) {
        return warnV('IR_VOLTA_CURVE_CROSSING', 'Curves cannot cross \\volta 1 into \\volta 2', sp1);
      }

      for (const st of staves) {
        const refB = st.measures[s1 - 1]!;
        for (let k = s1; k <= e1; k++) {
          const mk = st.measures[k]!;
          if (mk.key.fifths !== refB.key.fifths || mk.key.mode !== refB.key.mode || mk.time.numerator !== refB.time.numerator || mk.time.denominator !== refB.time.denominator || mk.showKey || mk.showTime) {
            return warnV('IR_VOLTA_SIG_CHANGE_IN_ENDING1', 'Sig change disallowed in \\volta 1', sp1);
          }
        }
        if (st.ties.some((l) => cross(evM.get(l.fromEventId), evM.get(l.toEventId))) || st.slurs.some((l) => cross(evM.get(l.fromEventId), evM.get(l.toEventId))) || (st.hairpins ?? []).some((h) => cross(h.startMeasure, h.endMeasure))) {
          return warnV('IR_VOLTA_CURVE_CROSSING', 'Curves cannot cross \\volta 1 into \\volta 2', sp1);
        }
      }

      return { id: `vlt-${voltaCounter++}`, repeatStartMeasure: rStart, ending1Start: s1, ending1End: e1, ending2Start: s2, ending2End: e2, ending2Closed: closed2 };
    };

    const findClose = (from: number, toEx: number): number => {
      for (let i = from; i < Math.min(toEx, topLimit); i++) if (isCloseBar(refMeasures[i]!.barline)) return i;
      return -1;
    };
    const close2 = (p: { s1: number; s2: number; sp1: Span; sp2: Span }, endIdx: number, closed: boolean): void => {
      const reg = finalize(p.s1, p.s2, endIdx, closed, p.sp1, p.sp2);
      if (reg) voltas.push(reg);
    };

    let p1: { m: number; sp: Span } | null = null;
    let p2: { s1: number; s2: number; sp1: Span; sp2: Span } | null = null;
    let lastEnd2 = -2;

    for (const mk of [...rawVoltas].sort((a, b) => a.measureIndex - b.measureIndex)) {
      if (p2) {
        const cIdx = findClose(p2.s2, mk.measureIndex);
        if (cIdx >= 0 && (mk.ending !== 0 || cIdx < mk.measureIndex - 1)) {
          close2(p2, cIdx, true);
          lastEnd2 = cIdx;
          p2 = null;
        }
      }
      if (mk.ending === 1) {
        if (p2) { warnV('IR_VOLTA_UNCLOSED_ENDING2', 'Unclosed \\volta 2 before \\volta 1', p2.sp2); p2 = null; }
        if (p1) warnV('IR_VOLTA_MISSING_ENDING2', '\\volta 1 missing \\volta 2', p1.sp);
        p1 = { m: mk.measureIndex, sp: mk.span };
      } else if (mk.ending === 2) {
        if (p2) { warnV('IR_VOLTA_DUPLICATE_ENDING2', 'Duplicate \\volta 2', mk.span); continue; }
        if (!p1) { warnV('IR_VOLTA_MISSING_ENDING1', '\\volta 2 needs \\volta 1', mk.span); continue; }
        if (mk.measureIndex <= p1.m) { warnV('IR_VOLTA_EMPTY_ENDING', '\\volta 1 needs >= 1 bar', p1.sp); p1 = null; continue; }
        p2 = { s1: p1.m, s2: mk.measureIndex, sp1: p1.sp, sp2: mk.span };
        p1 = null;
      } else {
        if (p1) { warnV('IR_VOLTA_MISSING_ENDING2', '\\volta 1 missing \\volta 2', mk.span); p1 = null; }
        if (p2) {
          if (mk.measureIndex <= p2.s2) { warnV('IR_VOLTA_EMPTY_ENDING', '\\volta 2 needs >= 1 bar', p2.sp2); p2 = null; continue; }
          const early = findClose(p2.s2, mk.measureIndex);
          const e2 = early >= 0 ? early : mk.measureIndex - 1;
          close2(p2, e2, true);
          lastEnd2 = e2;
          p2 = null;
        } else if (lastEnd2 !== mk.measureIndex - 1) {
          warnV('IR_VOLTA_UNEXPECTED_END', '\\volta 0 has no open \\volta 2', mk.span);
        }
      }
    }
    if (p1) warnV('IR_VOLTA_MISSING_ENDING2', '\\volta 1 missing \\volta 2', p1.sp);
    if (p2) {
      if (p2.s2 >= topLimit) warnV('IR_VOLTA_EMPTY_ENDING', '\\volta 2 has no measures', p2.sp2);
      else {
        const cIdx = findClose(p2.s2, topLimit);
        close2(p2, cIdx >= 0 ? cIdx : topLimit - 1, cIdx >= 0);
      }
    }
  }

  const validVoltaEnd2 = new Set(voltas.map((v) => v.ending2End));
  if (authoredMeasures) {
    for (const ms of authoredMeasures) scanRepeatOverlap(ms, validVoltaEnd2, markNested);
  }
  scanRepeatOverlap(refMeasures, validVoltaEnd2, markNested);
  return { voltas, hasInvalidRepeats };
}

interface IdCounters {
  event: number;
  grace: number;
  graceBlock: number;
  graceBeamGroup: number;
  tuplet: number;
  tempo: number;
  ottava: number;
  readonly pitchMeta: WeakMap<PitchIR, PitchAccMeta>;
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
  readonly inTuplet?: boolean;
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
  readonly startOttavaShift?: OttavaShift;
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
  readonly rawPedals: RawPedalDraft[];
  readonly tempos: TempoMarkIR[];
  readonly rawVoltas: RawVoltaMarker[];
  readonly ottavas: OttavaSpanIR[];
  readonly sigChangeMeasures: ReadonlySet<number>;
  readonly hasInvalidRepeat: boolean;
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
  readonly endShowTime: boolean;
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
  const warn = (c: string, m: string, s: Span): void => diag('warning', c, m, s);
  const err = (c: string, m: string, s: Span): void => diag('error', c, m, s);
  const measures: MeasureIR[] = [];
  const ties: TieLinkIR[] = [];
  const slurs: SlurLinkIR[] = [];
  const tuplets: TupletIR[] = [];
  const rawHairpins: RawHairpinDraft[] = [];
  const rawPedals: RawPedalDraft[] = [];
  const tempos: TempoMarkIR[] = [];
  const rawVoltas: RawVoltaMarker[] = [];
  const ottavas: OttavaSpanIR[] = [];
  const sigChangeMeasures = new Set<number>();
  let hasInvalidRepeat = false;
  const seenTempoKeys = new Set<string>();
  let hairpinSourceCounter = 0;
  let pedalSourceCounter = 0;
  let currentOttava: OttavaShift = cfg.startOttavaShift ?? 0;
  let openOttava: {
    shift: -1 | 1;
    startMeasure: number;
    startEventId: string;
    endMeasure: number;
    endEventId: string;
  } | null = null;
  const touchOttava = (mIdx: number, eventId: string): void => {
    if (currentOttava === 0) return;
    if (!openOttava) {
      openOttava = {
        shift: currentOttava,
        startMeasure: mIdx,
        startEventId: eventId,
        endMeasure: mIdx,
        endEventId: eventId,
      };
    } else {
      openOttava.endMeasure = mIdx;
      openOttava.endEventId = eventId;
    }
  };
  const closeOttava = (): void => {
    if (!openOttava) return;
    ottavas.push({ id: `ott-${++cfg.counters.ottava}`, ...openOttava });
    openOttava = null;
  };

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
  let pendingTimeDirective = false;
  let openingBarline: '|:' | undefined;

  let events: MeasureEventIR[] = [];
  let manualBeamRanges: Array<{ startIdx: number; endIdx: number }> = [];
  let openBeamStartIdx: number | null = null;
  let openBeamSpan: Span | null = null;
  let barPos: Rational = cfg.startBarPos ?? ZERO;
  let pendingAutoClose = false;
  let pendingBreakAfter = false;
  let barState = new Map<number, number>();
  let pendingCourtesyAfterTie = new Map<number, Alteration>();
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
    readonly ottavaShift?: -1 | 1;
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
      err('IR_INVALID_PARTIAL', `Pickup ${capacity.num}/${capacity.den} >= ${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den}`, span);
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
    pendingCourtesyAfterTie = new Map<number, Alteration>();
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
    pendingTimeDirective = false;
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
        err('IR_BUDGET_EXCEEDED', `Measure count > ${MAX_MEASURES}`,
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
      warn('IR_UNCLOSED_BEAM', 'Unclosed "[" auto-closed', openBeamSpan);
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
      warn('IR_ORPHAN_GRACE', 'Orphan grace group skipped', pendingGrace[0]!.span);
      pendingGrace = [];
      graceOverflowWarned = false;
    }
  };

  const hasEventBudget = (span: Span): boolean => {
    if (cfg.staffBudget.events < MAX_EVENTS_PER_STAFF) return true;
    if (!cfg.staffBudget.eventWarned) {
      cfg.staffBudget.eventWarned = true;
      err('IR_BUDGET_EXCEEDED', `Event limit (${MAX_EVENTS_PER_STAFF}) exceeded`, span);
    }
    cfg.staffBudget.eventsStopped = true;
    return false;
  };

  const recordHairpins = (
    eventId: string,
    hairpins: readonly { kind: HairpinKind; placement: MarkPlacement; span: Span }[] | undefined
  ): void => {
    if (!hairpins) return;
    for (const hp of hairpins) {
      rawHairpins.push({
        eventId,
        kind: hp.kind,
        placement: hp.placement,
        span: hp.span,
        sourceOrder: hairpinSourceCounter++,
      });
    }
  };

  const recordPedals = (
    eventId: string,
    pedals: readonly { kind: PedalKind; span: Span }[] | undefined
  ): void => {
    if (!pedals) return;
    for (const pd of pedals) {
      rawPedals.push({
        eventId,
        kind: pd.kind,
        span: pd.span,
        sourceOrder: pedalSourceCounter++,
      });
    }
  };

  const advanceTimedBarPos = (nextBarPos: Rational, span: Span, passSpanOnOverflow: boolean): void => {
    cfg.staffBudget.events += 1;
    barPos = nextBarPos;
    if (!cadenzaActive) {
      const cap = effectiveCapacity();
      const capCmp = cmp(barPos, cap);
      if (capCmp === 0) {
        pendingAutoClose = true;
      } else if (capCmp > 0) {
        warn('IR_MEASURE_OVERFLOW', `Measure duration ${barPos.num}/${barPos.den} > ${cap.num}/${cap.den}`, span);
        commitMeasure('|', false, false, passSpanOnOverflow ? span : undefined);
      }
    }
  };

  const buildRestAnnotations = (
    aboveLabels?: readonly string[],
    belowLabels?: readonly string[]
  ) =>
    (aboveLabels && aboveLabels.length > 0) || (belowLabels && belowLabels.length > 0)
      ? { above: aboveLabels ?? [], below: belowLabels ?? [], fingerings: [] }
      : undefined;

  let extremePitchWarned = false;
  const resolveAstPitch = (p: AstPitch, updateRel: boolean): AstPitch => {
    if (relativeStack.length === 0) {
      if (p.octave < MIN_RELATIVE_OCTAVE || p.octave > MAX_RELATIVE_OCTAVE) {
        const clampedOct = Math.max(MIN_RELATIVE_OCTAVE, Math.min(MAX_RELATIVE_OCTAVE, p.octave));
        if (!extremePitchWarned) {
          extremePitchWarned = true;
          warn('IR_EXTREME_PITCH_CLAMPED', `Octave (${p.octave}) clamped`, p.span);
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
      warn('IR_EXTREME_PITCH_CLAMPED', `Relative octave (${rawOct}) clamped`, p.span);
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
      err('IR_BUDGET_EXCEEDED', `Chord notes (${rawPitches.length}) > ${MAX_NOTES_PER_CHORD}`, rawPitches[MAX_NOTES_PER_CHORD]!.span);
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
          warn('IR_DUPLICATE_CHORD_NOTE', 'Duplicate chord pitch collapsed', p.span);
        } else {
          err('IR_CONFLICTING_CHORD_ALTER', 'Conflicting chord pitch alterations', p.span);
        }
        continue;
      }
      seenDiatonic.set(dp, p.alter);
      deduped.push(p);
    }
    return deduped;
  };

  const buildPitchIR = (
    p: AstPitch,
    tieKind: 'none' | 'crossBar' | 'sameBar',
    fallbackHighlight?: string
  ): PitchIR => {
    const diatonicPitch = p.octave * 7 + LETTER_INDEX[p.letter];
    const midi = (p.octave + 1) * 12 + LETTER_SEMITONE[p.letter] + p.alter;
    const meta: PitchAccMeta | undefined = p.forcedAccidental ?? (tieKind !== 'none' ? tieKind : undefined);
    const [displayedAccidental, cautionary] = stepPitchAcc(
      barState,
      pendingCourtesyAfterTie,
      barState,
      pendingCourtesyAfterTie,
      measureKeyMap,
      diatonicPitch,
      p.letter,
      p.alter,
      meta,
      false
    );
    const pitch: PitchIR = {
      letter: p.letter,
      alter: p.alter,
      octave: p.octave,
      diatonicPitch,
      midi,
      displayedAccidental,
      cautionary,
      highlight: p.highlight ?? fallbackHighlight,
    };
    if (meta) cfg.counters.pitchMeta.set(pitch, meta);
    return pitch;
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
      if (st.kind === 'note' || st.kind === 'chord') {
        if (
          (st.articulations && st.articulations.length > 0) ||
          (st.ornaments && st.ornaments.length > 0) ||
          (st.dynamics && st.dynamics.length > 0) ||
          (st.hairpins && st.hairpins.length > 0) ||
          (st.pedals && st.pedals.length > 0) ||
          (st.arpeggios && st.arpeggios.length > 0) ||
          (st.breathMarks && st.breathMarks.length > 0) ||
          (st.tremolos && st.tremolos.length > 0)
        ) {
          warn('IR_UNSUPPORTED_GRACE_MARK', `Marks on grace ${st.kind}s unsupported`, st.span);
        }
        if (st.duration) {
          state.gDen = st.duration.baseDen;
          state.gDots = st.duration.dots;
        }
        if (pendingGrace.length >= MAX_GRACE_PER_HOST) {
          if (!graceOverflowWarned) {
            graceOverflowWarned = true;
            err('IR_BUDGET_EXCEEDED', `Grace notes > ${MAX_GRACE_PER_HOST}`, st.span);
          }
          continue;
        }
        const rawPitches =
          st.kind === 'note' ? [resolveAstPitch(st.pitch, true)] : dedupChordPitches(st.pitches);
        if (rawPitches.length > 0) {
          pendingGrace.push({
            acciaccatura,
            graceBlockId: state.blockId,
            rawPitches,
            baseDen: state.gDen,
            dots: state.gDots,
            ...(currentOttava !== 0 ? { ottavaShift: currentOttava } : {}),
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
          err('IR_BEAM_OPEN_WITHOUT_NOTE', 'Grace "[" must follow a note', st.span);
        } else if (state.openStartIdx !== null) {
          err('IR_NESTED_BEAM', 'Nested grace "[" unsupported', st.span);
        } else {
          const anchor = pendingGrace[pendingGrace.length - 1]!;
          if (beamCountForBaseDen(anchor.baseDen) === 0) {
            err('IR_BEAM_INVALID_START', 'Grace "[" requires <= 8th', st.span);
          } else {
            state.openStartIdx = pendingGrace.length - 1;
            state.openSpan = st.span;
          }
        }
      } else if (st.kind === 'beamClose') {
        if (state.openStartIdx === null) {
          err('IR_UNMATCHED_BEAM_CLOSE', 'Unmatched grace "]"', st.span);
        } else {
          const endIdx = pendingGrace.length - 1;
          if (endIdx <= state.openStartIdx) {
            warn('IR_SINGLE_NOTE_BEAM', 'Single-note grace beam ignored', st.span);
          } else {
            state.manualRanges.push({ startIdx: state.openStartIdx, endIdx });
          }
          state.openStartIdx = null;
          state.openSpan = null;
        }
      } else if (st.kind === 'tempo') {
        warn('IR_TEMPO_INVALID_CONTEXT', '\\tempo invalid in grace', st.span);
      } else if (st.kind === 'ottava') {
        warn('IR_UNSUPPORTED_GRACE_MARK', '\\ottava invalid in grace', st.span);
      } else {
        warn('IR_INVALID_GRACE_CONTENT', 'Only notes/chords allowed in grace', st.span);
      }
    }
  };

  const finalizeGraceBlockBeams = (state: GraceBlockState, fallbackSpan: Span): void => {
    if (state.openStartIdx !== null) {
      err('IR_UNCLOSED_BEAM', 'Unclosed grace "["', state.openSpan ?? fallbackSpan);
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

  const handlePolyphony = (
    stmt: Extract<AstStatement, { kind: 'polyphony' }>,
    inTuplet: boolean
  ): void => {
    if (inTuplet) {
      warn('IR_POLYPHONY_IN_TUPLET', '<< ... >> inside \\tuplet unsupported', stmt.span);
    }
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
      warn('IR_MAX_VOICES_EXCEEDED', `Max 2 voices per staff (got ${stmt.voices.length})`, stmt.span);
    }

    const v1Branch = branches[0] ?? [];
    const v2Branch = branches[1] ?? [];
    const baseMeasureIdx = currentMeasureGlobalIndex();
    const inheritedPartial = baseMeasureIdx === 0 ? activePartialCap : null;
    const inheritedPendingPartial =
      baseMeasureIdx === 0 && prefixEvents.length === 0 ? pendingPartial : null;
    const sharedBranchCfg = {
      staffId: cfg.staffId,
      staffIndex: cfg.staffIndex,
      inPolyphony: true,
      inTuplet: cfg.inTuplet || inTuplet,
      startMeasureIndex: baseMeasureIdx,
      startLastCommittedClef: lastCommittedClef,
      startLastCommittedKey: lastCommittedKey,
      startTime: measureTime,
      startDurationDen: currentDurationDen,
      startDots: currentDots,
      startExplicitTimeSeen: explicitTimeSeen,
      startCadenzaActive: cadenzaActive,
      startPartialCapacity: inheritedPartial,
      startPendingPartial: inheritedPendingPartial,
      allowPartialDeclaration: false,
      startRelativeStack: relativeStack,
      startHighlightStack: highlightStack,
      startOttavaShift: currentOttava,
      counters: cfg.counters,
      staffBudget: cfg.staffBudget,
      allowEmptyMeasureFallback: false,
    };

    const sub1 = analyzeVoiceStream(v1Branch, {
      ...sharedBranchCfg,
      voiceId: 'v1',
      voiceIndex: 0,
      initialStemRole: 'up',
      startClef: measureClef,
      startKey: measureKey,
      startPendingClef: pendingNextClef,
      startPendingKey: pendingNextKey,
      startShowClef: showClef,
      startShowKey: showKey,
      startShowTime: showTime,
      startBarPos: prefixBeatPos,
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
      ...sharedBranchCfg,
      voiceId: 'v2',
      voiceIndex: 1,
      initialStemRole: 'down',
      startClef: overrideSignatures?.[0]?.clef ?? measureClef,
      startKey: overrideSignatures?.[0]?.key ?? measureKey,
      overrideSignatures,
      overrideTailSignature: hasVoice1Auth ? { clef: sub1TailClef, key: sub1TailKey } : undefined,
      startShowClef: false,
      startShowKey: false,
      startShowTime: false,
      startBarPos: ZERO,
    });

    const warnTimeMismatch = (t2: TimeSignatureIR, t1: TimeSignatureIR): void =>
      warn('IR_POLYPHONY_TIME_MISMATCH', `Voice 2 \\time ${t2.numerator}/${t2.denominator} != ${t1.numerator}/${t1.denominator}`, stmt.span);

    if (prefixEvents.length === 0 && sub1.measures.length === 0 && sub2.measures.length === 0) {
      diagnostics.push(...sub1.diagnostics, ...sub2.diagnostics);
      const auth = hasVoice1Auth ? sub1 : sub2;
      if (
        branches.length === 2 &&
        sub1.endShowTime &&
        sub2.endShowTime &&
        (sub1.endTime.numerator !== sub2.endTime.numerator ||
          sub1.endTime.denominator !== sub2.endTime.denominator)
      ) {
        warnTimeMismatch(sub2.endTime, sub1.endTime);
      }
      const prevTime = measureTime;
      currentClef = auth.endClef;
      currentKey = auth.endKey;
      measureClef = auth.endPendingClef ?? auth.endClef;
      measureKey = auth.endPendingKey ?? auth.endKey;
      measureKeyMap = computeKeyMap(measureKey.fifths);
      pendingNextClef = null;
      pendingNextKey = null;
      currentTime = auth.endTime;
      measureTime = auth.endTime;
      showClef =
        baseMeasureIdx === 0
          ? true
          : Boolean(auth.endShowClef || measureClef !== lastCommittedClef);
      showKey =
        baseMeasureIdx === 0
          ? measureKey.fifths !== 0
          : Boolean(auth.endShowKey || measureKey.fifths !== lastCommittedKey.fifths);
      showTime =
        showTime ||
        auth.endShowTime ||
        (auth.endExplicitTimeSeen &&
          (baseMeasureIdx === 0 ||
            measureTime.numerator !== prevTime.numerator ||
            measureTime.denominator !== prevTime.denominator ||
            measureTime.symbol !== prevTime.symbol));
      explicitTimeSeen = explicitTimeSeen || auth.endExplicitTimeSeen;
      pendingTimeDirective = pendingTimeDirective || auth.endShowTime;
      openingBarline = openingBarline ?? sub1.endOpeningBarline ?? sub2.endOpeningBarline;
      return;
    }

    pendingPartial = null;
    diagnostics.push(...sub1.diagnostics, ...sub2.diagnostics);
    ties.push(...sub1.ties, ...sub2.ties);
    slurs.push(...sub1.slurs, ...sub2.slurs);
    tuplets.push(...sub1.tuplets, ...sub2.tuplets);
    rawHairpins.push(...sub1.rawHairpins, ...sub2.rawHairpins);
    rawPedals.push(...sub1.rawPedals, ...sub2.rawPedals);
    const droppedFullMeasureIds = new Set<string>();
    const stripHairpinsForDropped = (): void => {
      if (droppedFullMeasureIds.size === 0) return;
      for (let hIdx = rawHairpins.length - 1; hIdx >= 0; hIdx -= 1) {
        if (droppedFullMeasureIds.has(rawHairpins[hIdx]!.eventId)) {
          rawHairpins.splice(hIdx, 1);
        }
      }
      for (let pIdx = rawPedals.length - 1; pIdx >= 0; pIdx -= 1) {
        if (droppedFullMeasureIds.has(rawPedals[pIdx]!.eventId)) {
          rawPedals.splice(pIdx, 1);
        }
      }
    };

    if (sub1.measures.length !== sub2.measures.length && branches.length === 2) {
      warn('IR_POLYPHONY_MEASURE_MISMATCH', `Voice measures differ (${sub1.measures.length} vs ${sub2.measures.length})`, stmt.span);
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
    let consumedEndTimeShow = false;
    for (let k = 0; k < totalMerged; k++) {
      if (currentMeasureGlobalIndex() >= MAX_MEASURES) {
        if (!cfg.staffBudget.measureWarned) {
          cfg.staffBudget.measureWarned = true;
          err('IR_BUDGET_EXCEEDED', `Measure count > ${MAX_MEASURES}`, stmt.span);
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
      const v1TailTimeActive =
        k >= v1BarSpan && hasVoice1Auth && (sub1.endShowTime || v1BarSpan > 0);
      const v1EffTime = m1?.time ?? (v1TailTimeActive ? sub1.endTime : undefined);
      if (
        v1EffTime &&
        m2 &&
        (v1EffTime.numerator !== m2.time.numerator || v1EffTime.denominator !== m2.time.denominator)
      ) {
        warnTimeMismatch(m2.time, v1EffTime);
      }
      const refTime = v1EffTime ?? m2?.time ?? measureTime;
      const showV1TailTime = sub1.endShowTime && v1TailTimeActive && k === v1BarSpan;
      if (showV1TailTime) consumedEndTimeShow = true;

      const rawV1 = k === 0 && prefixEvents.length > 0 ? [...prefixEvents, ...(m1?.events ?? [])] : (m1?.events ?? []);
      const rawV2 = m2?.events ?? [];
      const fullCap = refTime.measureCapacity;
      const syncFullRest = (evs: readonly MeasureEventIR[]): MeasureEventIR[] =>
        evs.map((ev) =>
          ev.kind === 'rest' && ev.fullMeasure && !eq(ev.duration, fullCap)
            ? { ...ev, duration: fullCap }
            : ev
        );
      let v1List = syncFullRest(rawV1);
      let v2List = syncFullRest(rawV2);
      const isFullMeasureRest = (ev: MeasureEventIR): ev is RestEventIR =>
        ev.kind === 'rest' && Boolean(ev.fullMeasure);
      const v1Full = v1List.find(isFullMeasureRest);
      const v2Full = v2List.find(isFullMeasureRest);
      const conflictRest =
        v1Full && v2List.some((ev) => ev.kind !== 'spacer')
          ? v2Full ?? v1Full
          : v2Full && v1List.some((ev) => ev.kind !== 'spacer')
            ? v2Full
            : undefined;
      if (conflictRest) {
        warn('IR_MEASUREREST_VOICE_CONFLICT', '\\measureRest voice conflict', conflictRest.span);
        droppedFullMeasureIds.add(conflictRest.id);
        if (conflictRest === v2Full) v2List = v2List.filter((ev) => ev.id !== conflictRest.id);
        else v1List = v1List.filter((ev) => ev.id !== conflictRest.id);
      }
      reconcilePolyphonyAccidentals(v1List, v2List, refKey.fifths, cfg.counters.pitchMeta);
      let v1Events: readonly MeasureEventIR[] = v1List;
      let v2Events: readonly MeasureEventIR[] = v2List;
      for (const evs of [v1Events, v2Events]) {
        for (const ev of evs) {
          if (ev.kind !== 'spacer') minEventDuration = minEventDuration ? minR(minEventDuration, ev.duration) : ev.duration;
        }
      }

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
            warn('IR_CONFLICTING_DYNAMIC', `Conflicting voice dynamics "\\${v1Dyn.kind}" vs "\\${v2Dyn.kind}"`, ev.span);
          } else if (
            v1Dyn.placement !== 'auto' &&
            v2Dyn.placement !== 'auto' &&
            v1Dyn.placement !== v2Dyn.placement
          ) {
            warn('IR_CONFLICTING_DYNAMIC', `Conflicting "\\${v1Dyn.kind}" placement; keeping ${v1Dyn.placement}`, ev.span);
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
      const effShowClef = (k === 0 && (mGlobalIdx === 0 || showClef)) || Boolean(refM?.showClef || (k === sigAuthBarSpan && sigAuth.endShowClef) || refClef !== lastCommittedClef);
      const effShowKey = mGlobalIdx === 0 ? refKey.fifths !== 0 : Boolean(refM?.showKey || (k === 0 && showKey) || (k === sigAuthBarSpan && sigAuth.endShowKey) || refKey.fifths !== lastCommittedKey.fifths);
      const effPrevKey = mGlobalIdx > 0 && effShowKey && refKey.fifths !== lastCommittedKey.fifths ? lastCommittedKey : undefined;

      const mergedOpeningBarline = m1?.openingBarline ?? (k === v1BarSpan ? sub1.endOpeningBarline : undefined) ?? m2?.openingBarline ?? (k === sub2.measures.length ? sub2.endOpeningBarline : undefined);
      measures.push({
        index: mGlobalIdx,
        clef: refClef,
        key: refKey,
        ...(effPrevKey ? { previousKey: effPrevKey } : {}),
        time: refTime,
        showClef: effShowClef,
        showKey: effShowKey,
        showTime: Boolean((v1EffTime ? (m1?.showTime || showV1TailTime) : m2?.showTime) || (k === 0 && showTime)),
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
      if (currentOttava !== 0) {
        const polyNotes = [...v1Events, ...v2Events]
          .filter((ev): ev is NoteOrChordEventIR => ev.kind === 'notes')
          .sort((a, b) => cmp(a.beatStart, b.beatStart));
        for (const ev of polyNotes) touchOttava(mGlobalIdx, ev.id);
      }
    }

    stripHairpinsForDropped();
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
    currentTime = sigAuth.endTime;
    currentDurationDen = sub1.endDurationDen;
    currentDots = sub1.endDots;
    explicitTimeSeen = sub1.endExplicitTimeSeen || sigAuth.endExplicitTimeSeen;
    cadenzaActive = sub1.endCadenzaActive;
    if (sub1.hasInvalidRepeat || sub2.hasInvalidRepeat) hasInvalidRepeat = true;
    for (const m of sub1.sigChangeMeasures) sigChangeMeasures.add(m);
    for (const m of sub2.sigChangeMeasures) sigChangeMeasures.add(m);
    resetForNextMeasure();
    if (
      branches.length === 2 &&
      sub2.endShowTime &&
      (sub1.endShowTime || hasVoice1Auth) &&
      (sub1.endTime.numerator !== sub2.endTime.numerator ||
        sub1.endTime.denominator !== sub2.endTime.denominator)
    ) {
      warnTimeMismatch(sub2.endTime, sub1.endTime);
    }
    const v1ReachedEnd = v1BarSpan === totalMerged;
    const v2ReachedEnd = sub2.measures.length === totalMerged;
    const sigAuthReachedEnd = hasVoice1Auth ? v1ReachedEnd : v2ReachedEnd;
    const mergeEndShow = (cond: boolean, cur: boolean): boolean => cur || (sigAuthReachedEnd && cond);
    showClef = mergeEndShow(sigAuth.endShowClef, showClef);
    showKey = mergeEndShow(sigAuth.endShowKey, showKey);
    if (!consumedEndTimeShow && sigAuthReachedEnd && sigAuth.endShowTime) {
      showTime = true;
      pendingTimeDirective = true;
    }
    openingBarline =
      (v1ReachedEnd ? sub1.endOpeningBarline : undefined) ??
      (v2ReachedEnd ? sub2.endOpeningBarline : undefined);
  };

  const stepDuration = (
    durAst: { readonly baseDen: BaseDurationDen; readonly dots: 0 | 1 | 2 } | null | undefined,
    ratioMult: Rational
  ): [Rational, Rational] | null => {
    if (durAst) {
      currentDurationDen = durAst.baseDen;
      currentDots = durAst.dots;
    }
    const d = tryMul(durationToRational(currentDurationDen, currentDots), ratioMult);
    const nb = d ? tryAdd(barPos, d) : null;
    return d && nb ? [d, nb] : null;
  };
  const nextEventId = (activeTuplets: readonly { readonly id: string; readonly eventIds: string[] }[]) => {
    const id = `ev-${++cfg.counters.event}`;
    const tupletIds = activeTuplets.length > 0 ? activeTuplets.map((t) => { t.eventIds.push(id); return t.id; }) : undefined;
    return { id, tupletIds };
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
          const empty = isCurrentBarEmpty();
          const ov = getOverrideSignature(measures.length + (empty ? 0 : 1));
          if (!empty) warn('IR_MID_MEASURE_CLEF', 'Mid-measure \\clef deferred', stmt.span);
          if (ov && ov.clef !== stmt.clef) {
            warn('IR_POLYPHONY_SIGNATURE_CONFLICT', `Voice 2 \\clef "${stmt.clef}" conflicts with "${ov.clef}"`, stmt.span);
          } else if (empty) {
            measureClef = stmt.clef;
            currentClef = stmt.clef;
            pendingNextClef = null;
            showClef = true;
          } else {
            pendingNextClef = stmt.clef;
          }
          break;
        }

        case 'key': {
          discardOrphanGrace();
          flushPendingIfAny();
          sigChangeMeasures.add(currentMeasureGlobalIndex());
          const majorFifths = MAJOR_BASE_FIFTHS[stmt.tonicLetter] + stmt.tonicAlter * 7;
          let fifths = stmt.mode === 'minor' ? majorFifths - 3 : majorFifths;
          if (fifths < -7 || fifths > 7) {
            err('IR_KEY_OUT_OF_RANGE', `Key fifths (${fifths}) clamped to [-7, +7]`, stmt.span);
            fifths = Math.max(-7, Math.min(7, fifths));
          }
          const nextKey: KeySignatureIR = { fifths, mode: stmt.mode };
          const empty = isCurrentBarEmpty();
          const ov = getOverrideSignature(measures.length + (empty ? 0 : 1));
          if (!empty) warn('IR_MID_MEASURE_KEY', 'Mid-measure \\key deferred', stmt.span);
          if (ov && (ov.key.fifths !== nextKey.fifths || ov.key.mode !== nextKey.mode)) {
            warn('IR_POLYPHONY_SIGNATURE_CONFLICT', 'Voice 2 \\key conflicts with Voice 1', stmt.span);
          } else if (empty) {
            measureKey = nextKey;
            measureKeyMap = computeKeyMap(fifths);
            currentKey = nextKey;
            pendingNextKey = null;
            showKey =
              currentMeasureGlobalIndex() === 0
                ? fifths !== 0
                : fifths !== 0 || fifths !== lastCommittedKey.fifths;
          } else {
            pendingNextKey = nextKey;
          }
          break;
        }

        case 'time': {
          discardOrphanGrace();
          if (pendingAutoClose) {
            commitMeasure('|', true);
          } else if (events.length > 0) {
            warn('IR_MID_MEASURE_TIME', 'Time change closed partial measure', stmt.span);
            commitMeasure('|', false);
          }
          sigChangeMeasures.add(currentMeasureGlobalIndex());
          currentTime = makeTimeSig(stmt.numerator, stmt.denominator, stmt.symbol ?? 'numeric');
          measureTime = currentTime;
          showTime = true;
          explicitTimeSeen = true;
          pendingTimeDirective = true;
          if (activePartialCap !== null && events.length === 0) {
            if (cmp(activePartialCap, ZERO) <= 0 || cmp(activePartialCap, measureTime.measureCapacity) >= 0) {
              err('IR_INVALID_PARTIAL', `Invalid pickup ${activePartialCap.num}/${activePartialCap.den} >= ${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den}`, activePartialSpan ?? stmt.span);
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
            err('IR_PARTIAL_IN_POLYPHONY', '\\partial must precede << ... >>', stmt.span);
            break;
          }
          if (cadenzaActive) {
            err('IR_PARTIAL_IN_CADENZA', '\\partial invalid in \\cadenzaOn', stmt.span);
            break;
          }
          if (currentMeasureGlobalIndex() > 0 || events.length > 0) {
            err('IR_PARTIAL_NOT_AT_START', '\\partial must be at score start', stmt.span);
            break;
          }
          if (pendingPartial !== null || activePartialCap !== null) {
            err('IR_DUPLICATE_PARTIAL', 'Only one \\partial allowed', stmt.span);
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
              err('IR_PARTIAL_IN_CADENZA', '\\partial invalid in \\cadenzaOn', pendingPartial?.span ?? activePartialSpan ?? stmt.span);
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

        case 'ottava': {
          if (cfg.inPolyphony) {
            warn('IR_OTTAVA_IN_POLYPHONY', '\\ottava invalid in polyphony', stmt.span);
            break;
          }
          discardOrphanGrace();
          if (stmt.shift !== currentOttava) {
            closeOttava();
            currentOttava = stmt.shift;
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

        case 'volta': {
          discardOrphanGrace();
          flushPendingIfAny();
          if ((cfg.staffIndex ?? 0) > 0) {
            warn('IR_VOLTA_NON_TOP_STAFF', '\\volta top staff only', stmt.span);
            break;
          }
          if (cfg.inPolyphony || activeTuplets.length > 0) {
            warn('IR_VOLTA_INVALID_CONTEXT', '\\volta invalid in polyphony/tuplet', stmt.span);
            break;
          }
          if (events.length > 0) {
            warn('IR_VOLTA_MID_MEASURE', '\\volta must be at measure start', stmt.span);
            break;
          }
          rawVoltas.push({
            measureIndex: currentMeasureGlobalIndex(),
            ending: stmt.ending,
            span: stmt.span,
          });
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
              warn('IR_INCOMPLETE_MEASURE', `Bar "${stmt.barline}" closed incomplete measure (${barPos.num}/${barPos.den} < ${cap.num}/${cap.den})`, stmt.span);
            }
            commitMeasure(stmt.barline, cadenzaActive || capCmp === 0, true);
          } else if (stmt.barline === '|:') {
            if (openingBarline === '|:') {
              hasInvalidRepeat = true;
              warn('IR_NESTED_REPEAT', 'Nested repeats unsupported', stmt.span);
            }
            openingBarline = '|:';
          } else {
            if (measures.length > 0 && stmt.barline !== '|') {
              const prev = measures[measures.length - 1]!;
              measures[measures.length - 1] = { ...prev, barline: stmt.barline, explicitBarline: true };
            } else {
              warn('IR_STRAY_BARLINE', `Stray barline "${stmt.barline}" ignored`, stmt.span);
            }
          }
          break;
        }

        case 'polyphony': {
          handlePolyphony(stmt, activeTuplets.length > 0);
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
            warn('IR_TEMPO_NON_TOP_STAFF', '\\tempo top staff only', stmt.span);
            break;
          }
          if (cfg.inPolyphony || activeTuplets.length > 0) {
            warn('IR_TEMPO_INVALID_CONTEXT', '\\tempo invalid in polyphony/tuplet', stmt.span);
            break;
          }
          const mIdx = currentMeasureGlobalIndex() + (pendingAutoClose ? 1 : 0);
          const beatStart = pendingAutoClose ? ZERO : barPos;
          const beatKey = `${mIdx}:${beatStart.num}/${beatStart.den}`;
          if (seenTempoKeys.has(beatKey)) {
            warn('IR_TEMPO_CONFLICT', `Conflicting \\tempo at m.${mIdx + 1} ${beatStart.num}/${beatStart.den}`, stmt.span);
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
            warn('IR_EMPTY_TUPLET', 'Empty \\tuplet ignored', stmt.span);
            break;
          }
          const ratio = tryRational(stmt.den, stmt.num);
          const nextMult = ratio ? tryMul(ratioMult, ratio) : null;
          if (!nextMult) {
            err('IR_RATIONAL_OVERFLOW', `Tuplet ${stmt.num}/${stmt.den} rational overflow`, stmt.span);
            break;
          }
          if (activeTuplets.length > 0) {
            warn('IR_NESTED_TUPLET', 'Nested tuplet ratios multiply', stmt.span);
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

          if (!hasEventBudget(stmt.span)) {
            pendingGrace = [];
            graceOverflowWarned = false;
            break;
          }

          const stepped = stepDuration(stmt.duration, ratioMult);
          if (!stepped) {
            err('IR_RATIONAL_OVERFLOW', 'Rational precision overflow', stmt.span);
            pendingGrace = [];
            graceOverflowWarned = false;
            break;
          }
          const [dur, nextBarPos] = stepped;
          minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

          let gracePrefix: GraceEventIR[] | undefined;
          if (pendingGrace.length > 0) {
            gracePrefix = pendingGrace.map((gd) => ({
              kind: 'grace',
              id: `grc-${++cfg.counters.grace}`,
              acciaccatura: gd.acciaccatura,
              notes: gd.rawPitches.map((gp) => buildPitchIR(gp, 'none', gd.highlight)),
              baseDen: gd.baseDen,
              dots: gd.dots,
              beamCount: beamCountForBaseDen(gd.baseDen),
              graceBlockId: gd.graceBlockId,
              ...(gd.graceBeamGroup !== undefined ? { graceBeamGroup: gd.graceBeamGroup } : {}),
              ...(gd.ottavaShift ? { ottavaShift: gd.ottavaShift } : {}),
              highlight: gd.highlight,
              span: gd.span,
            }));
            pendingGrace = [];
            graceOverflowWarned = false;
          }

          const eventHl = stmt.highlight ?? highlightStack[highlightStack.length - 1];
          const rawPitches: readonly AstPitch[] =
            stmt.kind === 'note' ? [resolveAstPitch(stmt.pitch, true)] : dedupChordPitches(stmt.pitches);
          const { id: evId, tupletIds: tupIds } = nextEventId(activeTuplets);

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
              warn('IR_UNMATCHED_TIE', 'Tie "~" target pitch mismatch', pendingTie.span);
            }
            pendingTie = null;
          }

          const notes = rawPitches.map((hp) => {
            const hpDp = hp.octave * 7 + LETTER_INDEX[hp.letter];
            const isTied = matchedTieKeys.has(`${hpDp}:${hp.alter}`);
            const tieKind = isTied ? (isCrossBarTie ? 'crossBar' : 'sameBar') : 'none';
            return buildPitchIR(hp, tieKind, eventHl);
          });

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
          const ornament = normalizeOrnament(stmt.ornaments, diagnostics);
          const rawArp = normalizeArpeggio(stmt.arpeggios, diagnostics);
          let arpeggio: ArpeggioKind | undefined;
          if (rawArp !== undefined) {
            if (notes.length < 2) warn('IR_ARPEGGIO_SINGLE_NOTE', 'Arpeggio ignored on single note', stmt.arpeggios![0]!.span);
            else arpeggio = rawArp;
          }
          const breathMark = normalizeBreathMark(stmt.breathMarks, diagnostics);
          const rawTrem = normalizeTremolo(stmt.tremolos, diagnostics);
          let tremolo: TremoloDiv | undefined;
          if (rawTrem !== undefined) {
            if (tremoloStrokeCount(currentDurationDen, rawTrem) <= 0) {
              warn('IR_TREMOLO_TOO_COARSE', 'Tremolo subdivision must be faster than note duration', stmt.tremolos![0]!.span);
            } else {
              tremolo = rawTrem;
            }
          }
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
            ...(currentOttava !== 0 ? { ottavaShift: currentOttava } : {}),
            highlight: eventHl,
            annotations,
            articulations,
            ...(ornament ? { ornament } : {}),
            ...(arpeggio ? { arpeggio } : {}),
            ...(breathMark ? { breathMark } : {}),
            ...(tremolo ? { tremolo } : {}),
            dynamic,
            gracePrefix,
            tupletIds: tupIds,
            voiceId: cfg.voiceId,
            staffId: cfg.staffId,
            stemRole: currentStemRole !== 'neutral' ? currentStemRole : undefined,
            span: stmt.span,
          };
          events.push(ev);
          if (!cfg.inPolyphony) touchOttava(currentMeasureGlobalIndex(), evId);
          recordHairpins(evId, stmt.hairpins);
          recordPedals(evId, stmt.pedals);
          lastNoteEventId = evId;
          if (cadenzaActive) cadenzaEventIds.add(evId);

          if (stmt.slurStart) {
            if (activeSlurStartId !== null) {
              warn('IR_NESTED_SLUR', 'Nested "(" ignored', stmt.span);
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
              warn('IR_UNMATCHED_SLUR_END', 'Unmatched ")" ignored', stmt.span);
            } else if (activeSlurStartId === evId) {
              warn('IR_SINGLE_NOTE_SLUR', 'Single-note "()" ignored', stmt.span);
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

          advanceTimedBarPos(nextBarPos, stmt.span, false);
          break;
        }

        case 'rest':
        case 'spacer': {
          const isRest = stmt.kind === 'rest';
          discardOrphanGrace();
          if (pendingTie) {
            warn('IR_UNMATCHED_TIE', `Tie "~" cannot hit ${isRest ? 'rest' : 'spacer'}`, pendingTie.span);
            pendingTie = null;
          }
          flushPendingIfAny();
          if (measureStopped || cfg.staffBudget.eventsStopped) break;
          resolvePendingPartial();
          if (!hasEventBudget(stmt.span)) break;

          const stepped = stepDuration(stmt.duration, ratioMult);
          if (!stepped) {
            err('IR_RATIONAL_OVERFLOW', `${isRest ? 'Rest' : 'Spacer'} rational overflow`, stmt.span);
            break;
          }
          const [dur, nextBarPos] = stepped;
          if (isRest) minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

          const { id: evId, tupletIds } = nextEventId(activeTuplets);
          const dynamic = normalizeDynamics(stmt.dynamics, diagnostics);
          const shared = {
            id: evId,
            baseDen: currentDurationDen,
            dots: currentDots,
            duration: dur,
            beatStart: barPos,
            beamCount: 0 as const,
            dynamic,
            tupletIds,
            voiceId: cfg.voiceId,
            staffId: cfg.staffId,
            span: stmt.span,
          };
          const breathMark = isRest ? normalizeBreathMark(stmt.breathMarks, diagnostics) : undefined;
          events.push(
            isRest
              ? {
                  kind: 'rest',
                  ...shared,
                  annotations: buildRestAnnotations(stmt.aboveLabels, stmt.belowLabels),
                  articulations: normalizeArticulations(stmt.articulations, diagnostics),
                  ...(breathMark ? { breathMark } : {}),
                  stemRole: currentStemRole !== 'neutral' ? currentStemRole : undefined,
                }
              : {
                  kind: 'spacer',
                  ...shared,
                }
          );
          recordHairpins(evId, stmt.hairpins);
          recordPedals(evId, stmt.pedals);
          advanceTimedBarPos(nextBarPos, stmt.span, true);
          break;
        }

        case 'measureRest': {
          discardOrphanGrace();
          if (pendingTie) {
            warn('IR_UNMATCHED_TIE', 'Tie "~" cannot hit \\measureRest', pendingTie.span);
            pendingTie = null;
          }
          flushPendingIfAny();
          if (measureStopped || cfg.staffBudget.eventsStopped) break;

          if (
            cadenzaActive ||
            cfg.inTuplet ||
            pendingPartial !== null ||
            activePartialCap !== null ||
            activeTuplets.length > 0 ||
            cmp(barPos, ZERO) !== 0 ||
            events.length > 0
          ) {
            warn('IR_MEASUREREST_INVALID_CONTEXT', '\\measureRest invalid here', stmt.span);
            break;
          }

          if (!hasEventBudget(stmt.span)) break;

          const dur = measureTime.measureCapacity;
          minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;
          const evId = `ev-${++cfg.counters.event}`;

          const breathMark = normalizeBreathMark(stmt.breathMarks, diagnostics);
          events.push({
            kind: 'rest',
            id: evId,
            fullMeasure: true,
            baseDen: 1,
            dots: 0,
            duration: dur,
            beatStart: ZERO,
            beamCount: 0,
            annotations: buildRestAnnotations(stmt.aboveLabels, stmt.belowLabels),
            articulations: normalizeArticulations(stmt.articulations, diagnostics),
            ...(breathMark ? { breathMark } : {}),
            dynamic: normalizeDynamics(stmt.dynamics, diagnostics),
            voiceId: cfg.voiceId,
            staffId: cfg.staffId,
            stemRole: currentStemRole !== 'neutral' ? currentStemRole : undefined,
            span: stmt.span,
          });
          recordHairpins(evId, stmt.hairpins);
          recordPedals(evId, stmt.pedals);
          cfg.staffBudget.events += 1;
          barPos = dur;
          pendingAutoClose = true;
          break;
        }

        case 'beamOpen': {
          if (events.length === 0) {
            err('IR_BEAM_OPEN_WITHOUT_NOTE', 'Manual "[" must follow a note/chord', stmt.span);
            break;
          }
          if (openBeamStartIdx !== null) {
            err('IR_NESTED_BEAM', 'Nested "[" unsupported', stmt.span);
            break;
          }
          const anchorIdx = events.length - 1;
          const anchorEv = events[anchorIdx]!;
          if (anchorEv.kind !== 'notes' || anchorEv.beamCount === 0) {
            err('IR_BEAM_INVALID_START', 'Manual "[" requires <= 8th note/chord', stmt.span);
            break;
          }
          openBeamStartIdx = anchorIdx;
          openBeamSpan = stmt.span;
          break;
        }

        case 'beamClose': {
          if (openBeamStartIdx === null) {
            err('IR_UNMATCHED_BEAM_CLOSE', 'Unmatched "]"', stmt.span);
            break;
          }
          const endIdx = events.length - 1;
          if (endIdx === openBeamStartIdx) {
            warn('IR_SINGLE_NOTE_BEAM', 'Single-note beam ignored', stmt.span);
          } else {
            manualBeamRanges.push({ startIdx: openBeamStartIdx, endIdx });
          }
          openBeamStartIdx = null;
          openBeamSpan = null;
          break;
        }

        case 'staff':
        case 'grandStaff': {
          err('IR_NESTED_STAFF_BLOCK', `\\${stmt.kind} cannot nest in voice`, stmt.span);
          break;
        }
      }
    }
  };

  processStatements(stmts, ONE, []);

  discardOrphanGrace();
  const trailingTie = pendingTie as PendingTie | null;
  if (trailingTie) {
    warn('IR_UNMATCHED_TIE', 'Trailing "~" has no target', trailingTie.span);
  }
  if (activeSlurStartId !== null && activeSlurStartSpan !== null) {
    warn('IR_UNCLOSED_SLUR', 'Unclosed "(" auto-closed', activeSlurStartSpan);
    if (lastNoteEventId && lastNoteEventId !== activeSlurStartId) {
      slurs.push({ fromEventId: activeSlurStartId, toEventId: lastNoteEventId });
    }
  }

  if (pendingAutoClose || events.length > 0) {
    resolvePendingPartial();
    commitMeasure('|', cadenzaActive || pendingAutoClose || eq(barPos, effectiveCapacity()));
  } else if (measures.length === 0 && cfg.allowEmptyMeasureFallback) {
    resolvePendingPartial();
    measures.push(
      makeEmptyMeasure(
        currentMeasureGlobalIndex(),
        measureClef,
        measureKey,
        measureTime,
        cfg.voiceId,
        cfg.voiceIndex,
        currentStemRole,
        false,
        {
          showClef,
          showKey,
          showTime,
          openingBarline,
          capacityOverride: activePartialCap ?? undefined,
        }
      )
    );
  }

  if (!cfg.inPolyphony) closeOttava();
  if (measureStopped && ottavas.length > 0) {
    const committedNotes: Array<{ m: number; id: string }> = [];
    for (const m of measures) {
      for (const ev of m.events) if (ev.kind === 'notes') committedNotes.push({ m: m.index, id: ev.id });
    }
    const committedSet = new Set(committedNotes.map((n) => n.id));
    for (let i = ottavas.length - 1; i >= 0; i--) {
      const o = ottavas[i]!;
      if (!committedSet.has(o.startEventId)) {
        ottavas.splice(i, 1);
      } else if (!committedSet.has(o.endEventId)) {
        const last = committedNotes.filter((n) => n.m >= o.startMeasure).pop();
        if (last) ottavas[i] = { ...o, endMeasure: last.m, endEventId: last.id };
        else ottavas.splice(i, 1);
      }
    }
  }

  return {
    measures,
    ties,
    slurs,
    tuplets,
    rawHairpins,
    rawPedals,
    tempos,
    rawVoltas,
    ottavas,
    sigChangeMeasures,
    hasInvalidRepeat,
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
    endShowTime: pendingTimeDirective,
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
  rawPedals: readonly RawPedalDraft[];
  tempos: readonly TempoMarkIR[];
  rawVoltas: readonly RawVoltaMarker[];
  sigChangeMeasures: ReadonlySet<number>;
  hasInvalidRepeat: boolean;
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
      ...(res.ottavas.length > 0 ? { ottavas: res.ottavas } : {}),
    },
    rawHairpins: res.rawHairpins,
    rawPedals: res.rawPedals,
    tempos: res.tempos,
    rawVoltas: res.rawVoltas,
    sigChangeMeasures: res.sigChangeMeasures,
    hasInvalidRepeat: res.hasInvalidRepeat,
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
    ottava: 0,
    pitchMeta: new WeakMap(),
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
    pushDiag(diagnostics, 'error', 'IR_BUDGET_EXCEEDED', `Staff count (${staffNodes.length}) > ${MAX_STAVES}`, staffNodes[MAX_STAVES]!.span);
    staffNodes = staffNodes.slice(0, MAX_STAVES);
  }

  let staves: StaffIR[];
  let staffRawHairpins: Array<readonly RawHairpinDraft[]>;
  let staffRawPedals: Array<readonly RawPedalDraft[]>;
  let rawScoreTempos: readonly TempoMarkIR[];
  let rawScoreVoltas: readonly RawVoltaMarker[];
  let rawTopCount = 0;
  let authoredMeasures: readonly (readonly MeasureIR[])[] | undefined;
  const scoreSigChangeMeasures = new Set<number>();
  let staffInvalidRepeat = false;
  let globalMinDuration: Rational | null = null;

  if (staffNodes.length > 0) {
    const analyzed = staffNodes.map((st, idx) => {
      const staffId = st.id ?? `s${idx + 1}`;
      const res = analyzeSingleStaffStatements(st.body, staffId, idx, counters);
      diagnostics.push(...res.diagnostics);
      for (const m of res.sigChangeMeasures) scoreSigChangeMeasures.add(m);
      if (res.hasInvalidRepeat) staffInvalidRepeat = true;
      if (res.minEventDuration) {
        globalMinDuration = globalMinDuration
          ? minR(globalMinDuration, res.minEventDuration)
          : res.minEventDuration;
      }
      return res;
    });
    staves = analyzed.map((a) => a.staff);
    rawTopCount = analyzed[0]?.staff.measures.length ?? 0;
    authoredMeasures = staves.length > 1 ? staves.map((s) => s.measures) : undefined;
    staffRawHairpins = analyzed.map((a) => a.rawHairpins);
    staffRawPedals = analyzed.map((a) => a.rawPedals);
    rawScoreTempos = analyzed[0]?.tempos ?? [];
    rawScoreVoltas = analyzed[0]?.rawVoltas ?? [];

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
        warnD(diagnostics, 'IR_STAFF_PARTIAL_MISMATCH', 'Staves have mismatched \\partial pickup', staffNodes[0]!.span);
      }
      const minAuthMeasures = Math.min(...staves.map((s) => s.measures.length));
      for (let mIdx = 0; mIdx < minAuthMeasures; mIdx += 1) {
        const refT = staves[0]!.measures[mIdx]!.time;
        for (let sIdx = 1; sIdx < staves.length; sIdx += 1) {
          const stT = staves[sIdx]!.measures[mIdx]!.time;
          if (stT.numerator !== refT.numerator || stT.denominator !== refT.denominator) {
            pushDiag(
              diagnostics,
              'warning',
              'IR_STAFF_TIME_MISMATCH',
              `M.${mIdx + 1} time (${stT.numerator}/${stT.denominator}) != staff 1 (${refT.numerator}/${refT.denominator})`,
              staffNodes[sIdx]!.span
            );
            break;
          }
        }
      }
    }

    const maxMeasures = Math.min(MAX_MEASURES, Math.max(...staves.map((s) => s.measures.length)));
    const hasMismatch = staves.some((s) => s.measures.length !== maxMeasures);
    if (hasMismatch) {
      warnD(diagnostics, 'IR_STAFF_MEASURE_MISMATCH', `Unequal staff measures (${staves.map((s) => s.measures.length).join(' vs ')}); padded`, staffNodes[0]!.span);
    }

    const paddedStaves: StaffIR[] = staves.map((s) => {
      if (s.measures.length >= maxMeasures) return s;
      const last = s.measures[s.measures.length - 1]!;
      const padded = [...s.measures];
      while (padded.length < maxMeasures) {
        padded.push(makeEmptyMeasure(padded.length, last.clef, last.key, last.time));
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
    rawTopCount = res.staff.measures.length;
    staffRawHairpins = [res.rawHairpins];
    staffRawPedals = [res.rawPedals];
    rawScoreTempos = res.tempos;
    rawScoreVoltas = res.rawVoltas;
    for (const m of res.sigChangeMeasures) scoreSigChangeMeasures.add(m);
    if (res.hasInvalidRepeat) staffInvalidRepeat = true;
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
      warnD(diagnostics, 'IR_STRAY_TEMPO', 'Stray \\tempo ignored', t.span);
    } else {
      scoreTempos.push(t);
    }
  }
  scoreTempos.sort((a, b) => a.measureIndex - b.measureIndex || cmp(a.beatStart, b.beatStart));

  const hairpinCounter = { next: 1 };
  const pedalCounter = { next: 1 };
  const crossRepeatHairpins: Array<{ startMeasure: number; endMeasure: number }> = [];
  staves = staves.map((s, idx) => {
    const resolvedHairpins = resolveStaffHairpins(
      s.measures,
      staffRawHairpins[idx] ?? [],
      diagnostics,
      hairpinCounter,
      crossRepeatHairpins
    );
    const resolvedPedals = resolveStaffPedals(
      s.measures,
      staffRawPedals[idx] ?? [],
      diagnostics,
      pedalCounter
    );
    return {
      ...s,
      ...(resolvedHairpins.length > 0 ? { hairpins: resolvedHairpins } : {}),
      ...(resolvedPedals.length > 0 ? { pedals: resolvedPedals } : {}),
    };
  });

  const repeatInfo = resolveScoreRepeats(
    staves,
    rawScoreVoltas,
    diagnostics,
    rawTopCount,
    scoreSigChangeMeasures,
    crossRepeatHairpins,
    staffInvalidRepeat,
    authoredMeasures
  );

  const outPrimary = staves[0]!;
  return {
    groupKind,
    staves,
    measures: outPrimary.measures,
    ties: outPrimary.ties,
    slurs: outPrimary.slurs,
    tuplets: outPrimary.tuplets,
    ...(scoreTempos.length > 0 ? { tempos: scoreTempos } : {}),
    ...(repeatInfo.voltas.length > 0 ? { voltas: repeatInfo.voltas } : {}),
    ...(repeatInfo.hasInvalidRepeats ? { hasInvalidRepeats: true } : {}),
    minEventDuration: globalMinDuration ?? rational(1, 8),
    diagnostics,
  };
}
