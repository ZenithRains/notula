import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotulaPlayer, type AudioVoiceBackend } from '../src/audio/index.js';
import { analyze } from '../src/ir/analyze.js';
import { parse } from '../src/dsl/parser.js';
import { buildPlaybackTimeline } from '../src/audio/timeline.js';

const param = () => ({
  value: 0,
  setValueAtTime: vi.fn<(value: number, time: number) => void>(),
  linearRampToValueAtTime: vi.fn<(value: number, time: number) => void>(),
  exponentialRampToValueAtTime: vi.fn<(value: number, time: number) => void>(),
  cancelScheduledValues: vi.fn(),
  setTargetAtTime: vi.fn(),
});

const gainNode = () => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() });
const oscillator = () => ({
  type: '',
  frequency: param(),
  setPeriodicWave: vi.fn(),
  connect: vi.fn(),
  start: vi.fn<(time: number) => void>(),
  stop: vi.fn<(time: number) => void>(),
});
const filterNode = () => ({ type: '', frequency: param(), connect: vi.fn() });
const pannerNode = () => ({ pan: param(), connect: vi.fn() });
const waveShaper = () => ({ curve: null as Float32Array | null, connect: vi.fn() });
const compressorNode = () => ({ threshold: param(), ratio: param(), connect: vi.fn() });

class LegacyContext {
  static instances: LegacyContext[] = [];
  state = 'running';
  currentTime = 1;
  sampleRate = 48000;
  destination = {};
  createDynamicsCompressor = vi.fn(compressorNode);
  createGain = vi.fn(gainNode);
  createOscillator = vi.fn(oscillator);
  createBiquadFilter = vi.fn(filterNode);
  close = vi.fn(async () => { this.state = 'closed'; });

  constructor() {
    LegacyContext.instances.push(this);
  }
}

class PianoContext extends LegacyContext {
  createPeriodicWave = vi.fn((real: Float32Array, imag: Float32Array) => ({ real, imag }));
  createStereoPanner = vi.fn(pannerNode);
  createWaveShaper = vi.fn(waveShaper);
}

const players: NotulaPlayer[] = [];

function setup<C extends LegacyContext>(Context: new () => C) {
  vi.useFakeTimers();
  vi.stubGlobal('window', { AudioContext: Context });
  vi.stubGlobal('requestAnimationFrame', undefined);
  const player = new NotulaPlayer();
  players.push(player);
  return { player, context: () => LegacyContext.instances.at(-1)! as C };
}

