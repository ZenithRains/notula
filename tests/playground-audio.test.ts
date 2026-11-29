// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

const SPRITE_URL = './samples/piano-sprite.mp3';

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
    preset: document.querySelector<HTMLSelectElement>('#presetSelect')!,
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
    expect(document.querySelector('#soundSelect')).toBeNull();
    play.click();
    expect(play.textContent).toBe('▶ Play');
    expect(play.classList.contains('playing')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});

it.each([
  { scenario: 'loads single-file sprite once and reuses cache across presets and speed changes', ok: true },
  { scenario: 'falls back to Felt Piano when sprite decode fails', decodeFail: true },
  { scenario: 'falls back to Felt Piano on HTTP 404', http404: true },
  { scenario: 'falls back to Felt Piano on captive portal HTML response', html: true },
  { scenario: 'falls back to Felt Piano when sprite loading exceeds 4000ms timeout', stall: 'timeout' as const },
  { scenario: 'cancels sprite loading when Stop is clicked', stall: 'stop' as const },
])('$scenario', async ({ ok, decodeFail, http404, html, stall }) => {
  const { play, preset, status, dsl, speed } = mountPlayground();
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
      if (!new Uint8Array(bytes)[0]) throw new Error('Invalid sprite audio');
      return { duration: 72 };
    });
    constructor() { context = this; createContext(); }
  }

  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', TestContext);
  const arrayBuffer = vi.fn();
  const fetchSprite = vi.fn(async (_url: string, options?: { signal?: AbortSignal }) => {
    if (stall) {
      return new Promise<never>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
      });
    }
    if (http404) {
      return {
        ok: false,
        status: 404,
        headers: new Headers({ 'content-type': 'text/plain' }),
        arrayBuffer,
      };
    }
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
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      arrayBuffer: async () => Uint8Array.of(ok ? 1 : 0).buffer,
    };
  });
  vi.stubGlobal('fetch', fetchSprite);
  try {
    await import('../playground/main.js');
    expect(document.querySelector('#soundSelect')).toBeNull();
    speed.value = '1';
    dsl.value = "\\tempo 4 = 100 c'4 |.";
    dsl.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(0);
    expect(createContext).not.toHaveBeenCalled();
    expect(fetchSprite).not.toHaveBeenCalled();

    play.click();
    expect(createContext).toHaveBeenCalledOnce();
    expect(context!.resume).toHaveBeenCalledOnce();
    expect(status.textContent).toBe('Loading piano…');
    expect(fetchSprite).toHaveBeenCalledOnce();
    expect(fetchSprite.mock.calls[0]![0]).toBe(SPRITE_URL);

    if (ok) {
      await vi.advanceTimersByTimeAsync(0);
      expect(context!.decodeAudioData).toHaveBeenCalledOnce();
      expect(createBufferSource).toHaveBeenCalledOnce();
      expect(createOscillator).not.toHaveBeenCalled();
      expect(status.textContent).toBe('');
      expect(play.classList.contains('playing')).toBe(true);

      // Switching speed while playing reuses the cached sprite with zero extra requests.
      speed.value = '1.25';
      speed.dispatchEvent(new Event('change'));
      expect(fetchSprite).toHaveBeenCalledOnce();
      expect(context!.decodeAudioData).toHaveBeenCalledOnce();
      expect(status.textContent).toBe('');

      // Switching to another preset and playing is synchronous 0ms with zero extra fetches.
      preset.value = 'liszt';
      preset.dispatchEvent(new Event('change'));
      play.click();
      expect(fetchSprite).toHaveBeenCalledOnce();
      expect(context!.decodeAudioData).toHaveBeenCalledOnce();
      expect(status.textContent).toBe('');
      expect(play.classList.contains('playing')).toBe(true);
      expect(createOscillator).not.toHaveBeenCalled();
      return;
    }

    if (stall === 'stop') {
      play.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchSprite.mock.calls[0]![1]?.signal?.aborted).toBe(true);
      expect(play.textContent).toBe('▶ Play');
      expect(status.textContent).toBe('');
      expect(createOscillator).not.toHaveBeenCalled();
      return;
    }

    if (stall === 'timeout') {
      await vi.advanceTimersByTimeAsync(3_999);
      expect(status.textContent).toBe('Loading piano…');
      expect(createOscillator).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(fetchSprite.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    } else if (html || http404) {
      await vi.advanceTimersByTimeAsync(0);
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(context!.decodeAudioData).not.toHaveBeenCalled();
    } else if (decodeFail) {
      await vi.advanceTimersByTimeAsync(0);
      expect(context!.decodeAudioData).toHaveBeenCalledOnce();
    }

    expect(status.textContent).toBe('Offline fallback');
    expect(createOscillator).toHaveBeenCalled();
    expect(play.classList.contains('playing')).toBe(true);
  } finally {
    window.dispatchEvent(new Event('pagehide'));
    expect(context!.close).toHaveBeenCalledOnce();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});
