import { expect, it, vi } from 'vitest';
import { createSampledPianoBackend } from '../examples/shared/smplr-piano.js';

it('aborts an unresolved module import without constructing any audio nodes', async () => {
  const controller = new AbortController();
  const createGain = vi.fn();
  const ctx = { createGain } as unknown as AudioContext;
  const loadModule = vi.fn(() => new Promise<typeof import('smplr')>(() => {}));
  const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
  const loading = createSampledPianoBackend({ ctx, signal: controller.signal, loadModule });
  const rejected = expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  await Promise.resolve();
  controller.abort();
  await rejected;
  expect(loadModule).toHaveBeenCalledOnce();
  expect(createGain).not.toHaveBeenCalled();
  expect(removeListener).toHaveBeenCalledOnce();
  await expect(createSampledPianoBackend({ ctx, signal: controller.signal, loadModule }))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(loadModule).toHaveBeenCalledOnce();
});

it.each([
  { errorName: 'AbortError', timeoutMs: undefined },
  { errorName: 'TimeoutError', timeoutMs: undefined },
  { errorName: 'TimeoutError', timeoutMs: 25 },
])('cleans up a partially loaded instrument on $errorName (timeout override $timeoutMs)', async ({ errorName, timeoutMs }) => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const requests: AbortSignal[] = [];
  let firstRequest!: () => void;
  const requested = new Promise<void>(resolve => { firstRequest = resolve; });
  vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: { signal: AbortSignal }) => {
    requests.push(signal);
    firstRequest();
    return new Promise<Response>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  }));

  const smplr = await import('smplr');
  const disconnectOutput = vi.fn();
  const node = () => ({ connect() {}, disconnect() {} });
  const ctx = {
    createGain: vi.fn(() => ({ ...node(), gain: { value: 0 } })),
    createStereoPanner: () => ({ ...node(), pan: { value: 0 } }),
  };
  ctx.createGain.mockReturnValueOnce({ ...node(), gain: { value: 0 }, disconnect: disconnectOutput });
  const dispose = vi.fn();
  const loadModule = async () => ({
    ...smplr,
    SplendidGrandPiano: new Proxy(smplr.SplendidGrandPiano, {
      apply(target, _this, args: Parameters<typeof smplr.SplendidGrandPiano>) {
        const piano = target(...args);
        const original = piano.dispose.bind(piano);
        piano.dispose = () => { dispose(); original(); };
        return piano;
      },
    }),
  });
  try {
    const loading = createSampledPianoBackend({
      ctx: ctx as unknown as AudioContext, signal: controller.signal, loadModule, timeoutMs,
    });
    const rejected = expect(loading).rejects.toMatchObject({ name: errorName });
    await requested;
    expect(requests.some(signal => !signal.aborted)).toBe(true);
    if (errorName === 'AbortError') {
      controller.abort();
    } else {
      await vi.advanceTimersByTimeAsync((timeoutMs ?? 2_500) - 1);
      expect(dispose).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(requests.every(signal => signal.aborted)).toBe(true);
    expect(dispose).toHaveBeenCalledOnce();
    expect(disconnectOutput).toHaveBeenCalledOnce();
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each(['text/html; charset=utf-8', 'application/json', 'application/xml', 'TEXT/PLAIN'])(
  'rejects %s before reading an audio buffer and aborts the other requests',
  async contentType => {
    vi.useFakeTimers();
    const smplr = await import('smplr');
    const arrayBuffer = vi.fn();
    const fetchSample = vi.fn((_url: string, { signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })).mockResolvedValueOnce({ ok: true, status: 200, headers: new Headers({ 'content-type': contentType }), arrayBuffer });
    vi.stubGlobal('fetch', fetchSample);
    const node = () => ({ connect() {}, disconnect() {}, gain: { value: 0 }, pan: { value: 0 } });
    const decodeAudioData = vi.fn();
    const ctx = { createGain: node, createStereoPanner: node, decodeAudioData } as unknown as AudioContext;
    try {
      const loading = createSampledPianoBackend({ ctx, loadModule: async () => smplr });
      const rejected = expect(loading).rejects.toThrow(`Unexpected piano sample content type: ${contentType}`);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchSample.mock.calls.length).toBeGreaterThan(1);
      expect(fetchSample.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true);
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(decodeAudioData).not.toHaveBeenCalled();
      await rejected;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  },
);
