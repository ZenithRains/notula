// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

const SPRITE_URL = './samples/piano-sprite.mp3';
const MIRROR_URL =
  'https://cdn.jsdelivr.net/gh/ZenithRains/notula@main/public/samples/piano-sprite.mp3';

function audioParam() {
  return {
    value: 0,
    cancelScheduledValues: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
  };
}

function audioNode() {
  return { connect: vi.fn(), disconnect: vi.fn() };
}

function mountPlayground() {
  const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../index.html'), 'utf8');
  const page = new DOMParser().parseFromString(html.replace(/<link\b[^>]*>/g, ''), 'text/html');
  document.body.replaceChildren(...Array.from(page.body.children));
  return {
    html,
    play: document.querySelector<HTMLButtonElement>('#playBtn')!,
    preset: document.querySelector<HTMLSelectElement>('#presetSelect')!,
    status: document.querySelector('#soundStatus')!,
    dsl: document.querySelector<HTMLTextAreaElement>('#dslInput')!,
    speed: document.querySelector<HTMLSelectElement>('#speedSelect')!,
  };
}

function createAudioMocks() {
  const createOscillator = vi.fn(() => ({
    ...audioNode(),
    type: 'sine',
    frequency: audioParam(),
    detune: audioParam(),
    start: vi.fn(),
    stop: vi.fn(),
  }));
  const createBufferSource = vi.fn(() => ({
    ...audioNode(),
    buffer: null as unknown,
    playbackRate: audioParam(),
    onended: null as (() => void) | null,
    start: vi.fn(),
    stop: vi.fn(),
  }));
  const createContext = vi.fn();
  let context: TestContext | undefined;
  class TestContext {
    state = 'suspended';
    currentTime = 1;
    sampleRate = 44100;
    resume = vi.fn(async () => { this.state = 'running'; });
    close = vi.fn(async () => { this.state = 'closed'; });
    destination = audioNode();
    createGain = () => ({ ...audioNode(), gain: audioParam() });
    createStereoPanner = () => ({ ...audioNode(), pan: audioParam() });
    createDynamicsCompressor = () => ({ ...audioNode(), threshold: audioParam(), ratio: audioParam() });
    createBiquadFilter = () => ({ ...audioNode(), type: 'lowpass', frequency: audioParam(), Q: audioParam() });
    createBuffer = () => ({ getChannelData: () => new Float32Array(256) });
    createBufferSource = createBufferSource;
    createOscillator = createOscillator;
    decodeAudioData = vi.fn(async (bytes: ArrayBuffer) => {
      if (!new Uint8Array(bytes)[0]) throw new Error('Invalid sprite audio');
      return { duration: 72 };
    });
    constructor() { context = this; createContext(); }
  }
  return {
    TestContext,
    getContext: () => context,
    createContext,
    createOscillator,
    createBufferSource,
  };
}

