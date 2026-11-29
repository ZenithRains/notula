import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotulaPlayer, type SampleFetcher } from '../src/audio/index.js';
import { clearSampledPianoStateForTest, resolveSampleSpec } from '../src/audio/sampled-piano.js';

const param = () => ({
  value: 0,
  setValueAtTime: vi.fn<(value: number, time: number) => void>(),
  linearRampToValueAtTime: vi.fn<(value: number, time: number) => void>(),
  exponentialRampToValueAtTime: vi.fn<(value: number, time: number) => void>(),
  cancelScheduledValues: vi.fn(),
  setTargetAtTime: vi.fn(),
});

class SampledAudioContext {
  state = 'running';
  currentTime = 1;
  sampleRate = 48000;
  destination = {};
  createDynamicsCompressor = vi.fn(() => ({ threshold: param(), ratio: param(), connect: vi.fn() }));
  createGain = vi.fn(() => ({ gain: param(), connect: vi.fn(), disconnect: vi.fn() }));
  createOscillator = vi.fn(() => ({
    type: '',
    frequency: param(),
    detune: param(),
    setPeriodicWave: vi.fn(),
    connect: vi.fn(),
    start: vi.fn<(time: number) => void>(),
    stop: vi.fn<(time: number) => void>(),
  }));
  createBiquadFilter = vi.fn(() => ({
    type: '',
    frequency: param(),
    Q: param(),
    gain: param(),
    connect: vi.fn(),
  }));
  createBufferSource = vi.fn(() => ({
    buffer: null as unknown,
    playbackRate: param(),
    connect: vi.fn(),
    start: vi.fn<(time: number) => void>(),
    stop: vi.fn<(time: number) => void>(),
  }));
  decodeAudioData = vi.fn(async (buf: ArrayBuffer) => ({
    numberOfChannels: 2,
    length: Math.max(1024, buf.byteLength),
    sampleRate: 48000,
    duration: 2,
  }));
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
}

const players: NotulaPlayer[] = [];

function okFetcher(delayMs = 0): ReturnType<typeof vi.fn<SampleFetcher>> {
  return vi.fn<SampleFetcher>(async (_url, signal) => {
    if (delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, delayMs);
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('Aborted'));
        }, { once: true });
      });
    }
    return {
      status: 200,
      contentType: 'audio/ogg',
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    };
  });
}

