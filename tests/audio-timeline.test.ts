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
});
