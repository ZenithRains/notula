import { cmp, toNumber, tryAdd, ZERO, type Rational } from '../core/rational.js';
import type { MeasureIR, NoteOrChordEventIR, ScoreIR } from '../ir/types.js';

export interface AudioNoteEvent {
  readonly eventId: string;
  readonly staffId: string;
  readonly voiceId: string;
  readonly midi: number;
  readonly frequencyHz: number;
  readonly startSec: number;
  readonly durationSec: number;
  readonly velocity: number;
  readonly isGrace: boolean;
}

export interface PlaybackTimeline {
  readonly bpm: number;
  readonly totalDurationSec: number;
  readonly events: readonly AudioNoteEvent[];
}

export interface TimelineOptions {
  readonly bpm?: number; // quarter-note BPM (default 100)
  readonly expandRepeats?: boolean; // default true
}

export const MAX_PLAYBACK_OCCURRENCES = 512;

export function midiToFrequency(midi: number): number {
  const safeMidi = Number.isFinite(midi) ? Math.max(0, Math.min(127, midi)) : 69;
  return 440 * Math.pow(2, (safeMidi - 69) / 12);
}

function buildMeasureOrder(measures: readonly MeasureIR[], expandRepeats: boolean): number[] {
  if (!expandRepeats) {
    const count = Math.min(measures.length, MAX_PLAYBACK_OCCURRENCES);
    return Array.from({ length: count }, (_, i) => i);
  }
  const order: number[] = [];
  let repeatStart = 0;
  const repeated = new Set<number>();

  for (let i = 0; i < measures.length; i++) {
    if (order.length >= MAX_PLAYBACK_OCCURRENCES) break;
    const m = measures[i]!;
    if (m.openingBarline === '|:') {
      repeatStart = i;
    }
    order.push(i);
    if (m.barline === '|:') {
      repeatStart = i + 1;
    }
    if ((m.barline === ':|' || m.barline === ':|:') && !repeated.has(i)) {
      repeated.add(i);
      const jumpTarget = repeatStart;
      i = jumpTarget - 1;
      continue;
    }
    if (m.barline === ':|:' && repeated.has(i)) {
      repeatStart = i + 1;
    }
  }

  return order;
}

function tiePitchKey(eventId: string, diatonicPitch: number, alter: number): string {
  return `${eventId}:${diatonicPitch}:${alter}`;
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
    return { bpm, totalDurationSec: 0, events: [] };
  }

  const order = buildMeasureOrder(primaryMeasures, expandRepeats);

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

  const occStartSec: number[] = [];
  let tCursor = 0;
  for (const mIdx of order) {
    occStartSec.push(tCursor);
    tCursor += measureDurationsWhole[mIdx]! * secPerWhole;
  }

  const audioEvents: AudioNoteEvent[] = [];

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
    }

    const occEventLookup = new Map<string, OccNoteEntry>();
    const orderedNotes: OccNoteEntry[] = [];

    for (let occIdx = 0; occIdx < order.length; occIdx++) {
      const mIdx = order[occIdx]!;
      const m = staff.measures[mIdx];
      if (!m) continue;
      const mStart = occStartSec[occIdx]!;
      const mEndRat =
        measureDurationsRational[mIdx] === undefined
          ? (m.capacityOverride ?? m.time.measureCapacity)
          : measureDurationsRational[mIdx]!;

      for (const v of m.voices) {
        for (const ev of v.events) {
          if (ev.kind !== 'notes') continue;
          const entry: OccNoteEntry = {
            occIdx,
            mIdx,
            beatStart: ev.beatStart,
            beatEnd: tryAdd(ev.beatStart, ev.duration),
            measureEnd: mEndRat,
            startSec: mStart + toNumber(ev.beatStart) * secPerWhole,
            durSec: toNumber(ev.duration) * secPerWhole,
            voiceId: v.voiceId,
            ev,
          };
          occEventLookup.set(`${occIdx}:${ev.id}`, entry);
          orderedNotes.push(entry);
        }
      }
    }

    const absorbedTargets = new Set<string>();

    for (const entry of orderedNotes) {
      const { occIdx, startSec: hostStartSec, durSec: hostDurSec, voiceId, ev } = entry;

      // Schedule grace notes just before host onset
      if (ev.gracePrefix && ev.gracePrefix.length > 0) {
        const graceCount = ev.gracePrefix.length;
        const graceDur = Math.min(0.075, (hostDurSec * 0.35) / graceCount);
        const totalGrace = graceDur * graceCount;
        let gStart = Math.max(0, hostStartSec - totalGrace);
        for (const ge of ev.gracePrefix) {
          for (const gp of ge.notes) {
            audioEvents.push({
              eventId: ge.id,
              staffId: staff.id,
              voiceId,
              midi: gp.midi,
              frequencyHz: midiToFrequency(gp.midi),
              startSec: gStart,
              durationSec: graceDur * 0.9,
              velocity: 0.55,
              isGrace: true,
            });
          }
          gStart += graceDur;
        }
      }

      for (const pitch of ev.notes) {
        const occKey = `${occIdx}:${tiePitchKey(ev.id, pitch.diatonicPitch, pitch.alter)}`;
        if (absorbedTargets.has(occKey)) continue;

        // Walk tie chain across contiguous time-adjacent occurrences
        let totalDurSec = hostDurSec;
        let curEntry = entry;
        const visited = new Set<string>();
        visited.add(occKey);
        const maxChainSteps = orderedNotes.length + 1;
        for (let guard = 0; guard < maxChainSteps; guard++) {
          const nextEvId = forwardTie.get(
            tiePitchKey(curEntry.ev.id, pitch.diatonicPitch, pitch.alter)
          );
          if (!nextEvId) break;
          const nextEntry =
            occEventLookup.get(`${curEntry.occIdx}:${nextEvId}`) ??
            occEventLookup.get(`${curEntry.occIdx + 1}:${nextEvId}`);
          if (!nextEntry) break;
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
          if (!isContiguous) break;
          const nextOccKey = `${nextEntry.occIdx}:${tiePitchKey(nextEvId, pitch.diatonicPitch, pitch.alter)}`;
          if (visited.has(nextOccKey)) break;
          visited.add(nextOccKey);
          absorbedTargets.add(nextOccKey);
          totalDurSec += nextEntry.durSec;
          curEntry = nextEntry;
        }

        audioEvents.push({
          eventId: ev.id,
          staffId: staff.id,
          voiceId,
          midi: pitch.midi,
          frequencyHz: midiToFrequency(pitch.midi),
          startSec: hostStartSec,
          durationSec: Math.max(0.03, totalDurSec),
          velocity: 0.72,
          isGrace: false,
        });
      }
    }
  }

  audioEvents.sort((a, b) => a.startSec - b.startSec || a.midi - b.midi);
  let totalDurationSec = tCursor;
  for (const ev of audioEvents) {
    totalDurationSec = Math.max(totalDurationSec, ev.startSec + ev.durationSec);
  }

  return {
    bpm,
    totalDurationSec,
    events: audioEvents,
  };
}
