import { describe, expect, it } from 'vitest';
import {
  analyze,
  buildPlaybackTimeline,
  midiToFrequency,
  parse,
} from '../src/index.js';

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
});