afterEach(() => {
  for (const player of players.splice(0)) player.dispose();
  LegacyContext.instances.length = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('NotulaPlayer context lifecycle', () => {
  it('ends playback once and clears polling when a caller-owned context closes', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', undefined);
    const ctx = new LegacyContext();
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);
    const onActiveEvents = vi.fn();
    const onEnd = vi.fn();
    const stopAll = vi.fn();
    player.play("c'1", { backend: { noteOn: vi.fn(), stopAll }, onActiveEvents, onEnd });
    ctx.currentTime += 0.25;
    vi.advanceTimersByTime(40);
    expect(player.isPlaying()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    await ctx.close();
    vi.advanceTimersByTime(200);
    expect(player.isPlaying()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(stopAll).toHaveBeenCalledOnce();
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([]);
    expect(onActiveEvents.mock.lastCall?.[1]).toBeCloseTo(0.2);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('resumes an interrupted context before scheduling playback', async () => {
    class InterruptedContext extends LegacyContext {
      override state = 'interrupted';
      resume = vi.fn(async () => { this.state = 'running'; });
    }

    const { player, context } = setup(InterruptedContext);
    const onActiveEvents = vi.fn();
    const timeline = player.play("c'4", { waveform: 'triangle', onActiveEvents });
    const ctx = context();
    expect(ctx.resume).toHaveBeenCalledOnce();
    expect(ctx.createOscillator).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    await Promise.resolve();

    expect(ctx.state).toBe('running');
    expect(ctx.createOscillator).toHaveBeenCalledOnce();
    expect(player.isPlaying()).toBe(true);
    ctx.currentTime += 0.1;
    vi.advanceTimersByTime(40);
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([timeline.events[0]!.eventId]);
  });

  it('blocks playback re-entered from the final callback during dispose', () => {
    const { player, context } = setup(LegacyContext);
    const onActiveEvents = vi.fn((ids: readonly string[]) => {
      if (!ids.length) player.play("d'4");
    });
    player.play("c'1", { onActiveEvents });
    const ctx = context();
    expect(vi.getTimerCount()).toBe(1);

    player.dispose();
    expect(onActiveEvents).toHaveBeenCalledOnce();
    expect(onActiveEvents).toHaveBeenCalledWith([], 0);
    expect(player.isPlaying()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(ctx.close).toHaveBeenCalledOnce();
    expect(ctx.state).toBe('closed');

    player.play("e'4");
    expect(context()).not.toBe(ctx);
    expect(player.isPlaying()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });
});

describe('NotulaPlayer playback rate', () => {
  it.each([
    [0.5, 0.5], [1.5, 1.5], [0.001, 0.25], [10, 4], [NaN, 1], [Infinity, 1], [undefined, 1],
  ])('maps rate %s to %s without changing the BPM or timeline', (playbackRate, rate) => {
    const { player, context } = setup(LegacyContext);
    const onEvent = vi.fn();
    const onActiveEvents = vi.fn();
    const onEnd = vi.fn();
    const score = "\\tempo 4 = 96 c'4\\p\\< ~ c'4 ~ c'4\\f\\! d'4 |.";
    const reference = player.play(score, { bpm: 120, waveform: 'triangle' });
    const ctx = context();
    ctx.createGain.mockClear();
    ctx.createOscillator.mockClear();
    const timeline = player.play(score, { bpm: 120, waveform: 'triangle', playbackRate, onEvent, onActiveEvents, onEnd });
    expect(timeline).toEqual(reference);
    expect(timeline.bpm).toBe(120);

    const baseStart = 1.05;
    const [first, second] = timeline.events;
    const oscillators = ctx.createOscillator.mock.results.map(result => result.value);
    expect(oscillators).toHaveLength(2);
    expect(oscillators[1]!.start.mock.calls[0]![0]).toBeCloseTo(baseStart + second!.startSec / rate, 10);
    const [master, envelope, contour] = ctx.createGain.mock.results.map(result => result.value);
    expect(master!.gain.value).toBe(0.35);
    expect(envelope!.gain.exponentialRampToValueAtTime.mock.calls[0]![1])
      .toBeCloseTo(baseStart + 0.96 * first!.durationSec / rate, 10);
    const contourEnd = first!.gainContour!.at(-1)!;
    const contourTimes = [
      ...contour!.gain.linearRampToValueAtTime.mock.calls,
      ...contour!.gain.setValueAtTime.mock.calls,
    ].map(call => call[1]);
    expect(Math.max(...contourTimes)).toBeCloseTo(baseStart + contourEnd.offsetSec / rate, 10);

    const tickAt = (scoreTime: number) => {
      ctx.currentTime = baseStart + scoreTime / rate;
      vi.advanceTimersByTime(40);
    };
    tickAt(0.1);
    expect(onEvent).toHaveBeenLastCalledWith([first!.eventId], 0);
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([timeline.visualSpans[0]!.eventId]);
    tickAt(0.6);
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([timeline.visualSpans[1]!.eventId]);
    expect(onActiveEvents.mock.lastCall?.[1]).toBeCloseTo(0.6, 10);
    tickAt(1.6);
    expect(onEvent).toHaveBeenLastCalledWith([second!.eventId], 1.5);
    expect(onEnd).not.toHaveBeenCalled();
    tickAt(timeline.totalDurationSec);
    expect(onActiveEvents).toHaveBeenLastCalledWith([], timeline.totalDurationSec);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('reports the scaled score position when stopped between ticks', () => {
    const { player, context } = setup(LegacyContext);
    const onActiveEvents = vi.fn();
    player.play("c'1", { playbackRate: 1.5, onActiveEvents });
    context().currentTime = 1.25;
    player.stop();
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([]);
    expect(onActiveEvents.mock.lastCall?.[1]).toBeCloseTo(0.3, 10);
  });
});

describe('NotulaPlayer custom voices', () => {
  const makeBackend = () => ({
    noteOn: vi.fn<AudioVoiceBackend['noteOn']>(),
    stopAll: vi.fn<NonNullable<AudioVoiceBackend['stopAll']>>(),
    dispose: vi.fn(),
  });

  it.each(['running', 'suspended'])('aborts a throwing backend with a %s context and can replay', async (state) => {
    class ResumableContext extends LegacyContext {
      override state = state;
      resume = vi.fn(async () => { this.state = 'running'; });
    }

    const { player, context } = setup(ResumableContext);
    const backend = makeBackend();
    backend.noteOn.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      throw new Error('Voice failed');
    });
    backend.stopAll.mockImplementationOnce(() => { throw new Error('Backend cleanup failed'); });
    const onActiveEvents = vi.fn();
    const onEnd = vi.fn();

    expect(() => player.play("c'4 d'4 |.", { backend, onActiveEvents, onEnd })).not.toThrow();
    const ctx = context();
    if (state === 'suspended') {
      expect(ctx.resume).toHaveBeenCalledOnce();
      expect(backend.noteOn).not.toHaveBeenCalled();
      await Promise.resolve();
    }

    expect(backend.noteOn).toHaveBeenCalledTimes(2);
    expect(backend.stopAll).toHaveBeenCalledOnce();
    expect(ctx.createGain.mock.results[0]!.value.disconnect).toHaveBeenCalledOnce();
    expect(player.isPlaying()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(onActiveEvents).toHaveBeenCalledExactlyOnceWith([], 0);
    expect(onEnd).toHaveBeenCalledOnce();

    player.play("e'4", { waveform: 'triangle' });
    expect(backend.stopAll).toHaveBeenCalledOnce();
    expect(backend.dispose).toHaveBeenCalledOnce();
    expect(ctx.createOscillator).toHaveBeenCalledOnce();
    expect(player.isPlaying()).toBe(true);
  });

  it('uses the shared clock, contour routing, and caller-owned context', () => {
    vi.useFakeTimers();
    const ctx = new LegacyContext();
    const audioContext = ctx as unknown as AudioContext;
    const player = new NotulaPlayer(audioContext);
    players.push(player);
    const backend = makeBackend();
    const onActiveEvents = vi.fn();
    const onEvent = vi.fn();
    const score = "a'4\\p\\< ~ a'4 ~ a'4\\f\\! b'4 |.";
    const reference = buildPlaybackTimeline(analyze(parse(score)), { bpm: 120 });
    const options = { backend, bpm: 120, playbackRate: 2, onActiveEvents, onEvent };
    const timeline = player.play(score, options);
    const base = 1.05;
    const [first, second] = timeline.events;
    const [, contour] = ctx.createGain.mock.results.map(result => result.value);
    const compressor = ctx.createDynamicsCompressor.mock.results[0]!.value;
    expect(timeline).toEqual(reference);
    expect(ctx.createOscillator).not.toHaveBeenCalled();
    expect(contour!.connect).toHaveBeenCalledWith(compressor);
    expect(backend.noteOn.mock.calls).toEqual([
      [audioContext, contour, {
        midi: 69, frequencyHz: 440, startTime: base, durationSec: first!.durationSec / 2,
        velocity: first!.velocity * 1.02, sustainVelocity: undefined, isGrace: false,
      }],
      [audioContext, compressor, {
        midi: 71, frequencyHz: second!.frequencyHz, startTime: base + 0.75,
        durationSec: second!.durationSec / 2, velocity: second!.velocity,
        sustainVelocity: undefined, isGrace: false,
      }],
    ]);
    ctx.currentTime = base + 0.3;
    vi.advanceTimersByTime(40);
    expect(onEvent).toHaveBeenLastCalledWith([first!.eventId], 0);
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([timeline.visualSpans[1]!.eventId]);
    expect(onActiveEvents.mock.lastCall?.[1]).toBeCloseTo(0.6, 10);
    player.stop();
    expect(backend.stopAll).toHaveBeenCalledExactlyOnceWith(audioContext);
    expect(backend.dispose).not.toHaveBeenCalled();

    player.play(score, options);
    expect(backend.dispose).not.toHaveBeenCalled();
    player.dispose();
    expect(backend.stopAll).toHaveBeenCalledTimes(2);
    expect(backend.dispose).toHaveBeenCalledOnce();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it('routes shared output through the compressor and disposes a replaced backend', () => {
    const { player, context } = setup(LegacyContext);
    const backend = { ...makeBackend(), sharedOutput: true };
    const score = "a'4\\p\\< ~ a'4 ~ a'4\\f\\! b'4\\fp |.";
    const timeline = player.play(score, { backend });
    const ctx = context();
    const compressor = ctx.createDynamicsCompressor.mock.results[0]!.value;
    const first = timeline.events[0]!;
    expect(first.gainContour!.length).toBeGreaterThan(1);
    expect(backend.noteOn.mock.calls[0]![1]).toBe(compressor);
    expect(backend.noteOn.mock.calls[1]![2].sustainVelocity).toBe(0.46);
    expect(ctx.createGain).toHaveBeenCalledOnce();
    player.play("c'4");
    expect(backend.stopAll).toHaveBeenCalledOnce();
    expect(backend.dispose).toHaveBeenCalledOnce();
  });

  it('staggers block chords by pitch and leaves grace, rolls, and tremolo timing intact', () => {
    const { player } = setup(LegacyContext);
    const backend = makeBackend();
    const score = "\\grace { <b' d''>16 } <g' c' e'>4 <a' c' f'>32\\arpeggio " +
      "<d' g' b'>8\\arpeggioDown <e' g' c''>8\\tremolo 32 <e' g' c''>16~ <e' g' c''>16\\tremolo 32";
    const options = { bpm: 120, playbackRate: 2, backend };
    const timeline = player.play(score, options);
    const notes = backend.noteOn.mock.calls.map(call => call[2]);
    const blockId = timeline.visualSpans.find(span => !span.isGrace)!.eventId;
    const chord = notes.filter((_, i) => timeline.events[i]!.eventId === blockId);
    expect(chord.map(note => note.midi)).toEqual([60, 64, 67]);
    const offsets = chord.map(note => note.startTime - chord[0]!.startTime);
    for (const delay of offsets) {
      expect(delay).toBeGreaterThanOrEqual(0);
      expect(delay).toBeLessThanOrEqual(0.005);
    }
    expect(offsets[1]).toBeCloseTo(0.0025, 10);
    expect(offsets[2]).toBeCloseTo(0.005, 10);
    expect(chord[1]!.velocity).toBeLessThan(chord[2]!.velocity);
    expect(notes.filter(note => note.isGrace)).toHaveLength(2);
    for (const [i, ev] of timeline.events.entries()) {
      const note = notes[i]!;
      expect(note.durationSec).toBeGreaterThan(0);
      const nominalStart = 1.05 + ev.startSec / 2;
      if (ev.eventId === blockId) {
        expect(note.startTime + note.durationSec).toBeCloseTo(nominalStart + ev.durationSec / 2, 10);
      } else {
        expect(note.startTime).toBe(nominalStart);
        expect(note.durationSec).toBe(ev.durationSec / 2);
      }
    }
    expect(timeline.visualSpans).toEqual(buildPlaybackTimeline(analyze(parse(score)), options).visualSpans);
  });
});

describe('NotulaPlayer piano synthesis', () => {
  it('caches the harmonic wave per context and pans by register', () => {
    const { player, context } = setup(PianoContext);
    const score = "a,,4 a'4 a'''''4";
    const timeline = player.play(score);
    const ctx = context();
    player.play(score);
    expect(ctx.createPeriodicWave).toHaveBeenCalledOnce();
    const [real, imag] = ctx.createPeriodicWave.mock.calls[0]!;
    expect(real).toEqual(new Float32Array(5));
    expect(imag).toEqual(Float32Array.of(0, 0, 0.55, 0.25, 0.14));

    const oscs = ctx.createOscillator.mock.results.map(result => result.value);
    expect(oscs).toHaveLength(12);
    for (let i = 0; i < oscs.length; i += 2) {
      const wave = ctx.createPeriodicWave.mock.results[0]!.value;
      expect(oscs[i]!.type).toBe('triangle');
      expect(oscs[i + 1]!.setPeriodicWave).toHaveBeenCalledWith(wave);
      expect(oscs[i + 1]!.frequency.setValueAtTime.mock.calls[0]![0])
        .toBe(timeline.events[(i / 2) % 3]!.frequencyHz);
    }
    const pans = ctx.createStereoPanner.mock.results.map(result => result.value.pan.value);
    expect(pans.slice(0, 3)).toEqual([-0.22, 0, 0.22]);
    expect(pans.slice(3)).toEqual(pans.slice(0, 3));

    player.dispose();
    player.play(score);
    expect(context()).not.toBe(ctx);
    expect(context().createPeriodicWave).toHaveBeenCalledOnce();
    expect(context().createPeriodicWave.mock.results[0]!.value).not.toBe(ctx.createPeriodicWave.mock.results[0]!.value);
  });

  it('uses a second-harmonic sine and routes the envelope directly with legacy APIs', () => {
    const { player, context } = setup(LegacyContext);
    player.play("a'4");
    const ctx = context();
    const [body, hammer] = ctx.createOscillator.mock.results.map(result => result.value);
    const [, envelope] = ctx.createGain.mock.results.map(result => result.value);
    const compressor = ctx.createDynamicsCompressor.mock.results[0]!.value;
    expect(body!.frequency.setValueAtTime).toHaveBeenCalledWith(440, 1.05);
    expect(hammer!.type).toBe('sine');
    expect(hammer!.frequency.setValueAtTime).toHaveBeenCalledWith(880, 1.05);
    expect(hammer!.setPeriodicWave).not.toHaveBeenCalled();
    expect(envelope!.connect).toHaveBeenCalledWith(compressor);
  });

  it('bounds the pitch and velocity dependent filter and hammer envelopes across replays', () => {
    const { player, context } = setup(PianoContext);
    const score = "a,,4\\ppp a,,4 a,,4\\fff a'''''4 a'''''32-.";
    const timeline = player.play(score, { bpm: 120 });
    const ctx = context();
    const filters = ctx.createBiquadFilter.mock.results.map(result => result.value);
    const gains = ctx.createGain.mock.results.map(result => result.value);
    const startCutoffs = filters.map(filter => filter.frequency.setValueAtTime.mock.calls[0]![0]);
    expect(startCutoffs[2]).toBeGreaterThan(startCutoffs[0]!);
    expect(startCutoffs[3]).toBeGreaterThan(startCutoffs[2]!);
    expect(startCutoffs[0]).not.toBe(startCutoffs[1]);
    for (const [index, event] of timeline.events.entries()) {
      const filter = filters[index]!;
      const start = 1.05 + event.startSec;
      const duration = Math.max(0.004, event.durationSec * 0.96);
      const register = Math.min(1, Math.max(0, Math.log2(event.frequencyHz / 55) / 6));
      const [cutoff, cutoffTime] = filter.frequency.setValueAtTime.mock.calls[0]!;
      const [warmFloor, warmTime] = filter.frequency.exponentialRampToValueAtTime.mock.calls[0]!;
      expect(filter.type).toBe('lowpass');
      expect(cutoffTime).toBeCloseTo(start, 10);
      expect(cutoff).toBeLessThanOrEqual(ctx.sampleRate * 0.45);
      const velocity = Math.min(1, event.velocity * (event.expression?.downbeat ? 1.02 : 1));
      expect(cutoff).toBeGreaterThanOrEqual(1800 + 2700 * 0.98 * velocity + 2000 * register);
      expect(cutoff).toBeLessThanOrEqual(1800 + 2700 * 1.02 * velocity + 2000 * register);
      expect(warmFloor).toBeCloseTo(680 + 950 * register, 10);
      expect(warmTime).toBeCloseTo(start + Math.min(0.19, duration), 10);

      const hammer = gains[3 + 2 * index]!.gain;
      expect(hammer.setValueAtTime).toHaveBeenCalledWith(0.22, start);
      const [hammerFloor, hammerEnd] = hammer.exponentialRampToValueAtTime.mock.calls[0]!;
      expect(hammerFloor).toBeGreaterThan(0);
      expect(hammerFloor).toBeLessThan(0.01);
      expect(hammerEnd).toBeCloseTo(start + Math.min(0.06, duration), 10);
    }

    ctx.createBiquadFilter.mockClear();
    player.play(score, { bpm: 120 });
    expect(ctx.createBiquadFilter.mock.results.map(result => result.value.frequency.setValueAtTime.mock.calls[0]![0]))
      .toEqual(startCutoffs);

    ctx.sampleRate = 8000;
    ctx.createBiquadFilter.mockClear();
    player.play("a'''''4\\fff");
    expect(ctx.createBiquadFilter.mock.results[0]!.value.frequency.setValueAtTime.mock.calls[0]![0]).toBe(3600);
  });

  it('keeps a shared compressor and peak headroom for dense pedaled chords', () => {
    const { player, context } = setup(PianoContext);
    const timeline = player.play(
      "<c, e, g, c e g c' e' g'>2\\fff\\sustainOn <d, f, a, d f a d' f' a'>2 | <b, b e e' b' e''>2 r2\\sustainOff |.",
      { volume: 1 },
    );
    const ctx = context();
    expect(timeline.events).toHaveLength(24);
    expect(timeline.events[0]!.durationSec).toBeGreaterThan(timeline.visualSpans[0]!.endSec);
    expect(ctx.createOscillator).toHaveBeenCalledTimes(2 * timeline.events.length);
    expect(ctx.createDynamicsCompressor).toHaveBeenCalledOnce();
    const compressor = ctx.createDynamicsCompressor.mock.results[0]!.value;
    const limiter = ctx.createWaveShaper.mock.results[0]!.value;
    const [master, limiterInput] = ctx.createGain.mock.results.map(result => result.value);
    expect(compressor.threshold.value).toBe(-14);
    expect(compressor.ratio.value).toBe(4);
    expect(compressor.connect).toHaveBeenCalledWith(limiterInput);
    expect(limiterInput!.gain.value).toBe(0.5);
    expect(limiterInput!.connect).toHaveBeenCalledWith(limiter);
    expect(limiter.connect).toHaveBeenCalledWith(master);
    expect(master!.connect).toHaveBeenCalledWith(ctx.destination);
    expect(Math.max(...Array.from(limiter.curve!, Math.abs)) * master!.gain.value).toBeLessThan(1);
  });
});
