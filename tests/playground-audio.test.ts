// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';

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
  { scenario: 'falls back when all samples fail to decode', allowOneSample: false, score: "c'4 |." },
  { scenario: 'falls back when an immediate note has no decoded sample', allowOneSample: true, score: "c'4 |." },
  { scenario: 'falls back when a queued note has no decoded sample', allowOneSample: true, score: "r4 c'4 |." },
  { scenario: 'falls back when sample loading times out', stall: 'timeout' },
  { scenario: 'cancels sample loading when Stop is clicked', stall: 'stop' },
  { scenario: 'cancels sample preloading when built-in is selected', stall: 'switch' },
])('$scenario', async ({ allowOneSample, score = "c'4 |.", stall }) => {
  const { play, sound, status, dsl, speed } = mountPlayground();
  const createOscillator = vi.fn(() => ({
    ...audioNode(), frequency: audioParam(), start: vi.fn(), stop: vi.fn(),
  }));
  const gains: ReturnType<typeof audioNode>[] = [];
  let context: TestContext;
  class TestContext {
    state = 'running';
    currentTime = 1;
    destination = audioNode();
    createGain() {
      const node = { ...audioNode(), gain: audioParam() };
      gains.push(node);
      return node;
    }
    createStereoPanner = () => ({ ...audioNode(), pan: audioParam() });
    createDynamicsCompressor = () => ({ ...audioNode(), threshold: audioParam(), ratio: audioParam() });
    createBiquadFilter = () => ({ ...audioNode(), frequency: audioParam() });
    createOscillator = createOscillator;
    decodeAudioData = vi.fn(async (bytes: ArrayBuffer) => {
      if (!new Uint8Array(bytes)[0]) throw new Error('Invalid sample audio');
      return { duration: 1 };
    });
    constructor() { context = this; }
  }

  vi.resetModules();
  vi.useFakeTimers();
  vi.stubGlobal('AudioContext', TestContext);
  const fetchSample = vi.fn(async (url: string, _options: { signal: AbortSignal }) => {
    if (stall) return new Promise<never>(() => {});
    return {
      ok: true,
      status: 200,
      // Keep one valid bass sample that cannot serve the C in the score.
      arrayBuffer: async () => Uint8Array.of(Number(allowOneSample && url.includes('PP%20B-1.'))).buffer,
    };
  });
  vi.stubGlobal('fetch', fetchSample);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await import('../playground/main.js');
    expect(sound.value).toBe('builtin');
    expect(fetch).not.toHaveBeenCalled();
    speed.value = '1';
    dsl.value = `\\tempo 4 = 100 ${score}`;
    dsl.dispatchEvent(new Event('input'));
    sound.value = 'smplr';
    sound.dispatchEvent(new Event('change'));
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(0);
    if (stall) {
      expect(status.textContent).toBe('Loading piano…');
      expect(fetchSample).toHaveBeenCalled();
      if (stall !== 'switch') play.click();
      if (stall === 'stop') play.click();
      if (stall === 'switch') {
        sound.value = 'builtin';
        sound.dispatchEvent(new Event('change'));
      }
      await vi.advanceTimersByTimeAsync(stall === 'timeout' ? 12_000 : 0);
      expect(fetchSample.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true);
      if (stall !== 'timeout') {
        expect(play.textContent).toBe('▶ Play');
        expect(status.textContent).toBe('');
        expect(createOscillator).not.toHaveBeenCalled();
        return;
      }
    } else {
      expect(context!.decodeAudioData).toHaveBeenCalled();
      expect(status.textContent).toBe(allowOneSample ? '' : 'Offline fallback');
      play.click();
      await vi.advanceTimersByTimeAsync(0);
    }
    if (score.startsWith('r')) {
      expect(createOscillator).not.toHaveBeenCalled();
      expect(play.classList.contains('playing')).toBe(true);
      expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2);
      context!.currentTime += 0.65;
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(status.textContent).toBe('Offline fallback');
    expect(createOscillator).toHaveBeenCalledTimes(2);
    expect(gains[1]!.disconnect).toHaveBeenCalled();
    expect(play.classList.contains('playing')).toBe(true);
  } finally {
    if (play.classList.contains('playing')) play.click();
    warn.mockRestore();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  }
});
