import { add, cmp, eq, minR, mul, rational, ZERO, type Rational } from '../core/rational.js';
import type {
  Alteration,
  AstDocument,
  AstPitch,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  PitchLetter,
  Span,
} from '../dsl/ast.js';
import type {
  BeamGroupIR,
  KeySignatureIR,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  PitchIR,
  ScoreIR,
  TimeSignatureIR,
} from './types.js';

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

function makeTimeSig(numerator: number, denominator: number): TimeSignatureIR {
  return {
    numerator,
    denominator,
    measureCapacity: rational(numerator, denominator),
  };
}

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

function getBeatBoundaries(time: TimeSignatureIR): Rational[] {
  const cap = time.measureCapacity;
  const { numerator, denominator } = time;

  // Compound meters: 3/8, 6/8, 9/8, 12/8 -> beat = 3/8
  if (denominator === 8 && numerator % 3 === 0 && numerator >= 3) {
    const beat = rational(3, 8);
    const bounds: Rational[] = [];
    let cur = beat;
    while (cmp(cur, cap) < 0) {
      bounds.push(cur);
      cur = add(cur, beat);
    }
    return bounds;
  }

  // Simple meters with 4/4 special half-bar rule (BEAM-01)
  if (numerator === 4 && denominator === 4) {
    return [rational(1, 4), rational(1, 2), rational(3, 4)];
  }

  const beatDen = isPowerOfTwo(denominator) ? denominator : cap.den;
  const beat = rational(1, beatDen);
  const bounds: Rational[] = [];
  let cur = beat;
  while (cmp(cur, cap) < 0) {
    bounds.push(cur);
    cur = add(cur, beat);
  }
  return bounds;
}

function computeMeasureBeams(
  events: readonly MeasureEventIR[],
  manualRanges: ReadonlyArray<{ startIdx: number; endIdx: number }>,
  time: TimeSignatureIR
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

  // Segment indices into maximal runs of auto-beamable events inside the same beat
  const beatIndexAt = (pos: Rational): number => {
    let idx = 0;
    for (const b of boundaries) {
      if (cmp(pos, b) >= 0) idx += 1;
    }
    return idx;
  };

  // Pre-group per beat
  const beatBuckets = new Map<number, number[]>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (manualSet.has(i) || ev.kind !== 'notes' || ev.beamCount === 0) continue;
    const bIdx = beatIndexAt(ev.beatStart);
    const arr = beatBuckets.get(bIdx) ?? [];
    arr.push(i);
    beatBuckets.set(bIdx, arr);
  }

  const emitContiguousRuns = (indices: readonly number[], manual = false): void => {
    let run: string[] = [];
    let prevIdx = -2;
    for (const idx of indices) {
      const ev = events[idx]!;
      if (idx === prevIdx + 1) {
        run.push(ev.id);
      } else {
        if (run.length >= 2) groups.push({ eventIds: run, manual });
        run = [ev.id];
      }
      prevIdx = idx;
    }
    if (run.length >= 2) groups.push({ eventIds: run, manual });
  };

  // BEAM-01: 4/4 special rule — 4 consecutive eighth notes in beats 1-2 or 3-4 merge into 1 group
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
          return ev.kind === 'notes' && ev.baseDen === 8 && ev.dots === 0;
        });
        const firstEv = events[combined[0]!]!;
        const lastEv = events[combined[3]!]!;
        const endPos = add(lastEv.beatStart, lastEv.duration);
        const crossesHalf = cmp(firstEv.beatStart, halfBar) < 0 && cmp(endPos, halfBar) > 0;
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

  // Sort groups by first event order
  const orderMap = new Map<string, number>();
  events.forEach((ev, idx) => orderMap.set(ev.id, idx));
  groups.sort((a, b) => (orderMap.get(a.eventIds[0]!) ?? 0) - (orderMap.get(b.eventIds[0]!) ?? 0));
  return groups;
}

