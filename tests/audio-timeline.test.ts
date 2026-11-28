import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyze,
  attachPlaybackHighlight,
  buildPlaybackTimeline,
  MAX_PLAYBACK_OCCURRENCES,
  midiToFrequency,
  NotulaPlayer,
  parse,
} from '../src/index.js';
import type { ScoreIR } from '../src/ir/types.js';

describe('Phase 4: Deterministic Web Audio Playback Timeline', () => {
  it('computes exact seconds for quarter notes and tuplets at 120 BPM and 440 Hz A4', () => {
    expect(midiToFrequency(69)).toBeCloseTo(440, 6);

    const ir = analyze(parse('\\clef treble \\time 4/4 a\'4 \\tuplet 3/2 { b\'8 c\'\'8 d\'\'8 } r2 |.'));
    const tl = buildPlaybackTimeline(ir, { bpm: 120 });

    expect(tl.bpm).toBe(120);
    expect(tl.events).toHaveLength(4);
    expect(tl.events[0]!.frequencyHz).toBeCloseTo(440, 4);
    expect(tl.events[0]!.startSec).toBeCloseTo(0, 6);
    expect(tl.events[0]!.durationSec).toBeCloseTo(0.5, 6);

    // 3:2 triplet eighths at 120 BPM = 1/6 s each starting at 0.5, 0.5+1/6, 0.5+2/6
    expect(tl.events[1]!.startSec).toBeCloseTo(0.5, 6);
    expect(tl.events[1]!.durationSec).toBeCloseTo(1 / 6, 4);
    expect(tl.events[2]!.startSec).toBeCloseTo(0.5 + 1 / 6, 4);
    expect(tl.events[3]!.startSec).toBeCloseTo(0.5 + 2 / 6, 4);
  });

  it('merges full ties and partial chord ties without re-triggering tied pitches', () => {
    const singleTie = analyze(parse('\\clef treble c\'4 ~ c\'4 d\'2 |.'));
    const tl1 = buildPlaybackTimeline(singleTie, { bpm: 120 });
    expect(tl1.events).toHaveLength(2);
    expect(tl1.events[0]!.durationSec).toBeCloseTo(1.0, 6);
    expect(tl1.events[1]!.startSec).toBeCloseTo(1.0, 6);
    expect(tl1.events[1]!.durationSec).toBeCloseTo(1.0, 6);

    const partialTie = analyze(parse('\\clef treble <c\' e\'>4 ~ <c\' f\'>4 r2 |.'));
    const tl2 = buildPlaybackTimeline(partialTie, { bpm: 120 });
    // Beat 0: c' (sustained 1.0s), e' (0.5s). Beat 1: f' (0.5s at startSec=0.5)
    expect(tl2.events).toHaveLength(3);
    const cNote = tl2.events.find((e) => e.midi === 60)!;
    const eNote = tl2.events.find((e) => e.midi === 64)!;
    const fNote = tl2.events.find((e) => e.midi === 65)!;
    expect(cNote.durationSec).toBeCloseTo(1.0, 6);
    expect(eNote.durationSec).toBeCloseTo(0.5, 6);
    expect(fNote.startSec).toBeCloseTo(0.5, 6);
    expect(fNote.durationSec).toBeCloseTo(0.5, 6);
  });

  it('schedules grace notes softly before host and expands repeat barlines', () => {
    const ir = analyze(parse('\\clef treble \\time 2/4 |: \\acciaccatura { fis\'8 } g\'4 a\'4 :|'));
    const expanded = buildPlaybackTimeline(ir, { bpm: 120, expandRepeats: true });
    const unexpanded = buildPlaybackTimeline(ir, { bpm: 120, expandRepeats: false });

    // Unexpanded: 1 grace + 2 hosts = 3 notes; expanded (2x): 6 notes
    expect(unexpanded.events).toHaveLength(3);
    expect(expanded.events).toHaveLength(6);
    expect(unexpanded.events[0]!.isGrace).toBe(true);
    expect(unexpanded.events[0]!.velocity).toBeLessThan(unexpanded.events[1]!.velocity);
  });

  it('synchronizes simultaneous multi-staff and polyphonic Grand Staff notes', () => {
    const gs = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 << { e'2 r2 } \\\\ { c'4 d'4 r2 } >> }
          \\staff { \\clef bass \\time 4/4 c2 g,2 }
        }
      `),
    );
    const tl = buildPlaybackTimeline(gs, { bpm: 120 });
    const beat0 = tl.events.filter((e) => Math.abs(e.startSec) < 1e-6);
    expect(beat0.map((e) => e.midi)).toEqual([48, 60, 64]); // C3, C4, E4 at t = 0
  });

  it('merges same-measure multi-note tie chains and handles cyclic ties safely', () => {
    const sameMeasureChain = analyze(parse("\\clef treble \\time 4/4 c'4 ~ c'4 ~ c'4 r4 |."));
    const tl = buildPlaybackTimeline(sameMeasureChain, { bpm: 120 });
    expect(tl.events).toHaveLength(1);
    expect(tl.events[0]!.midi).toBe(60);
    expect(tl.events[0]!.durationSec).toBeCloseTo(1.5, 6);

    // Synthetic cyclic tie graph must terminate without double counting
    const base = analyze(parse("\\clef treble \\time 2/4 c'4 ~ c'4 |."));
    const cyclicIr: ScoreIR = {
      ...base,
      staves: [
        {
          ...base.staves[0]!,
          ties: [
            ...base.staves[0]!.ties,
            { fromEventId: 'ev-2', toEventId: 'ev-1', diatonicPitch: 28, alter: 0 },
          ],
        },
      ],
    };
    const cyclicTl = buildPlaybackTimeline(cyclicIr, { bpm: 120 });
    expect(cyclicTl.events).toHaveLength(1);
    expect(cyclicTl.events[0]!.durationSec).toBeCloseTo(1.0, 6);
  });

  it('sanitizes bpm and caps repeat occurrences at MAX_PLAYBACK_OCCURRENCES', () => {
    const ir = analyze(parse("\\clef treble \\time 4/4 c'1 |."));
    for (const badBpm of [Number.MIN_VALUE, 0, -50]) {
      const tl = buildPlaybackTimeline(ir, { bpm: badBpm });
      expect(tl.bpm).toBe(10);
      expect(Number.isFinite(tl.totalDurationSec)).toBe(true);
    }
    for (const nonFinite of [NaN, Infinity, -Infinity]) {
      const tl = buildPlaybackTimeline(ir, { bpm: nonFinite });
      expect(tl.bpm).toBe(100);
      expect(Number.isFinite(tl.totalDurationSec)).toBe(true);
    }
    expect(buildPlaybackTimeline(ir, { bpm: 2000 }).bpm).toBe(600);

    // Build an IR with > MAX_PLAYBACK_OCCURRENCES repeated measures
    const repeatedDsl = Array.from({ length: 300 }, () => "|: c'1 :|").join(' ');
    const repIr = analyze(parse(repeatedDsl));
    const repTl = buildPlaybackTimeline(repIr, { bpm: 120, expandRepeats: true });
    expect(repTl.events.length).toBeLessThanOrEqual(MAX_PLAYBACK_OCCURRENCES);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('NotulaPlayer sanitizes volume and bpm options', () => {
    let capturedGain = -1;
    const mockGainNode = () => ({
      gain: {
        _val: 0,
        set value(v: number) {
          this._val = v;
        },
        get value() {
          return this._val;
        },
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        cancelScheduledValues: vi.fn(),
        setTargetAtTime: vi.fn(),
      },
      connect: vi.fn(),
    });
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        const g = mockGainNode();
        return g;
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }

    const gainSpy = vi.spyOn(FakeAudioContext.prototype, 'createGain').mockImplementation(() => {
      const node = mockGainNode();
      // First gain node created per play() is masterGain
      if (capturedGain === -1) {
        return new Proxy(node, {
          get(target, prop) {
            if (prop === 'gain') {
              return new Proxy(target.gain, {
                set(gTarget, gProp, val) {
                  if (gProp === 'value') capturedGain = val as number;
                  return Reflect.set(gTarget, gProp, val);
                },
              });
            }
            return Reflect.get(target, prop);
          },
        });
      }
      return node;
    });

    vi.stubGlobal('window', { AudioContext: FakeAudioContext });
    const player = new NotulaPlayer();

    capturedGain = -1;
    const tl1 = player.play("\\clef treble c'4", { volume: NaN, bpm: Number.MIN_VALUE });
    expect(capturedGain).toBe(0.35);
    expect(tl1.bpm).toBe(10);

    capturedGain = -1;
    const tl2 = player.play("\\clef treble c'4", { volume: 5, bpm: 9999 });
    expect(capturedGain).toBe(1);
    expect(tl2.bpm).toBe(600);

    capturedGain = -1;
    player.play("\\clef treble c'4", { volume: -1, bpm: 100 });
    expect(capturedGain).toBe(0.02);

    player.stop();
    expect(gainSpy).toHaveBeenCalled();
  });

  it('does not swallow repeat targets across non-contiguous polyphonic voice gaps', () => {
    const ast = parse(
      '\\clef treble \\time 4/4 |: << { c\'4~ c\'4 r2 } \\\\ { e\'1 } >> :| c\'1 |.'
    );
    const ir = analyze(ast);
    const tl = buildPlaybackTimeline(ir, { bpm: 120, expandRepeats: true });
    // Pass 1: c'4~c'4 at t=0s (dur 1.0s); Pass 2: c'4~c'4 at t=2.0s (dur 1.0s, ends at 3.0s); m2 c'1 at t=4.0s (dur 2.0s)
    const cNotes = tl.events.filter((e) => e.midi === 60);
    expect(cNotes).toHaveLength(3);
    expect(cNotes.map((n) => n.startSec)).toEqual([0, 2, 4]);
  });

  it('requires exact rational beat continuity so sub-millisecond cadenza gaps do not merge across bars', () => {
    const ast = parse(
      '\\cadenzaOn << { c4~ | c4 |. } \\\\ { e4 \\tuplet 1023/1 { r32 } | e4 |. } >>'
    );
    const ir = analyze(ast);
    const tl = buildPlaybackTimeline(ir, { bpm: 120 });
    const cNotes = tl.events.filter((e) => e.midi === 48);
    expect(cNotes).toHaveLength(2);
    expect(cNotes[0]!.durationSec).toBeCloseTo(0.5, 5);
    expect(cNotes[1]!.durationSec).toBeCloseTo(0.5, 5);
  });

  it('expands pickup + mid-score |:, opening |:, and :|: repeat barline measure sequences accurately', () => {
    // [0, 1, 1]: pickup measure 0 followed by |: measure 1 :|
    const seq011 = analyze(parse("\\clef treble \\time 4/4 \\partial 4 c'4 |: d'1 :|"));
    const tl011 = buildPlaybackTimeline(seq011, { bpm: 120, expandRepeats: true });
    expect(tl011.events.map((e) => e.midi)).toEqual([60, 62, 62]);
    expect(tl011.events.map((e) => e.startSec)).toEqual([0, 0.5, 2.5]);
    expect(tl011.totalDurationSec).toBeCloseTo(4.5, 6);

    // expandRepeats: false -> [0, 1]
    const tlNoRep = buildPlaybackTimeline(seq011, { bpm: 120, expandRepeats: false });
    expect(tlNoRep.events.map((e) => e.midi)).toEqual([60, 62]);
    expect(tlNoRep.totalDurationSec).toBeCloseTo(2.5, 6);

    // [0, 1, 0, 1]: opening |: on measure 0
    const seq0101 = analyze(parse("\\clef treble \\time 4/4 |: c'1 | d'1 :|"));
    const tl0101 = buildPlaybackTimeline(seq0101, { bpm: 120, expandRepeats: true });
    expect(tl0101.events.map((e) => e.midi)).toEqual([60, 62, 60, 62]);

    // [0, 0, 1, 1]: double repeat :|: between measures 0 and 1
    const seq0011 = analyze(parse("\\clef treble \\time 4/4 c'1 :|: d'1 :|"));
    const tl0011 = buildPlaybackTimeline(seq0011, { bpm: 120, expandRepeats: true });
    expect(tl0011.events.map((e) => e.midi)).toEqual([60, 60, 62, 62]);
  });

  it('applies articulation gate multipliers and onset accent/marcato velocity boosts across ties', () => {
    // Untied: staccato (0.50), tenuto (1.00), portato -.-- (0.75), marcato -^ (0.70 + 1.30x), accent -> (1.00 + 1.20x)
    const ir = analyze(
      parse("\\clef treble \\time 4/4 c'4-. d'4-- e'4-.-- f'4-^ | g'4-> a'4 r2 |.")
    );
    const tl = buildPlaybackTimeline(ir, { bpm: 120 });
    expect(tl.events).toHaveLength(6);

    const [stacc, ten, port, marc, acc, plain] = tl.events;
    expect(stacc!.durationSec).toBeCloseTo(0.25, 6);
    expect(stacc!.velocity).toBeCloseTo(0.72, 6);

    expect(ten!.durationSec).toBeCloseTo(0.5, 6);
    expect(ten!.velocity).toBeCloseTo(0.72, 6);

    expect(port!.durationSec).toBeCloseTo(0.375, 6);
    expect(port!.velocity).toBeCloseTo(0.72, 6);

    expect(marc!.durationSec).toBeCloseTo(0.35, 6);
    expect(marc!.velocity).toBeCloseTo(Math.min(1.0, 0.72 * 1.3), 6);

    expect(acc!.durationSec).toBeCloseTo(0.5, 6);
    expect(acc!.velocity).toBeCloseTo(Math.min(1.0, 0.72 * 1.2), 6);

    expect(plain!.durationSec).toBeCloseTo(0.5, 6);
    expect(plain!.velocity).toBeCloseTo(0.72, 6);

    // Tied c'4-> ~ c'4-.: onset accent boost, terminal staccato gate ONLY on terminal segment -> 0.5 + 0.5*0.5 = 0.75 s
    const tiedIr = analyze(parse("\\clef treble \\time 4/4 c'4-> ~ c'4-. d'4-. ~ d'4 |."));
    const tiedTl = buildPlaybackTimeline(tiedIr, { bpm: 120 });
    expect(tiedTl.events).toHaveLength(2);
    expect(tiedTl.events[0]!.durationSec).toBeCloseTo(0.75, 6);
    expect(tiedTl.events[0]!.velocity).toBeCloseTo(Math.min(1.0, 0.72 * 1.2), 6);
    expect(tiedTl.events[1]!.durationSec).toBeCloseTo(1.0, 6);
    expect(tiedTl.events[1]!.velocity).toBeCloseTo(0.72, 6);
  });

  it('synchronizes shared score-wide fermata holds across staves, chords, and rests', () => {
    // At 120 BPM, half-note fermata over four quarters -> lower-staff onsets 0, 0.5, 1.5, 2.0 s
    const gs = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 c'2\\fermata d'2 |. }
          \\staff { \\clef bass \\time 4/4 c4 d4 e4 f4 |. }
        }
      `)
    );
    const tl = buildPlaybackTimeline(gs, { bpm: 120 });
    const bassEvents = tl.events.filter((e) => e.staffId === 's2');
    expect(bassEvents.map((e) => e.startSec)).toEqual([0, 0.5, 1.5, 2.0]);
    expect(bassEvents.map((e) => e.durationSec)).toEqual([0.5, 1.0, 0.5, 0.5]);

    const trebleEvents = tl.events.filter((e) => e.staffId === 's1');
    expect(trebleEvents[0]!.startSec).toBeCloseTo(0, 6);
    expect(trebleEvents[0]!.durationSec).toBeCloseTo(1.5, 6);
    expect(trebleEvents[1]!.startSec).toBeCloseTo(1.5, 6);
    expect(trebleEvents[1]!.durationSec).toBeCloseTo(1.0, 6);
    expect(tl.totalDurationSec).toBeCloseTo(2.5, 6);

    // Rest fermata extends totalDurationSec and delays next measure; fermata overrides staccato on its own segment
    const restFermata = analyze(
      parse("\\clef treble \\time 4/4 c'4-.\\fermata r4\\fermata d'2 | e'1 |.")
    );
    const rfTl = buildPlaybackTimeline(restFermata, { bpm: 120 });
    expect(rfTl.events[0]!.durationSec).toBeCloseTo(0.75, 6); // 0.5 + 0.25 hold, staccato overridden
    expect(rfTl.events[1]!.startSec).toBeCloseTo(1.5, 6); // 0.5 + 0.25 + 0.5 + 0.25
    expect(rfTl.events[2]!.startSec).toBeCloseTo(2.5, 6); // m2 start includes both holds
    expect(rfTl.totalDurationSec).toBeCloseTo(4.5, 6);
  });

  it('tracks ppp..fff steady dynamics, sfz transient spike, fp decay, and rest/spacer updates', () => {
    const dynIr = analyze(
      parse(
        "\\clef treble \\time 4/4 c'8\\ppp d'8\\pp e'8\\p f'8\\mp g'8\\mf a'8\\f b'8\\ff c''8\\fff | r4\\pp c'4\\sfz d'4 e'4\\fp | f'1 |."
      )
    );
    const tl = buildPlaybackTimeline(dynIr, { bpm: 120 });
    const m1Vels = tl.events.slice(0, 8).map((e) => e.velocity);
    expect(m1Vels).toEqual([0.24, 0.34, 0.46, 0.59, 0.72, 0.84, 0.94, 1.0]);
    for (let i = 1; i < m1Vels.length; i++) {
      expect(m1Vels[i]!).toBeGreaterThan(m1Vels[i - 1]!);
    }

    // m2: r4\pp updates steadyVel to 0.34 -> sfz computes max(0.92, 0.34+0.22)=0.92 without mutating steadyVel
    const sfzNote = tl.events[8]!;
    const afterSfz = tl.events[9]!;
    const fpNote = tl.events[10]!;
    const afterFp = tl.events[11]!;
    expect(sfzNote.velocity).toBeCloseTo(0.92, 6);
    expect(sfzNote.sustainVelocity).toBeUndefined();
    expect(afterSfz.velocity).toBeCloseTo(0.34, 6);

    expect(fpNote.velocity).toBeCloseTo(0.88, 6);
    expect(fpNote.sustainVelocity).toBeCloseTo(0.46, 6);
    expect(afterFp.velocity).toBeCloseTo(0.46, 6);

    // Spacer dynamic updates steadyVel for subsequent note
    const spacerIr = analyze(parse("\\clef treble \\time 4/4 << { r4 c'4 r2 } \\\\ { s4\\ff s2. } >> |."));
    const spTl = buildPlaybackTimeline(spacerIr, { bpm: 120 });
    expect(spTl.events[0]!.velocity).toBeCloseTo(0.94, 6);
  });

  it('restores staff dynamic state on backward repeat jump so late \\f does not leak into pass 2', () => {
    const repIr = analyze(parse("\\clef treble \\time 4/4 |: c'2 d'2 | e'2 f'2\\f :|"));
    const tl = buildPlaybackTimeline(repIr, { bpm: 120, expandRepeats: true });
    expect(tl.events).toHaveLength(8);
    // Pass 1: mf (0.72), mf, mf, f (0.84)
    expect(tl.events.slice(0, 4).map((e) => e.velocity)).toEqual([0.72, 0.72, 0.72, 0.84]);
    // Pass 2: restored to mf (0.72) at repeat opening!
    expect(tl.events.slice(4, 8).map((e) => e.velocity)).toEqual([0.72, 0.72, 0.72, 0.84]);

    // Setup measure sets \pp before |: -> pass 2 restores \pp (0.34), not default mf
    const setupRep = analyze(parse("\\clef treble \\time 4/4 c'1\\pp |: d'2 e'2\\f :|"));
    const setupTl = buildPlaybackTimeline(setupRep, { bpm: 120, expandRepeats: true });
    expect(setupTl.events.map((e) => e.velocity)).toEqual([0.34, 0.34, 0.84, 0.34, 0.84]);
  });

  it('applies opening grace pre-roll across simultaneous staves without clamping to 0', () => {
    const gs = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 \\grace { d'16 e'16 } c'4 r2. |. }
          \\staff { \\clef bass \\time 4/4 c4 r2. |. }
        }
      `)
    );
    const tl = buildPlaybackTimeline(gs, { bpm: 120 });
    expect(tl.events).toHaveLength(4);
    const [g1, g2, hostTreble, hostBass] = tl.events;
    expect(g1!.isGrace).toBe(true);
    expect(g2!.isGrace).toBe(true);
    expect(g1!.midi).toBe(62); // d'
    expect(g2!.midi).toBe(64); // e'
    expect(g1!.startSec).toBeCloseTo(0, 6);
    expect(g2!.startSec).toBeGreaterThan(g1!.startSec);
    expect(hostTreble!.startSec).toBeGreaterThan(g2!.startSec);
    expect(hostBass!.startSec).toBeCloseTo(hostTreble!.startSec, 6);
    expect(tl.totalDurationSec).toBeCloseTo(2.0 + hostTreble!.startSec, 6);
  });

  it('retains distinct sub-30ms gated durations for fast 32nd-note staccato at 600 BPM', () => {
    const fastIr = analyze(parse("\\clef treble \\time 4/4 c'32-. d'32 r16 r8 r4 r2 |."));
    const tl = buildPlaybackTimeline(fastIr, { bpm: 600 });
    expect(tl.events).toHaveLength(2);
    // At 600 BPM: 32nd = 12.5 ms; staccato 32nd = 6.25 ms (< 30 ms, above 4 ms floor)
    expect(tl.events[0]!.durationSec).toBeCloseTo(0.00625, 6);
    expect(tl.events[0]!.durationSec).toBeLessThan(0.03);
    expect(tl.events[1]!.durationSec).toBeCloseTo(0.0125, 6);
    expect(tl.events[0]!.durationSec).toBeLessThan(tl.events[1]!.durationSec);
  });

  it('NotulaPlayer schedules fp drop-to-sustain and soft ppp/32nd envelopes proportionally', () => {
    const createdGainRamps: Array<{
      setValueAtTime: Array<[number, number]>;
      linearRamp: Array<[number, number]>;
      expRamp: Array<[number, number]>;
    }> = [];

    const mockGainNode = (record: boolean) => {
      const rec = {
        setValueAtTime: [] as Array<[number, number]>,
        linearRamp: [] as Array<[number, number]>,
        expRamp: [] as Array<[number, number]>,
      };
      if (record) createdGainRamps.push(rec);
      return {
        gain: {
          value: 0,
          setValueAtTime: (v: number, t: number) => rec.setValueAtTime.push([v, t]),
          linearRampToValueAtTime: (v: number, t: number) => rec.linearRamp.push([v, t]),
          exponentialRampToValueAtTime: (v: number, t: number) => rec.expRamp.push([v, t]),
          cancelScheduledValues: vi.fn(),
          setTargetAtTime: vi.fn(),
        },
        connect: vi.fn(),
      };
    };

    let gainCount = 0;
    class MockAudioCtx {
      state = 'running';
      currentTime = 1.0;
      destination = {};
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        gainCount += 1;
        // Gain 1 is masterGain; for 'triangle' waveform, each note creates 1 env gain node
        return mockGainNode(gainCount > 1);
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }

    vi.stubGlobal('window', { AudioContext: MockAudioCtx });
    const player = new NotulaPlayer();
    player.play("\\clef treble \\time 4/4 c'2\\fp d'4\\ppp e'32-. r8.. |.", {
      bpm: 120,
      waveform: 'triangle',
    });

    // Note 1: fp (velocity 0.88 -> peak 0.2112, sustainVelocity 0.46 -> sustainGain 0.1104)
    expect(createdGainRamps).toHaveLength(3);
    const fpRec = createdGainRamps[0]!;
    expect(fpRec.linearRamp).toHaveLength(2);
    expect(fpRec.linearRamp[0]![0]).toBeCloseTo(0.24 * 0.88, 6);
    expect(fpRec.linearRamp[1]![0]).toBeCloseTo(0.24 * 0.46, 6);
    expect(fpRec.linearRamp[1]![1]).toBeGreaterThan(fpRec.linearRamp[0]![1]);
    expect(fpRec.expRamp.length).toBeGreaterThanOrEqual(2);

    // Note 2: ppp (velocity 0.24 -> peak 0.0576, proportional sustain 0.0576*0.45 = 0.02592)
    const pppRec = createdGainRamps[1]!;
    expect(pppRec.linearRamp).toHaveLength(1);
    expect(pppRec.linearRamp[0]![0]).toBeCloseTo(0.24 * 0.24, 6);
    expect(pppRec.expRamp[0]![0]).toBeCloseTo(0.24 * 0.24 * 0.45, 6);

    // Note 3: 32nd staccato at 120 BPM (0.03125s) uses proportional attack/release without 40ms floor
    const staccRec = createdGainRamps[2]!;
    const startT = staccRec.setValueAtTime[0]![1];
    const releaseEndT = staccRec.expRamp[staccRec.expRamp.length - 1]![1];
    expect(releaseEndT - startT).toBeLessThan(0.045);

    player.stop();

    // P1: Fast 600 BPM opening grace notes do not overrun subsequent grace or host onset
    const fastGraceTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 \\grace { d'32 e'32 } c'32 r16 r8 r4 r2 |.")),
      { bpm: 600 }
    );
    expect(fastGraceTl.events).toHaveLength(3);
    const [fg1, fg2, fgHost] = fastGraceTl.events;
    expect(fg1!.startSec + fg1!.durationSec).toBeLessThanOrEqual(fg2!.startSec + 1e-9);
    expect(fg2!.startSec + fg2!.durationSec).toBeLessThanOrEqual(fgHost!.startSec + 1e-9);

    // P2: Rest-only fermata waits for totalDurationSec instead of firing onEnd synchronously
    let ended = false;
    const restTl = player.play('r1\\fermata', {
      bpm: 120,
      onEnd: () => {
        ended = true;
      },
    });
    expect(restTl.totalDurationSec).toBeCloseTo(3.0, 6);
    expect(ended).toBe(false);
    expect(player.isPlaying()).toBe(true);
    player.stop();
  });

  it('builds visualSpans for tied occurrences, partial chord ties, repeats, fermatas, and grace pre-roll', () => {
    // Tied c'4 ~ c'4-. at 120 BPM: ev-1 [0, 0.5), ev-2 [0.5, 0.75)
    const tiedTl = buildPlaybackTimeline(analyze(parse("\\clef treble \\time 4/4 c'4 ~ c'4-. r2 |.")), {
      bpm: 120,
    });
    expect(tiedTl.visualSpans).toHaveLength(2);
    expect(tiedTl.visualSpans[0]).toMatchObject({ eventId: 'ev-1', isGrace: false });
    expect(tiedTl.visualSpans[0]!.startSec).toBeCloseTo(0, 6);
    expect(tiedTl.visualSpans[0]!.endSec).toBeCloseTo(0.5, 6);
    expect(tiedTl.visualSpans[1]).toMatchObject({ eventId: 'ev-2', isGrace: false });
    expect(tiedTl.visualSpans[1]!.startSec).toBeCloseTo(0.5, 6);
    expect(tiedTl.visualSpans[1]!.endSec).toBeCloseTo(0.75, 6);

    // 3-note tie chain c'4 ~ c'4 ~ c'4-. -> [0, 0.5), [0.5, 1.0), [1.0, 1.25)
    const chainTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4 ~ c'4 ~ c'4-. r4 |.")),
      { bpm: 120 }
    );
    expect(chainTl.visualSpans.map((s) => [s.eventId, s.startSec, s.endSec])).toEqual([
      ['ev-1', 0, 0.5],
      ['ev-2', 0.5, 1.0],
      ['ev-3', 1.0, 1.25],
    ]);

    // Partial chord tie <c' e'>4-. ~ <c' f'>4-. -> union across pitches: ev-1 [0, 0.5), ev-2 [0.5, 0.75)
    const partialTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c' e'>4-. ~ <c' f'>4-. r2 |.")),
      { bpm: 120 }
    );
    expect(partialTl.visualSpans).toHaveLength(2);
    expect(partialTl.visualSpans[0]!.startSec).toBeCloseTo(0, 6);
    expect(partialTl.visualSpans[0]!.endSec).toBeCloseTo(0.5, 6);
    expect(partialTl.visualSpans[1]!.startSec).toBeCloseTo(0.5, 6);
    expect(partialTl.visualSpans[1]!.endSec).toBeCloseTo(0.75, 6);

    // Repeats reuse eventId with distinct [startSec, endSec) spans
    const repTl = buildPlaybackTimeline(analyze(parse("\\clef treble \\time 2/4 |: c'4 d'4-. :|")), {
      bpm: 120,
      expandRepeats: true,
    });
    expect(repTl.visualSpans).toHaveLength(4);
    expect(repTl.visualSpans.map((s) => s.eventId)).toEqual(['ev-1', 'ev-2', 'ev-1', 'ev-2']);
    expect(repTl.visualSpans[0]!.startSec).toBeCloseTo(0, 6);
    expect(repTl.visualSpans[1]!.endSec).toBeCloseTo(0.75, 6);
    expect(repTl.visualSpans[2]!.startSec).toBeCloseTo(1.0, 6);
    expect(repTl.visualSpans[3]!.endSec).toBeCloseTo(1.75, 6);

    // Fermata rest stays visually neutral (not emitted) while advancing subsequent note spans
    const fermataTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4-.\\fermata r4\\fermata d'2 |.")),
      { bpm: 120 }
    );
    expect(fermataTl.visualSpans).toHaveLength(2);
    expect(fermataTl.visualSpans[0]!.startSec).toBeCloseTo(0, 6);
    expect(fermataTl.visualSpans[0]!.endSec).toBeCloseTo(0.75, 6);
    expect(fermataTl.visualSpans[1]!.startSec).toBeCloseTo(1.5, 6);
    expect(fermataTl.visualSpans[1]!.endSec).toBeCloseTo(2.5, 6);

    // Rest-only fermata produces empty visualSpans with full duration
    const restOnlyTl = buildPlaybackTimeline(analyze(parse('r1\\fermata')), { bpm: 120 });
    expect(restOnlyTl.events).toHaveLength(0);
    expect(restOnlyTl.visualSpans).toHaveLength(0);
    expect(restOnlyTl.totalDurationSec).toBeCloseTo(3.0, 6);

    // Opening grace pre-roll shifts visualSpans identically to AudioNoteEvents
    const graceTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 \\grace { d'16 e'16 } c'4 r2. |.")),
      { bpm: 120 }
    );
    expect(graceTl.visualSpans).toHaveLength(3);
    expect(graceTl.visualSpans[0]!.isGrace).toBe(true);
    expect(graceTl.visualSpans[1]!.isGrace).toBe(true);
    expect(graceTl.visualSpans[2]!.isGrace).toBe(false);
    expect(graceTl.visualSpans[0]!.startSec).toBeCloseTo(graceTl.events[0]!.startSec, 9);
    expect(graceTl.visualSpans[0]!.endSec).toBeLessThan(graceTl.visualSpans[1]!.startSec);
    expect(graceTl.visualSpans[1]!.endSec).toBeLessThan(graceTl.visualSpans[2]!.startSec);
    expect(graceTl.visualSpans[2]!.startSec).toBeCloseTo(graceTl.events[2]!.startSec, 9);
  });

  it('keeps 9/1 tuplet and 600 BPM fast grace spans and envelopes strictly within nextStartTime', () => {
    const fastGraceIr = analyze(
      parse("\\clef treble \\time 4/4 \\tuplet 9/1 { \\grace { d'32 e'32 } c'32 d'32 e'32 f'32 g'32 a'32 b'32 c''32 d''32 } r2 r4. r16 r32 |.")
    );
    const tl = buildPlaybackTimeline(fastGraceIr, { bpm: 600 });
    const [g1, g2, host] = tl.events;
    expect(g1!.isGrace).toBe(true);
    expect(g2!.isGrace).toBe(true);
    expect(g1!.startSec + g1!.durationSec).toBeLessThanOrEqual(g2!.startSec + 1e-12);
    expect(g2!.startSec + g2!.durationSec).toBeLessThanOrEqual(host!.startSec + 1e-12);

    const [vg1, vg2, vHost] = tl.visualSpans;
    expect(vg1!.endSec).toBeGreaterThan(vg1!.startSec);
    expect(vg1!.endSec).toBeLessThanOrEqual(vg2!.startSec + 1e-12);
    expect(vg2!.endSec).toBeLessThanOrEqual(vHost!.startSec + 1e-12);

    const oscStarts: number[] = [];
    const envEnds: number[] = [];
    class EnvelopeMockCtx {
      state = 'running';
      currentTime = 0;
      destination = {};
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        const expRamps: Array<[number, number]> = [];
        return {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: (_v: number, t: number) => {
              expRamps.push([_v, t]);
              envEnds.push(t);
            },
            cancelScheduledValues: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: (t: number) => oscStarts.push(t),
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }

    vi.stubGlobal('window', { AudioContext: EnvelopeMockCtx });
    const player = new NotulaPlayer();
    player.play(fastGraceIr, { bpm: 600, waveform: 'triangle' });

    // For grace 1 and grace 2, final exponentialRamp stopTime <= next note's startTime
    expect(oscStarts.length).toBeGreaterThanOrEqual(3);
    expect(envEnds.length).toBeGreaterThanOrEqual(4);
    expect(envEnds[1]!).toBeLessThanOrEqual(oscStarts[1]! + 1e-12);
    expect(envEnds[3]!).toBeLessThanOrEqual(oscStarts[2]! + 1e-12);
    player.stop();
  });

  it('guards suspended AudioContext, stop() before resume, and suspended rest-only fermatas', async () => {
    vi.useFakeTimers();
    let oscCount = 0;
    let resolveResume!: () => void;
    let ctxInstance!: SuspendedAudioCtx;

    class SuspendedAudioCtx {
      state: AudioContextState = 'suspended';
      currentTime = 2.0;
      destination = {};
      constructor() {
        ctxInstance = this;
      }
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        return {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
            cancelScheduledValues: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        oscCount += 1;
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume() {
        return new Promise<void>((res) => {
          resolveResume = res;
        });
      }
    }

    vi.stubGlobal('window', { AudioContext: SuspendedAudioCtx });
    const player = new NotulaPlayer();

    const activeCalls: Array<[readonly string[], number]> = [];
    const onEventCalls: Array<[readonly string[], number]> = [];
    let endCount = 0;

    player.play("\\clef treble \\time 4/4 c'4 d'4 r2 |.", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids, elapsed) => activeCalls.push([ids, elapsed]),
      onEvent: (ids, elapsed) => onEventCalls.push([ids, elapsed]),
      onEnd: () => {
        endCount += 1;
      },
    });

    // While suspended: nothing scheduled or emitted
    expect(oscCount).toBe(0);
    expect(activeCalls).toHaveLength(0);
    expect(onEventCalls).toHaveLength(0);
    expect(endCount).toBe(0);

    // Stop before resume resolves -> emits ([], 0) without onEnd, and resume does not resurrect
    player.stop();
    expect(activeCalls).toEqual([[[], 0]]);
    expect(endCount).toBe(0);

    ctxInstance.state = 'running';
    resolveResume();
    await Promise.resolve();
    expect(oscCount).toBe(0);
    expect(onEventCalls).toHaveLength(0);

    // Suspended rest-only r1\fermata waits for resume before running
    ctxInstance.state = 'suspended';
    let restEnded = false;
    player.play('r1\\fermata', {
      bpm: 120,
      onEnd: () => {
        restEnded = true;
      },
    });
    expect(player.isPlaying()).toBe(true);
    expect(restEnded).toBe(false);
    ctxInstance.state = 'running';
    resolveResume();
    await Promise.resolve();
    expect(player.isPlaying()).toBe(true);
    expect(restEnded).toBe(false);

    ctxInstance.currentTime = 2.05 + 3.0;
    await vi.advanceTimersByTimeAsync(50);
    expect(restEnded).toBe(true);
    expect(player.isPlaying()).toBe(false);
  });

  it('tracks ctx.currentTime transitions, skips expired spans after dropped frames, and emits stop([], elapsed)', () => {
    vi.useFakeTimers();

    let ctxInstance!: ClockedAudioCtx;
    class ClockedAudioCtx {
      state: AudioContextState = 'running';
      currentTime = 1.0;
      destination = {};
      constructor() {
        ctxInstance = this;
      }
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        return {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
            cancelScheduledValues: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }

    vi.stubGlobal('window', { AudioContext: ClockedAudioCtx });
    const player = new NotulaPlayer();

    const activeTransitions: Array<{ ids: readonly string[]; elapsed: number }> = [];
    const onEventCalls: Array<{ ids: readonly string[]; elapsed: number }> = [];
    let endCount = 0;

    // 3 quarters at 120 BPM: ev-1 [0, 0.5), ev-2 [0.5, 1.0), ev-3 [1.0, 1.5), totalDurationSec = 2.0
    player.play("\\clef treble \\time 4/4 c'4 d'4 e'4 r4 |.", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids, elapsed) => activeTransitions.push({ ids, elapsed }),
      onEvent: (ids, elapsed) => onEventCalls.push({ ids, elapsed }),
      onEnd: () => {
        endCount += 1;
      },
    });

    // Lookahead window (currentTime = 1.0, baseStart = 1.05 -> elapsed = -0.05): silent before baseStart
    expect(activeTransitions).toEqual([]);
    expect(onEventCalls).toEqual([]);

    // At audio onset (baseStart = 1.05 -> elapsed = 0): activates ev-1
    ctxInstance.currentTime = 1.05;
    vi.advanceTimersByTime(45);
    expect(activeTransitions).toEqual([{ ids: ['ev-1'], elapsed: 0 }]);
    expect(onEventCalls).toEqual([{ ids: ['ev-1'], elapsed: 0 }]);

    // Advance time within ev-1 (baseStart = 1.05 -> elapsed = 0.25): no duplicate transition
    ctxInstance.currentTime = 1.30;
    vi.advanceTimersByTime(45);
    expect(activeTransitions).toHaveLength(1);

    // Dropped frame jumps straight over ev-2 [0.5, 1.0) into ev-3 [1.0, 1.5): skips ev-2 visually
    ctxInstance.currentTime = 2.20; // elapsed = 1.15
    vi.advanceTimersByTime(45);
    expect(activeTransitions).toHaveLength(2);
    expect(activeTransitions[1]!.ids).toEqual(['ev-3']);
    expect(activeTransitions[1]!.elapsed).toBeCloseTo(1.15, 6);
    expect(onEventCalls.map((c) => c.ids)).toEqual([['ev-1'], ['ev-2'], ['ev-3']]);

    // Advance into trailing rest [1.5, 2.0): transitions to []
    ctxInstance.currentTime = 2.65; // elapsed = 1.60
    vi.advanceTimersByTime(45);
    expect(activeTransitions).toHaveLength(3);
    expect(activeTransitions[2]!.ids).toEqual([]);

    // Reach end (elapsed = 2.0): calls onEnd without redundant []
    ctxInstance.currentTime = 3.05;
    vi.advanceTimersByTime(45);
    expect(activeTransitions).toHaveLength(3);
    expect(endCount).toBe(1);
    expect(player.isPlaying()).toBe(false);

    // Mid-playback stop() calls onActiveEvents([], elapsed) without onEnd
    activeTransitions.length = 0;
    endCount = 0;
    ctxInstance.currentTime = 5.0; // baseStart = 5.05
    player.play("\\clef treble \\time 4/4 c'4 d'4 r2 |.", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids, elapsed) => activeTransitions.push({ ids, elapsed }),
      onEnd: () => {
        endCount += 1;
      },
    });
    ctxInstance.currentTime = 5.10; // elapsed = 0.05 -> ev-1 activates
    vi.advanceTimersByTime(45);
    expect(activeTransitions).toHaveLength(1);
    ctxInstance.currentTime = 5.42; // elapsed = 0.37
    player.stop();
    expect(activeTransitions).toHaveLength(2);
    expect(activeTransitions[1]!.ids).toEqual([]);
    expect(activeTransitions[1]!.elapsed).toBeCloseTo(0.37, 6);
    expect(endCount).toBe(0);
  });

  it('attachPlaybackHighlight handles multi-owner unisons, O(delta) classList mutations, and lifecycle', () => {
    const makeEl = (eventAttr: string | null) => {
      const classes = new Set<string>();
      const addCalls: string[] = [];
      const removeCalls: string[] = [];
      return {
        classes,
        addCalls,
        removeCalls,
        el: {
          getAttribute: (name: string) => (name === 'data-event-id' ? eventAttr : null),
          classList: {
            add: (cls: string) => {
              addCalls.push(cls);
              classes.add(cls);
            },
            remove: (cls: string) => {
              removeCalls.push(cls);
              classes.delete(cls);
            },
          },
        } as unknown as Element,
      };
    };

    const headUnison = makeEl('ev-1 ev-4');
    const stemV1 = makeEl('ev-1');
    const stemV2 = makeEl('ev-4');
    const nextNote = makeEl('ev-2');
    const all = [headUnison, stemV1, stemV2, nextNote];

    const fakeRoot = {
      querySelectorAll: (sel: string) =>
        sel === '[data-event-id]' ? all.map((x) => x.el) : [],
    };

    const ctrl = attachPlaybackHighlight(fakeRoot);

    // Activate ev-1: unison head + stemV1 turn on (1 mutation each)
    ctrl.onActiveEvents(['ev-1'], 0);
    expect(headUnison.classes.has('notula-playing')).toBe(true);
    expect(stemV1.classes.has('notula-playing')).toBe(true);
    expect(stemV2.classes.has('notula-playing')).toBe(false);
    expect(headUnison.addCalls).toEqual(['notula-playing']);

    // Activate both ev-1 and ev-4: unison head stays active with 0 extra addCalls; only stemV2 toggles
    ctrl.onActiveEvents(['ev-1', 'ev-4'], 0.05);
    expect(headUnison.addCalls).toHaveLength(1);
    expect(headUnison.removeCalls).toHaveLength(0);
    expect(stemV1.addCalls).toHaveLength(1);
    expect(stemV2.classes.has('notula-playing')).toBe(true);
    expect(stemV2.addCalls).toEqual(['notula-playing']);

    // Only ev-4 active: unison head remains highlighted with 0 mutations; stemV1 removes
    ctrl.update(['ev-4']);
    expect(headUnison.classes.has('notula-playing')).toBe(true);
    expect(headUnison.removeCalls).toHaveLength(0);
    expect(stemV1.classes.has('notula-playing')).toBe(false);
    expect(stemV1.removeCalls).toEqual(['notula-playing']);

    // Idempotent repeated update causes 0 classList mutations
    ctrl.update(['ev-4']);
    expect(headUnison.addCalls).toHaveLength(1);
    expect(stemV2.addCalls).toHaveLength(1);
    expect(stemV2.removeCalls).toHaveLength(0);

    // Clear removes remaining active classes; dispose detaches controller
    ctrl.onEvent(['ev-2'], 0.5);
    expect(nextNote.classes.has('notula-playing')).toBe(true);
    ctrl.clear();
    expect(nextNote.classes.has('notula-playing')).toBe(false);

    ctrl.onActiveEvents(['ev-1'], 0);
    expect(headUnison.classes.has('notula-playing')).toBe(true);
    ctrl.dispose();
    expect(headUnison.classes.has('notula-playing')).toBe(false);
    ctrl.update(['ev-1']);
    expect(headUnison.classes.has('notula-playing')).toBe(false);

    // Custom className option
    const custom = attachPlaybackHighlight(fakeRoot, { className: 'is-active' });
    custom.onActiveEvents(['ev-2'], 0);
    expect(nextNote.classes.has('is-active')).toBe(true);
    custom.onEnd();
    expect(nextNote.classes.has('is-active')).toBe(false);
  });

  it('aborts cleanly on rejected or still-suspended resume(), guards reentrant play(), keeps 1024/1 grace envelope inside budget, and preserves activeNodes during onEnd()', async () => {
    vi.useFakeTimers();

    // 1. Rejected resume() + non-running resolved resume()
    let rejectResume!: (err: Error) => void;
    let resolveSuspendedResume!: () => void;
    let mode: 'reject' | 'still-suspended' | 'running' = 'reject';
    const createdOscs: Array<{ startedAt: number; stopCalls: number[]; expEnds: number[] }> = [];

    class EdgeAudioCtx {
      state: AudioContextState = 'suspended';
      currentTime = 1.0;
      destination = {};
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        const expEnds: number[] = [];
        return {
          gain: {
            value: 0,
            setValueAtTime: vi.fn(),
            linearRampToValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: (_v: number, t: number) => expEnds.push(t),
            cancelScheduledValues: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
          _expEnds: expEnds,
        };
      }
      createOscillator() {
        const rec = { startedAt: -1, stopCalls: [] as number[], expEnds: [] as number[] };
        createdOscs.push(rec);
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: (t: number) => {
            rec.startedAt = t;
          },
          stop: (t: number) => {
            rec.stopCalls.push(t);
          },
        };
      }
      resume() {
        if (mode === 'reject') {
          return new Promise<void>((_res, rej) => {
            rejectResume = rej;
          });
        }
        if (mode === 'still-suspended') {
          return new Promise<void>((res) => {
            resolveSuspendedResume = res;
          });
        }
        this.state = 'running';
        return Promise.resolve();
      }
    }

    vi.stubGlobal('window', { AudioContext: EdgeAudioCtx });
    const player = new NotulaPlayer();

    let rejectActive: readonly string[] | null = null;
    let rejectEnded = 0;
    player.play("c'4", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids) => {
        rejectActive = ids;
      },
      onEnd: () => {
        rejectEnded += 1;
      },
    });
    expect(player.isPlaying()).toBe(true);
    rejectResume(new Error('AudioContext blocked'));
    await Promise.resolve();
    await Promise.resolve();
    expect(player.isPlaying()).toBe(false);
    expect(rejectActive).toEqual([]);
    expect(rejectEnded).toBe(1);

    mode = 'still-suspended';
    let stuckEnded = 0;
    player.play("c'4", {
      bpm: 120,
      waveform: 'triangle',
      onEnd: () => {
        stuckEnded += 1;
      },
    });
    expect(player.isPlaying()).toBe(true);
    resolveSuspendedResume();
    await Promise.resolve();
    expect(player.isPlaying()).toBe(false);
    expect(stuckEnded).toBe(1);

    // 1b. Replacement started inside abortUnstartedSession's onActiveEvents([], 0) is not stopped by stale onEnd
    mode = 'reject';
    let abortReplacementStarted = false;
    let staleAbortEndCalls = 0;
    let runningChildEndCalls = 0;
    let capturedAbortCtx!: EdgeAudioCtx;
    class CaptureAbortCtx extends EdgeAudioCtx {
      constructor() {
        super();
        capturedAbortCtx = this;
      }
    }
    vi.stubGlobal('window', { AudioContext: CaptureAbortCtx });
    const abortPlayer = new NotulaPlayer();
    abortPlayer.play("c'4", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids) => {
        if (ids.length === 0 && !abortReplacementStarted) {
          abortReplacementStarted = true;
          capturedAbortCtx.state = 'running';
          abortPlayer.play("d'4", {
            bpm: 120,
            waveform: 'triangle',
            onEnd: () => {
              runningChildEndCalls += 1;
            },
          });
        }
      },
      onEnd: () => {
        staleAbortEndCalls += 1;
        abortPlayer.stop();
      },
    });
    rejectResume(new Error('rejected'));
    await Promise.resolve();
    await Promise.resolve();
    expect(abortReplacementStarted).toBe(true);
    expect(staleAbortEndCalls).toBe(0);
    expect(runningChildEndCalls).toBe(0);
    expect(abortPlayer.isPlaying()).toBe(true);
    abortPlayer.stop();
    vi.stubGlobal('window', { AudioContext: EdgeAudioCtx });

    // 2. Reentrant play(E) triggered inside play(G)'s stop() stops E's oscillators and leaves only G active
    class RunningEdgeCtx extends EdgeAudioCtx {
      override state: AudioContextState = 'running';
    }
    vi.stubGlobal('window', { AudioContext: RunningEdgeCtx });
    const reentrantPlayer = new NotulaPlayer();
    createdOscs.length = 0;
    let reentered = false;
    const gEvents: string[][] = [];
    reentrantPlayer.play("c'4", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids) => {
        if (ids.length === 0 && !reentered) {
          reentered = true;
          reentrantPlayer.play("e'4", { bpm: 120, waveform: 'triangle' });
        }
      },
    });
    expect(createdOscs).toHaveLength(1);
    const eOscStartIdx = createdOscs.length;
    reentrantPlayer.play("g'4", {
      bpm: 120,
      waveform: 'triangle',
      onActiveEvents: (ids) => gEvents.push([...ids]),
    });
    // index 1 = reentrant E oscillator (stopped via stopInternal(false)), index 2 = outer G oscillator
    expect(reentered).toBe(true);
    expect(createdOscs.length).toBe(eOscStartIdx + 2);
    expect(createdOscs[eOscStartIdx]!.stopCalls).toHaveLength(2); // initial stop + forced stopInternal(false)
    expect(createdOscs[eOscStartIdx + 1]!.stopCalls).toHaveLength(1); // only scheduled end stop
    expect(reentrantPlayer.isPlaying()).toBe(true);
    reentrantPlayer.stop();

    // 3. Sub-microsecond 1024/1 tuplet grace envelope has zero 1e-6 floor overrun
    const ultraFastIr = analyze(
      parse("\\clef treble \\cadenzaOn \\tuplet 1024/1 { \\grace { d'32 e'32 f'32 g'32 } c'32 } c'4")
    );
    const ultraTl = buildPlaybackTimeline(ultraFastIr, { bpm: 600 });
    expect(ultraTl.events.length).toBeGreaterThanOrEqual(5);
    const envStopTimes: number[] = [];
    const oscOnsets: number[] = [];
    class UltraCtx extends EdgeAudioCtx {
      override state: AudioContextState = 'running';
      override createGain() {
        const g = super.createGain();
        return {
          ...g,
          gain: {
            ...g.gain,
            exponentialRampToValueAtTime: (_v: number, t: number) => envStopTimes.push(t),
          },
        };
      }
      override createOscillator() {
        const osc = super.createOscillator();
        return {
          ...osc,
          start: (t: number) => oscOnsets.push(t),
        };
      }
    }
    vi.stubGlobal('window', { AudioContext: UltraCtx });
    const ultraPlayer = new NotulaPlayer();
    ultraPlayer.play(ultraFastIr, { bpm: 600, waveform: 'triangle' });
    // Each grace note emits 2 exponentialRamp calls (sustain drop + final release at index 2*i + 1)
    for (let i = 0; i < 4; i++) {
      expect(envStopTimes[2 * i + 1]!).toBeLessThanOrEqual(oscOnsets[i + 1]! + 1e-12);
    }
    ultraPlayer.stop();

    // 4. Calling stop() inside onEnd() still stops activeNodes in envelope release
    createdOscs.length = 0;
    let fpCtx!: FpCtx;
    class FpCtx extends EdgeAudioCtx {
      override state: AudioContextState = 'running';
      constructor() {
        super();
        fpCtx = this;
      }
      override createOscillator() {
        const rec = { startedAt: -1, stopCalls: [] as number[], expEnds: [] as number[] };
        createdOscs.push(rec);
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: (t: number) => {
            rec.startedAt = t;
          },
          stop: (t: number) => {
            rec.stopCalls.push(t);
          },
        };
      }
    }
    vi.stubGlobal('window', { AudioContext: FpCtx });
    const fpPlayer = new NotulaPlayer();
    fpPlayer.play("\\clef treble c'4\\fp", {
      bpm: 120,
      waveform: 'triangle',
      onEnd: () => {
        fpPlayer.stop();
      },
    });
    expect(createdOscs).toHaveLength(1);
    expect(createdOscs[0]!.stopCalls).toHaveLength(1);
    fpCtx.currentTime = 1.05 + 0.5;
    await vi.advanceTimersByTimeAsync(45);
    expect(createdOscs[0]!.stopCalls).toHaveLength(2);

    // 5. Sub-nanosecond negative lookahead (baseStart - 0.5e-9) still stays silent, and replacement in final onActiveEvents([]) is not stopped by outgoing onEnd
    createdOscs.length = 0;
    let repCtx!: FpCtx;
    class RepCtx extends FpCtx {
      constructor() {
        super();
        repCtx = this;
      }
    }
    vi.stubGlobal('window', { AudioContext: RepCtx });
    const repPlayer = new NotulaPlayer();
    let initialActiveCount = 0;
    let initialEndCalls = 0;
    let swapped = false;
    let replacementEndCalls = 0;

    repPlayer.play("\\clef treble c'4", {
      bpm: 120,
      waveform: 'triangle',
      onEvent: () => {
        initialActiveCount += 1;
      },
      onActiveEvents: (ids) => {
        if (ids.length === 0 && !swapped) {
          swapped = true;
          repPlayer.play("\\clef treble d'4", {
            bpm: 120,
            waveform: 'triangle',
            onEnd: () => {
              replacementEndCalls += 1;
            },
          });
        }
      },
      onEnd: () => {
        initialEndCalls += 1;
        repPlayer.stop();
      },
    });
    // At baseStart - 0.5e-9 (currentTime = 1.05 - 0.5e-9): still pre-start -> 0 onEvent calls
    repCtx.currentTime = 1.05 - 0.5e-9;
    await vi.advanceTimersByTimeAsync(45);
    expect(initialActiveCount).toBe(0);

    // At currentTime = 1.05 -> ev-1 active, then jump to 1.55 -> final onActiveEvents([]) swaps in d'4
    repCtx.currentTime = 1.05;
    await vi.advanceTimersByTimeAsync(45);
    expect(initialActiveCount).toBe(1);
    repCtx.currentTime = 1.55;
    await vi.advanceTimersByTimeAsync(45);
    expect(swapped).toBe(true);
    expect(initialEndCalls).toBe(0);
    expect(replacementEndCalls).toBe(0);
    expect(repPlayer.isPlaying()).toBe(true);
    repPlayer.stop();
  });

  it('AUD-05: builds continuous gainContour across tied notes, fermatas, bare \\!, repeats, sfz/fp, and pre-roll grace notes', () => {
    // 1. Tied pitch spanning \p \< ... \f: 1 oscillator attack + continuous contourGain automation
    const tiedSwellIr = analyze(parse("\\clef treble \\time 4/4 c'2\\p\\< ~ c'4 d'4\\f |."));
    const tiedSwellTl = buildPlaybackTimeline(tiedSwellIr, { bpm: 120 });
    expect(tiedSwellTl.events).toHaveLength(2);
    const tiedC = tiedSwellTl.events[0]!;
    const endD = tiedSwellTl.events[1]!;
    // At 120 BPM: c'2~c'4 = 1.5s [0, 1.5), d'4 = 0.5s [1.5, 2.0); hairpin [0, 1.5] maps 0.46 -> 0.84
    expect(tiedC.startSec).toBeCloseTo(0, 6);
    expect(tiedC.durationSec).toBeCloseTo(1.5, 6);
    expect(tiedC.velocity).toBeCloseTo(0.46, 6);
    expect(tiedC.gainContour).toBeDefined();
    expect(tiedC.gainContour![0]).toEqual({ offsetSec: 0, multiplier: 1 });
    expect(tiedC.gainContour![tiedC.gainContour!.length - 1]!.offsetSec).toBeCloseTo(1.5, 6);
    expect(tiedC.gainContour![tiedC.gainContour!.length - 1]!.multiplier).toBeCloseTo(
      0.84 / 0.46,
      6
    );
    expect(endD.velocity).toBeCloseTo(0.84, 6);
    expect(endD.gainContour).toBeUndefined();

    // Multi-segment tied swell (\p \< ... \f \> ... \pp) carries intermediate knot timestamps
    const multiSegIr = analyze(
      parse("\\clef treble \\time 4/4 c'2\\p\\< ~ c'4\\f\\> ~ c'4 d'4\\pp r2. |.")
    );
    const multiSegTl = buildPlaybackTimeline(multiSegIr, { bpm: 120 });
    const multiC = multiSegTl.events[0]!;
    expect(multiC.durationSec).toBeCloseTo(2.0, 6);
    expect(multiC.gainContour).toBeDefined();
    expect(multiC.gainContour!.length).toBeGreaterThanOrEqual(3);
    expect(multiC.gainContour![0]).toEqual({ offsetSec: 0, multiplier: 1 });
    const knotAt1 = multiC.gainContour!.find((p) => Math.abs(p.offsetSec - 1.0) < 1e-6);
    expect(knotAt1).toBeDefined();
    expect(knotAt1!.multiplier).toBeCloseTo(0.84 / 0.46, 6);
    const endPt = multiC.gainContour![multiC.gainContour!.length - 1]!;
    expect(endPt.offsetSec).toBeCloseTo(2.0, 6);
    expect(endPt.multiplier).toBeCloseTo(0.34 / 0.46, 6);

    // Player schedules exactly 1 oscillator attack (for triangle) + 1 contourGain series modulation
    const contourRamps: Array<{
      setVal: Array<[number, number]>;
      linRamp: Array<[number, number]>;
      connectedToDest: boolean;
    }> = [];
    let oscCount = 0;
    class ContourMockCtx {
      state = 'running';
      currentTime = 0;
      destination = { _isDest: true };
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        const setVal: Array<[number, number]> = [];
        const linRamp: Array<[number, number]> = [];
        const rec = { setVal, linRamp, connectedToDest: false };
        const node = {
          gain: {
            value: 0,
            setValueAtTime: (v: number, t: number) => setVal.push([v, t]),
            linearRampToValueAtTime: (v: number, t: number) => linRamp.push([v, t]),
            exponentialRampToValueAtTime: vi.fn(),
            cancelScheduledValues: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
          _rec: rec,
        };
        contourRamps.push(rec);
        return node;
      }
      createOscillator() {
        oscCount += 1;
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('window', { AudioContext: ContourMockCtx });
    const player = new NotulaPlayer();
    player.play(multiSegIr, { bpm: 120, waveform: 'triangle' });
    // 2 notes total: multiC (1 env + 1 contourGain) + d'4 (1 env), plus 1 masterGain = 4 gain nodes
    expect(oscCount).toBe(2);
    expect(contourRamps).toHaveLength(4);
    const contourNodeRec = contourRamps[2]!; // masterGain[0], multiC env[1], multiC contourGain[2], d' env[3]
    expect(contourNodeRec.setVal[0]![0]).toBeCloseTo(1.0, 6);
    expect(contourNodeRec.setVal[0]![1]).toBeCloseTo(0.05, 6);
    expect(contourNodeRec.linRamp.length).toBeGreaterThanOrEqual(2);
    expect(contourNodeRec.linRamp[0]![0]).toBeCloseTo(0.84 / 0.46, 6);
    expect(contourNodeRec.linRamp[0]![1]).toBeCloseTo(0.05 + 1.0, 6);
    expect(contourNodeRec.linRamp[1]![0]).toBeCloseTo(0.34 / 0.46, 6);
    expect(contourNodeRec.linRamp[1]![1]).toBeCloseTo(0.05 + 2.0, 6);
    player.stop();

    // 2. Fermata hold & silence advance hairpin contour continuously in elapsed playback seconds
    const fermataContourIr = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 c'2\\fermata d'2 |. }
          \\staff { \\clef bass \\time 4/4 c4\\p\\< r4 d4 e4\\f |. }
        }
      `)
    );
    const fcTl = buildPlaybackTimeline(fermataContourIr, { bpm: 120 });
    const bassEvs = fcTl.events.filter((e) => e.staffId === 's2');
    // Staff 2: c4 [0, 0.5], r4 [0.5, 1.5] (includes 0.5s fermata hold!), d4 [1.5, 2.0], e4 [2.0, 2.5]
    // Hairpin spans [0, 2.0] (0.46 -> 0.84)
    expect(bassEvs).toHaveLength(3);
    expect(bassEvs[0]!.velocity).toBeCloseTo(0.46, 6);
    expect(bassEvs[0]!.gainContour![1]!.multiplier).toBeCloseTo(
      (0.46 + (0.84 - 0.46) * (0.5 / 2.0)) / 0.46,
      6
    );
    expect(bassEvs[1]!.startSec).toBeCloseTo(1.5, 6);
    expect(bassEvs[1]!.velocity).toBeCloseTo(0.46 + (0.84 - 0.46) * (1.5 / 2.0), 6);
    expect(bassEvs[2]!.velocity).toBeCloseTo(0.84, 6);

    // 3. Bare \! +-0.18 step & persistence (and clamping [0.24, 1.00])
    const bareStopIr = analyze(
      parse("\\clef treble \\time 4/4 c'4\\mf\\< d'4\\! e'4 f'4\\> | g'4\\! a'4 b'4 c''4 |.")
    );
    const bsTl = buildPlaybackTimeline(bareStopIr, { bpm: 120 });
    // c'4 (0.72 -> 0.90), d'4 (0.90 steady), e'4 (0.90 steady), f'4 (0.90 -> 0.72), g'4..c''4 (0.72 steady)
    expect(bsTl.events[0]!.velocity).toBeCloseTo(0.72, 6);
    expect(bsTl.events[0]!.gainContour![1]!.multiplier).toBeCloseTo(0.9 / 0.72, 6);
    expect(bsTl.events[1]!.velocity).toBeCloseTo(0.9, 6);
    expect(bsTl.events[1]!.gainContour).toBeUndefined();
    expect(bsTl.events[2]!.velocity).toBeCloseTo(0.9, 6);
    expect(bsTl.events[3]!.velocity).toBeCloseTo(0.9, 6);
    expect(bsTl.events[3]!.gainContour![1]!.multiplier).toBeCloseTo(0.72 / 0.9, 6);
    expect(bsTl.events[4]!.velocity).toBeCloseTo(0.72, 6);
    expect(bsTl.events[5]!.velocity).toBeCloseTo(0.72, 6);

    // Clamping at [0.24, 1.00]
    const clampIr = analyze(parse("\\clef treble \\time 4/4 c'4\\pp\\> d'4\\! e'4\\ff\\< f'4\\! |."));
    const clampTl = buildPlaybackTimeline(clampIr, { bpm: 120 });
    expect(clampTl.events[1]!.velocity).toBeCloseTo(0.24, 6);
    expect(clampTl.events[3]!.velocity).toBeCloseTo(1.0, 6);

    // 4. Repeat pass restoration & expandRepeats: false
    const repHpIr = analyze(parse("\\clef treble \\time 4/4 |: c'4\\p\\< d'4 e'4 f'4\\! :|"));
    const repExpanded = buildPlaybackTimeline(repHpIr, { bpm: 120, expandRepeats: true });
    expect(repExpanded.events).toHaveLength(8);
    expect(repExpanded.events[0]!.velocity).toBeCloseTo(0.46, 6);
    expect(repExpanded.events[3]!.velocity).toBeCloseTo(0.64, 6);
    expect(repExpanded.events[4]!.velocity).toBeCloseTo(0.46, 6); // Pass 2 restored cleanly
    expect(repExpanded.events[4]!.gainContour).toBeDefined();
    expect(repExpanded.events[7]!.velocity).toBeCloseTo(0.64, 6);

    const repUnexpanded = buildPlaybackTimeline(repHpIr, { bpm: 120, expandRepeats: false });
    expect(repUnexpanded.events).toHaveLength(4);
    expect(repUnexpanded.events[0]!.gainContour).toBeDefined();

    // 5. sfz transient over contour & fp independence
    const sfzFpIr = analyze(
      parse("\\clef treble \\time 4/4 c'4\\p\\< d'4\\sfz e'4 f'4\\f | g'4\\fp a'4 r2 |.")
    );
    const sfzFpTl = buildPlaybackTimeline(sfzFpIr, { bpm: 120 });
    // Hairpin [0, 1.5] from 0.46 to 0.84: at t=0.5 (d'4), steady contour = 0.46 + 0.38/3 = 0.586667
    const dSfz = sfzFpTl.events[1]!;
    const expectedSteadyD = 0.46 + (0.84 - 0.46) / 3;
    const expectedSteadyE = 0.46 + ((0.84 - 0.46) * 2) / 3;
    expect(dSfz.velocity).toBeCloseTo(Math.max(0.92, expectedSteadyD + 0.22), 6);
    expect(dSfz.sustainVelocity).toBeCloseTo(expectedSteadyD, 6);
    expect(dSfz.gainContour).toBeDefined();
    expect(dSfz.gainContour![1]!.multiplier).toBeCloseTo(expectedSteadyE / expectedSteadyD, 6);
    expect(sfzFpTl.events[2]!.velocity).toBeCloseTo(expectedSteadyE, 6);
    expect(sfzFpTl.events[3]!.velocity).toBeCloseTo(0.84, 6);
    // fp independent of prior contour
    expect(sfzFpTl.events[4]!.velocity).toBeCloseTo(0.88, 6);
    expect(sfzFpTl.events[4]!.sustainVelocity).toBeCloseTo(0.46, 6);
    expect(sfzFpTl.events[4]!.gainContour).toBeUndefined();
    expect(sfzFpTl.events[5]!.velocity).toBeCloseTo(0.46, 6);

    // 6. Grace notes sampled at actual pre-roll playback time & opening grace shift invariance
    const interiorGraceIr = analyze(
      parse("\\clef treble \\time 4/4 c'4\\p\\< d'4 \\grace { e'16 } f'4\\f r4 |.")
    );
    const igTl = buildPlaybackTimeline(interiorGraceIr, { bpm: 120 });
    // c' [0, 0.5], d' [0.5, 1.0], grace e' [0.925, 0.9925), f' [1.0, 1.5]
    const igGrace = igTl.events.find((e) => e.isGrace)!;
    const expectedContourAtGrace = 0.46 + (0.84 - 0.46) * 0.925;
    expect(igGrace.velocity).toBeCloseTo(expectedContourAtGrace * 0.76, 6);

    const openGraceIr = analyze(
      parse("\\clef treble \\time 4/4 \\grace { b16 } c'4\\p\\< d'4 e'4\\f r4 |.")
    );
    const ogTl = buildPlaybackTimeline(openGraceIr, { bpm: 120 });
    const ogGrace = ogTl.events[0]!;
    const ogHost = ogTl.events[1]!;
    expect(ogGrace.isGrace).toBe(true);
    expect(ogGrace.startSec).toBeCloseTo(0, 6);
    expect(ogGrace.velocity).toBeCloseTo(0.46 * 0.76, 6);
    expect(ogHost.startSec).toBeGreaterThan(0);
    // gainContour offsetSec remains relative to ev.startSec (0 .. 0.5) under pre-roll shift!
    expect(ogHost.gainContour![0]).toEqual({ offsetSec: 0, multiplier: 1 });
    expect(ogHost.gainContour![1]!.offsetSec).toBeCloseTo(0.5, 6);
    expect(ogHost.gainContour![1]!.multiplier).toBeCloseTo(0.65 / 0.46, 6);

    // 7. Step discontinuity on tied chain spanning \fp reset (no smear across second half) + repeat-entry grace sampling
    const fpTiedIr = analyze(parse("\\clef treble \\time 4/4 c'4\\p\\< ~ c'4 ~ c'4\\!\\fp ~ c'4 |."));
    const fpTiedTl = buildPlaybackTimeline(fpTiedIr, { bpm: 120 });
    expect(fpTiedTl.events).toHaveLength(1);
    const tiedEv = fpTiedTl.events[0]!;
    expect(tiedEv.velocity).toBeCloseTo(0.46, 6);
    // [0, 1.0): ramps 0.46 -> 0.64 (multiplier 1 -> 0.64/0.46); at 1.0: \fp drops contour cleanly to 0.46 (mult 1)
    expect(tiedEv.gainContour).toBeDefined();
    const stepIdx = tiedEv.gainContour!.findIndex(
      (pt, i) => i > 0 && Math.abs(pt.offsetSec - tiedEv.gainContour![i - 1]!.offsetSec) <= 1e-9
    );
    expect(stepIdx).toBeGreaterThan(0);
    expect(tiedEv.gainContour![stepIdx]!.offsetSec).toBeCloseTo(1.0, 6);
    expect(tiedEv.gainContour![stepIdx]!.multiplier).toBeCloseTo(1.0, 6);

    const contourSetCalls: Array<[number, number]> = [];
    const contourRampCalls: Array<[number, number]> = [];
    class StepCtx {
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {};
      private gainCount = 0;
      createDynamicsCompressor() {
        return { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
      }
      createGain() {
        const id = this.gainCount++;
        const isContour = id === 2; // 0: masterGain, 1: env, 2: contourGain, 3: overtoneGain
        return {
          gain: {
            value: 0,
            setValueAtTime: (v: number, t: number) => {
              if (isContour) contourSetCalls.push([v, t]);
            },
            linearRampToValueAtTime: (v: number, t: number) => {
              if (isContour) contourRampCalls.push([v, t]);
            },
            exponentialRampToValueAtTime: vi.fn(),
            cancelScheduledValues: vi.fn(),
            setTargetAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }
      createBiquadFilter() {
        return {
          type: 'lowpass',
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      createOscillator() {
        return {
          type: 'triangle',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      resume() {
        return Promise.resolve();
      }
    }
    vi.stubGlobal('window', { AudioContext: StepCtx });
    const stepPlayer = new NotulaPlayer();
    stepPlayer.play(fpTiedIr, { bpm: 120 });
    expect(contourSetCalls).toHaveLength(2);
    expect(contourSetCalls[1]![0]).toBeCloseTo(1.0, 6);
    expect(contourSetCalls[1]![1]).toBeCloseTo(0.05 + 1.0, 6);
    stepPlayer.stop();

    // P2 #3: Repeat-entry grace note samples contour at actual playback time (1.725 s) before pass-2 entry (1.800 s)
    const repGraceIr = analyze(parse("\\clef treble \\time 1/4 c'4\\p |: \\grace { d'16 } e'4\\< | f'4\\f :|"));
    const rgTl = buildPlaybackTimeline(repGraceIr, { bpm: 100 });
    const graces = rgTl.events.filter((e) => e.isGrace);
    expect(graces).toHaveLength(2);
    expect(graces[1]!.startSec).toBeCloseTo(1.725, 6);
    expect(graces[1]!.velocity).toBeCloseTo(0.84 * 0.76, 6);

    // Follow-up P2 #2: Non-hairpin tied note with mid-tie dynamic keeps Cycle 4 baseline (no spurious gainContour)
    const plainTiedIr = analyze(parse("\\clef treble \\time 4/4 c'4\\p ~ c'4 ~ c'4\\f ~ c'4 |."));
    const ptTl = buildPlaybackTimeline(plainTiedIr, { bpm: 120 });
    expect(ptTl.events).toHaveLength(1);
    expect(ptTl.events[0]!.velocity).toBeCloseTo(0.46, 6);
    expect(ptTl.events[0]!.gainContour).toBeUndefined();

    // Final P2: Non-hairpin grace note preserves Cycle 4 AUD-03 host steady velocity
    const plainGraceIr = analyze(parse("\\clef treble \\time 4/4 c'4\\p \\grace { d'16 } e'4\\f f'2 |."));
    const pgTl = buildPlaybackTimeline(plainGraceIr, { bpm: 120 });
    const plainGraceEv = pgTl.events.find((e) => e.isGrace)!;
    expect(plainGraceEv.velocity).toBeCloseTo(0.84 * 0.76, 6);

    // P2 regression: Earlier non-hairpin grace stays immune even when a hairpin appears later on the same staff
    const laterHpGraceIr = analyze(parse("\\clef treble \\time 4/4 c'4\\p \\grace { d'16 } e'4\\f f'2 | g'2\\> a'2\\p |."));
    const lhgTl = buildPlaybackTimeline(laterHpGraceIr, { bpm: 120 });
    const laterHpGraceEv = lhgTl.events.find((e) => e.isGrace)!;
    expect(laterHpGraceEv.velocity).toBeCloseTo(0.84 * 0.76, 6);

    // P2 #3 (task-2397): Repeat-entry grace on a staff WITHOUT hairpins preserves Cycle 4 AUD-03 host steady velocity
    const noHpRepGraceIr = analyze(parse("\\clef treble \\time 4/4 |: \\grace { b'16 } c'4 d'4 e'4 f'4\\f :|"));
    const nhrTl = buildPlaybackTimeline(noHpRepGraceIr, { bpm: 120 });
    const nhrGraces = nhrTl.events.filter((e) => e.isGrace);
    expect(nhrGraces).toHaveLength(2);
    expect(nhrGraces[1]!.velocity).toBeCloseTo(0.72 * 0.76, 6);
  });

  it('AUD-07: expands two-pass volta 1/2 endings, respects :|: after ending 2, and guards nested repeats', () => {
    // 1. Classic [0, 1, 0, 2] volta sequence + expandRepeats: false linear [0, 1, 2]
    const vSimple = analyze(
      parse("\\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 ||")
    );
    expect(vSimple.hasInvalidRepeats).toBeUndefined();
    expect(vSimple.voltas).toHaveLength(1);
    const tlVolta = buildPlaybackTimeline(vSimple, { bpm: 120, expandRepeats: true });
    expect(tlVolta.events.map((e) => e.midi)).toEqual([60, 62, 60, 64]);
    expect(tlVolta.events.map((e) => e.startSec)).toEqual([0, 2, 4, 6]);
    expect(tlVolta.totalDurationSec).toBeCloseTo(8.0, 6);

    const tlLinear = buildPlaybackTimeline(vSimple, { bpm: 120, expandRepeats: false });
    expect(tlLinear.events.map((e) => e.midi)).toEqual([60, 62, 64]);
    expect(tlLinear.totalDurationSec).toBeCloseTo(6.0, 6);

    // 2. Multi-bar endings + :|: on ending2End opening a new repeat
    const vMulti = analyze(
      parse(
        "\\clef treble \\time 4/4 c'1 |: d'1 | e'1 | \\volta 1 f'1 | g'1 :| \\volta 2 a'1 | b'1 :|: c''1 :|"
      )
    );
    const tlMulti = buildPlaybackTimeline(vMulti, { bpm: 120, expandRepeats: true });
    // [0, 1, 2, 3, 4, 1, 2, 5, 6, 7, 7] -> C4, D4, E4, F4, G4, D4, E4, A4, B4, C5, C5
    expect(tlMulti.events.map((e) => e.midi)).toEqual([
      60, 62, 64, 65, 67, 62, 64, 69, 71, 72, 72,
    ]);

    // 3. Grand Staff volta synchronization across staves
    const vGrand = analyze(
      parse(`
        \\grandStaff {
          \\staff { \\clef treble \\time 4/4 |: c'1 | \\volta 1 d'1 :| \\volta 2 e'1 || }
          \\staff { \\clef bass \\time 4/4 |: c1 | g,1 :| c1 || }
        }
      `)
    );
    const tlGrand = buildPlaybackTimeline(vGrand, { bpm: 120, expandRepeats: true });
    const rh = tlGrand.events.filter((e) => e.staffId === 's1');
    const lh = tlGrand.events.filter((e) => e.staffId === 's2');
    expect(rh.map((e) => e.midi)).toEqual([60, 62, 60, 64]);
    expect(lh.map((e) => e.midi)).toEqual([48, 43, 48, 48]);
    expect(lh.map((e) => e.startSec)).toEqual([0, 2, 4, 6]);

    // 4. P1 #1: Nested / overlapping repeats set hasInvalidRepeats -> linear fallback [0 .. N-1]
    const nested = analyze(parse("\\clef treble \\time 4/4 |: c'1 |: d'1 :| e'1 :|"));
    expect(nested.hasInvalidRepeats).toBe(true);
    expect(nested.diagnostics.some((d) => d.code === 'IR_NESTED_REPEAT')).toBe(true);
    const tlNested = buildPlaybackTimeline(nested, { bpm: 120, expandRepeats: true });
    expect(tlNested.events.map((e) => e.midi)).toEqual([60, 62, 64]);

    const overlap = analyze(parse("\\clef treble \\time 4/4 |: c'1 :| d'1 :|"));
    expect(overlap.hasInvalidRepeats).toBe(true);
    const tlOverlap = buildPlaybackTimeline(overlap, { bpm: 120, expandRepeats: true });
    expect(tlOverlap.events.map((e) => e.midi)).toEqual([60, 62]);
  });

  it('AUD-07: isolates dynamics, hairpins, tempos, and ties in skipped ending 1 from ending 2', () => {
    // 1. Dynamics & hairpins in ending 1 do not leak into pass 2 or ending 2
    const dynIr = analyze(
      parse(
        "\\clef treble \\time 4/4 c'1\\pp |: d'1 | \\volta 1 e'1\\f\\< | f'1\\ff :| \\volta 2 g'1 |."
      )
    );
    const dynTl = buildPlaybackTimeline(dynIr, { bpm: 120 });
    // [c'(0.34), d'(0.34), e'(0.84->0.94), f'(0.94), d'(0.34), g'(0.34)]
    expect(dynTl.events.map((e) => e.midi)).toEqual([60, 62, 64, 65, 62, 67]);
    expect(dynTl.events[0]!.velocity).toBeCloseTo(0.34, 6);
    expect(dynTl.events[1]!.velocity).toBeCloseTo(0.34, 6);
    expect(dynTl.events[2]!.velocity).toBeCloseTo(0.84, 6);
    expect(dynTl.events[3]!.velocity).toBeCloseTo(0.94, 6);
    expect(dynTl.events[4]!.velocity).toBeCloseTo(0.34, 6);
    expect(dynTl.events[5]!.velocity).toBeCloseTo(0.34, 6);
    expect(dynTl.events[5]!.gainContour).toBeUndefined();

    // 2. Hairpin from common measure into ending 1 does not bleed into ending 2 on pass 2
    const hpCrossIr = analyze(
      parse("\\clef treble \\time 4/4 |: c'2\\p\\< d'2 | \\volta 1 e'1\\f :| \\volta 2 f'1 |.")
    );
    const hpTl = buildPlaybackTimeline(hpCrossIr, { bpm: 120 });
    // Pass 1: c'2 (0.46, contour), d'2 (contour), e'1 (0.84); Pass 2: c'2 (0.46, no contour), d'2 (0.46), f'1 (0.46)
    expect(hpTl.events).toHaveLength(6);
    expect(hpTl.events[0]!.gainContour).toBeDefined();
    expect(hpTl.events[2]!.velocity).toBeCloseTo(0.84, 6);
    expect(hpTl.events[3]!.velocity).toBeCloseTo(0.46, 6);
    expect(hpTl.events[3]!.gainContour).toBeUndefined();
    expect(hpTl.events[5]!.velocity).toBeCloseTo(0.46, 6);
    expect(hpTl.events[5]!.gainContour).toBeUndefined();

    // 3. Tempo change inside ending 1 does not leak into pass 2 or ending 2
    const tempoIr = analyze(
      parse("\\clef treble \\time 4/4 \\tempo 4 = 120 |: c'1 | \\volta 1 \\tempo 4 = 240 d'1 :| \\volta 2 e'1 ||")
    );
    const tempoTl = buildPlaybackTimeline(tempoIr);
    expect(tempoTl.bpm).toBe(120);
    // m0 (2.0s), m1 at 240 BPM (1.0s), m0 restored to 120 BPM (2.0s), m2 stays 120 BPM (2.0s)
    expect(tempoTl.events.map((e) => e.durationSec)).toEqual([2.0, 1.0, 2.0, 2.0]);
    expect(tempoTl.events.map((e) => e.startSec)).toEqual([0, 2.0, 3.0, 5.0]);
    expect(tempoTl.totalDurationSec).toBeCloseTo(7.0, 6);

    // 4. Tie from common measure into ending 1 merges on pass 1 only, leaving pass 2 & ending 2 clean
    const tieIr = analyze(
      parse("\\clef treble \\time 4/4 |: c'1~ | \\volta 1 c'1 :| \\volta 2 d'1 ||")
    );
    const tieTl = buildPlaybackTimeline(tieIr, { bpm: 120 });
    // Pass 1: c'1~c'1 (4.0s at t=0); Pass 2: c'1 (2.0s at t=4.0), d'1 (2.0s at t=6.0)
    expect(tieTl.events.map((e) => e.midi)).toEqual([60, 60, 62]);
    expect(tieTl.events[0]!.startSec).toBeCloseTo(0, 6);
    expect(tieTl.events[0]!.durationSec).toBeCloseTo(4.0, 6);
    expect(tieTl.events[1]!.startSec).toBeCloseTo(4.0, 6);
    expect(tieTl.events[1]!.durationSec).toBeCloseTo(2.0, 6);
    expect(tieTl.events[2]!.startSec).toBeCloseTo(6.0, 6);
    expect(tieTl.events[2]!.durationSec).toBeCloseTo(2.0, 6);

    // 5. Opening grace note at pass-2 re-entry uses restored steady velocity, not skipped ending 1 contour
    const voltaGraceIr = analyze(
      parse("\\clef treble \\time 4/4 |: \\grace { g'16 } c'1 | \\volta 1 d'4\\f\\< e'4\\ff f'2 :| \\volta 2 g'1 ||")
    );
    const vgTl = buildPlaybackTimeline(voltaGraceIr, { bpm: 120 });
    const vgGraces = vgTl.events.filter((e) => e.isGrace);
    expect(vgGraces).toHaveLength(2);
    expect(vgGraces[0]!.velocity).toBeCloseTo(0.72 * 0.76, 6);
    expect(vgGraces[1]!.velocity).toBeCloseTo(0.72 * 0.76, 6);
  });

  it('AUD-08: realizes key-aware trill/prall/mordent/turn, chord top-note-only, tied chains, hairpins, and fallbacks', () => {
    // 1. Key-aware diatonic neighbors: G major e'4\trill (E4 <-> F#4), F major a'4\prall (A4-Bb4-A4),
    //    C major c'4\mordent (C4-B3-C4), C major e'4\turn (F4-E4-D4-E4)
    const gTrill = buildPlaybackTimeline(analyze(parse("\\clef treble \\key g \\major \\time 4/4 e'4\\trill r2. |.")), {
      bpm: 120,
    });
    expect(gTrill.events).toHaveLength(8);
    expect(gTrill.events.map((e) => e.midi)).toEqual([64, 66, 64, 66, 64, 66, 64, 66]);
    expect(gTrill.events.every((e) => e.eventId === 'ev-1' && e.staffId === 's1' && e.voiceId === 'v1')).toBe(true);
    expect(gTrill.events[7]!.startSec + gTrill.events[7]!.durationSec).toBeCloseTo(0.5, 9);
    expect(gTrill.visualSpans).toHaveLength(1);
    expect(gTrill.visualSpans[0]).toMatchObject({ eventId: 'ev-1', startSec: 0, endSec: 0.5, isGrace: false });

    const fPrall = buildPlaybackTimeline(analyze(parse("\\clef treble \\key f \\major \\time 4/4 a'4\\prall r2. |.")), {
      bpm: 120,
    });
    expect(fPrall.events.map((e) => e.midi)).toEqual([69, 70, 69]);
    [0.065, 0.065, 0.37].forEach((d, i) => expect(fPrall.events[i]!.durationSec).toBeCloseTo(d, 6));

    const cMordent = buildPlaybackTimeline(analyze(parse("\\clef treble \\key c \\major \\time 4/4 c'4\\mordent r2. |.")), {
      bpm: 120,
    });
    expect(cMordent.events.map((e) => e.midi)).toEqual([60, 59, 60]);
    [0.065, 0.065, 0.37].forEach((d, i) => expect(cMordent.events[i]!.durationSec).toBeCloseTo(d, 6));

    const cTurn = buildPlaybackTimeline(analyze(parse("\\clef treble \\key c \\major \\time 4/4 e'4\\turn r2. |.")), {
      bpm: 120,
    });
    expect(cTurn.events.map((e) => e.midi)).toEqual([65, 64, 62, 64]);
    [0.1, 0.1, 0.1, 0.2].forEach((d, i) => expect(cTurn.events[i]!.durationSec).toBeCloseTo(d, 6));

    // 2. Chord top-note-only ornament: <c' e' g'>2\trill sustains C4 & E4 and trills G4 <-> A4
    const chordTrill = buildPlaybackTimeline(analyze(parse("\\clef treble \\key c \\major \\time 4/4 <c' e' g'>2\\trill r2 |.")), {
      bpm: 120,
    });
    const cNotes = chordTrill.events.filter((e) => e.midi === 60);
    const eNotes = chordTrill.events.filter((e) => e.midi === 64);
    const upperTrill = chordTrill.events.filter((e) => e.midi === 67 || e.midi === 69);
    expect(cNotes).toHaveLength(1);
    expect(cNotes[0]!.durationSec).toBeCloseTo(1.0, 6);
    expect(eNotes).toHaveLength(1);
    expect(eNotes[0]!.durationSec).toBeCloseTo(1.0, 6);
    expect(upperTrill).toHaveLength(16);
    expect(upperTrill[0]!.midi).toBe(67);
    expect(upperTrill[1]!.midi).toBe(69);

    // 3. Tied trill & prall across barline: realized once across full merged chain duration
    const tiedTrill = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key g \\major \\time 4/4 r2 e'2\\trill~ | e'2 r2 |.")),
      { bpm: 120 }
    );
    expect(tiedTrill.events).toHaveLength(32);
    expect(tiedTrill.events[0]!.startSec).toBeCloseTo(1.0, 6);
    expect(tiedTrill.events[31]!.startSec + tiedTrill.events[31]!.durationSec).toBeCloseTo(3.0, 6);
    expect(tiedTrill.events.every((e) => e.midi === 64 || e.midi === 66)).toBe(true);

    const tiedPrall = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key f \\major \\time 4/4 a'2\\prall~ | a'2 r2 |.")),
      { bpm: 120 }
    );
    expect(tiedPrall.events.map((e) => e.midi)).toEqual([69, 70, 69]);
    expect(tiedPrall.events[0]!.durationSec).toBeCloseTo(0.065, 6);
    expect(tiedPrall.events[1]!.durationSec).toBeCloseTo(0.065, 6);
    expect(tiedPrall.events[2]!.durationSec).toBeCloseTo(1.87, 6);

    // 4. Hairpin gainContour rising smoothly across trill sub-notes
    const hpTrill = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key g \\major \\time 4/4 d''2\\p\\<\\trill~ | d''4\\f e''4 r2 |.")),
      { bpm: 120 }
    );
    const dTrillNotes = hpTrill.events.filter((e) => e.eventId === 'ev-1');
    expect(dTrillNotes).toHaveLength(24); // 1.5s / 0.0625s = 24
    const crescNotes = dTrillNotes.slice(0, 16); // [0, 1.0s] under \p\<..\f
    for (let i = 1; i < crescNotes.length; i++) {
      expect(crescNotes[i]!.velocity).toBeGreaterThan(crescNotes[i - 1]!.velocity);
      expect(crescNotes[i]!.startSec).toBeGreaterThan(crescNotes[i - 1]!.startSec);
    }
    for (const ev of crescNotes) {
      expect(ev.gainContour).toBeDefined();
      expect(ev.gainContour![0]).toEqual({ offsetSec: 0, multiplier: 1 });
      expect(ev.gainContour![ev.gainContour!.length - 1]!.multiplier).toBeGreaterThan(1);
    }
    const tailNotes = dTrillNotes.slice(16); // [1.0s, 1.5s] steady \f
    expect(tailNotes.every((e) => Math.abs(e.velocity - 0.84) < 1e-6 && e.gainContour === undefined)).toBe(true);

    // 5. Short-note fallback thresholds (trill < 0.12, prall/mordent < 0.14, turn < 0.16)
    const shortTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key c \\major \\time 4/4 e'32\\trill a'16\\prall c'16\\mordent e'16\\turn r2 r4 r32 |.")),
      { bpm: 120 }
    );
    expect(shortTl.events.map((e) => e.midi)).toEqual([64, 69, 60, 64]);

    // 6. Monotonic timestamps & exact end alignment under odd greedy remainder
    const remTl = buildPlaybackTimeline(analyze(parse("\\clef treble \\key c \\major \\time 4/4 e'4\\trill r2. |.")), {
      bpm: 132,
    });
    expect(remTl.events.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < remTl.events.length; i++) {
      expect(remTl.events[i]!.startSec).toBeGreaterThanOrEqual(0);
      expect(remTl.events[i]!.durationSec).toBeGreaterThan(0);
      if (i > 0) {
        expect(remTl.events[i]!.startSec).toBeGreaterThan(remTl.events[i - 1]!.startSec);
        expect(remTl.events[i]!.startSec).toBeCloseTo(
          remTl.events[i - 1]!.startSec + remTl.events[i - 1]!.durationSec,
          9
        );
      }
    }
    const lastRem = remTl.events[remTl.events.length - 1]!;
    expect(lastRem.startSec + lastRem.durationSec).toBeCloseTo(60 / 132, 9);
  });

  it('bounds trill expansion on a long nested tuplet and preserves the note end', () => {
    const score = String.raw`\cadenzaOn \tuplet 2/64 { \tuplet 2/1024 { c'1\trill } }`;
    const timeline = buildPlaybackTimeline(analyze(parse(score)), { bpm: 120 });
    expect(timeline.events).toHaveLength(256);
    const last = timeline.events.at(-1)!;
    expect(last.startSec + last.durationSec).toBeCloseTo(32_768, 6);
  });

  it('plays the principal note when a trill step is below float64 precision', () => {
    const score = '\\cadenzaOn ' + '\\tuplet 2/1024 { '.repeat(5)
      + String.raw`\tuplet 2/32 { c'1\trill }` + ' }'.repeat(5);
    const timeline = buildPlaybackTimeline(analyze(parse(score)), { bpm: 120 });
    expect(timeline.events).toHaveLength(1);
    expect(timeline.events[0]).toMatchObject({ midi: 60, startSec: 0, durationSec: 2 ** 50 });
  });

  it('OTT-01: preserves sounding-pitch playback invariance across 8va, 8vb, trills, ties, and Grand Staff', () => {
    // 1. \ottava 1 c'''4 plays sounding C6 (MIDI 84), identical to un-ottava'd c'''4
    const plainHigh = buildPlaybackTimeline(analyze(parse("\\clef treble \\time 4/4 c'''4 r2. |.")), {
      bpm: 120,
    });
    const ottavaHigh = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 \\ottava 1 c'''4 \\ottava 0 r2. |.")),
      { bpm: 120 }
    );
    expect(ottavaHigh.events).toHaveLength(1);
    expect(ottavaHigh.events[0]!.midi).toBe(84);
    expect(ottavaHigh.events[0]!.midi).toBe(plainHigh.events[0]!.midi);
    expect(ottavaHigh.events[0]!.frequencyHz).toBeCloseTo(plainHigh.events[0]!.frequencyHz, 6);
    expect(ottavaHigh.events[0]!.startSec).toBeCloseTo(plainHigh.events[0]!.startSec, 9);
    expect(ottavaHigh.events[0]!.durationSec).toBeCloseTo(plainHigh.events[0]!.durationSec, 9);

    // 2. \ottava -1 c,4 plays sounding C2 (MIDI 36)
    const plainLow = buildPlaybackTimeline(analyze(parse('\\clef bass \\time 4/4 c,4 r2. |.')), {
      bpm: 120,
    });
    const ottavaLow = buildPlaybackTimeline(
      analyze(parse('\\clef bass \\time 4/4 \\ottava -1 c,4 \\ottava 0 r2. |.')),
      { bpm: 120 }
    );
    expect(ottavaLow.events).toHaveLength(1);
    expect(ottavaLow.events[0]!.midi).toBe(36);
    expect(ottavaLow.events[0]!.midi).toBe(plainLow.events[0]!.midi);
    expect(ottavaLow.events[0]!.frequencyHz).toBeCloseTo(plainLow.events[0]!.frequencyHz, 6);

    // 3. \ottava 1 c'''4\trill in C major alternates sounding C6 <-> D6 (MIDI 84 <-> 86)
    const ottavaTrill = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key c \\major \\time 4/4 \\ottava 1 c'''4\\trill \\ottava 0 r2. |.")),
      { bpm: 120 }
    );
    expect(ottavaTrill.events).toHaveLength(8);
    expect(ottavaTrill.events.map((e) => e.midi)).toEqual([84, 86, 84, 86, 84, 86, 84, 86]);

    // 4. Cross-boundary tie \ottava 1 c'''2~ \ottava 0 c'''2 merges cleanly into single tied C6 (2 half notes = 4 quarter beats = 2.0s at 120 BPM)
    const crossBoundaryTie = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 \\ottava 1 c'''2~ \\ottava 0 c'''2 |.")),
      { bpm: 120 }
    );
    expect(crossBoundaryTie.events).toHaveLength(1);
    expect(crossBoundaryTie.events[0]!.midi).toBe(84);
    expect(crossBoundaryTie.events[0]!.startSec).toBeCloseTo(0, 9);
    expect(crossBoundaryTie.events[0]!.durationSec).toBeCloseTo(2.0, 6);

    // 5. Grand Staff with RH \ottava 1 and LH \ottava -1 preserves independent sounding octaves on both staves
    const gsOttava = buildPlaybackTimeline(
      analyze(
        parse(`
          \\grandStaff {
            \\staff { \\clef treble \\time 4/4 \\ottava 1 \\grace { d'''16 } c'''2 \\ottava 0 g''2 |. }
            \\staff { \\clef bass \\time 4/4 \\ottava -1 c,2 \\ottava 0 g,2 |. }
          }
        `)
      ),
      { bpm: 120 }
    );
    const rh = gsOttava.events.filter((e) => e.staffId === 's1');
    const lh = gsOttava.events.filter((e) => e.staffId === 's2');
    expect(rh.map((e) => e.midi)).toEqual([86, 84, 79]); // grace D6, C6, G5
    expect(rh[0]!.isGrace).toBe(true);
    expect(lh.map((e) => e.midi)).toEqual([36, 43]); // C2, G2
    expect(rh[1]!.startSec).toBeCloseTo(lh[0]!.startSec, 9);
    expect(rh[2]!.startSec).toBeCloseTo(lh[1]!.startSec, 9);
  });

  it('AUD-09: extends damper-pedaled audio events, handles re-pedal/re-strike/Grand Staff/Volta isolation, and keeps visualSpans unchanged', () => {
    // 1. Basic \sustainOn ... \sustainOff hold across rests/beats + unclosed pedal to timeline end
    const basicTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\sustainOn d'4 r4 e'4\\sustainOff |.")),
      { bpm: 120 }
    );
    expect(basicTl.events).toHaveLength(3);
    expect(basicTl.events[0]!.durationSec).toBeCloseTo(1.5, 6);
    expect(basicTl.events[1]!.durationSec).toBeCloseTo(1.0, 6);
    expect(basicTl.events[2]!.durationSec).toBeCloseTo(0.5, 6);
    expect(basicTl.visualSpans.map((s) => s.endSec - s.startSec)).toEqual([0.5, 0.5, 0.5]);

    const openEndTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\sustainOn r2. |.")),
      { bpm: 120 }
    );
    expect(openEndTl.events[0]!.durationSec).toBeCloseTo(2.0, 6);
    expect(openEndTl.totalDurationSec).toBeCloseTo(2.0, 6);

    // 2. Implicit \sustainOn -> \sustainOn re-pedal release & re-hold
    const repedalTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\sustainOn d'4 e'4\\sustainOn f'4\\sustainOff |.")),
      { bpm: 120 }
    );
    expect(repedalTl.events.map((e) => e.durationSec)).toEqual([1.0, 0.5, 0.5, 0.5]);

    // 3. Syncopated \sustainOff\sustainOn clean release & re-hold
    const syncopatedTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\sustainOn d'4 e'4\\sustainOff\\sustainOn f'4\\sustainOff |.")),
      { bpm: 120 }
    );
    expect(syncopatedTl.events.map((e) => e.durationSec)).toEqual([1.0, 0.5, 0.5, 0.5]);

    // 4. Same-pitch re-strike cap (no overlap across repeated MIDI pitch under sustained pedal)
    const restrikeTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\sustainOn d'4 c'4 e'4\\sustainOff |.")),
      { bpm: 120 }
    );
    // c'4 at 0s capped at 1.0s by re-struck c'4 at 1.0s; d'4 at 0.5s holds to 1.5s; 2nd c'4 holds 1.0->1.5s
    expect(restrikeTl.events[0]!.durationSec).toBeCloseTo(1.0, 6);
    expect(restrikeTl.events[1]!.durationSec).toBeCloseTo(1.0, 6);
    expect(restrikeTl.events[2]!.durationSec).toBeCloseTo(0.5, 6);
    expect(restrikeTl.events[3]!.durationSec).toBeCloseTo(0.5, 6);

    // 5. Grand Staff LH \sustainOn ... \sustainOff sustains RH staccato arpeggio while keeping visualSpans unextended
    const gsTl = buildPlaybackTimeline(
      analyze(
        parse(`
          \\grandStaff {
            \\staff { \\clef treble \\time 4/4 e'4-. g'4-. c''4-. e''4-. |. }
            \\staff { \\clef bass \\time 4/4 c4\\sustainOn g4 c'4 g4\\sustainOff |. }
          }
        `)
      ),
      { bpm: 120 }
    );
    const rhEvents = gsTl.events.filter((e) => e.staffId === 's1');
    const rhVisuals = gsTl.visualSpans.filter((s) => s.staffId === 's1');
    expect(rhEvents.map((e) => e.startSec + e.durationSec)).toEqual([1.5, 1.5, 1.5, 1.75]);
    expect(rhVisuals.map((s) => s.endSec - s.startSec)).toEqual([0.25, 0.25, 0.25, 0.25]);

    // Stacked (non-Grand-Staff) keeps pedal isolated per staff
    const stackedTl = buildPlaybackTimeline(
      analyze(
        parse(`
          \\staff { \\clef treble \\time 4/4 e'4-. g'4-. r2 |. }
          \\staff { \\clef bass \\time 4/4 c4\\sustainOn g4 c'4\\sustainOff r4 |. }
        `)
      ),
      { bpm: 120 }
    );
    const stackedRh = stackedTl.events.filter((e) => e.staffId === 's1');
    expect(stackedRh.map((e) => e.durationSec)).toEqual([0.25, 0.25]);

    // 6. Volta / repeat restoreOnEntry closes unclosed Ending 1 pedal at repeat boundary
    const voltaPedalTl = buildPlaybackTimeline(
      analyze(
        parse(
          "\\clef treble \\time 4/4 |: c'4 r2. | \\volta 1 d'4\\sustainOn r2. :| \\volta 2 e'4 r2. ||"
        )
      ),
      { bpm: 120, expandRepeats: true }
    );
    // Pass 1: c'4 [0, 0.5], d'4 [2.0, 4.0] (closed at restoreOnEntry=4.0); Pass 2: c'4 [4.0, 4.5], e'4 [6.0, 6.5]
    expect(voltaPedalTl.events.map((e) => e.midi)).toEqual([60, 62, 60, 64]);
    expect(voltaPedalTl.events.map((e) => e.durationSec)).toEqual([0.5, 2.0, 0.5, 0.5]);
  });

  it('AUD-10: rolls arpeggiated chords up/down with bounded stagger, short-chord fallback, ornament/pedal composition, and visualSpans invariance', () => {
    // 1. Ascending roll for \arpeggio and \arpeggioUp (bounded step <= 0.045s, aligned release at hostEnd)
    for (const cmd of ['\\arpeggio', '\\arpeggioUp']) {
      const upTl = buildPlaybackTimeline(
        analyze(parse(`\\clef treble \\time 4/4 <c' e' g' c''>2${cmd} r2 |.`)),
        { bpm: 120 }
      );
      expect(upTl.events).toHaveLength(4);
      expect(upTl.events.map((e) => e.midi)).toEqual([60, 64, 67, 72]);
      [0, 0.045, 0.09, 0.135].forEach((t, i) => expect(upTl.events[i]!.startSec).toBeCloseTo(t, 9));
      for (const ev of upTl.events) {
        expect(ev.startSec + ev.durationSec).toBeCloseTo(1.0, 9);
      }
    }

    // Proportional step (< 0.045s) on an 8th-note chord (0.25s >= 0.08s -> step = 0.25 * 0.45 / 3 = 0.0375s)
    const propTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c' e' g' c''>8\\arpeggio r8 r4 r2 |.")),
      { bpm: 120 }
    );
    [0, 0.0375, 0.075, 0.1125].forEach((t, i) => expect(propTl.events[i]!.startSec).toBeCloseTo(t, 9));
    for (const ev of propTl.events) {
      expect(ev.startSec + ev.durationSec).toBeCloseTo(0.25, 9);
    }

    // 2. Descending roll for \arpeggioDown (highest MIDI first, lowest last; enharmonic tie-break by diatonicPitch desc)
    const downTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c' e' g' c''>2\\arpeggioDown r2 |.")),
      { bpm: 120 }
    );
    expect(downTl.events.map((e) => e.midi)).toEqual([72, 67, 64, 60]);
    [0, 0.045, 0.09, 0.135].forEach((t, i) => expect(downTl.events[i]!.startSec).toBeCloseTo(t, 9));
    for (const ev of downTl.events) {
      expect(ev.startSec + ev.durationSec).toBeCloseTo(1.0, 9);
    }

    const tieBreakTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <cis' des' e'>2\\arpeggioDown r2 |.")),
      { bpm: 120 }
    );
    expect(tieBreakTl.events.map((e) => e.midi)).toEqual([64, 61, 61]);
    [0, 0.045, 0.09].forEach((t, i) => expect(tieBreakTl.events[i]!.startSec).toBeCloseTo(t, 9));

    // 3. Short-chord fallback (< 0.08s -> simultaneous onset stepSec = 0)
    const shortTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c' e' g'>32\\arpeggio r32 r16 r8 r4 r2 |.")),
      { bpm: 120 }
    );
    expect(shortTl.events).toHaveLength(3);
    for (const ev of shortTl.events) {
      expect(ev.startSec).toBe(0);
      expect(ev.durationSec).toBeCloseTo(0.0625, 9);
    }

    // 4. Rolled chord + \sustainOn ... \sustainOff (AUD-09 holds all staggered pitches until pedal release) + visualSpans invariance
    const pedalRollTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <ees' g' bes' ees''>2\\arpeggio\\sustainOn r4 r4\\sustainOff |.")),
      { bpm: 120 }
    );
    expect(pedalRollTl.events.map((e) => e.midi)).toEqual([63, 67, 70, 75]);
    [0, 0.045, 0.09, 0.135].forEach((t, i) =>
      expect(pedalRollTl.events[i]!.startSec).toBeCloseTo(t, 9)
    );
    for (const ev of pedalRollTl.events) {
      expect(ev.startSec + ev.durationSec).toBeCloseTo(1.5, 9);
    }
    expect(pedalRollTl.visualSpans).toHaveLength(1);
    expect(pedalRollTl.visualSpans[0]).toMatchObject({
      eventId: 'ev-1',
      startSec: 0,
      endSec: 1.0,
      isGrace: false,
    });

    // 5. Rolled chord + top-note ornament (\trill starts at top note's staggered pitchStartSec over pitchDurSec)
    const ornRollTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key c \\major \\time 4/4 <c' e' g'>2\\arpeggio\\trill r2 |.")),
      { bpm: 120 }
    );
    expect(ornRollTl.events[0]!.midi).toBe(60);
    expect(ornRollTl.events[0]!.startSec).toBeCloseTo(0, 9);
    expect(ornRollTl.events[1]!.midi).toBe(64);
    expect(ornRollTl.events[1]!.startSec).toBeCloseTo(0.045, 9);
    const trillSlices = ornRollTl.events.slice(2);
    expect(trillSlices.length).toBeGreaterThanOrEqual(4);
    expect(trillSlices[0]!.midi).toBe(67);
    expect(trillSlices[0]!.startSec).toBeCloseTo(0.09, 9);
    const lastSlice = trillSlices[trillSlices.length - 1]!;
    expect(lastSlice.startSec + lastSlice.durationSec).toBeCloseTo(1.0, 9);
    expect(ornRollTl.visualSpans).toEqual([
      { eventId: 'ev-1', startSec: 0, endSec: 1.0, staffId: 's1', voiceId: 'v1', isGrace: false },
    ]);
  });

  it('AUD-11: trims release tail for \\breathe and \\caesura on terminal tied notes without double-chopping staccato or altering visualSpans/sync', () => {
    // 1. \breathe trims terminal beat by bounded [0.06..0.16] s (22% of terminalMappedDur)
    const breatheQuarter = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\breathe d'4 r2 |.")),
      { bpm: 120 }
    );
    expect(breatheQuarter.events).toHaveLength(2);
    // 120 BPM quarter = 0.5s -> cut = clamp(0.5 * 0.22, 0.06, 0.16) = 0.11s -> 0.39s
    expect(breatheQuarter.events[0]!.startSec).toBeCloseTo(0, 9);
    expect(breatheQuarter.events[0]!.durationSec).toBeCloseTo(0.39, 9);
    expect(breatheQuarter.events[1]!.startSec).toBeCloseTo(0.5, 9);
    expect(breatheQuarter.events[1]!.durationSec).toBeCloseTo(0.5, 9);

    // Lower & upper bounds for \breathe (16th at 120 BPM = 0.125s -> cut 0.06s; whole at 60 BPM = 4.0s -> cut 0.16s)
    const breatheMinCut = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'16\\breathe d'16 r8 r4 r2 |.")),
      { bpm: 120 }
    );
    expect(breatheMinCut.events[0]!.durationSec).toBeCloseTo(0.125 - 0.06, 9);

    const breatheMaxCut = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'1\\breathe |.")),
      { bpm: 60 }
    );
    expect(breatheMaxCut.events[0]!.durationSec).toBeCloseTo(4.0 - 0.16, 9);

    // 2. \caesura trims wider [0.14..0.32] s (40% of terminalMappedDur)
    const caesuraQuarter = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\caesura d'4 r2 |.")),
      { bpm: 120 }
    );
    // 0.5s * 0.40 = 0.20s -> 0.30s; d'4 remains aligned at 0.5s
    expect(caesuraQuarter.events[0]!.durationSec).toBeCloseTo(0.3, 9);
    expect(caesuraQuarter.events[1]!.startSec).toBeCloseTo(0.5, 9);

    const caesuraBounds = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'8\\caesura d'8 r4 r2 | c'1\\caesura |.")),
      { bpm: 120 }
    );
    // 8th = 0.25s -> 0.25*0.40=0.10 -> clamped to 0.14s -> 0.11s; whole = 2.0s -> 2.0*0.40=0.80 -> clamped to 0.32s -> 1.68s
    expect(caesuraBounds.events[0]!.durationSec).toBeCloseTo(0.25 - 0.14, 9);
    expect(caesuraBounds.events[2]!.durationSec).toBeCloseTo(2.0 - 0.32, 9);

    // 3. Ties: only terminal event's \breathe trims the terminal tail; non-terminal \breathe before tie target does NOT truncate
    const tieTerminalBreath = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 2/4 c'2~ | c'4\\breathe d'4 |.")),
      { bpm: 120 }
    );
    expect(tieTerminalBreath.events).toHaveLength(2);
    // priorMappedDur = 1.0s, terminalMappedDur = 0.5s -> cut = 0.11s -> 1.39s
    expect(tieTerminalBreath.events[0]!.durationSec).toBeCloseTo(1.39, 9);
    expect(tieTerminalBreath.events[1]!.startSec).toBeCloseTo(1.5, 9);

    const tieNonTerminalBreath = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 2/4 c'2\\breathe~ | c'4 d'4 |.")),
      { bpm: 120 }
    );
    expect(tieNonTerminalBreath.events).toHaveLength(2);
    expect(tieNonTerminalBreath.events[0]!.durationSec).toBeCloseTo(1.5, 9);

    // 4. Combined with \staccato: no double-chopping when staccato already shortened more than breathCut
    const staccatoBreath = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4-.\\breathe d'4-.\\caesura r2 |.")),
      { bpm: 120 }
    );
    // Quarter = 0.5s -> staccato gate = 0.25s; breatheCap = 0.39s, caesuraCap = 0.30s -> min preserves 0.25s
    expect(staccatoBreath.events[0]!.durationSec).toBeCloseTo(0.25, 9);
    expect(staccatoBreath.events[1]!.durationSec).toBeCloseTo(0.25, 9);

    // 5. Arpeggio & ornament composition share breath phrasing lift cleanly
    const arpOrnaBreath = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\key c \\major \\time 4/4 <c' e' g'>2\\arpeggio\\trill\\breathe r2 |.")),
      { bpm: 120 }
    );
    // Half = 1.0s -> cut = min(0.16, max(0.06, 0.22)) = 0.16s -> durationSec = 0.84s
    expect(arpOrnaBreath.events[0]!.startSec).toBeCloseTo(0, 9);
    expect(arpOrnaBreath.events[0]!.durationSec).toBeCloseTo(0.84, 9);
    expect(arpOrnaBreath.events[1]!.startSec).toBeCloseTo(0.045, 9);
    expect(arpOrnaBreath.events[1]!.durationSec).toBeCloseTo(0.84 - 0.045, 9);
    const lastTrillSlice = arpOrnaBreath.events[arpOrnaBreath.events.length - 1]!;
    expect(lastTrillSlice.startSec + lastTrillSlice.durationSec).toBeCloseTo(0.84, 9);

    // 6. Grand Staff polyphony metric alignment & visualSpans invariance (including rest \breathe/\caesura)
    const gsBreath = buildPlaybackTimeline(
      analyze(
        parse(`
          \\grandStaff {
            \\staff { \\clef treble \\time 4/4 c'4\\breathe d'4 e'4\\caesura r4\\breathe | f'2 r2 |. }
            \\staff { \\clef bass \\time 4/4 c4 g,4 c4 g,4 | f,2 r2 |. }
          }
        `)
      ),
      { bpm: 120 }
    );
    const rh = gsBreath.events.filter((e) => e.staffId === 's1');
    const lh = gsBreath.events.filter((e) => e.staffId === 's2');
    expect(rh.map((e) => e.startSec)).toEqual([0, 0.5, 1.0, 2.0]);
    expect(lh.map((e) => e.startSec)).toEqual([0, 0.5, 1.0, 1.5, 2.0]);
    expect(rh[0]!.durationSec).toBeCloseTo(0.39, 9);
    expect(rh[2]!.durationSec).toBeCloseTo(0.3, 9);
    expect(lh.slice(0, 4).every((e) => Math.abs(e.durationSec - 0.5) < 1e-9)).toBe(true);
    // visualSpans remain full notated duration [0..0.5, 0.5..1.0, 1.0..1.5, 2.0..3.0]
    const rhVis = gsBreath.visualSpans.filter((s) => s.staffId === 's1');
    expect(rhVis.map((s) => s.endSec - s.startSec)).toEqual([0.5, 0.5, 0.5, 1.0]);
    expect(gsBreath.totalDurationSec).toBeCloseTo(4.0, 9);
  });

  it('AUD-12: subdivides stem tremolos into rapid measured slices with rebound velocity, hairpin tracking, 64-slice cap, and visualSpans invariance', () => {
    // 1. c'2\tremolo 16 at 120 BPM -> 8 rapid 16th slices over [0..1.0s], stepSec = 0.125s, durationSec = 0.11s
    const half16 = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'2\\tremolo 16 r2 |.")),
      { bpm: 120 }
    );
    expect(half16.events).toHaveLength(8);
    half16.events.forEach((ev, k) => {
      expect(ev.eventId).toBe('ev-1');
      expect(ev.midi).toBe(60);
      expect(ev.isGrace).toBe(false);
      expect(ev.startSec).toBeCloseTo(k * 0.125, 9);
      expect(ev.durationSec).toBeCloseTo(0.11, 9);
      if (k === 0) {
        expect(ev.velocity).toBeCloseTo(0.72, 9);
      } else {
        expect(ev.velocity).toBeCloseTo(0.72 * 0.88, 9);
      }
    });
    expect(half16.visualSpans).toEqual([
      { eventId: 'ev-1', startSec: 0, endSec: 1.0, staffId: 's1', voiceId: 'v1', isGrace: false },
    ]);

    // 2. c'4\tremolo 32 at 120 BPM -> 8 rapid 32nd slices over 0.5s
    const quarter32 = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'4\\tremolo 32 r4 r2 |.")),
      { bpm: 120 }
    );
    expect(quarter32.events).toHaveLength(8);
    quarter32.events.forEach((ev, k) => {
      expect(ev.startSec).toBeCloseTo(k * 0.0625, 9);
      expect(ev.durationSec).toBeCloseTo(0.0625 * 0.88, 9);
    });

    // 3. Chord <c' e' g'>2\tremolo 8 at 120 BPM -> 4 slices per pitch (12 total events)
    const chord8 = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c' e' g'>2\\tremolo 8 r2 |.")),
      { bpm: 120 }
    );
    expect(chord8.events).toHaveLength(12);
    for (const midi of [60, 64, 67]) {
      const slices = chord8.events.filter((e) => e.midi === midi);
      expect(slices).toHaveLength(4);
      slices.forEach((ev, k) => {
        expect(ev.eventId).toBe('ev-1');
        expect(ev.startSec).toBeCloseTo(k * 0.25, 9);
        expect(ev.durationSec).toBeCloseTo(0.25 * 0.88, 9);
      });
    }

    // 4. Hairpin crescendo across c'2\p\<\tremolo 16 c'4\f\! -> increasing velocity across slices & gainContour tracking
    const crescTrem = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'2\\p\\<\\tremolo 16 c'4\\f\\! r4 |.")),
      { bpm: 120 }
    );
    const tremSlices = crescTrem.events.slice(0, 8);
    expect(tremSlices).toHaveLength(8);
    for (let k = 1; k < tremSlices.length; k++) {
      expect(tremSlices[k]!.velocity).toBeGreaterThan(tremSlices[k - 1]!.velocity);
      expect(tremSlices[k]!.gainContour).toBeDefined();
    }
    expect(tremSlices[0]!.velocity).toBeCloseTo(0.46, 6);
    expect(crescTrem.events[8]!.velocity).toBeCloseTo(0.84, 6);

    // 5. MAX_TREMOLO_SLICES = 64 cap safety on very long tied/slow notes & tied tremolo inheritance
    const cappedLong = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 \\tempo 4 = 20 c'1\\tremolo 32~ | c'1~ | c'1 |."))
    );
    expect(cappedLong.events).toHaveLength(64);
    expect(cappedLong.events[0]!.startSec).toBeCloseTo(0, 9);
    expect(cappedLong.events[63]!.startSec + cappedLong.events[63]!.durationSec).toBeLessThanOrEqual(36.0 + 1e-9);

    const tieEndTrem = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 c'2~ c'4\\tremolo 16 r4 |.")),
      { bpm: 120 }
    );
    expect(tieEndTrem.events).toHaveLength(12);
    expect(tieEndTrem.events[0]!.eventId).toBe('ev-1');
  });

  it('TIE-05: merges only per-pitch tied notes inside chords while keeping untied chord tones distinct and preserving visualSpans', () => {
    // 1. Single bottom-voice partial chord tie: <c'~ e' g'>2 <c' f' a'>2 |. at 120 BPM
    const singlePitchTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c'~ e' g'>2 <c' f' a'>2 |.")),
      { bpm: 120 }
    );
    expect(singlePitchTl.events).toHaveLength(5);
    const cNotes = singlePitchTl.events.filter((e) => e.midi === 60);
    expect(cNotes).toHaveLength(1);
    expect(cNotes[0]!.startSec).toBeCloseTo(0, 9);
    expect(cNotes[0]!.durationSec).toBeCloseTo(2.0, 9);

    const eNote = singlePitchTl.events.find((e) => e.midi === 64);
    const gNote = singlePitchTl.events.find((e) => e.midi === 67);
    const fNote = singlePitchTl.events.find((e) => e.midi === 65);
    const aNote = singlePitchTl.events.find((e) => e.midi === 69);
    expect(eNote?.startSec).toBeCloseTo(0, 9);
    expect(eNote?.durationSec).toBeCloseTo(1.0, 9);
    expect(gNote?.startSec).toBeCloseTo(0, 9);
    expect(gNote?.durationSec).toBeCloseTo(1.0, 9);
    expect(fNote?.startSec).toBeCloseTo(1.0, 9);
    expect(fNote?.durationSec).toBeCloseTo(1.0, 9);
    expect(aNote?.startSec).toBeCloseTo(1.0, 9);
    expect(aNote?.durationSec).toBeCloseTo(1.0, 9);

    expect(singlePitchTl.visualSpans).toEqual([
      { eventId: 'ev-1', startSec: 0, endSec: 1.0, staffId: 's1', voiceId: 'v1', isGrace: false },
      { eventId: 'ev-2', startSec: 1.0, endSec: 2.0, staffId: 's1', voiceId: 'v1', isGrace: false },
    ]);

    // 2. Two per-pitch chord ties: <c'~ e'~ g'>2 <c' e' a'>2 |. -> 4 audio events total
    const dualPitchTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble \\time 4/4 <c'~ e'~ g'>2 <c' e' a'>2 |.")),
      { bpm: 120 }
    );
    expect(dualPitchTl.events).toHaveLength(4);
    expect(dualPitchTl.events.filter((e) => e.midi === 60)).toHaveLength(1);
    expect(dualPitchTl.events.filter((e) => e.midi === 64)).toHaveLength(1);
    expect(dualPitchTl.events.find((e) => e.midi === 60)?.durationSec).toBeCloseTo(2.0, 9);
    expect(dualPitchTl.events.find((e) => e.midi === 64)?.durationSec).toBeCloseTo(2.0, 9);
    const gDual = dualPitchTl.events.find((e) => e.midi === 67);
    const aDual = dualPitchTl.events.find((e) => e.midi === 69);
    expect(gDual?.startSec).toBeCloseTo(0, 9);
    expect(gDual?.durationSec).toBeCloseTo(1.0, 9);
    expect(aDual?.startSec).toBeCloseTo(1.0, 9);
    expect(aDual?.durationSec).toBeCloseTo(1.0, 9);
    expect(dualPitchTl.visualSpans).toEqual([
      { eventId: 'ev-1', startSec: 0, endSec: 1.0, staffId: 's1', voiceId: 'v1', isGrace: false },
      { eventId: 'ev-2', startSec: 1.0, endSec: 2.0, staffId: 's1', voiceId: 'v1', isGrace: false },
    ]);

    // 3. Cross-barline partial chord tie: \clef treble <f' a' c''>2 <f'~ a' c''>2 | <f' bes' d''>1 |.
    const crossBarTl = buildPlaybackTimeline(
      analyze(parse("\\clef treble <f' a' c''>2 <f'~ a' c''>2 | <f' bes' d''>1 |.")),
      { bpm: 120 }
    );
    expect(crossBarTl.events).toHaveLength(8);
    const tiedF = crossBarTl.events.filter((e) => e.midi === 65 && Math.abs(e.startSec - 1.0) < 1e-6);
    expect(tiedF).toHaveLength(1);
    expect(tiedF[0]!.durationSec).toBeCloseTo(3.0, 9);
    const bes = crossBarTl.events.find((e) => e.midi === 70);
    const d2 = crossBarTl.events.find((e) => e.midi === 74);
    expect(bes?.startSec).toBeCloseTo(2.0, 9);
    expect(bes?.durationSec).toBeCloseTo(2.0, 9);
    expect(d2?.startSec).toBeCloseTo(2.0, 9);
    expect(d2?.durationSec).toBeCloseTo(2.0, 9);
    expect(crossBarTl.visualSpans).toEqual([
      { eventId: 'ev-1', startSec: 0, endSec: 1.0, staffId: 's1', voiceId: 'v1', isGrace: false },
      { eventId: 'ev-2', startSec: 1.0, endSec: 2.0, staffId: 's1', voiceId: 'v1', isGrace: false },
      { eventId: 'ev-3', startSec: 2.0, endSec: 4.0, staffId: 's1', voiceId: 'v1', isGrace: false },
    ]);
  });

  it('preserves MIDI, frequency, and partial chord ties (<c~ e g>2) across octave clef changes (CLEF-04)', () => {
    const baseIr = analyze(parse('\\clef treble \\time 4/4 c4 e4 g4 c\'4 |.'));
    const baseTl = buildPlaybackTimeline(baseIr, { bpm: 120 });

    for (const clef of ['treble_8', 'treble^8', 'bass', 'bass_8', 'bass^8', 'alto', 'tenor'] as const) {
      const tl = buildPlaybackTimeline(
        analyze(parse(`\\clef ${clef} \\time 4/4 c4 e4 g4 c'4 |.`)),
        { bpm: 120 },
      );
      expect(tl.events.map((e) => [e.midi, e.frequencyHz, e.startSec, e.durationSec])).toEqual(
        baseTl.events.map((e) => [e.midi, e.frequencyHz, e.startSec, e.durationSec]),
      );
    }

    // Partial chord tie <c~ e g>2 across barline & octave clef change (treble_8 -> bass_8)
    const crossClefIr = analyze(
      parse('\\clef treble_8 \\time 2/4 <c~ e g>2 | \\clef bass_8 <c f a>2 |.'),
    );
    expect(crossClefIr.diagnostics).toHaveLength(0);
    const tl = buildPlaybackTimeline(crossClefIr, { bpm: 120 });
    expect(tl.events).toHaveLength(5);
    const cSustained = tl.events.find((e) => e.midi === 48)!;
    expect(cSustained.startSec).toBeCloseTo(0, 9);
    expect(cSustained.durationSec).toBeCloseTo(2.0, 9);
    expect(cSustained.frequencyHz).toBeCloseTo(midiToFrequency(48), 6);
    const eNote = tl.events.find((e) => e.midi === 52)!;
    const gNote = tl.events.find((e) => e.midi === 55)!;
    const fNote = tl.events.find((e) => e.midi === 53)!;
    const aNote = tl.events.find((e) => e.midi === 57)!;
    expect(eNote.durationSec).toBeCloseTo(1.0, 9);
    expect(gNote.durationSec).toBeCloseTo(1.0, 9);
    expect(fNote.startSec).toBeCloseTo(1.0, 9);
    expect(aNote.startSec).toBeCloseTo(1.0, 9);
  });

  it('CHORD-SYM-01: keeps buildPlaybackTimeline strictly neutral with and without \\ch / ^\\ch', () => {
    const plain =
      '\\clef treble \\time 4/4 \\tempo 4 = 108 c\'4 d\'4 <e\' g\' b\'>2 | ' +
      '<< { c\'\'2 b\'2 } \\\\ { e\'4 f\'4 g\'2 } >> |.';
    const withChords =
      '\\clef treble \\time 4/4 \\tempo 4 = 108 c\'4\\ch "Cmaj7" d\'4^\\ch "Dm7/F" <e\' g\' b\'>2\\ch "Em7" | ' +
      '<< { c\'\'2\\ch "Am7" b\'2\\ch "G7#11" } \\\\ { e\'4 f\'4\\ch "Dm7" g\'2 } >> |.';
    expect(buildPlaybackTimeline(analyze(parse(withChords)))).toEqual(
      buildPlaybackTimeline(analyze(parse(plain)))
    );
  });

  it('BRK-01: keeps buildPlaybackTimeline strictly neutral with and without \\bracket / \\bracketEnd', () => {
    const plain =
      '\\grandStaff {' +
      '  \\staff { \\clef treble \\time 4/4 c\'4 d\'4 <e\' g\'>2 | << { c\'\'2 b\'2 } \\\\ { e\'4 f\'4 g\'2 } >> |. }' +
      '  \\staff { \\clef bass \\time 4/4 c2 g,2 | c1 |. }' +
      '}';
    const withBrackets =
      '\\grandStaff {' +
      '  \\staff { \\clef treble \\time 4/4 c\'4\\bracket "Motif" d\'4 <e\' g\'>2\\bracketEnd | << { c\'\'2^\\bracket "V1" b\'2\\bracketEnd } \\\\ { e\'4_\\bracket "V2" f\'4\\bracketEnd g\'2 } >> |. }' +
      '  \\staff { \\clef bass \\time 4/4 c2_\\bracket "HC" g,2 | c1\\bracketEnd |. }' +
      '}';
    expect(buildPlaybackTimeline(analyze(parse(withBrackets)))).toEqual(
      buildPlaybackTimeline(analyze(parse(plain)))
    );
  });

  it('PAR-01: keeps buildPlaybackTimeline strictly neutral with and without \\parenthesize', () => {
    const plain =
      '\\clef treble \\key c \\major \\time 4/4 ' +
      'c\'\'4( des\'\'?4. <e\'\' f\'\'@primary>8\\arpeggioUp) g\'\'4~ | \\break ' +
      'g\'\'4 a\'\'8 gis\'\'!8 <cis\'\' c\'\'\'>4. r8 | ' +
      '\\acciaccatura { f\'\'8 } e\'\'4 << { b\'4 } \\\\ { b\'8 g\'8 } >> r2 |.';
    const withParens =
      '\\clef treble \\key c \\major \\time 4/4 ' +
      '\\parenthesize c\'\'4( \\parenthesize des\'\'?4. <e\'\' \\parenthesize f\'\'@primary>8\\arpeggioUp) g\'\'4~ | \\break ' +
      '\\parenthesize g\'\'4 a\'\'8 gis\'\'!8 <cis\'\' \\parenthesize c\'\'\'>4. r8 | ' +
      '\\acciaccatura { \\parenthesize f\'\'8 } \\parenthesize e\'\'4 << { \\parenthesize b\'4 } \\\\ { \\parenthesize b\'8 g\'8 } >> r2 |.';
    expect(buildPlaybackTimeline(analyze(parse(withParens)), { bpm: 120, expandRepeats: true })).toEqual(
      buildPlaybackTimeline(analyze(parse(plain)), { bpm: 120, expandRepeats: true })
    );
  });

  it('releases volta pass-2 pedal cleanly at ending 2 \\sustainOff and preserves visualSpans', () => {
    const withPedal =
      "\\time 4/4 |: c'4\\sustainOn r2. | \\volta 1 d'4\\sustainOff r2. :| \\volta 2 e'4 f'4\\sustainOff r2 |.";
    const pedalFree =
      "\\time 4/4 |: c'4 r2. | \\volta 1 d'4 r2. :| \\volta 2 e'4 f'4 r2 |.";

    const ir = analyze(parse(withPedal));
    expect(ir.diagnostics).toHaveLength(0);
    const tl = buildPlaybackTimeline(ir, { bpm: 120, expandRepeats: true });
    const tlFree = buildPlaybackTimeline(analyze(parse(pedalFree)), { bpm: 120, expandRepeats: true });

    expect(tl.visualSpans).toEqual(tlFree.visualSpans);

    const cNotes = tl.events.filter((e) => e.midi === 60);
    expect(cNotes).toHaveLength(2);
    expect(cNotes[0]!.startSec).toBeCloseTo(0.0, 6);
    expect(cNotes[0]!.durationSec).toBeCloseTo(2.0, 6);
    expect(cNotes[1]!.startSec).toBeCloseTo(4.0, 6);
    expect(cNotes[1]!.durationSec).toBeCloseTo(2.5, 6);

    const eNotes = tl.events.filter((e) => e.midi === 64);
    expect(eNotes).toHaveLength(1);
    expect(eNotes[0]!.startSec).toBeCloseTo(6.0, 6);
    expect(eNotes[0]!.durationSec).toBeCloseTo(0.5, 6);
    expect(eNotes[0]!.startSec + eNotes[0]!.durationSec).toBeCloseTo(6.5, 6);
  });
});
