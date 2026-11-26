import { cmp, toNumber, tryAdd, ZERO, type Rational } from '../core/rational.js';
import type {
  ArticulationIR,
  DynamicKind,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  ScoreIR,
} from '../ir/types.js';

export interface AudioNoteEvent {
  readonly eventId: string;
  readonly staffId: string;
  readonly voiceId: string;
  readonly midi: number;
  readonly frequencyHz: number;
  readonly startSec: number;
  readonly durationSec: number;
  readonly velocity: number;
  readonly sustainVelocity?: number;
  readonly isGrace: boolean;
}

export interface PlaybackVisualSpan {
  readonly eventId: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly staffId: string;
  readonly voiceId: string;
  readonly isGrace: boolean;
}

export interface PlaybackTimeline {
  readonly bpm: number;
  readonly totalDurationSec: number;
  readonly events: readonly AudioNoteEvent[];
  readonly visualSpans: readonly PlaybackVisualSpan[];
}

export interface TimelineOptions {
  readonly bpm?: number; // quarter-note BPM (default 100)
  readonly expandRepeats?: boolean; // default true
}

export const MAX_PLAYBACK_OCCURRENCES = 512;
export const MIN_NOTE_DURATION_SEC = 0.004;

const DEFAULT_VELOCITY = 0.72; // mf

const STEADY_DYNAMIC_VELOCITIES: Readonly<Record<Exclude<DynamicKind, 'sfz' | 'fp'>, number>> = {
  ppp: 0.24,
  pp: 0.34,
  p: 0.46,
  mp: 0.59,
  mf: DEFAULT_VELOCITY,
  f: 0.84,
  ff: 0.94,
  fff: 1.0,
};

interface PlaybackMeasureStep {
  readonly mIdx: number;
  readonly saveOnEntry: boolean;
  readonly restoreOnEntry: boolean;
}

export function midiToFrequency(midi: number): number {
  const safeMidi = Number.isFinite(midi) ? Math.max(0, Math.min(127, midi)) : 69;
  return 440 * Math.pow(2, (safeMidi - 69) / 12);
}

function buildMeasureOrder(
  measures: readonly MeasureIR[],
  expandRepeats: boolean
): PlaybackMeasureStep[] {
  if (!expandRepeats) {
    const count = Math.min(measures.length, MAX_PLAYBACK_OCCURRENCES);
    return Array.from({ length: count }, (_, i) => ({
      mIdx: i,
      saveOnEntry: false,
      restoreOnEntry: false,
    }));
  }
  const steps: PlaybackMeasureStep[] = [];
  let repeatStart = 0;
  let savedForRepeatStart: number | null = null;
  let justJumpedBack = false;
  const repeated = new Set<number>();

  for (let i = 0; i < measures.length; i++) {
    if (steps.length >= MAX_PLAYBACK_OCCURRENCES) break;
    const m = measures[i]!;
    if (!justJumpedBack && m.openingBarline === '|:') {
      repeatStart = i;
      savedForRepeatStart = null;
    }

    let saveOnEntry = false;
    let restoreOnEntry = false;
    if (justJumpedBack) {
      restoreOnEntry = true;
      justJumpedBack = false;
    } else if (i === repeatStart && savedForRepeatStart !== repeatStart) {
      saveOnEntry = true;
      savedForRepeatStart = repeatStart;
    }

    steps.push({ mIdx: i, saveOnEntry, restoreOnEntry });

    if (m.barline === '|:') {
      repeatStart = i + 1;
      savedForRepeatStart = null;
    }
    if ((m.barline === ':|' || m.barline === ':|:') && !repeated.has(i)) {
      repeated.add(i);
      justJumpedBack = true;
      const jumpTarget = repeatStart;
      i = jumpTarget - 1;
      continue;
    }
    if (m.barline === ':|:' && repeated.has(i)) {
      repeatStart = i + 1;
      savedForRepeatStart = null;
    }
  }

  return steps;
}

function tiePitchKey(eventId: string, diatonicPitch: number, alter: number): string {
  return `${eventId}:${diatonicPitch}:${alter}`;
}

