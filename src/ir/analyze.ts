import { add, cmp, eq, minR, mul, ONE, rational, ZERO, type Rational } from '../core/rational.js';
import type {
  Alteration,
  AstDocument,
  AstPitch,
  AstStatement,
  BarlineKind,
  BaseDurationDen,
  ClefName,
  Diagnostic,
  PitchLetter,
  Span,
} from '../dsl/ast.js';
import type {
  BeamGroupIR,
  GraceEventIR,
  KeySignatureIR,
  MeasureEventIR,
  MeasureIR,
  NoteOrChordEventIR,
  PitchIR,
  ScoreIR,
  SlurLinkIR,
  TieLinkIR,
  TimeSignatureIR,
  TupletIR,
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
  time: TimeSignatureIR,
  cadenzaEventIds: ReadonlySet<string>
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

  // Separate cadenza runs (CAD-01: group contiguous non-tuplet beamable notes by 4, keep tuplets unified) vs metered beats
  const cadenzaIndices: number[] = [];
  const beatBuckets = new Map<number, number[]>();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!;
    if (manualSet.has(i) || ev.kind !== 'notes' || ev.beamCount === 0) continue;
    if (cadenzaEventIds.has(ev.id)) {
      cadenzaIndices.push(i);
      continue;
    }
    const bIdx = beatIndexAt(ev.beatStart);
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

  const orderMap = new Map<string, number>();
  events.forEach((ev, idx) => orderMap.set(ev.id, idx));
  groups.sort((a, b) => (orderMap.get(a.eventIds[0]!) ?? 0) - (orderMap.get(b.eventIds[0]!) ?? 0));
  return groups;
}

function resolveNearestOctave(letterIdx: number, explicitDelta: number, prevDiatonic: number): number {
  const prevMod = ((prevDiatonic % 7) + 7) % 7;
  // Nearest step difference in [-3, +3]
  const diff = (((letterIdx - prevMod + 3) % 7) + 7) % 7 - 3;
  const targetDiatonicBase = prevDiatonic + diff;
  const octBase = Math.round((targetDiatonicBase - letterIdx) / 7);
  return octBase + explicitDelta;
}

