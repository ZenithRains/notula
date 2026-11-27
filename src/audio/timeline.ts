import { cmp, toNumber, tryAdd, ZERO, type Rational } from '../core/rational.js';
import type { PitchLetter } from '../dsl/ast.js';
import type {
  ArticulationIR,
  DynamicKind,
  HairpinIR,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  OrnamentKind,
  PedalMarkIR,
  PitchIR,
  ScoreIR,
  TempoMarkIR,
  VoltaRegionIR,
} from '../ir/types.js';

export interface GainContourPoint {
  readonly offsetSec: number;
  readonly multiplier: number;
}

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
  readonly gainContour?: readonly GainContourPoint[];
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
export const MAX_TREMOLO_SLICES = 64;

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
  readonly voltaReentry?: boolean;
}

export function midiToFrequency(midi: number): number {
  const safeMidi = Number.isFinite(midi) ? Math.max(0, Math.min(127, midi)) : 69;
  return 440 * Math.pow(2, (safeMidi - 69) / 12);
}

function buildMeasureOrder(
  measures: readonly MeasureIR[],
  expandRepeats: boolean,
  voltas?: readonly VoltaRegionIR[],
  hasInvalidRepeats?: boolean
): PlaybackMeasureStep[] {
  if (!expandRepeats || hasInvalidRepeats) {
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
  let justJumpedFromVolta = false;
  const repeated = new Set<number>();

  const voltaByEnd1 = new Map<number, VoltaRegionIR>();
  const voltaStarts = new Set<number>();
  if (voltas) {
    for (const v of voltas) {
      if (
        v.repeatStartMeasure >= 0 &&
        v.repeatStartMeasure < v.ending1Start &&
        v.ending1Start <= v.ending1End &&
        v.ending1End + 1 === v.ending2Start &&
        v.ending2Start <= v.ending2End &&
        v.ending2End < measures.length
      ) {
        voltaByEnd1.set(v.ending1End, v);
        voltaStarts.add(v.repeatStartMeasure);
      }
    }
  }
  let activeVoltaPass2: VoltaRegionIR | null = null;

  for (let i = 0; i < measures.length; i++) {
    if (steps.length >= MAX_PLAYBACK_OCCURRENCES) break;
    const m = measures[i]!;
    if (!justJumpedBack && (m.openingBarline === '|:' || (voltaStarts.has(i) && repeatStart !== i))) {
      repeatStart = i;
      savedForRepeatStart = null;
    }

    let saveOnEntry = false;
    let restoreOnEntry = false;
    let voltaReentry = false;
    if (justJumpedBack) {
      restoreOnEntry = true;
      voltaReentry = justJumpedFromVolta;
      justJumpedBack = false;
      justJumpedFromVolta = false;
    } else if (i === repeatStart && savedForRepeatStart !== repeatStart) {
      saveOnEntry = true;
      savedForRepeatStart = repeatStart;
    }

    steps.push({ mIdx: i, saveOnEntry, restoreOnEntry, ...(voltaReentry ? { voltaReentry: true } : {}) });

    if (activeVoltaPass2 !== null) {
      if (i === activeVoltaPass2.ending1Start - 1) {
        i = activeVoltaPass2.ending2Start - 1;
        continue;
      }
      if (i === activeVoltaPass2.ending2End) {
        activeVoltaPass2 = null;
        repeatStart = i + 1;
        savedForRepeatStart = null;
        continue;
      }
    }

    if (m.barline === '|:') {
      repeatStart = i + 1;
      savedForRepeatStart = null;
    }
    if ((m.barline === ':|' || m.barline === ':|:') && !repeated.has(i)) {
      repeated.add(i);
      justJumpedBack = true;
      const v = voltaByEnd1.get(i);
      if (v) {
        activeVoltaPass2 = v;
        justJumpedFromVolta = true;
      }
      i = (v ? v.repeatStartMeasure : repeatStart) - 1;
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

interface TempoSegment {
  readonly b0: number;
  readonly b1: number;
  readonly secPerWhole: number;
}

interface PedalInterval {
  readonly downSec: number;
  readonly upSec: number;
}

function clampBpm(bpm: number): number {
  return Math.max(10, Math.min(600, bpm));
}

function integrateBeatsFromZero(segs: readonly TempoSegment[], beat: number): number {
  if (beat <= 0) return 0;
  let sec = 0;
  let covered = 0;
  for (const s of segs) {
    if (beat <= s.b0) break;
    const hi = Math.min(beat, s.b1);
    if (hi > s.b0) {
      sec += (hi - s.b0) * s.secPerWhole;
      covered = hi;
    }
    if (beat <= s.b1) return sec;
  }
  if (beat > covered && segs.length > 0) {
    sec += (beat - covered) * segs[segs.length - 1]!.secPerWhole;
  }
  return sec;
}

interface MappedHairpinOcc {
  readonly hp: HairpinIR;
  readonly startOccIdx: number;
  readonly endOccIdx: number;
  readonly t0: number;
  readonly t1: number;
}

interface ContourSegment {
  readonly t0: number;
  readonly t1: number;
  readonly v0: number;
  readonly v1: number;
  readonly isHairpin: boolean;
}

interface ActiveContourHp {
  readonly occ: MappedHairpinOcc;
  readonly v0: number;
  readonly v1: number;
}

function evalActiveHp(act: ActiveContourHp, t: number): number {
  const span = act.occ.t1 - act.occ.t0;
  if (span <= 1e-12) return act.v1;
  const frac = Math.max(0, Math.min(1, (t - act.occ.t0) / span));
  return act.v0 + (act.v1 - act.v0) * frac;
}

function evalSegmentAt(seg: ContourSegment, t: number): number {
  if (!Number.isFinite(seg.t1) || seg.t1 <= seg.t0 + 1e-12) return seg.v0;
  const frac = Math.max(0, Math.min(1, (t - seg.t0) / (seg.t1 - seg.t0)));
  return seg.v0 + (seg.v1 - seg.v0) * frac;
}

function findContourSegmentAt(
  segments: readonly ContourSegment[],
  rawT: number
): ContourSegment | null {
  if (segments.length === 0) return null;
  const t = rawT < 0 ? 0 : rawT;
  for (const seg of segments) {
    if (t < seg.t1 - 1e-12 || !Number.isFinite(seg.t1)) {
      return seg;
    }
  }
  return segments[segments.length - 1] ?? null;
}

function sampleContourAt(segments: readonly ContourSegment[], rawT: number): number {
  const seg = findContourSegmentAt(segments, rawT);
  if (!seg) return DEFAULT_VELOCITY;
  const t = rawT < 0 ? 0 : rawT;
  return evalSegmentAt(seg, Math.min(seg.t1, Math.max(seg.t0, t)));
}

function buildGainContour(
  segments: readonly ContourSegment[],
  evStart: number,
  evEnd: number
): GainContourPoint[] | undefined {
  if (!(evEnd > evStart + 1e-12)) return undefined;
  const overlapping: ContourSegment[] = [];
  for (const seg of segments) {
    if (seg.t1 <= evStart + 1e-9) continue;
    if (seg.t0 >= evEnd - 1e-9) break;
    overlapping.push(seg);
  }
  if (overlapping.length === 0) return undefined;
  const overlapsHairpin = overlapping.some((s) => s.isHairpin);
  if (!overlapsHairpin) return undefined;
  const hasSlope = overlapping.some(
    (s) => s.isHairpin && Math.abs(s.v1 - s.v0) > 1e-9
  );
  let hasStep = false;
  for (let i = 1; i < overlapping.length; i++) {
    if (Math.abs(overlapping[i]!.v0 - overlapping[i - 1]!.v1) > 1e-9) {
      hasStep = true;
      break;
    }
  }
  if (!hasSlope && !hasStep) return undefined;

  const steadyAtAttack = evalSegmentAt(overlapping[0]!, evStart);
  if (!(steadyAtAttack > 0) || !Number.isFinite(steadyAtAttack)) return undefined;

  const points: GainContourPoint[] = [{ offsetSec: 0, multiplier: 1 }];
  const totalDur = evEnd - evStart;

  for (const seg of overlapping) {
    const segStart = Math.max(evStart, seg.t0);
    const segEnd = Math.min(evEnd, seg.t1);
    if (segEnd <= evStart + 1e-9) continue;

    const startVal = evalSegmentAt(seg, segStart);
    const startOffset = Math.min(totalDur, Math.max(0, segStart - evStart));
    const startMult = Math.max(0.01, startVal / steadyAtAttack);
    if (Number.isFinite(startOffset) && Number.isFinite(startMult)) {
      const prev = points[points.length - 1]!;
      if (
        Math.abs(startOffset - prev.offsetSec) <= 1e-9 &&
        Math.abs(startMult - prev.multiplier) > 1e-9
      ) {
        points.push({ offsetSec: startOffset, multiplier: startMult });
      }
    }

    const endVal = evalSegmentAt(seg, segEnd);
    const offsetSec = Math.min(totalDur, Math.max(0, segEnd - evStart));
    const multiplier = Math.max(0.01, endVal / steadyAtAttack);
    if (!Number.isFinite(offsetSec) || !Number.isFinite(multiplier)) continue;
    const prev = points[points.length - 1]!;
    if (
      Math.abs(offsetSec - prev.offsetSec) > 1e-9 ||
      Math.abs(multiplier - prev.multiplier) > 1e-9
    ) {
      points.push({ offsetSec, multiplier });
    }
  }

  return points.length > 1 ? points : undefined;
}

const LETTERS: readonly PitchLetter[] = ['c', 'd', 'e', 'f', 'g', 'a', 'b'];
const LETTER_INDEX: Readonly<Record<PitchLetter, number>> = {
  c: 0,
  d: 1,
  e: 2,
  f: 3,
  g: 4,
  a: 5,
  b: 6,
};
const LETTER_SEMITONE: Readonly<Record<PitchLetter, number>> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};
const SHARP_ORDER: readonly PitchLetter[] = ['f', 'c', 'g', 'd', 'a', 'e', 'b'];
const FLAT_ORDER: readonly PitchLetter[] = ['b', 'e', 'a', 'd', 'g', 'c', 'f'];

function keyAlterForLetter(letter: PitchLetter, fifths: number): number {
  const n = Math.min(7, Math.abs(Math.trunc(fifths)));
  if (fifths > 0) {
    for (let i = 0; i < n; i++) if (SHARP_ORDER[i] === letter) return 1;
  } else if (fifths < 0) {
    for (let i = 0; i < n; i++) if (FLAT_ORDER[i] === letter) return -1;
  }
  return 0;
}

function diatonicNeighborMidi(pitch: PitchIR, fifths: number, step: 1 | -1): number {
  const idx = LETTER_INDEX[pitch.letter];
  const nextIdx = (idx + (step === 1 ? 1 : 6)) % 7;
  const oct = pitch.octave + (step === 1 && idx === 6 ? 1 : step === -1 && idx === 0 ? -1 : 0);
  const nextLetter = LETTERS[nextIdx]!;
  const midi = (oct + 1) * 12 + LETTER_SEMITONE[nextLetter] + keyAlterForLetter(nextLetter, fifths);
  return Math.max(0, Math.min(127, midi));
}

function selectHighestPitch(notes: readonly PitchIR[]): PitchIR | null {
  if (notes.length === 0) return null;
  let best = notes[0]!;
  for (let i = 1; i < notes.length; i++) {
    const p = notes[i]!;
    if (
      p.midi > best.midi ||
      (p.midi === best.midi &&
        (p.diatonicPitch > best.diatonicPitch ||
          (p.diatonicPitch === best.diatonicPitch && p.alter > best.alter)))
    ) {
      best = p;
    }
  }
  return best;
}

function beatSecAt(segs: readonly TempoSegment[], beat: number): number {
  for (const s of segs) {
    if (beat < s.b1 - 1e-12) return s.secPerWhole / 4;
  }
  return (segs[segs.length - 1]?.secPerWhole ?? 2.4) / 4;
}

interface OrnamentSlice {
  readonly midi: number;
  readonly startSec: number;
  readonly durationSec: number;
}

function buildOrnamentSlices(
  kind: OrnamentKind,
  pitch: PitchIR,
  fifths: number,
  startSec: number,
  dur: number,
  beatSec: number
): OrnamentSlice[] {
  const main = pitch.midi;
  const fallback = [{ midi: main, startSec, durationSec: dur }];
  if (!Number.isFinite(dur) || !Number.isFinite(startSec) || startSec < 0) {
    return fallback;
  }

  let midis: number[];
  let durs: number[];

  if (kind === 'trill') {
    if (dur < 0.12) return fallback;
    const upper = diatonicNeighborMidi(pitch, fifths, 1);
    const stepSec = Math.min(0.085, Math.max(0.055, beatSec / 8));
    durs = [];
    let rem = dur;
    while (rem > 1e-9) {
      if (rem <= stepSec + 1e-9) {
        if (durs.length >= 2 && rem < stepSec * 0.5) {
          durs[durs.length - 1]! += rem;
        } else {
          durs.push(rem);
        }
        break;
      }
      durs.push(stepSec);
      rem -= stepSec;
    }
    midis = durs.map((_, i) => (i % 2 === 0 ? main : upper));
  } else if (kind === 'prall' || kind === 'mordent') {
    if (dur < 0.14) return fallback;
    const neighbor = diatonicNeighborMidi(pitch, fifths, kind === 'prall' ? 1 : -1);
    const q = Math.min(0.065, dur * 0.22);
    midis = [main, neighbor, main];
    durs = [q, q, dur - 2 * q];
  } else {
    if (dur < 0.16) return fallback;
    const upper = diatonicNeighborMidi(pitch, fifths, 1);
    const lower = diatonicNeighborMidi(pitch, fifths, -1);
    const q = Math.min(0.1, dur / 4);
    midis = [upper, main, lower, main];
    durs = [q, q, q, dur - 3 * q];
  }

  const out: OrnamentSlice[] = [];
  const endTarget = startSec + dur;
  let curStart = startSec;
  for (let i = 0; i < durs.length; i++) {
    const isLast = i === durs.length - 1;
    const subEnd = isLast ? endTarget : curStart + durs[i]!;
    const subDur = subEnd - curStart;
    if (subDur <= 0) return fallback;
    out.push({ midi: midis[i]!, startSec: curStart, durationSec: subDur });
    curStart = subEnd;
  }
  return out;
}

export function buildPlaybackTimeline(
  ir: ScoreIR,
  options: TimelineOptions = {}
): PlaybackTimeline {
  const overrideBpm =
    options.bpm !== undefined && Number.isFinite(options.bpm)
      ? clampBpm(options.bpm)
      : undefined;
  const expandRepeats = options.expandRepeats ?? true;

  const primaryMeasures = ir.staves[0]?.measures ?? ir.measures;
  if (primaryMeasures.length === 0) {
    const emptyBeat0Bpm = ir.tempos?.find(
      (t) => t.measureIndex === 0 && cmp(t.beatStart, ZERO) <= 0 && t.quarterBpm !== undefined && Number.isFinite(t.quarterBpm)
    )?.quarterBpm;
    return {
      bpm: overrideBpm ?? (emptyBeat0Bpm !== undefined ? clampBpm(emptyBeat0Bpm) : 100),
      totalDurationSec: 0,
      events: [],
      visualSpans: [],
    };
  }

  const steps = buildMeasureOrder(
    primaryMeasures,
    expandRepeats,
    ir.voltas,
    ir.hasInvalidRepeats
  );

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

  // AUD-06: Precompute piecewise-constant tempo segments per expanded occurrence
  const temposByMeasure = new Map<number, TempoMarkIR[]>();
  if (overrideBpm === undefined && ir.tempos && ir.tempos.length > 0) {
    for (const tm of ir.tempos) {
      if (tm.quarterBpm === undefined || !Number.isFinite(tm.quarterBpm)) continue;
      const list = temposByMeasure.get(tm.measureIndex) ?? [];
      list.push(tm);
      temposByMeasure.set(tm.measureIndex, list);
    }
    for (const list of temposByMeasure.values()) {
      list.sort((a, b) => cmp(a.beatStart, b.beatStart));
    }
  }

  let activeQuarterBpm = overrideBpm ?? 100;
  let savedQuarterBpm = activeQuarterBpm;
  let initialEffectiveBpm = activeQuarterBpm;
  const occTempoSegments: TempoSegment[][] = [];

  for (let occIdx = 0; occIdx < steps.length; occIdx++) {
    const step = steps[occIdx]!;
    if (overrideBpm === undefined) {
      if (step.restoreOnEntry) activeQuarterBpm = savedQuarterBpm;
      if (step.saveOnEntry) savedQuarterBpm = activeQuarterBpm;
    }

    const mDur = measureDurationsWhole[step.mIdx]!;
    const segs: TempoSegment[] = [];
    let curB = 0;

    if (overrideBpm === undefined) {
      const mTempos = temposByMeasure.get(step.mIdx);
      if (mTempos) {
        for (const tm of mTempos) {
          const tb = Math.max(0, toNumber(tm.beatStart));
          if (tb > curB + 1e-12 && tb < mDur - 1e-12) {
            segs.push({ b0: curB, b1: tb, secPerWhole: (60 / activeQuarterBpm) * 4 });
            curB = tb;
          } else if (tb >= mDur - 1e-12 && curB < mDur - 1e-12) {
            segs.push({ b0: curB, b1: mDur, secPerWhole: (60 / activeQuarterBpm) * 4 });
            curB = mDur;
          }
          activeQuarterBpm = clampBpm(tm.quarterBpm!);
          if (occIdx === 0 && tb <= 1e-12) {
            initialEffectiveBpm = activeQuarterBpm;
          }
        }
      }
    }

    if (curB < mDur - 1e-12 || segs.length === 0) {
      const rate = overrideBpm ?? activeQuarterBpm;
      segs.push({
        b0: curB,
        b1: Math.max(curB, mDur),
        secPerWhole: (60 / rate) * 4,
      });
    }
    occTempoSegments.push(segs);
  }

  const bpm = overrideBpm ?? initialEffectiveBpm;

  // Shared score-wide fermata hold map across all staves/voices per expanded occurrence
  const occHolds: FermataHold[][] = [];
  const occStartSec: number[] = [];
  let tCursor = 0;

  for (let occIdx = 0; occIdx < steps.length; occIdx++) {
    const mIdx = steps[occIdx]!.mIdx;
    const segs = occTempoSegments[occIdx]!;
    const holdByRelease = new Map<string, FermataHold>();

    for (const staff of ir.staves) {
      const m = staff.measures[mIdx];
      if (!m) continue;
      for (const v of m.voices) {
        for (const ev of v.events) {
          if (ev.kind !== 'notes' && ev.kind !== 'rest') continue;
          if (!ev.articulations?.some((a) => a.kind === 'fermata')) continue;

          const evStart = toNumber(ev.beatStart);
          const evEnd = evStart + toNumber(ev.duration);
          const writtenDurSec =
            integrateBeatsFromZero(segs, evEnd) - integrateBeatsFromZero(segs, evStart);
          const holdSec = 0.5 * writtenDurSec;
          if (holdSec <= 0) continue;

          const releaseRat = tryAdd(ev.beatStart, ev.duration);
          const approx = releaseRat ? toNumber(releaseRat) : evEnd;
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
    tCursor += integrateBeatsFromZero(segs, measureDurationsWhole[mIdx]!) + occHoldTotal;
  }

  const mapTimeSec = (occIdx: number, beatRat: Rational | null, approxBeat: number): number => {
    const b = beatRat ? toNumber(beatRat) : approxBeat;
    const base = occStartSec[occIdx]! + integrateBeatsFromZero(occTempoSegments[occIdx]!, b);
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
  const pedalIntervalsByStaff = new Map<string, PedalInterval[]>();

  for (const staff of ir.staves) {
    // Index forward ties within staff
    const forwardTie = new Map<string, string>();
    for (const tie of staff.ties) {
      forwardTie.set(tiePitchKey(tie.fromEventId, tie.diatonicPitch, tie.alter), tie.toEventId);
    }

    interface OccNoteEntry {
      readonly occIdx: number;
      readonly mIdx: number;
      readonly keyFifths: number;
      readonly beatSec: number;
      readonly beatStart: Rational;
      readonly beatEnd: Rational | null;
      readonly measureEnd: Rational | null;
      readonly startSec: number;
      readonly durSec: number;
      readonly occStartSec: number;
      readonly restoreOnEntry: boolean;
      readonly voltaReentry: boolean;
      readonly voiceId: string;
      readonly ev: NoteOrChordEventIR;
      readonly attackVel: number;
      readonly sustainVel: number | undefined;
      readonly steadyVel: number;
    }

    const occEventLookup = new Map<string, OccNoteEntry>();
    const orderedNotes: OccNoteEntry[] = [];

    // Map valid HairpinIR occurrences onto expanded traversal blocks
    const hairpinsByStartOcc = new Map<number, MappedHairpinOcc[]>();
    for (const hp of staff.hairpins ?? []) {
      const spanMeasures = hp.endMeasure - hp.startMeasure;
      if (spanMeasures < 0) continue;
      for (let occIdx = 0; occIdx + spanMeasures < steps.length; occIdx++) {
        if (steps[occIdx]!.mIdx !== hp.startMeasure) continue;
        let contiguous = true;
        for (let k = 1; k <= spanMeasures; k++) {
          const st = steps[occIdx + k]!;
          if (st.mIdx !== hp.startMeasure + k || st.restoreOnEntry) {
            contiguous = false;
            break;
          }
        }
        if (!contiguous) continue;
        const endOccIdx = occIdx + spanMeasures;
        const t0 = mapTimeSec(occIdx, hp.startBeat, toNumber(hp.startBeat));
        const t1 = mapTimeSec(endOccIdx, hp.endBeat, toNumber(hp.endBeat));
        if (Number.isFinite(t0) && Number.isFinite(t1) && t1 > t0 + 1e-12) {
          const list = hairpinsByStartOcc.get(occIdx) ?? [];
          list.push({ hp, startOccIdx: occIdx, endOccIdx, t0, t1 });
          hairpinsByStartOcc.set(occIdx, list);
        }
      }
    }

    // Chronological beat-slice traversal across all events (notes, rests, spacers) + hairpin contour
    const hasStaffHairpins = (staff.hairpins?.length ?? 0) > 0;
    const contourSegments: ContourSegment[] = [];
    const pushContourSegment = (seg: ContourSegment): void => {
      if (!hasStaffHairpins) return;
      if (Number.isFinite(seg.t1) && !(seg.t1 > seg.t0 + 1e-12)) return;
      const prev = contourSegments[contourSegments.length - 1];
      if (
        prev &&
        prev.isHairpin === seg.isHairpin &&
        Math.abs(prev.t1 - seg.t0) <= 1e-9 &&
        Math.abs(prev.v1 - seg.v0) <= 1e-9
      ) {
        if (!prev.isHairpin && !seg.isHairpin) {
          contourSegments[contourSegments.length - 1] = {
            t0: prev.t0,
            t1: seg.t1,
            v0: prev.v0,
            v1: seg.v1,
            isHairpin: false,
          };
          return;
        }
        if (Number.isFinite(prev.t1) && Number.isFinite(seg.t1)) {
          const prevSlope = (prev.v1 - prev.v0) / (prev.t1 - prev.t0);
          const segSlope = (seg.v1 - seg.v0) / (seg.t1 - seg.t0);
          if (Math.abs(prevSlope - segSlope) <= 1e-9) {
            contourSegments[contourSegments.length - 1] = {
              t0: prev.t0,
              t1: seg.t1,
              v0: prev.v0,
              v1: seg.v1,
              isHairpin: prev.isHairpin,
            };
            return;
          }
        }
      }
      contourSegments.push(seg);
    };
    let steadyVel = DEFAULT_VELOCITY;
    let savedSteadyVel = DEFAULT_VELOCITY;
    let activeHp: ActiveContourHp | null = null;
    let prevT = 0;

    const flushContourUpTo = (targetT: number): void => {
      if (!(targetT > prevT + 1e-12)) return;
      if (activeHp !== null) {
        if (targetT > activeHp.occ.t1 + 1e-12) {
          if (activeHp.occ.t1 > prevT + 1e-12) {
            pushContourSegment({
              t0: prevT,
              t1: activeHp.occ.t1,
              v0: evalActiveHp(activeHp, prevT),
              v1: activeHp.v1,
              isHairpin: true,
            });
            prevT = activeHp.occ.t1;
          }
          steadyVel = activeHp.v1;
          activeHp = null;
          if (targetT > prevT + 1e-12) {
            pushContourSegment({
              t0: prevT,
              t1: targetT,
              v0: steadyVel,
              v1: steadyVel,
              isHairpin: false,
            });
          }
        } else {
          pushContourSegment({
            t0: prevT,
            t1: targetT,
            v0: evalActiveHp(activeHp, prevT),
            v1: evalActiveHp(activeHp, targetT),
            isHairpin: true,
          });
        }
      } else {
        pushContourSegment({
          t0: prevT,
          t1: targetT,
          v0: steadyVel,
          v1: steadyVel,
          isHairpin: false,
        });
      }
      prevT = targetT;
    };

    for (let occIdx = 0; occIdx < steps.length; occIdx++) {
      const step = steps[occIdx]!;
      const occTStart = occStartSec[occIdx]!;
      if (step.restoreOnEntry) {
        if (hasStaffHairpins) {
          flushContourUpTo(occTStart);
          activeHp = null;
          prevT = occTStart;
        }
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

      const occStartingHps = hairpinsByStartOcc.get(occIdx);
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

        let t = 0;
        if (hasStaffHairpins) {
          t = mapTimeSec(occIdx, sliceBeat, toNumber(sliceBeat));
          flushContourUpTo(t);
        }

        // Step A: Close active hairpin ending on this beat slice
        if (
          activeHp !== null &&
          activeHp.occ.endOccIdx === occIdx &&
          cmp(sliceBeat, activeHp.occ.hp.endBeat) === 0
        ) {
          steadyVel = activeHp.v1;
          activeHp = null;
        }

        // Step B: Apply steady/transient beat dynamic
        let sliceDynamic = undefined;
        for (let k = sIdx; k < sEnd; k++) {
          if (sliceItems[k]!.ev.dynamic) {
            sliceDynamic = sliceItems[k]!.ev.dynamic;
            break;
          }
        }
        if (sliceDynamic) {
          if (sliceDynamic.kind === 'fp') {
            steadyVel = 0.46;
          } else if (sliceDynamic.kind !== 'sfz') {
            steadyVel = STEADY_DYNAMIC_VELOCITIES[sliceDynamic.kind];
          }
        }

        // Step C: Open hairpin starting on this beat slice
        if (occStartingHps) {
          for (const hpOcc of occStartingHps) {
            if (cmp(sliceBeat, hpOcc.hp.startBeat) === 0) {
              const v0: number = activeHp ? evalActiveHp(activeHp, t) : steadyVel;
              const endDyn = hpOcc.hp.endDynamic;
              const v1: number =
                hpOcc.hp.endReason === 'dynamic' &&
                endDyn &&
                endDyn !== 'sfz' &&
                endDyn !== 'fp'
                  ? STEADY_DYNAMIC_VELOCITIES[endDyn]
                  : Math.max(
                      0.24,
                      Math.min(1.0, v0 + (hpOcc.hp.kind === 'cresc' ? 0.18 : -0.18))
                    );
              activeHp = { occ: hpOcc, v0, v1 };
              break;
            }
          }
        }

        const contourAtBeat = activeHp ? evalActiveHp(activeHp, t) : steadyVel;
        let beatAttackVel = contourAtBeat;
        let beatSustainVel: number | undefined = undefined;
        if (sliceDynamic) {
          if (sliceDynamic.kind === 'sfz') {
            beatAttackVel = Math.min(1.0, Math.max(0.92, contourAtBeat + 0.22));
            beatSustainVel = activeHp !== null ? contourAtBeat : undefined;
          } else if (sliceDynamic.kind === 'fp') {
            beatAttackVel = 0.88;
            beatSustainVel = 0.46;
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
            keyFifths: m.key.fifths,
            beatSec: beatSecAt(occTempoSegments[occIdx]!, toNumber(item.ev.beatStart)),
            beatStart: item.ev.beatStart,
            beatEnd,
            measureEnd: mEndRat,
            startSec,
            durSec: Math.max(0, endSec - startSec),
            occStartSec: occTStart,
            restoreOnEntry: step.restoreOnEntry,
            voltaReentry: Boolean(step.voltaReentry),
            voiceId: item.voiceId,
            ev: item.ev,
            attackVel: beatAttackVel,
            sustainVel: beatSustainVel,
            steadyVel: contourAtBeat,
          };
          occEventLookup.set(`${occIdx}:${item.ev.id}`, entry);
          orderedNotes.push(entry);
        }

        sIdx = sEnd;
      }
    }

    if (hasStaffHairpins) {
      if (activeHp !== null) {
        flushContourUpTo(activeHp.occ.t1);
        steadyVel = activeHp.v1;
        activeHp = null;
      }
      pushContourSegment({
        t0: prevT,
        t1: Infinity,
        v0: steadyVel,
        v1: steadyVel,
        isHairpin: false,
      });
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
      if (!nextEntry || (nextEntry.occIdx !== curEntry.occIdx && nextEntry.restoreOnEntry)) {
        return null;
      }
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
        for (const ge of ev.gracePrefix) {
          let graceBaseVel = entry.steadyVel;
          if (hasStaffHairpins && !(entry.voltaReentry && gStart < entry.occStartSec - 1e-9)) {
            const segAtGrace = findContourSegmentAt(contourSegments, gStart);
            const useActualGraceTime =
              (segAtGrace !== null && segAtGrace.isHairpin) ||
              (entry.restoreOnEntry && gStart < entry.occStartSec - 1e-9);
            if (useActualGraceTime) {
              graceBaseVel = sampleContourAt(contourSegments, gStart);
            }
          }
          const graceVel = Math.max(0.1, graceBaseVel * 0.76);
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
      const ornamentTargetPitch = ev.ornament ? selectHighestPitch(ev.notes) : null;
      let arpeggioRanks: number[] | null = null;
      let arpeggioStepSec = 0;
      if (ev.arpeggio && ev.notes.length >= 2) {
        const desc = ev.arpeggio === 'down';
        const order = ev.notes.map((_, idx) => idx);
        order.sort((ia, ib) => {
          const a = ev.notes[ia]!;
          const b = ev.notes[ib]!;
          const dm = desc ? b.midi - a.midi : a.midi - b.midi;
          if (dm !== 0) return dm;
          const dd = desc ? b.diatonicPitch - a.diatonicPitch : a.diatonicPitch - b.diatonicPitch;
          return dd !== 0 ? dd : ia - ib;
        });
        arpeggioRanks = new Array<number>(ev.notes.length);
        for (let r = 0; r < order.length; r++) {
          arpeggioRanks[order[r]!] = r;
        }
        arpeggioStepSec =
          hostDurSec >= 0.08
            ? Math.min(0.045, (hostDurSec * 0.45) / (ev.notes.length - 1))
            : 0;
      }

      for (let pIdx = 0; pIdx < ev.notes.length; pIdx++) {
        const pitch = ev.notes[pIdx]!;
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
        let durationSec = Math.max(
          MIN_NOTE_DURATION_SEC,
          priorMappedDur + terminalMappedDur * gate
        );
        const breathMark = curEntry.ev.breathMark;
        if (breathMark !== undefined) {
          const cutSec =
            breathMark === 'caesura'
              ? Math.min(0.32, Math.max(0.14, terminalMappedDur * 0.4))
              : Math.min(0.16, Math.max(0.06, terminalMappedDur * 0.22));
          const breathCap =
            priorMappedDur + Math.max(MIN_NOTE_DURATION_SEC, terminalMappedDur - cutSec);
          durationSec = Math.min(durationSec, breathCap);
        }
        const velocity = Math.min(1.0, entry.attackVel * attackBoost);
        const rollIdx = arpeggioRanks ? arpeggioRanks[pIdx]! : 0;
        const pitchStartSec =
          arpeggioStepSec > 0 ? hostStartSec + rollIdx * arpeggioStepSec : hostStartSec;
        const pitchDurSec =
          arpeggioStepSec > 0
            ? Math.max(0.04, durationSec - rollIdx * arpeggioStepSec)
            : durationSec;

        if (ev.ornament && pitch === ornamentTargetPitch) {
          const slices = buildOrnamentSlices(
            ev.ornament.kind,
            pitch,
            entry.keyFifths,
            pitchStartSec,
            pitchDurSec,
            entry.beatSec
          );
          for (let sIdx = 0; sIdx < slices.length; sIdx++) {
            const sl = slices[sIdx]!;
            const subVel =
              sIdx === 0
                ? velocity
                : hasStaffHairpins
                  ? Math.min(
                      1.0,
                      sampleContourAt(contourSegments, sl.startSec) *
                        (entry.sustainVel !== undefined ? 1 : attackBoost)
                    )
                  : entry.sustainVel !== undefined
                    ? entry.sustainVel
                    : velocity;
            const subContour = hasStaffHairpins
              ? buildGainContour(contourSegments, sl.startSec, sl.startSec + sl.durationSec)
              : undefined;
            rawAudioEvents.push({
              eventId: ev.id,
              staffId: staff.id,
              voiceId,
              midi: sl.midi,
              frequencyHz: midiToFrequency(sl.midi),
              startSec: sl.startSec,
              durationSec: sl.durationSec,
              velocity: subVel,
              ...(sIdx === 0 && entry.sustainVel !== undefined
                ? { sustainVelocity: entry.sustainVel }
                : {}),
              ...(subContour ? { gainContour: subContour } : {}),
              isGrace: false,
            });
          }
          continue;
        }

        const tremDiv = entry.ev.tremolo ?? curEntry.ev.tremolo;
        if (tremDiv) {
          const subSec = entry.beatSec * (4 / tremDiv);
          const sliceCount = Math.min(
            MAX_TREMOLO_SLICES,
            Math.max(2, Math.floor((pitchDurSec + 1e-6) / subSec))
          );
          const stepSec = pitchDurSec / sliceCount;
          const sliceDur = Math.max(MIN_NOTE_DURATION_SEC, stepSec * 0.88);
          const freqHz = midiToFrequency(pitch.midi);
          for (let k = 0; k < sliceCount; k++) {
            const sliceStart = pitchStartSec + k * stepSec;
            const subVel =
              k === 0
                ? velocity
                : hasStaffHairpins
                  ? Math.min(
                      1.0,
                      sampleContourAt(contourSegments, sliceStart) *
                        (entry.sustainVel !== undefined ? 1 : attackBoost)
                    )
                  : velocity * 0.88;
            const subContour = hasStaffHairpins
              ? buildGainContour(contourSegments, sliceStart, sliceStart + sliceDur)
              : undefined;
            rawAudioEvents.push({
              eventId: ev.id,
              staffId: staff.id,
              voiceId,
              midi: pitch.midi,
              frequencyHz: freqHz,
              startSec: sliceStart,
              durationSec: sliceDur,
              velocity: subVel,
              ...(k === 0 && entry.sustainVel !== undefined
                ? { sustainVelocity: entry.sustainVel }
                : {}),
              ...(subContour ? { gainContour: subContour } : {}),
              isGrace: false,
            });
          }
          continue;
        }

        const gainContour = hasStaffHairpins
          ? buildGainContour(contourSegments, pitchStartSec, pitchStartSec + pitchDurSec)
          : undefined;

        const baseEvent: AudioNoteEvent = {
          eventId: ev.id,
          staffId: staff.id,
          voiceId,
          midi: pitch.midi,
          frequencyHz: midiToFrequency(pitch.midi),
          startSec: pitchStartSec,
          durationSec: pitchDurSec,
          velocity,
          ...(entry.sustainVel !== undefined ? { sustainVelocity: entry.sustainVel } : {}),
          ...(gainContour ? { gainContour } : {}),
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

    if (staff.pedals && staff.pedals.length > 0) {
      const pedalsByMeasure = new Map<number, PedalMarkIR[]>();
      for (const pd of staff.pedals) {
        const list = pedalsByMeasure.get(pd.measureIndex) ?? [];
        list.push(pd);
        pedalsByMeasure.set(pd.measureIndex, list);
      }
      for (const list of pedalsByMeasure.values()) {
        list.sort((a, b) => cmp(a.beatStart, b.beatStart));
      }

      const intervals: PedalInterval[] = [];
      let pedalDownStart: number | null = null;
      for (let occIdx = 0; occIdx < steps.length; occIdx++) {
        const step = steps[occIdx]!;
        if (step.restoreOnEntry) {
          if (pedalDownStart !== null && occStartSec[occIdx]! > pedalDownStart + 1e-12) {
            intervals.push({ downSec: pedalDownStart, upSec: occStartSec[occIdx]! });
          }
          pedalDownStart = null;
        }
        const mPedals = pedalsByMeasure.get(step.mIdx);
        if (!mPedals) continue;
        for (const mark of mPedals) {
          const onsetSec = mapTimeSec(occIdx, mark.beatStart, toNumber(mark.beatStart));
          if (mark.kind === 'on') {
            if (pedalDownStart !== null && onsetSec > pedalDownStart + 1e-12) {
              intervals.push({ downSec: pedalDownStart, upSec: onsetSec });
            }
            pedalDownStart = onsetSec;
          } else if (pedalDownStart !== null) {
            if (onsetSec > pedalDownStart + 1e-12) {
              intervals.push({ downSec: pedalDownStart, upSec: onsetSec });
            }
            pedalDownStart = null;
          }
        }
      }
      if (pedalDownStart !== null && tCursor > pedalDownStart + 1e-12) {
        intervals.push({ downSec: pedalDownStart, upSec: tCursor });
      }
      if (intervals.length > 0) {
        pedalIntervalsByStaff.set(staff.id, intervals);
      }
    }
  }

  // AUD-09: Extend damper-pedaled audio events before opening-grace pre-roll shift (visualSpans unchanged)
  if (pedalIntervalsByStaff.size > 0 && rawAudioEvents.length > 0) {
    const isGrandStaff = ir.groupKind === 'grandStaff';
    const grandIntervals = isGrandStaff
      ? Array.from(pedalIntervalsByStaff.values()).flat()
      : undefined;
    const onsetsByKey = new Map<string, number[]>();
    for (const ev of rawAudioEvents) {
      const key = isGrandStaff ? String(ev.midi) : `${ev.staffId}:${ev.midi}`;
      let arr = onsetsByKey.get(key);
      if (!arr) {
        arr = [];
        onsetsByKey.set(key, arr);
      }
      arr.push(ev.startSec);
    }
    for (const arr of onsetsByKey.values()) {
      arr.sort((a, b) => a - b);
    }

    for (let i = 0; i < rawAudioEvents.length; i++) {
      const ev = rawAudioEvents[i]!;
      const intervals = isGrandStaff ? grandIntervals! : pedalIntervalsByStaff.get(ev.staffId);
      if (!intervals || intervals.length === 0) continue;
      const evEnd = ev.startSec + ev.durationSec;
      let targetEnd = evEnd;
      let matched = false;
      for (const iv of intervals) {
        if (ev.startSec < iv.upSec - 1e-6 && evEnd > iv.downSec + 1e-6) {
          matched = true;
          if (iv.upSec > targetEnd) targetEnd = iv.upSec;
        }
      }
      if (!matched || targetEnd <= evEnd + 1e-12) continue;

      const key = isGrandStaff ? String(ev.midi) : `${ev.staffId}:${ev.midi}`;
      const pitchOnsets = onsetsByKey.get(key);
      if (pitchOnsets) {
        for (const nextStart of pitchOnsets) {
          if (nextStart <= ev.startSec + 1e-6) continue;
          if (nextStart < targetEnd) targetEnd = nextStart;
          break;
        }
      }
      const newDur = Math.max(ev.durationSec, targetEnd - ev.startSec);
      if (newDur > ev.durationSec + 1e-12) {
        rawAudioEvents[i] = { ...ev, durationSec: newDur };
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