function getAttackBoost(articulations: readonly ArticulationIR[] | undefined): number {
  if (!articulations || articulations.length === 0) return 1.0;
  let hasAccent = false;
  let hasMarcato = false;
  for (const art of articulations) {
    if (art.kind === 'marcato') hasMarcato = true;
    else if (art.kind === 'accent') hasAccent = true;
  }
  if (hasMarcato) return 1.3;
  if (hasAccent) return 1.2;
  return 1.0;
}

function getGateMultiplier(articulations: readonly ArticulationIR[] | undefined): number {
  if (!articulations || articulations.length === 0) return 1.0;
  let hasFermata = false;
  let hasStaccato = false;
  let hasTenuto = false;
  let hasMarcato = false;
  for (const art of articulations) {
    if (art.kind === 'fermata') hasFermata = true;
    else if (art.kind === 'staccato') hasStaccato = true;
    else if (art.kind === 'tenuto') hasTenuto = true;
    else if (art.kind === 'marcato') hasMarcato = true;
  }
  if (hasFermata) return 1.0;
  if (hasStaccato && hasTenuto) return 0.75;
  if (hasStaccato) return 0.5;
  if (hasMarcato) return 0.7;
  return 1.0;
}

interface FermataHold {
  readonly rat: Rational | null;
  readonly approx: number;
  readonly holdSec: number;
}