export function analyze(ast: AstDocument): ScoreIR {
  const diagnostics: Diagnostic[] = [...ast.diagnostics];
  const measures: MeasureIR[] = [];
  const ties: TieLinkIR[] = [];
  const slurs: SlurLinkIR[] = [];
  const tuplets: TupletIR[] = [];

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
  let explicitTimeSeen = false;
  let openingBarline: '|:' | undefined;

  let events: MeasureEventIR[] = [];
  let manualBeamRanges: Array<{ startIdx: number; endIdx: number }> = [];
  let openBeamStartIdx: number | null = null;
  let openBeamSpan: Span | null = null;
  let barPos: Rational = ZERO;
  let pendingAutoClose = false;
  let barState = new Map<number, number>();
  let eventCounter = 0;
  let graceCounter = 0;
  let tupletCounter = 0;
  let minEventDuration: Rational | null = null;

  let cadenzaActive = false;
  const cadenzaEventIds = new Set<string>();
  const relativeStack: number[] = [];
  const highlightStack: string[] = [];

  interface PendingGraceDraft {
    readonly acciaccatura: boolean;
    readonly rawPitches: readonly AstPitch[];
    readonly baseDen: BaseDurationDen;
    readonly dots: 0 | 1 | 2;
    readonly highlight?: string;
    readonly span: Span;
  }
  let pendingGrace: PendingGraceDraft[] = [];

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
    openingBarline = undefined;
  };

  const commitMeasure = (
    barline: BarlineKind,
    capacityReached: boolean,
    explicitBarline = false
  ): void => {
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

    const beamGroups = computeMeasureBeams(events, manualBeamRanges, measureTime, cadenzaEventIds);
    measures.push({
      index: measures.length,
      clef: measureClef,
      key: measureKey,
      time: measureTime,
      showClef,
      showKey,
      showTime,
      openingBarline,
      events,
      beamGroups,
      barline,
      explicitBarline,
      capacityReached,
    });
    resetForNextMeasure();
  };

  const flushPendingIfAny = (): void => {
    if (pendingAutoClose) {
      commitMeasure('|', true);
    }
  };

  const discardOrphanGrace = (): void => {
    if (pendingGrace.length > 0) {
      diagnostics.push({
        severity: 'warning',
        code: 'IR_ORPHAN_GRACE',
        message: 'Grace note group without following host note/chord was skipped',
        span: pendingGrace[0]!.span,
      });
      pendingGrace = [];
    }
  };

  const resolveAstPitch = (p: AstPitch, updateRel: boolean): AstPitch => {
    if (relativeStack.length === 0) return p;
    const prevDiatonic = relativeStack[relativeStack.length - 1]!;
    const explicitDelta = p.octave - 3;
    const oct = resolveNearestOctave(LETTER_INDEX[p.letter], explicitDelta, prevDiatonic);
    const resolvedDiatonic = oct * 7 + LETTER_INDEX[p.letter];
    if (updateRel) {
      relativeStack[relativeStack.length - 1] = resolvedDiatonic;
    }
    return { ...p, octave: oct };
  };

  const dedupChordPitches = (rawPitches: readonly AstPitch[]): AstPitch[] => {
    // REL-01: resolve relative octaves in input order first, then reset to first pitch
    let resolvedList: AstPitch[];
    if (relativeStack.length > 0 && rawPitches.length > 0) {
      const firstResolved = resolveAstPitch(rawPitches[0]!, true);
      resolvedList = [firstResolved];
      for (let i = 1; i < rawPitches.length; i++) {
        resolvedList.push(resolveAstPitch(rawPitches[i]!, true));
      }
      relativeStack[relativeStack.length - 1] =
        firstResolved.octave * 7 + LETTER_INDEX[firstResolved.letter];
    } else {
      resolvedList = [...rawPitches];
    }

    const deduped: AstPitch[] = [];
    const seenDiatonic = new Map<number, Alteration>();
    for (const p of resolvedList) {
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
    return deduped;
  };

  const buildPitchIR = (p: AstPitch, isCrossBarTied: boolean, fallbackHighlight?: string): PitchIR => {
    const diatonicPitch = p.octave * 7 + LETTER_INDEX[p.letter];
    const midi = (p.octave + 1) * 12 + LETTER_SEMITONE[p.letter] + p.alter;
    const expectedAlter = barState.has(diatonicPitch)
      ? barState.get(diatonicPitch)!
      : currentKeyMap[p.letter];

    let displayedAccidental: Alteration | null = null;
    let cautionary: boolean | undefined;

    if (p.forcedAccidental === '!' || p.forcedAccidental === '?') {
      displayedAccidental = p.alter;
      cautionary = p.forcedAccidental === '?' ? true : undefined;
      barState.set(diatonicPitch, p.alter);
    } else if (isCrossBarTied) {
      // TIE-01: exempt display AND skip barState write so subsequent same-bar notes re-state accidental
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

  const processGraceBlock = (acciaccatura: boolean, body: readonly AstStatement[]): void => {
    let gDen: BaseDurationDen = 8;
    let gDots: 0 | 1 | 2 = 0;
    const activeHl = highlightStack[highlightStack.length - 1];

    for (const st of body) {
      if (st.kind === 'note') {
        if (st.duration) {
          gDen = st.duration.baseDen;
          gDots = st.duration.dots;
        }
        const resolved = resolveAstPitch(st.pitch, true);
        pendingGrace.push({
          acciaccatura,
          rawPitches: [resolved],
          baseDen: gDen,
          dots: gDots,
          highlight: st.highlight ?? activeHl,
          span: st.span,
        });
      } else if (st.kind === 'chord') {
        if (st.duration) {
          gDen = st.duration.baseDen;
          gDots = st.duration.dots;
        }
        const deduped = dedupChordPitches(st.pitches);
        if (deduped.length > 0) {
          pendingGrace.push({
            acciaccatura,
            rawPitches: deduped,
            baseDen: gDen,
            dots: gDots,
            highlight: st.highlight ?? activeHl,
            span: st.span,
          });
        }
      } else if (st.kind === 'highlight') {
        highlightStack.push(st.colorOrRole);
        processGraceBlock(acciaccatura, st.body);
        highlightStack.pop();
      } else if (st.kind === 'beamOpen' || st.kind === 'beamClose') {
        // Grace notes auto-beam cleanly
      } else {
        diagnostics.push({
          severity: 'warning',
          code: 'IR_INVALID_GRACE_CONTENT',
          message: 'Only notes and chords are allowed inside \\grace / \\acciaccatura',
          span: st.span,
        });
      }
    }
  };

  const processStatements = (
    stmts: readonly AstStatement[],
    ratioMult: Rational,
    activeTuplets: Array<{ id: string; num: number; den: number; eventIds: string[] }>
  ): void => {
    for (const stmt of stmts) {
      switch (stmt.kind) {
        case 'clef': {
          discardOrphanGrace();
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
          discardOrphanGrace();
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
          discardOrphanGrace();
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
          explicitTimeSeen = true;
          break;
        }

        case 'cadenza': {
          discardOrphanGrace();
          if (stmt.on) {
            cadenzaActive = true;
            if (measures.length === 0 && events.length === 0 && !explicitTimeSeen) {
              showTime = false;
            }
          } else {
            cadenzaActive = false;
            if (events.length > 0 && cmp(barPos, measureTime.measureCapacity) >= 0) {
              pendingAutoClose = true;
            }
          }
          break;
        }

        case 'bar': {
          discardOrphanGrace();
          if (pendingAutoClose) {
            commitMeasure(stmt.barline, true, true);
          } else if (events.length > 0) {
            const capCmp = cmp(barPos, measureTime.measureCapacity);
            if (capCmp < 0 && !cadenzaActive) {
              diagnostics.push({
                severity: 'warning',
                code: 'IR_INCOMPLETE_MEASURE',
                message: `Bar check "${stmt.barline}" closed an incomplete measure (${barPos.num}/${barPos.den} < ${measureTime.measureCapacity.num}/${measureTime.measureCapacity.den})`,
                span: stmt.span,
              });
            }
            commitMeasure(stmt.barline, cadenzaActive || capCmp === 0, true);
          } else if (stmt.barline === '|:') {
            openingBarline = '|:';
          } else if (measures.length > 0 && stmt.barline !== '|') {
            const prev = measures[measures.length - 1]!;
            measures[measures.length - 1] = { ...prev, barline: stmt.barline, explicitBarline: true };
          } else {
            diagnostics.push({
              severity: 'warning',
              code: 'IR_STRAY_BARLINE',
              message: `Ignored stray barline "${stmt.barline}" on empty measure`,
              span: stmt.span,
            });
          }
          break;
        }

        case 'highlight': {
          highlightStack.push(stmt.colorOrRole);
          processStatements(stmt.body, ratioMult, activeTuplets);
          highlightStack.pop();
          break;
        }

        case 'grace': {
          processGraceBlock(stmt.acciaccatura, stmt.body);
          break;
        }

        case 'relative': {
          const ref = stmt.refPitch
            ? stmt.refPitch.octave * 7 + LETTER_INDEX[stmt.refPitch.letter]
            : 4 * 7 + 0; // default c' = C4
          relativeStack.push(ref);
          processStatements(stmt.body, ratioMult, activeTuplets);
          relativeStack.pop();
          break;
        }

        case 'tuplet': {
          if (stmt.body.length === 0) {
            diagnostics.push({
              severity: 'warning',
              code: 'IR_EMPTY_TUPLET',
              message: 'Empty \\tuplet block ignored',
              span: stmt.span,
            });
            break;
          }
          if (activeTuplets.length > 0) {
            diagnostics.push({
              severity: 'warning',
              code: 'IR_NESTED_TUPLET',
              message: 'Nested tuplet ratios multiply in IR; outer bracket is displayed',
              span: stmt.span,
            });
          }
          const tup = {
            id: `tup-${++tupletCounter}`,
            num: stmt.num,
            den: stmt.den,
            eventIds: [] as string[],
          };
          const nextMult = mul(ratioMult, rational(stmt.den, stmt.num));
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
          // Deterministic 4-step settlement order (TIE-01):
          // 1. Flush pendingAutoClose if crossing into a new measure
          flushPendingIfAny();

          if (stmt.duration) {
            currentDurationDen = stmt.duration.baseDen;
            currentDots = stmt.duration.dots;
          }
          const dur = mul(durationToRational(currentDurationDen, currentDots), ratioMult);
          minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

          // 2. Process pending grace notes into current measure's barState
          let gracePrefix: GraceEventIR[] | undefined;
          if (pendingGrace.length > 0) {
            gracePrefix = pendingGrace.map((gd) => ({
              kind: 'grace',
              id: `grc-${++graceCounter}`,
              acciaccatura: gd.acciaccatura,
              notes: gd.rawPitches.map((gp) => buildPitchIR(gp, false, gd.highlight)),
              baseDen: gd.baseDen,
              dots: gd.dots,
              beamCount: beamCountForBaseDen(gd.baseDen),
              highlight: gd.highlight,
              span: gd.span,
            }));
            pendingGrace = [];
          }

          // 3. Resolve host pitches (REL-01 + dedup) and match pendingTie
          const eventHl = stmt.highlight ?? highlightStack[highlightStack.length - 1];
          const rawPitches: readonly AstPitch[] =
            stmt.kind === 'note' ? [resolveAstPitch(stmt.pitch, true)] : dedupChordPitches(stmt.pitches);
          const evId = `ev-${++eventCounter}`;

          const matchedTieKeys = new Set<string>();
          let isCrossBarTie = false;
          if (pendingTie) {
            isCrossBarTie = pendingTie.fromMeasureIndex < measures.length;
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
              diagnostics.push({
                severity: 'warning',
                code: 'IR_UNMATCHED_TIE',
                message: 'Tie "~" target note does not match source pitch/alteration',
                span: pendingTie.span,
              });
            }
            pendingTie = null;
          }

          // 4. Resolve host accidentals (cross-bar tied pitch skips barState write)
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
            gracePrefix,
            tupletIds: tupIds,
            voiceId: 'v1',
            staffId: 's1',
            span: stmt.span,
          };
          events.push(ev);
          lastNoteEventId = evId;
          if (cadenzaActive) cadenzaEventIds.add(evId);
          barPos = add(barPos, dur);

          // Handle slur start/end postfixes (SLUR-01)
          if (stmt.slurStart) {
            if (activeSlurStartId !== null) {
              diagnostics.push({
                severity: 'warning',
                code: 'IR_NESTED_SLUR',
                message: 'Nested slur "(" ignored in MVP',
                span: stmt.span,
              });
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
              diagnostics.push({
                severity: 'warning',
                code: 'IR_UNMATCHED_SLUR_END',
                message: 'Unmatched closing slur ")" ignored',
                span: stmt.span,
              });
            } else if (activeSlurStartId === evId) {
              diagnostics.push({
                severity: 'warning',
                code: 'IR_SINGLE_NOTE_SLUR',
                message: 'Single-note slur "()" ignored',
                span: stmt.span,
              });
              activeSlurStartId = null;
              activeSlurStartSpan = null;
            } else {
              slurs.push({ fromEventId: activeSlurStartId, toEventId: evId });
              activeSlurStartId = null;
              activeSlurStartSpan = null;
            }
          }

          // Store outgoing tie
          if (stmt.tie) {
            pendingTie = {
              fromEventId: evId,
              fromMeasureIndex: measures.length,
              pitches: notes,
              span: stmt.span,
            };
          }

          if (!cadenzaActive) {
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
          }
          break;
        }

        case 'rest': {
          discardOrphanGrace();
          if (pendingTie) {
            diagnostics.push({
              severity: 'warning',
              code: 'IR_UNMATCHED_TIE',
              message: 'Tie "~" cannot connect into a rest',
              span: pendingTie.span,
            });
            pendingTie = null;
          }
          flushPendingIfAny();

          if (stmt.duration) {
            currentDurationDen = stmt.duration.baseDen;
            currentDots = stmt.duration.dots;
          }
          const dur = mul(durationToRational(currentDurationDen, currentDots), ratioMult);
          minEventDuration = minEventDuration ? minR(minEventDuration, dur) : dur;

          const evId = `ev-${++eventCounter}`;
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

          events.push({
            kind: 'rest',
            id: evId,
            baseDen: currentDurationDen,
            dots: currentDots,
            duration: dur,
            beatStart: barPos,
            beamCount: 0,
            annotations: restAnnotations,
            tupletIds: tupIds,
            voiceId: 'v1',
            staffId: 's1',
            span: stmt.span,
          });
          barPos = add(barPos, dur);

          if (!cadenzaActive) {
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
  };

  processStatements(ast.statements, ONE, []);

  // EOF cleanups
  discardOrphanGrace();
  const trailingTie = pendingTie as PendingTie | null;
  if (trailingTie) {
    diagnostics.push({
      severity: 'warning',
      code: 'IR_UNMATCHED_TIE',
      message: 'Trailing tie "~" at end of score has no target note',
      span: trailingTie.span,
    });
  }
  if (activeSlurStartId !== null && activeSlurStartSpan !== null) {
    diagnostics.push({
      severity: 'warning',
      code: 'IR_UNCLOSED_SLUR',
      message: 'Unclosed slur "(" auto-closed at end of score',
      span: activeSlurStartSpan,
    });
    if (lastNoteEventId && lastNoteEventId !== activeSlurStartId) {
      slurs.push({ fromEventId: activeSlurStartId, toEventId: lastNoteEventId });
    }
  }

  if (pendingAutoClose || events.length > 0) {
    commitMeasure('|', cadenzaActive || pendingAutoClose || eq(barPos, measureTime.measureCapacity));
  } else if (measures.length === 0) {
    measures.push({
      index: 0,
      clef: measureClef,
      key: measureKey,
      time: measureTime,
      showClef,
      showKey,
      showTime,
      openingBarline,
      events: [],
      beamGroups: [],
      barline: '|',
      explicitBarline: false,
      capacityReached: false,
    });
  }

  return {
    measures,
    ties,
    slurs,
    tuplets,
    minEventDuration: minEventDuration ?? rational(1, 8),
    diagnostics,
  };
}
