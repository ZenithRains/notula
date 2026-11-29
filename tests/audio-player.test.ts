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
const filterNode = () => ({ type: '', frequency: param(), Q: param(), gain: param(), connect: vi.fn() });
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
  vi.stubGlobal('AudioContext', Context);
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
    expect(vi.getTimerCount()).toBe(1); // resume deadline timer active
    await Promise.resolve();

    expect(ctx.state).toBe('running');
    expect(ctx.createOscillator).toHaveBeenCalledOnce();
    expect(player.isPlaying()).toBe(true);
    ctx.currentTime += 0.1;
    vi.advanceTimersByTime(40);
    expect(onActiveEvents.mock.lastCall?.[0]).toEqual([timeline.events[0]!.eventId]);
  });

  it('lets a reentrant play() from the previous session clear callback win cleanly', () => {
    const { player } = setup(LegacyContext);
    const backendA = { noteOn: vi.fn(), stopAll: vi.fn(), dispose: vi.fn() };
    const backendB = { noteOn: vi.fn(), stopAll: vi.fn(), dispose: vi.fn() };
    const backendC = { noteOn: vi.fn(), stopAll: vi.fn(), dispose: vi.fn() };

    player.play("c'1", {
      backend: backendA,
      onActiveEvents: ids => {
        if (!ids.length) player.play("e'4", { backend: backendC });
      },
    });
    player.play("d'4", { backend: backendB });

    expect(backendC.noteOn).toHaveBeenCalledOnce();
    expect(backendB.noteOn).not.toHaveBeenCalled();
    expect(player.isPlaying()).toBe(true);
  });

  it('aborts an unstarted session when ctx.resume() never settles before the deadline', () => {
    class HangingContext extends LegacyContext {
      override state = 'suspended';
      resume = vi.fn(() => new Promise<void>(() => {}));
    }

    const { player } = setup(HangingContext);
    const onActiveEvents = vi.fn();
    const onEnd = vi.fn();
    player.play("c'4", { sound: 'felt', sampleTimeoutMs: 500, onActiveEvents, onEnd });
    expect(player.isPlaying()).toBe(true);

    vi.advanceTimersByTime(2499);
    expect(player.isPlaying()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(player.isPlaying()).toBe(false);
    expect(onActiveEvents).toHaveBeenCalledWith([], 0);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('treats an already-closed caller-owned context as unavailable without reusing it', () => {
    vi.useFakeTimers();
    const ctx = new LegacyContext();
    ctx.state = 'closed';
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);
    const onEnd = vi.fn();
    player.play("c'4", { onEnd });
    expect(player.isPlaying()).toBe(false);
    expect(ctx.createOscillator).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('preserves natural release tails on score end and fades out on explicit stop', () => {
    const { player, context } = setup(LegacyContext);
    const backend = { noteOn: vi.fn(), stopAll: vi.fn(), dispose: vi.fn() };
    const onEnd = vi.fn();
    const timeline = player.play("c'4", { bpm: 120, backend, onEnd });
    const ctx = context();

    ctx.currentTime = 1.05 + timeline.totalDurationSec;
    vi.advanceTimersByTime(40);
    expect(player.isPlaying()).toBe(false);
    expect(onEnd).toHaveBeenCalledOnce();
    expect(backend.stopAll).not.toHaveBeenCalled();

    // Explicit stop while the tail is still ringing fades out and calls stopAll.
    player.stop();
    expect(backend.stopAll).toHaveBeenCalledOnce();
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

describe('NotulaPlayer Felt Piano synthesis', () => {
  class FullFeltContext extends PianoContext {
    createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => {
      const channelData = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: (ch: number) => channelData[ch]!,
      };
    });
    createBufferSource = vi.fn(() => ({
      buffer: null as unknown,
      playbackRate: param(),
      connect: vi.fn(),
      start: vi.fn<(time: number) => void>(),
      stop: vi.fn<(time: number) => void>(),
    }));
    createConvolver = vi.fn(() => ({ buffer: null as unknown, connect: vi.fn() }));
  }

  it('caches warm PeriodicWave, hammer noise, and reverb IR per context and pans by register', () => {
    const { player, context } = setup(FullFeltContext);
    const score = "c,4 c'4 c''''4";
    const onSoundState = vi.fn();
    player.play(score, { sound: 'felt', onSoundState });
    const ctx = context();
    player.play(score, { sound: 'felt' });
    expect(onSoundState).toHaveBeenCalledWith('felt');
    expect(ctx.createPeriodicWave).toHaveBeenCalledOnce();
    const [real, imag] = ctx.createPeriodicWave.mock.calls[0]!;
    expect(real).toEqual(new Float32Array(8));
    expect(imag).toEqual(Float32Array.of(0, 1.0, 0.42, 0.20, 0.09, 0.04, 0.018, 0.008));
    expect(ctx.createBuffer).toHaveBeenCalledTimes(2); // hammer + reverb IR cached once per context
    expect(ctx.createConvolver).toHaveBeenCalledTimes(2); // 1 shared convolver per play session

    const oscs = ctx.createOscillator.mock.results.map(result => result.value);
    expect(oscs).toHaveLength(18); // 3 notes * 3 oscs (oscA, oscB, overtone) * 2 plays
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(6); // 3 notes * 2 plays

    const pans = ctx.createStereoPanner.mock.results.map(result => result.value.pan.value);
    expect(pans[0]).toBeLessThan(0);
    expect(pans[2]).toBeGreaterThan(0);
    expect(pans[1]).toBeCloseTo(0, 6);
    expect(pans.slice(3)).toEqual(pans.slice(0, 3));

    player.dispose();
    player.play(score, { sound: 'felt' });
    expect(context()).not.toBe(ctx);
    expect(context().createPeriodicWave).toHaveBeenCalledOnce();
    expect(context().createPeriodicWave.mock.results[0]!.value).not.toBe(ctx.createPeriodicWave.mock.results[0]!.value);
  });

  it('degrades gracefully on LegacyContext without PeriodicWave, Convolver, BufferSource, or Panner', () => {
    const { player, context } = setup(LegacyContext);
    const onSoundState = vi.fn();
    player.play("a'4", { onSoundState });
    const ctx = context();
    expect(onSoundState).toHaveBeenCalledWith('felt');
    const [oscA, oscB, overtone] = ctx.createOscillator.mock.results.map(result => result.value);
    expect(oscA!.type).toBe('triangle');
    expect(oscB!.type).toBe('triangle');
    expect(oscA!.frequency.setValueAtTime.mock.calls[0]![0]).toBeCloseTo(440 * Math.pow(2, -1.8 / 1200), 6);
    expect(oscB!.frequency.setValueAtTime.mock.calls[0]![0]).toBeCloseTo(440 * Math.pow(2, 1.8 / 1200), 6);
    expect(overtone!.type).toBe('sine');
    expect(overtone!.frequency.setValueAtTime.mock.calls[0]![0]).toBeGreaterThan(880);
  });

  it('applies soundboard EQ, Q=0.7 velocity-dependent lowpass sweep, two-stage strike decay, and hammer routing', () => {
    const { player, context } = setup(FullFeltContext);
    const score = "a,,4\\ppp a,,4\\fff a'''''4 a'''''32-.";
    const timeline = player.play(score, { bpm: 120, sound: 'felt' });
    const ctx = context();
    const filters = ctx.createBiquadFilter.mock.results.map(result => result.value);
    // First 3 filters are the Felt soundboard EQ (lowshelf 185Hz/+2.2dB, peaking 3200Hz/-3.2dB, highshelf 6500Hz/-1.5dB).
    expect(filters[0]!.type).toBe('lowshelf');
    expect(filters[0]!.frequency.value).toBe(185);
    expect(filters[0]!.gain.value).toBe(2.2);
    expect(filters[1]!.type).toBe('peaking');
    expect(filters[1]!.gain.value).toBe(-3.2);
    expect(filters[2]!.type).toBe('highshelf');

    const lowpassFilters = filters.slice(3).filter(f => f.type === 'lowpass');
    expect(lowpassFilters).toHaveLength(timeline.events.length);
    const startCutoffs = lowpassFilters.map(f => f.frequency.setValueAtTime.mock.calls[0]![0]);
    expect(startCutoffs[1]).toBeGreaterThan(startCutoffs[0]!); // fff opens brighter than ppp
    expect(startCutoffs[2]).toBeGreaterThan(startCutoffs[0]!); // high register brighter than low
    for (const f of lowpassFilters) {
      expect(f.Q.value).toBe(0.7);
      expect(f.frequency.setValueAtTime.mock.calls[0]![0]).toBeLessThanOrEqual(ctx.sampleRate * 0.42);
    }

    // Verify 1.6s reverb IR buffer length and hammer routed directly to noteOut (panner), bypassing env
    const reverbBuffer = ctx.createBuffer.mock.results[1]!.value;
    expect(reverbBuffer.length).toBe(Math.round(48000 * 1.6));
    const firstPanner = ctx.createStereoPanner.mock.results[0]!.value;
    const firstNoteGains = ctx.createGain.mock.results.map(r => r.value);
    const hammerGain = firstNoteGains.find(g => g.gain.setValueAtTime.mock.calls.some(([v]: [number]) => v > 0 && v < 0.05 && g.connect.mock.calls[0]?.[0] === firstPanner));
    expect(hammerGain).toBeDefined();

    // Verify two-stage strike-to-body decay (3 exponential ramps: stage1, noteEnd, stopTime)
    const firstNoteEnv = firstNoteGains.find(g => g.gain.setValueAtTime.mock.calls.some(([v]: [number]) => v === 0.0001));
    expect(firstNoteEnv!.gain.exponentialRampToValueAtTime).toHaveBeenCalledTimes(3);

    ctx.sampleRate = 8000;
    ctx.createBiquadFilter.mockClear();
    player.play("a'''''4\\fff", { sound: 'felt' });
    const clampedFilter = ctx.createBiquadFilter.mock.results.map(r => r.value).find(f => f.type === 'lowpass')!;
    expect(clampedFilter.frequency.setValueAtTime.mock.calls[0]![0]).toBeLessThanOrEqual(8000 * 0.42);
  });

  it('routes Felt master bus cleanly through DynamicsCompressor (ratio 3.5) without WaveShaper distortion', () => {
    const { player, context } = setup(PianoContext);
    const timeline = player.play(
      "<c, e, g, c e g c' e' g'>2\\fff\\sustainOn <d, f, a, d f a d' f' a'>2 | <b, b e e' b' e''>2 r2\\sustainOff |.",
      { volume: 1, sound: 'felt' },
    );
    const ctx = context();
    expect(timeline.events).toHaveLength(24);
    expect(timeline.events[0]!.durationSec).toBeGreaterThan(timeline.visualSpans[0]!.endSec);
    expect(ctx.createOscillator).toHaveBeenCalledTimes(3 * timeline.events.length);
    expect(ctx.createDynamicsCompressor).toHaveBeenCalledOnce();
    expect(ctx.createWaveShaper).not.toHaveBeenCalled();
    const compressor = ctx.createDynamicsCompressor.mock.results[0]!.value;
    const master = ctx.createGain.mock.results[0]!.value;
    expect(compressor.threshold.value).toBe(-14);
    expect(compressor.ratio.value).toBe(3.5);
    expect(compressor.connect).toHaveBeenCalledWith(master);
    expect(master!.connect).toHaveBeenCalledWith(ctx.destination);
  });
});