afterEach(() => {
  for (const p of players.splice(0)) p.dispose();
  clearSampledPianoStateForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Sampled Grand Piano engine', () => {
  it('resolves all 5 velocity layers, PPP 1000 Hz cutoff, URL-safe names, and bounded pitch shift', () => {
    expect(resolveSampleSpec(60, 0.2)).toEqual({
      name: 'PP C3',
      sampleMidi: 60,
      playbackRate: 1,
      cutoffHz: 1000,
    });
    expect(resolveSampleSpec(60, 0.45)).toEqual({
      name: 'PP C3',
      sampleMidi: 60,
      playbackRate: 1,
      cutoffHz: undefined,
    });
    expect(resolveSampleSpec(60, 0.6)).toEqual({
      name: 'Mp C3',
      sampleMidi: 60,
      playbackRate: 1,
      cutoffHz: undefined,
    });
    expect(resolveSampleSpec(60, 0.72)).toEqual({
      name: 'MF C3',
      sampleMidi: 60,
      playbackRate: 1,
      cutoffHz: undefined,
    });
    expect(resolveSampleSpec(60, 0.95)).toEqual({
      name: 'FF C3',
      sampleMidi: 60,
      playbackRate: 1,
      cutoffHz: undefined,
    });
    // Edge quirk checks matching SplendidGrandPiano mirror
    expect(resolveSampleSpec(27, 0.45).name).toBe('PP D#0');
    expect(resolveSampleSpec(100, 0.6).name).toBe('PP E6');
    expect(resolveSampleSpec(108, 0.72).name).toBe('PP C7');
    expect(resolveSampleSpec(96, 0.95).name).toBe('Mf C6');
    // Nearest sample pitch shift for an unrecorded semitone (MIDI 61 -> C#3 -> nearest C3 or D3)
    const sharp = resolveSampleSpec(61, 0.72);
    expect(sharp.sampleMidi).toBe(60);
    expect(sharp.playbackRate).toBeCloseTo(Math.pow(2, 1 / 12), 8);
  });

  it('loads only exact score-scoped samples, encodes # as %23, and caches across replays', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    const fetcher = okFetcher();
    const onSoundState = vi.fn();
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);

    // 3-note triad with D#0 (encoded %23) -> only 3 unique files fetched, not 226
    player.play("<dis,, c' e'>4", {
      sampleBaseUrl: 'https://mirror.example/samples/',
      sampleFetcher: fetcher,
      onSoundState,
    });
    expect(onSoundState).toHaveBeenCalledWith('loading');
    await vi.advanceTimersByTimeAsync(0);

    expect(fetcher).toHaveBeenCalledTimes(3);
    const urls = fetcher.mock.calls.map(c => c[0]);
    expect(urls.some(u => u.includes('%23'))).toBe(true);
    expect(urls.every(u => u.startsWith('https://mirror.example/samples/'))).toBe(true);
    expect(onSoundState).toHaveBeenLastCalledWith('grand');
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(3);
    expect(ctx.createOscillator).not.toHaveBeenCalled();

    // Replay on same context hits decoded LRU cache with zero extra fetches
    fetcher.mockClear();
    player.play("<dis,, c' e'>4", {
      sampleBaseUrl: 'https://mirror.example/samples/',
      sampleFetcher: fetcher,
      onSoundState,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher).not.toHaveBeenCalled();
    expect(onSoundState).toHaveBeenLastCalledWith('grand');
  });

  it('dedupes in-flight fetches across concurrent players and does not kill B when A stops', async () => {
    vi.useFakeTimers();
    const ctxA = new SampledAudioContext();
    const ctxB = new SampledAudioContext();
    const fetcher = okFetcher(100);
    const pA = new NotulaPlayer(ctxA as unknown as AudioContext);
    const pB = new NotulaPlayer(ctxB as unknown as AudioContext);
    players.push(pA, pB);

    const stateA = vi.fn();
    const stateB = vi.fn();
    pA.play("c'4", { sampleBaseUrl: 'https://shared.example/s', sampleFetcher: fetcher, onSoundState: stateA });
    pB.play("c'4", { sampleBaseUrl: 'https://shared.example/s', sampleFetcher: fetcher, onSoundState: stateB });
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledOnce();

    // Stopping A unsubscribes A without aborting B's shared request.
    pA.stop();
    await vi.advanceTimersByTimeAsync(120);

    expect(stateA).toEqual(expect.any(Function));
    expect(stateA).not.toHaveBeenCalledWith('grand');
    expect(ctxA.createBufferSource).not.toHaveBeenCalled();
    expect(stateB).toHaveBeenLastCalledWith('grand');
    expect(ctxB.createBufferSource).toHaveBeenCalledOnce();
  });

  it('trips the 60s circuit breaker once per provider on timeout/HTML/HTTP failure and isolates other mirrors', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    const badFetcher = vi.fn<SampleFetcher>(async () => ({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      arrayBuffer: async () => new Uint8Array([60, 104, 116, 109, 108, 62]).buffer,
    }));
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);
    const onSoundState = vi.fn();

    player.play("c'4", {
      sampleBaseUrl: 'https://bad.example/s',
      sampleFetcher: badFetcher,
      onSoundState,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onSoundState).toHaveBeenLastCalledWith('fallback');
    expect(ctx.createOscillator).toHaveBeenCalledTimes(3); // Felt Piano fallback

    // Second play within 60s skips network in 0ms
    badFetcher.mockClear();
    onSoundState.mockClear();
    player.play("c'4", {
      sampleBaseUrl: 'https://bad.example/s',
      sampleFetcher: badFetcher,
      onSoundState,
    });
    expect(badFetcher).not.toHaveBeenCalled();
    expect(onSoundState).toHaveBeenCalledExactlyOnceWith('fallback');

    // Different mirror has an independent breaker and succeeds immediately
    const goodFetcher = okFetcher();
    player.play("c'4", {
      sampleBaseUrl: 'https://good.example/s',
      sampleFetcher: goodFetcher,
      onSoundState,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(goodFetcher).toHaveBeenCalledOnce();
    expect(onSoundState).toHaveBeenLastCalledWith('grand');
  });

  it('falls back in 0ms when navigator.onLine is false and never trips breaker on explicit stop()', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    const slowFetcher = okFetcher(500);
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);

    // Explicit stop during load must NOT trip the circuit breaker
    player.play("c'4", { sampleBaseUrl: 'https://stop.example/s', sampleFetcher: slowFetcher });
    player.stop();
    await vi.advanceTimersByTimeAsync(600);
    expect(ctx.createBufferSource).not.toHaveBeenCalled();

    const state = vi.fn();
    player.play("c'4", {
      sampleBaseUrl: 'https://stop.example/s',
      sampleFetcher: slowFetcher,
      onSoundState: state,
    });
    expect(state).toHaveBeenCalledWith('loading');
    await vi.advanceTimersByTimeAsync(520);
    expect(state).toHaveBeenLastCalledWith('grand');

    // navigator.onLine === false falls back synchronously in 0ms
    vi.stubGlobal('navigator', { onLine: false });
    slowFetcher.mockClear();
    state.mockClear();
    player.play("d'4", {
      sampleBaseUrl: 'https://offline.example/s',
      sampleFetcher: slowFetcher,
      onSoundState: state,
    });
    expect(slowFetcher).not.toHaveBeenCalled();
    expect(state).toHaveBeenCalledExactlyOnceWith('fallback');
  });

  it('bounds decoded AudioBuffer LRU eviction without breaking an active session snapshot', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    // Each buffer ~4 MiB (524288 frames * 2 ch * 4 bytes) -> 96 MiB cap holds 24 buffers
    ctx.decodeAudioData = vi.fn(async () => ({
      numberOfChannels: 2,
      length: 524288,
      sampleRate: 48000,
      duration: 10.9,
    }));
    const fetcher = okFetcher();
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);

    // Play 30 distinct pitches -> exceeds 96 MiB LRU cap, evicts oldest entries cleanly
    const notes = Array.from({ length: 30 }, (_, i) => {
      const names = ["c,", "d,", "e,", "f,", "g,", "a,", "b,", "c", "d", "e", "f", "g", "a", "b", "c'", "d'", "e'", "f'", "g'", "a'", "b'", "c''", "d''", "e''", "f''", "g''", "a''", "b''", "c'''", "d'''"];
      return `${names[i]}8`;
    }).join(' ');
    player.play(notes, { sampleBaseUrl: 'https://lru.example/s', sampleFetcher: fetcher });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.createBufferSource).toHaveBeenCalledTimes(30);

    // Replaying the very first note requires re-fetching it because it was evicted from LRU
    const before = fetcher.mock.calls.length;
    player.play("c,4", { sampleBaseUrl: 'https://lru.example/s', sampleFetcher: fetcher });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetcher.mock.calls.length).toBeGreaterThan(before);
  });

  it('ignores throwing onSoundState callbacks and falls back cleanly on timeout', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    const hangingFetcher = vi.fn<SampleFetcher>(
      (_url, signal) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        }),
    );
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);
    const states: string[] = [];

    player.play("c'4", {
      sampleBaseUrl: 'https://hang.example/s',
      sampleFetcher: hangingFetcher,
      sampleTimeoutMs: 2500,
      onSoundState: s => {
        states.push(s);
        throw new Error('UI callback exploded');
      },
    });
    expect(states).toEqual(['loading']);
    await vi.advanceTimersByTimeAsync(2500);
    expect(states).toEqual(['loading', 'fallback']);
    expect(ctx.createOscillator).toHaveBeenCalledTimes(3);
  });

  it('does not steal non-overlapping notes in a 72-note sequential passage', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    const fetcher = okFetcher();
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);

    const score = Array.from({ length: 9 }, () => "c'8 d'8 e'8 f'8 g'8 a'8 b'8 c''8").join(' | ');
    player.play(score, { bpm: 120, sampleBaseUrl: 'https://seq72.example/s', sampleFetcher: fetcher });
    await vi.advanceTimersByTimeAsync(0);

    const sources = ctx.createBufferSource.mock.results.map(r => r.value);
    expect(sources).toHaveLength(72);
    // Every single note must have only its own scheduled stop (never stolen at ctx.currentTime)
    for (const src of sources) {
      expect(src.stop).toHaveBeenCalledOnce();
      expect(src.stop.mock.calls[0]![0]).toBeGreaterThan(src.start.mock.calls[0]![0]);
    }
  });

  it('respects sampleTimeoutMs even when decodeAudioData stalls and cleans up on context interruption', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    ctx.decodeAudioData = vi.fn(() => new Promise<never>(() => {}));
    const fetcher = okFetcher();
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);
    const states: string[] = [];

    player.play("c'4", {
      sampleBaseUrl: 'https://stalldecode.example/s',
      sampleFetcher: fetcher,
      sampleTimeoutMs: 120,
      onSoundState: s => states.push(s),
    });
    await vi.advanceTimersByTimeAsync(120);
    expect(states).toEqual(['loading', 'fallback']);
    expect(ctx.createOscillator).toHaveBeenCalledTimes(3);

    // Context interrupted during loading aborts cleanly instead of leaving isPlaying() stuck true
    const ctx2 = new SampledAudioContext();
    const p2 = new NotulaPlayer(ctx2 as unknown as AudioContext);
    players.push(p2);
    const onEnd = vi.fn();
    p2.play("c'4", {
      sampleBaseUrl: 'https://interrupted.example/s',
      sampleFetcher: okFetcher(50),
      onEnd,
    });
    ctx2.state = 'interrupted';
    await vi.advanceTimersByTimeAsync(60);
    expect(p2.isPlaying()).toBe(false);
    expect(onEnd).toHaveBeenCalledOnce();
  });

  it('evicts cancelled in-flight fetches before aborting so immediate replay succeeds without tripping breaker', async () => {
    vi.useFakeTimers();
    const ctx = new SampledAudioContext();
    const oggOnlyFetcher = vi.fn<SampleFetcher>(async (url, signal) => {
      if (url.endsWith('.m4a')) return { status: 404, arrayBuffer: async () => new ArrayBuffer(0) };
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 60);
        signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(new Error('Aborted'));
        }, { once: true });
      });
      return { status: 200, contentType: 'audio/ogg', arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer };
    });
    const player = new NotulaPlayer(ctx as unknown as AudioContext);
    players.push(player);
    const states: string[] = [];

    player.play("c'4", { sampleBaseUrl: 'https://replay.example/s', sampleFetcher: oggOnlyFetcher });
    await Promise.resolve();
    player.stop();
    // Immediate replay must start a fresh Ogg request rather than joining the cancelled one
    player.play("c'4", {
      sampleBaseUrl: 'https://replay.example/s',
      sampleFetcher: oggOnlyFetcher,
      onSoundState: s => states.push(s),
    });
    await vi.advanceTimersByTimeAsync(80);
    expect(states).toEqual(['loading', 'grand']);
    expect(ctx.createBufferSource).toHaveBeenCalledOnce();
  });
});