it('includes fetch preload hint in index.html and resets Play when AudioContext throws', async () => {
  const { html, play } = mountPlayground();
  expect(html).toContain('<link rel="preload" href="./samples/piano-sprite.mp3" as="fetch" crossorigin />');
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.stubGlobal('AudioContext', class {
    constructor() { throw new Error('Audio disabled'); }
  });
  try {
    await import('../playground/main.js');
    expect(document.querySelector('#soundSelect')).toBeNull();
    play.click();
    expect(play.textContent).toBe('▶ Play');
    expect(play.classList.contains('playing')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it('prefetches immediately on load and reuses single-flight download across Play, speed, and preset changes', async () => {
  const { play, preset, status, dsl, speed } = mountPlayground();
  const mocks = createAudioMocks();
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', mocks.TestContext);
  const fetchSprite = vi.fn(async (_url: string) => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'audio/mpeg' }),
    arrayBuffer: async () => Uint8Array.of(1).buffer,
  }));
  vi.stubGlobal('fetch', fetchSprite);
  try {
    await import('../playground/main.js');
    // Immediate prefetch starts on page load without creating AudioContext.
    expect(fetchSprite).toHaveBeenCalledOnce();
    expect(fetchSprite.mock.calls[0]![0]).toBe(SPRITE_URL);
    expect(mocks.createContext).not.toHaveBeenCalled();

    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(0);

    play.click();
    expect(mocks.createContext).toHaveBeenCalledOnce();
    expect(mocks.getContext()!.resume).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSprite).toHaveBeenCalledOnce();
    expect(mocks.getContext()!.decodeAudioData).toHaveBeenCalledOnce();
    expect(mocks.createBufferSource).toHaveBeenCalledOnce();
    expect(mocks.createOscillator).not.toHaveBeenCalled();
    expect(status.textContent).toBe('');
    expect(play.classList.contains('playing')).toBe(true);

    speed.value = '1.25';
    speed.dispatchEvent(new Event('change'));
    expect(fetchSprite).toHaveBeenCalledOnce();
    expect(mocks.getContext()!.decodeAudioData).toHaveBeenCalledOnce();

    preset.value = 'liszt';
    preset.dispatchEvent(new Event('change'));
    play.click();
    expect(fetchSprite).toHaveBeenCalledOnce();
    expect(mocks.getContext()!.decodeAudioData).toHaveBeenCalledOnce();
    expect(mocks.createOscillator).not.toHaveBeenCalled();
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.getContext()!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it('decouples 5000ms play timeout from background download so next Play hits cached Steinway', async () => {
  const { play, status, dsl, speed } = mountPlayground();
  const mocks = createAudioMocks();
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', mocks.TestContext);

  const resolvers: Array<{ url: string; signal?: AbortSignal; resolve: (res: unknown) => void }> = [];
  const fetchSprite = vi.fn((url: string, options?: { signal?: AbortSignal }) =>
    new Promise((resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
      resolvers.push({ url, signal: options?.signal, resolve });
    }),
  );
  vi.stubGlobal('fetch', fetchSprite);
  try {
    await import('../playground/main.js');
    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));

    expect(fetchSprite).toHaveBeenCalledOnce();
    play.click();
    expect(status.textContent).toBe('Loading piano…');

    // At 1800ms, jsDelivr mirror hedges in parallel.
    await vi.advanceTimersByTimeAsync(1_799);
    expect(fetchSprite).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSprite).toHaveBeenCalledTimes(2);
    expect(fetchSprite.mock.calls[1]![0]).toBe(MIRROR_URL);

    // Still loading at 4999ms; falls back to Felt Piano at 5000ms WITHOUT aborting downloads.
    await vi.advanceTimersByTimeAsync(3_199);
    expect(status.textContent).toBe('Loading piano…');
    expect(mocks.createOscillator).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(status.textContent).toBe('Offline fallback');
    expect(mocks.createOscillator).toHaveBeenCalled();
    expect(resolvers[0]!.signal?.aborted).toBe(false);
    expect(resolvers[1]!.signal?.aborted).toBe(false);

    // Background download completes 2s later via mirror -> aborts losing primary & caches bytes.
    await vi.advanceTimersByTimeAsync(2_000);
    resolvers[1]!.resolve({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      arrayBuffer: async () => Uint8Array.of(1).buffer,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(resolvers[0]!.signal?.aborted).toBe(true);

    // Stop Felt Piano and click Play again -> Steinway plays immediately with zero new fetches!
    const oscBefore = mocks.createOscillator.mock.calls.length;
    const bufBefore = mocks.createBufferSource.mock.calls.length;
    play.click();
    play.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSprite).toHaveBeenCalledTimes(2);
    expect(mocks.createBufferSource).toHaveBeenCalledTimes(bufBefore + 1);
    expect(mocks.createOscillator).toHaveBeenCalledTimes(oscBefore);
    expect(status.textContent).toBe('');
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.getContext()!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it('switches immediately to jsDelivr mirror when same-origin fails or returns HTML', async () => {
  const { play, status, dsl, speed } = mountPlayground();
  const mocks = createAudioMocks();
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', mocks.TestContext);
  const badArrayBuffer = vi.fn();
  const fetchSprite = vi.fn(async (url: string) => {
    if (url === SPRITE_URL) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        arrayBuffer: badArrayBuffer,
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      arrayBuffer: async () => Uint8Array.of(1).buffer,
    };
  });
  vi.stubGlobal('fetch', fetchSprite);
  try {
    await import('../playground/main.js');
    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(0);
    expect(badArrayBuffer).not.toHaveBeenCalled();
    expect(fetchSprite).toHaveBeenCalledTimes(2);
    expect(fetchSprite.mock.calls[1]![0]).toBe(MIRROR_URL);

    play.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.createBufferSource).toHaveBeenCalledOnce();
    expect(mocks.createOscillator).not.toHaveBeenCalled();
    expect(status.textContent).toBe('');
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.getContext()!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it('cancels play wait on Stop without killing the in-flight background prefetch', async () => {
  const { play, status, dsl, speed } = mountPlayground();
  const mocks = createAudioMocks();
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', mocks.TestContext);
  const signals: AbortSignal[] = [];
  const fetchSprite = vi.fn((_url: string, options?: { signal?: AbortSignal }) => {
    if (options?.signal) signals.push(options.signal);
    return new Promise(() => {});
  });
  vi.stubGlobal('fetch', fetchSprite);
  try {
    await import('../playground/main.js');
    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));

    play.click();
    expect(status.textContent).toBe('Loading piano…');
    play.click(); // Stop
    await vi.advanceTimersByTimeAsync(0);
    expect(play.textContent).toBe('▶ Play');
    expect(status.textContent).toBe('');
    expect(mocks.createOscillator).not.toHaveBeenCalled();
    expect(signals[0]!.aborted).toBe(false);
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.getContext()!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it('falls back to Felt Piano when both same-origin and mirror fail', async () => {
  const { play, status, dsl, speed } = mountPlayground();
  const mocks = createAudioMocks();
  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', mocks.TestContext);
  const fetchSprite = vi.fn(async () => ({
    ok: false,
    status: 404,
    headers: new Headers({ 'content-type': 'text/plain' }),
    arrayBuffer: vi.fn(),
  }));
  vi.stubGlobal('fetch', fetchSprite);
  try {
    await import('../playground/main.js');
    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(0);

    play.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(status.textContent).toBe('Offline fallback');
    expect(mocks.createOscillator).toHaveBeenCalled();
    expect(play.classList.contains('playing')).toBe(true);
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(mocks.getContext()!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});
