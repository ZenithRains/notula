// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

const JSDELIVR_PREFIX =
  'https://cdn.jsdelivr.net/gh/smpldsnds/sfzinstruments-splendid-grand-piano@main/samples/';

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
    play: document.querySelector<HTMLButtonElement>('#playBtn')!,
    sound: document.querySelector<HTMLSelectElement>('#soundSelect')!,
    status: document.querySelector('#soundStatus')!,
    dsl: document.querySelector<HTMLTextAreaElement>('#dslInput')!,
    speed: document.querySelector<HTMLSelectElement>('#speedSelect')!,
  };
}

it('resets the Play button when AudioContext construction throws', async () => {
  const { play } = mountPlayground();
  vi.resetModules();
  vi.stubGlobal('AudioContext', class {
    constructor() { throw new Error('Audio disabled'); }
  });
  try {
    await import('../playground/main.js');
    play.click();
    expect(play.textContent).toBe('▶ Play');
    expect(play.classList.contains('playing')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it.each([
  { scenario: 'loads only needed grand piano samples from jsDelivr and clears loading status', ok: true },
  { scenario: 'falls back when samples fail to decode', decodeFail: true },
  { scenario: 'falls back immediately on a captive portal HTML response', html: true },
  { scenario: 'falls back when sample loading exceeds 4000ms timeout', stall: 'timeout' as const },
  { scenario: 'cancels sample loading when Stop is clicked', stall: 'stop' as const },
  { scenario: 'cancels sample loading when built-in piano is selected', stall: 'switch' as const },
  { scenario: 'plays built-in piano with zero sample requests', offline: true },
])('$scenario', async ({ ok, decodeFail, html, stall, offline }) => {
  const { play, sound, status, dsl, speed } = mountPlayground();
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
    start: vi.fn(),
    stop: vi.fn(),
  }));
  const createContext = vi.fn();
  let context: TestContext;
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
      if (!new Uint8Array(bytes)[0]) throw new Error('Invalid sample audio');
      return { duration: 1 };
    });
    constructor() { context = this; createContext(); }
  }

  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', TestContext);
  const arrayBuffer = vi.fn();
  const fetchSample = vi.fn(async (_url: string, _options?: { signal?: AbortSignal }) => {
    if (stall) return new Promise<never>(() => {});
    if (html) {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        arrayBuffer,
      };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'audio/ogg' }),
      arrayBuffer: async () => Uint8Array.of(ok ? 1 : 0).buffer,
    };
  });
  vi.stubGlobal('fetch', fetchSample);
  try {
    await import('../playground/main.js');
    expect(sound.value).toBe('smplr');
    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));
    if (offline) {
      sound.value = 'builtin';
      sound.dispatchEvent(new Event('change'));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(createContext).not.toHaveBeenCalled();
    expect(fetchSample).not.toHaveBeenCalled();

    play.click();
    expect(createContext).toHaveBeenCalledOnce();
    expect(context!.resume).toHaveBeenCalledOnce();

    if (offline) {
      await vi.advanceTimersByTimeAsync(0);
      expect(createOscillator).toHaveBeenCalled();
      expect(fetchSample).not.toHaveBeenCalled();
      expect(status.textContent).toBe('');
      return;
    }

    expect(status.textContent).toBe('Loading piano…');
    expect(fetchSample).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSample).toHaveBeenCalled();
    expect(fetchSample.mock.calls.length).toBeLessThanOrEqual(4);
    expect(fetchSample.mock.calls.every(([url]) => String(url).startsWith(JSDELIVR_PREFIX))).toBe(true);

    if (ok) {
      expect(context!.decodeAudioData).toHaveBeenCalled();
      expect(createBufferSource).toHaveBeenCalled();
      expect(createOscillator).not.toHaveBeenCalled();
      expect(status.textContent).toBe('');
      expect(play.classList.contains('playing')).toBe(true);
      return;
    }

    if (stall) {
      expect(status.textContent).toBe('Loading piano…');
      if (stall === 'stop') play.click();
      if (stall === 'switch') {
        sound.value = 'builtin';
        sound.dispatchEvent(new Event('change'));
      }
      if (stall === 'timeout') {
        await vi.advanceTimersByTimeAsync(3_999);
        expect(status.textContent).toBe('Loading piano…');
        expect(createOscillator).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
      } else {
        await vi.advanceTimersByTimeAsync(0);
      }
      expect(fetchSample.mock.calls.every(([, opts]) => opts?.signal?.aborted)).toBe(true);
      if (stall !== 'timeout') {
        expect(play.textContent).toBe('▶ Play');
        expect(status.textContent).toBe('');
        expect(createOscillator).not.toHaveBeenCalled();
        if (stall === 'switch') {
          const requests = fetchSample.mock.calls.length;
          play.click();
          expect(createOscillator).toHaveBeenCalled();
          expect(fetchSample).toHaveBeenCalledTimes(requests);
          expect(createContext).toHaveBeenCalledOnce();
        }
        return;
      }
    } else if (html) {
      await vi.advanceTimersByTimeAsync(0);
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(context!.decodeAudioData).not.toHaveBeenCalled();
    } else if (decodeFail) {
      await vi.advanceTimersByTimeAsync(0);
      expect(context!.decodeAudioData).toHaveBeenCalled();
    }

    expect(status.textContent).toBe('Offline fallback');
    expect(createOscillator).toHaveBeenCalled();
    expect(play.classList.contains('playing')).toBe(true);

    if (html) {
      const requests = fetchSample.mock.calls.length;
      speed.value = '0.75';
      speed.dispatchEvent(new Event('change'));
      await vi.advanceTimersByTimeAsync(0);
      expect(status.textContent).toBe('Offline fallback');
      // 60s circuit breaker avoids retrying the failed CDN on speed change.
      expect(fetchSample).toHaveBeenCalledTimes(requests);
      expect(createContext).toHaveBeenCalledOnce();
    }
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(context!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});
