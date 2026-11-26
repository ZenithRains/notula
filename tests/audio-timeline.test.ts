import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyze,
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
});