export function analyze(ast: AstDocument): ScoreIR {
  const diagnostics: Diagnostic[] = [...ast.diagnostics];
  const measures: MeasureIR[] = [];

  let currentClef: ClefName = 'treble';
  let currentKey: KeySignatureIR = { fifths: 0, mode: 'major' };
  let currentKeyMap = computeKeyMap(0);
  let currentTime: TimeSignatureIR = makeTimeSig(4, 4);

  let currentDurationDen: BaseDurationDen = 4;
  let currentDots: 0 | 1 | 2 = 0;

  let measureClef: ClefName = currentClef;
  let measureKey: KeySignatureIR = currentKey;
  let measureTime: TimeSignatureIR = currentTime;
  let showClef = true;
  let showKey = false;
  let showTime = true;

  let events: MeasureEventIR[] = [];
  let manualBeamRanges: Array<{ startIdx: number; endIdx: number }> = [];
  let openBeamStartIdx: number | null = null;
  let openBeamSpan: Span | null = null;
  let barPos: Rational = ZERO;
  let pendingAutoClose = false;
  let barState = new Map<number, number>();
  let eventCounter = 0;
  let minEventDuration: Rational | null = null;

  const resetForNextMeasure = (): void => {
    events = [];
    manualBeamRanges = [];
    openBeamStartIdx = null;
    openBeamSpan = null;
    barPos = ZERO;
    pendingAutoClose = false;
    barState = new Map<number, number>();
    measureClef = currentClef;
    measureKey = currentKey;
    measureTime = currentTime;
    showClef = false;
    showKey = false;
    showTime = false;
  };

  const commitMeasure = (barline: BarlineKind, capacityReached: boolean): void => {
    if (openBeamStartIdx !== null && openBeamSpan !== null) {
      diagnostics.push({
        severity: 'warning',
        code: 'IR_UNCLOSED_BEAM',
        message: 'Unclosed manual beam "[" auto-closed at measure boundary',
        span: openBeamSpan,
      });
      if (events.length - 1 > openBeamStartIdx) {
        manualBeamRanges.push({ startIdx: openBeamStartIdx, endIdx: events.length - 1 });
      }
      openBeamStartIdx = null;
      openBeamSpan = null;
    }

    const beamGroups = computeMeasureBeams(events, manualBeamRanges, measureTime);
    measures.push({
      index: measures.length,
      clef: measureClef,
      key: measureKey,
      time: measureTime,
      showClef,
      showKey,
      showTime,
      events,
      beamGroups,
      barline,
      capacityReached,
    });
    resetForNextMeasure();
  };

  const buildPitchIR = (p: AstPitch): PitchIR => {
    const diatonicPitch = p.octave * 7 + LETTER_INDEX[p.letter];
    const midi = (p.octave + 1) * 12 + LETTER_SEMITONE[p.letter] + p.alter;
    const expectedAlter = barState.has(diatonicPitch)
      ? barState.get(diatonicPitch)!
      : currentKeyMap[p.letter];
    let displayedAccidental: Alteration | null = null;
    if (p.alter !== expectedAlter) {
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
    };
  };

  const flushPendingIfAny = (): void => {
    if (pendingAutoClose) {
      commitMeasure('|', true);
    }
  };

  for (const stmt of ast.statements) {
    switch (stmt.kind) {
      case 'clef': {
        flushPendingIfAny();
        currentClef = stmt.clef;
        if (events.length === 0) {
          measureClef = currentClef;
          showClef = true;
        } else {
          diagnostics.push({
            severity: 'warning',
            code: 'IR_MID_MEASURE_CLEF',
            message: 'Mid-measure \\clef change takes effect on the next measure in MVP',
            span: stmt.span,
          });
        }
        break;
      }

      case 'key': {
        flushPendingIfAny();
        const majorFifths = MAJOR_BASE_FIFTHS[stmt.tonicLetter] + stmt.tonicAlter * 7;
        let fifths = stmt.mode === 'minor' ? majorFifths - 3 : majorFifths;
        if (fifths < -7 || fifths > 7) {
          diagnostics.push({
            severity: 'error',
            code: 'IR_KEY_OUT_OF_RANGE',
            message: `Key signature fifths (${fifths}) exceeds standard [-7, +7] range; clamped`,
            span: stmt.span,
          });
          fifths = Math.max(-7, Math.min(7, fifths));
        }
        currentKey = { fifths, mode: stmt.mode };
        currentKeyMap = computeKeyMap(fifths);
        if (events.length === 0) {
          measureKey = currentKey;
          showKey = fifths !== 0 || measures.length > 0;
        } else {
          diagnostics.push({
            severity: 'warning',
            code: 'IR_MID_MEASURE_KEY',
            message: 'Mid-measure \\key change takes effect on the next measure in MVP',
            span: stmt.span,
          });
        }
        break;
      }

      case 'time': {
        if (pendingAutoClose) {
          commitMeasure('|', true);
        } else if (events.length > 0) {
          diagnostics.push({
            severity: 'warning',
            code: 'IR_MID_MEASURE_TIME',
            message: 'Time signature change inside non-empty measure closed the partial measure',
            span: stmt.span,
          });
          commitMeasure('|', false);
        }
        currentTime = makeTimeSig(stmt.numerator, stmt.denominator);
        measureTime = currentTime;
        showTime = true;
        break;
      }

      case 'bar': {
        if (pendingAutoClose) {
          commitMeasure(stmt.barline, true);
        } else if (events.length > 0) {
          const capCmp = cmp(barPos, measureTime.measureCapacity);
          if (capCmp < 0) {
            diagnostics.push({
              severity: 'warning',
              code: 'IR_INCOMPLETE_MEASURE',
              message: `Bar check "${stmt.barline}" closed an incomplete measure (${barPos.num}/${barPos.den} < ${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den})`,
              span: stmt.span,
            });
          }
          commitMeasure(stmt.barline, capCmp === 0);
        } else {
          // Empty measure before explicit bar check: update previous barline if just closed, or ignore with warning
          if (measures.length > 0 && stmt.barline !== '|') {
            const prev = measures[measures.length - 1]!;
            measures[measures.length - 1] = { ...prev, barline: stmt.barline };
          } else {
            diagnostics.push({
              severity: 'warning',
              code: 'IR_STRAY_BARLINE',
              message: `Ignored stray barline "${stmt.barline}" on empty measure`,
              span: stmt.span,
            });
          }
        }
        break;
      }

      case 'note':
      case 'chord': {
        flushPendingIfAny();
        if (stmt.duration) {
          currentDurationDen = stmt.duration.baseDen;
          currentDots = stmt.duration.dots;
        }
        const dur = durationToRational(currentDurationDen, currentDots);
        minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

        const rawPitches: readonly AstPitch[] = stmt.kind === 'note' ? [stmt.pitch] : stmt.pitches;
        const deduped: AstPitch[] = [];
        const seenDiatonic = new Map<number, Alteration>();

        for (const p of rawPitches) {
          const dp = p.octave * 7 + LETTER_INDEX[p.letter];
          const existingAlter = seenDiatonic.get(dp);
          if (existingAlter !== undefined) {
            if (existingAlter === p.alter) {
              diagnostics.push({
                severity: 'warning',
                code: 'IR_DUPLICATE_CHORD_NOTE',
                message: 'Duplicate pitch in chord collapsed to single notehead',
                span: p.span,
              });
            } else {
              diagnostics.push({
                severity: 'error',
                code: 'IR_CONFLICTING_CHORD_ALTER',
                message: 'Conflicting alterations on same diatonic pitch inside single-voice chord',
                span: p.span,
              });
            }
            continue;
          }
          seenDiatonic.set(dp, p.alter);
          deduped.push(p);
        }

        const notes = deduped.map(buildPitchIR);
        const ev: NoteOrChordEventIR = {
          kind: 'notes',
          id: `ev-${++eventCounter}`,
          notes,
          baseDen: currentDurationDen,
          dots: currentDots,
          duration: dur,
          beatStart: barPos,
          beamCount: beamCountForBaseDen(currentDurationDen),
          voiceId: 'v1',
          staffId: 's1',
          span: stmt.span,
        };
        events.push(ev);
        barPos = add(barPos, dur);

        const capCmp = cmp(barPos, measureTime.measureCapacity);
        if (capCmp === 0) {
          pendingAutoClose = true;
        } else if (capCmp > 0) {
          diagnostics.push({
            severity: 'warning',
            code: 'IR_MEASURE_OVERFLOW',
            message: `Measure duration (${barPos.num}/${barPos.den}) exceeded time signature capacity (${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den})`,
            span: stmt.span,
          });
          commitMeasure('|', false);
        }
        break;
      }

      case 'rest': {
        flushPendingIfAny();
        if (stmt.duration) {
          currentDurationDen = stmt.duration.baseDen;
          currentDots = stmt.duration.dots;
        }
        const dur = durationToRational(currentDurationDen, currentDots);
        minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

        events.push({
          kind: 'rest',
          id: `ev-${++eventCounter}`,
          baseDen: currentDurationDen,
          dots: currentDots,
          duration: dur,
          beatStart: barPos,
          beamCount: 0,
          voiceId: 'v1',
          staffId: 's1',
          span: stmt.span,
        });
        barPos = add(barPos, dur);

        const capCmp = cmp(barPos, measureTime.measureCapacity);
        if (capCmp === 0) {
          pendingAutoClose = true;
        } else if (capCmp > 0) {
          diagnostics.push({
            severity: 'warning',
            code: 'IR_MEASURE_OVERFLOW',
            message: `Measure duration (${barPos.num}/${barPos.den}) exceeded time signature capacity (${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den})`,
            span: stmt.span,
          });
          commitMeasure('|', false);
        }
        break;
      }

      case 'beamOpen': {
        if (events.length === 0) {
          diagnostics.push({
            severity: 'error',
            code: 'IR_BEAM_OPEN_WITHOUT_NOTE',
            message: 'Manual beam "[" must follow the first note or chord of the group',
            span: stmt.span,
          });
          break;
        }
        if (openBeamStartIdx !== null) {
          diagnostics.push({
            severity: 'error',
            code: 'IR_NESTED_BEAM',
            message: 'Nested manual beam "[" is not supported',
            span: stmt.span,
          });
          break;
        }
        const anchorIdx = events.length - 1;
        const anchorEv = events[anchorIdx]!;
        if (anchorEv.kind !== 'notes' || anchorEv.beamCount === 0) {
          diagnostics.push({
            severity: 'error',
            code: 'IR_BEAM_INVALID_START',
            message: 'Manual beam "[" can only start on an 8th, 16th, or 32nd note/chord',
            span: stmt.span,
          });
          break;
        }
        openBeamStartIdx = anchorIdx;
        openBeamSpan = stmt.span;
        break;
      }

      case 'beamClose': {
        if (openBeamStartIdx === null) {
          diagnostics.push({
            severity: 'error',
            code: 'IR_UNMATCHED_BEAM_CLOSE',
            message: 'Unmatched manual beam "]"',
            span: stmt.span,
          });
          break;
        }
        const endIdx = events.length - 1;
        if (endIdx === openBeamStartIdx) {
          diagnostics.push({
            severity: 'warning',
            code: 'IR_SINGLE_NOTE_BEAM',
            message: 'Single-note manual beam group ignored',
            span: stmt.span,
          });
        } else {
          manualBeamRanges.push({ startIdx: openBeamStartIdx, endIdx });
        }
        openBeamStartIdx = null;
        openBeamSpan = null;
        break;
      }
    }
  }

  // EOF: commit remaining measure if non-empty or pending auto-close, or if score is completely empty keep 1 empty measure?
  if (pendingAutoClose || events.length > 0) {
    commitMeasure('|', pendingAutoClose || eq(barPos, measureTime.measureCapacity));
  } else if (measures.length === 0) {
    // Empty score still renders an empty staff with initial preamble
    measures.push({
      index: 0,
      clef: measureClef,
      key: measureKey,
      time: measureTime,
      showClef,
      showKey,
      showTime,
      events: [],
      beamGroups: [],
      barline: '|',
      capacityReached: false,
    });
  }

  return {
    measures,
    minEventDuration: minEventDuration ?? rational(1, 8),
    diagnostics,
  };
}