export function buildPlaybackTimeline(
  ir: ScoreIR,
  options: TimelineOptions = {}
): PlaybackTimeline {
  const bpm =
    options.bpm !== undefined && Number.isFinite(options.bpm)
      ? Math.max(10, Math.min(600, options.bpm))
      : 100;
  const expandRepeats = options.expandRepeats ?? true;
  const secPerWhole = (60 / bpm) * 4;

  const primaryMeasures = ir.staves[0]?.measures ?? ir.measures;
  if (primaryMeasures.length === 0) {
    return { bpm, totalDurationSec: 0, events: [], visualSpans: [] };
  }

  const steps = buildMeasureOrder(primaryMeasures, expandRepeats);

  // Measure duration across all staves for each measure index
  const measureDurationsRational: Array<Rational | null> = [];
  const measureDurationsWhole: number[] = primaryMeasures.map((pm, mIdx) => {
    let maxEnd: Rational = ZERO;
    let approxMax = 0;
    let overflowed = false;
    for (const staff of ir.staves) {
      const m = staff.measures[mIdx];
      if (!m) continue;
      for (const ev of m.events) {
        const end = tryAdd(ev.beatStart, ev.duration);
        if (end) {
          if (cmp(end, maxEnd) > 0) maxEnd = end;
        } else {
          overflowed = true;
          approxMax = Math.max(approxMax, toNumber(ev.beatStart) + toNumber(ev.duration));
        }
      }
    }
    const whole = Math.max(toNumber(maxEnd), approxMax);
    if (whole > 0) {
      measureDurationsRational.push(overflowed || approxMax > toNumber(maxEnd) ? null : maxEnd);
      return whole;
    }
    const fallbackCap = pm.capacityOverride ?? pm.time.measureCapacity;
    measureDurationsRational.push(fallbackCap);
    return toNumber(fallbackCap);
  });

  // Shared score-wide fermata hold map across all staves/voices per expanded occurrence
  const occHolds: FermataHold[][] = [];
  const occStartSec: number[] = [];
  let tCursor = 0;

  for (let occIdx = 0; occIdx < steps.length; occIdx++) {
    const mIdx = steps[occIdx]!.mIdx;
    const holdByRelease = new Map<string, FermataHold>();

    for (const staff of ir.staves) {
      const m = staff.measures[mIdx];
      if (!m) continue;
      for (const v of m.voices) {
        for (const ev of v.events) {
          if (ev.kind !== 'notes' && ev.kind !== 'rest') continue;
          if (!ev.articulations?.some((a) => a.kind === 'fermata')) continue;

          const writtenDurSec = toNumber(ev.duration) * secPerWhole;
          const holdSec = 0.5 * writtenDurSec;
          if (holdSec <= 0) continue;

          const releaseRat = tryAdd(ev.beatStart, ev.duration);
          const approx = releaseRat
            ? toNumber(releaseRat)
            : toNumber(ev.beatStart) + toNumber(ev.duration);
          const relKey = releaseRat
            ? `${releaseRat.num}/${releaseRat.den}`
            : `approx:${approx.toFixed(12)}`;

          const existing = holdByRelease.get(relKey);
          if (!existing || holdSec > existing.holdSec) {
            holdByRelease.set(relKey, { rat: releaseRat, approx, holdSec });
          }
        }
      }
    }

    const sortedHolds = Array.from(holdByRelease.values()).sort((a, b) =>
      a.rat && b.rat ? cmp(a.rat, b.rat) : a.approx - b.approx
    );
    occHolds.push(sortedHolds);
    occStartSec.push(tCursor);

    let occHoldTotal = 0;
    for (const h of sortedHolds) {
      occHoldTotal += h.holdSec;
    }
    tCursor += measureDurationsWhole[mIdx]! * secPerWhole + occHoldTotal;
  }

  const mapTimeSec = (occIdx: number, beatRat: Rational | null, approxBeat: number): number => {
    const base = occStartSec[occIdx]! + (beatRat ? toNumber(beatRat) : approxBeat) * secPerWhole;
    let holdSum = 0;
    for (const h of occHolds[occIdx]!) {
      const reached =
        beatRat && h.rat ? cmp(h.rat, beatRat) <= 0 : h.approx <= approxBeat + 1e-12;
      if (reached) {
        holdSum += h.holdSec;
      } else if (beatRat && h.rat) {
        break;
      }
    }
    return base + holdSum;
  };

  const rawAudioEvents: AudioNoteEvent[] = [];
  const rawVisualSpans: PlaybackVisualSpan[] = [];

  for (const staff of ir.staves) {
    // Index forward ties within staff
    const forwardTie = new Map<string, string>();
    for (const tie of staff.ties) {
      forwardTie.set(tiePitchKey(tie.fromEventId, tie.diatonicPitch, tie.alter), tie.toEventId);
    }

    interface OccNoteEntry {
      readonly occIdx: number;
      readonly mIdx: number;
      readonly beatStart: Rational;
      readonly beatEnd: Rational | null;
      readonly measureEnd: Rational | null;
      readonly startSec: number;
      readonly durSec: number;
      readonly voiceId: string;
      readonly ev: NoteOrChordEventIR;
      readonly attackVel: number;
      readonly sustainVel: number | undefined;
      readonly steadyVel: number;
    }

    const occEventLookup = new Map<string, OccNoteEntry>();
    const orderedNotes: OccNoteEntry[] = [];

    // Chronological beat-slice traversal across all events (notes, rests, spacers)
    let steadyVel = DEFAULT_VELOCITY;
    let savedSteadyVel = DEFAULT_VELOCITY;

    for (let occIdx = 0; occIdx < steps.length; occIdx++) {
      const step = steps[occIdx]!;
      if (step.restoreOnEntry) {
        steadyVel = savedSteadyVel;
      }
      if (step.saveOnEntry) {
        savedSteadyVel = steadyVel;
      }

      const mIdx = step.mIdx;
      const m = staff.measures[mIdx];
      if (!m) continue;
      const mEndRat =
        measureDurationsRational[mIdx] === undefined
          ? (m.capacityOverride ?? m.time.measureCapacity)
          : measureDurationsRational[mIdx]!;

      const sliceItems: Array<{ voiceIdx: number; voiceId: string; ev: MeasureEventIR }> = [];
      for (let voiceIdx = 0; voiceIdx < m.voices.length; voiceIdx++) {
        const v = m.voices[voiceIdx]!;
        for (const ev of v.events) {
          sliceItems.push({ voiceIdx, voiceId: v.voiceId, ev });
        }
      }
      sliceItems.sort(
        (a, b) => cmp(a.ev.beatStart, b.ev.beatStart) || a.voiceIdx - b.voiceIdx
      );

      let sIdx = 0;
      while (sIdx < sliceItems.length) {
        const sliceBeat = sliceItems[sIdx]!.ev.beatStart;
        let sEnd = sIdx + 1;
        while (
          sEnd < sliceItems.length &&
          cmp(sliceItems[sEnd]!.ev.beatStart, sliceBeat) === 0
        ) {
          sEnd++;
        }

        let sliceDynamic = undefined;
        for (let k = sIdx; k < sEnd; k++) {
          if (sliceItems[k]!.ev.dynamic) {
            sliceDynamic = sliceItems[k]!.ev.dynamic;
            break;
          }
        }

        let beatAttackVel = steadyVel;
        let beatSustainVel: number | undefined = undefined;
        if (sliceDynamic) {
          if (sliceDynamic.kind === 'sfz') {
            beatAttackVel = Math.min(1.0, Math.max(0.92, steadyVel + 0.22));
          } else if (sliceDynamic.kind === 'fp') {
            beatAttackVel = 0.88;
            beatSustainVel = 0.46;
            steadyVel = 0.46;
          } else {
            steadyVel = STEADY_DYNAMIC_VELOCITIES[sliceDynamic.kind];
            beatAttackVel = steadyVel;
          }
        }

        for (let k = sIdx; k < sEnd; k++) {
          const item = sliceItems[k]!;
          if (item.ev.kind !== 'notes') continue;
          const beatEnd = tryAdd(item.ev.beatStart, item.ev.duration);
          const approxEnd = toNumber(item.ev.beatStart) + toNumber(item.ev.duration);
          const startSec = mapTimeSec(occIdx, item.ev.beatStart, toNumber(item.ev.beatStart));
          const endSec = mapTimeSec(occIdx, beatEnd, approxEnd);
          const entry: OccNoteEntry = {
            occIdx,
            mIdx,
            beatStart: item.ev.beatStart,
            beatEnd,
            measureEnd: mEndRat,
            startSec,
            durSec: Math.max(0, endSec - startSec),
            voiceId: item.voiceId,
            ev: item.ev,
            attackVel: beatAttackVel,
            sustainVel: beatSustainVel,
            steadyVel,
          };
          occEventLookup.set(`${occIdx}:${item.ev.id}`, entry);
          orderedNotes.push(entry);
        }

        sIdx = sEnd;
      }
    }

    const absorbedTargets = new Set<string>();

    const findContiguousNextEntry = (
      curEntry: OccNoteEntry,
      diatonicPitch: number,
      alter: number
    ): { nextEvId: string; nextEntry: OccNoteEntry } | null => {
      const nextEvId = forwardTie.get(
        tiePitchKey(curEntry.ev.id, diatonicPitch, alter)
      );
      if (!nextEvId) return null;
      const nextEntry =
        occEventLookup.get(`${curEntry.occIdx}:${nextEvId}`) ??
        occEventLookup.get(`${curEntry.occIdx + 1}:${nextEvId}`);
      if (!nextEntry) return null;
      const isContiguous =
        nextEntry.occIdx === curEntry.occIdx
          ? curEntry.beatEnd !== null
            ? cmp(curEntry.beatEnd, nextEntry.beatStart) === 0
            : Math.abs(curEntry.startSec + curEntry.durSec - nextEntry.startSec) <= 1e-6
          : nextEntry.occIdx === curEntry.occIdx + 1 &&
              curEntry.beatEnd !== null &&
              curEntry.measureEnd !== null
            ? cmp(curEntry.beatEnd, curEntry.measureEnd) === 0 &&
              cmp(nextEntry.beatStart, ZERO) === 0
            : Math.abs(curEntry.startSec + curEntry.durSec - nextEntry.startSec) <= 1e-6;
      return isContiguous ? { nextEvId, nextEntry } : null;
    };

    for (const entry of orderedNotes) {
      const { occIdx, startSec: hostStartSec, durSec: hostDurSec, voiceId, ev } = entry;

      // Schedule grace notes just before host onset (allowing raw negative pre-roll)
      if (ev.gracePrefix && ev.gracePrefix.length > 0) {
        const graceCount = ev.gracePrefix.length;
        const graceDur = Math.min(0.075, (hostDurSec * 0.35) / graceCount);
        const gDur = graceDur > 0 ? Math.min(graceDur, Math.max(1e-6, graceDur * 0.9)) : 0;
        const totalGrace = graceDur * graceCount;
        let gStart = hostStartSec - totalGrace;
        const graceVel = Math.max(0.1, entry.steadyVel * 0.76);
        for (const ge of ev.gracePrefix) {
          for (const gp of ge.notes) {
            rawAudioEvents.push({
              eventId: ge.id,
              staffId: staff.id,
              voiceId,
              midi: gp.midi,
              frequencyHz: midiToFrequency(gp.midi),
              startSec: gStart,
              durationSec: gDur,
              velocity: graceVel,
              isGrace: true,
            });
          }
          if (ge.notes.length > 0 && gDur > 0) {
            rawVisualSpans.push({
              eventId: ge.id,
              startSec: gStart,
              endSec: gStart + gDur,
              staffId: staff.id,
              voiceId,
              isGrace: true,
            });
          }
          gStart += graceDur;
        }
      }

      let visMinStart = Infinity;
      let visMaxEnd = -Infinity;
      const entryGate = getGateMultiplier(ev.articulations);

      for (const pitch of ev.notes) {
        const forward = findContiguousNextEntry(entry, pitch.diatonicPitch, pitch.alter);
        const segStart = hostStartSec;
        const segEnd = forward
          ? hostStartSec + hostDurSec
          : hostStartSec + hostDurSec * entryGate;
        if (segStart < visMinStart) visMinStart = segStart;
        if (segEnd > visMaxEnd) visMaxEnd = segEnd;

        const occKey = `${occIdx}:${tiePitchKey(ev.id, pitch.diatonicPitch, pitch.alter)}`;
        if (absorbedTargets.has(occKey)) continue;

        // Walk tie chain across contiguous time-adjacent occurrences
        let curEntry = entry;
        const visited = new Set<string>();
        visited.add(occKey);
        const maxChainSteps = orderedNotes.length + 1;
        for (let guard = 0; guard < maxChainSteps; guard++) {
          const link = findContiguousNextEntry(curEntry, pitch.diatonicPitch, pitch.alter);
          if (!link) break;
          const nextOccKey = `${link.nextEntry.occIdx}:${tiePitchKey(link.nextEvId, pitch.diatonicPitch, pitch.alter)}`;
          if (visited.has(nextOccKey)) break;
          visited.add(nextOccKey);
          absorbedTargets.add(nextOccKey);
          curEntry = link.nextEntry;
        }

        const attackBoost = getAttackBoost(entry.ev.articulations);
        const gate = getGateMultiplier(curEntry.ev.articulations);
        const priorMappedDur = curEntry.startSec - hostStartSec;
        const terminalMappedDur = curEntry.durSec;
        const durationSec = Math.max(
          MIN_NOTE_DURATION_SEC,
          priorMappedDur + terminalMappedDur * gate
        );
        const velocity = Math.min(1.0, entry.attackVel * attackBoost);

        const baseEvent: AudioNoteEvent = {
          eventId: ev.id,
          staffId: staff.id,
          voiceId,
          midi: pitch.midi,
          frequencyHz: midiToFrequency(pitch.midi),
          startSec: hostStartSec,
          durationSec,
          velocity,
          ...(entry.sustainVel !== undefined ? { sustainVelocity: entry.sustainVel } : {}),
          isGrace: false,
        };
        rawAudioEvents.push(baseEvent);
      }

      if (ev.notes.length > 0 && visMinStart < visMaxEnd) {
        rawVisualSpans.push({
          eventId: ev.id,
          startSec: visMinStart,
          endSec: visMaxEnd,
          staffId: staff.id,
          voiceId,
          isGrace: false,
        });
      }
    }
  }

  // Opening grace pre-roll: shift entire timeline forward if any grace starts before 0
  let minRawStart = 0;
  for (const ev of rawAudioEvents) {
    if (ev.startSec < minRawStart) {
      minRawStart = ev.startSec;
    }
  }
  const shiftSec = minRawStart < 0 ? -minRawStart : 0;
  const audioEvents =
    shiftSec > 0
      ? rawAudioEvents.map((ev) => ({ ...ev, startSec: ev.startSec + shiftSec }))
      : rawAudioEvents;
  const visualSpans =
    shiftSec > 0
      ? rawVisualSpans.map((sp) => ({
          ...sp,
          startSec: sp.startSec + shiftSec,
          endSec: sp.endSec + shiftSec,
        }))
      : rawVisualSpans;

  audioEvents.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
  visualSpans.sort(
    (a, b) =>
      a.startSec - b.startSec ||
      a.endSec - b.endSec ||
      (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0)
  );
  let totalDurationSec = tCursor + shiftSec;
  for (const ev of audioEvents) {
    totalDurationSec = Math.max(totalDurationSec, ev.startSec + ev.durationSec);
  }

  return {
    bpm,
    totalDurationSec,
    events: audioEvents,
    visualSpans,
  };
}
