import type { AudioVoiceBackend } from '../../src/audio/player.js';

interface SampledPianoOptions {
  readonly signal?: AbortSignal;
  readonly onRuntimeError?: () => void;
  readonly loadModule?: () => Promise<typeof import('smplr')>;
  readonly timeoutMs?: number;
}

async function importPiano() {
  const { SampleLoader, Scheduler, SplendidGrandPiano } = await import('smplr');
  return { SampleLoader, Scheduler, SplendidGrandPiano };
}

export function loadSampledPiano(ctx: AudioContext, options?: SampledPianoOptions): Promise<AudioVoiceBackend> {
  return createSampledPianoBackend({ ...options, ctx });
}

export async function createSampledPianoBackend({
  ctx, signal, onRuntimeError, loadModule, timeoutMs = 2_500,
}: SampledPianoOptions & { readonly ctx: AudioContext }): Promise<AudioVoiceBackend> {
  const abortError = () => new DOMException('Piano sample loading was aborted', 'AbortError');
  if (signal?.aborted) throw abortError();

  const requests = new AbortController();
  let rejectCancellation!: (error: DOMException) => void;
  const cancelled = new Promise<never>((_, reject) => { rejectCancellation = reject; });
  let disposePartial: (() => void) | undefined;
  const cancelLoad = (error: DOMException) => {
    rejectCancellation(error);
    requests.abort();
    try {
      disposePartial?.();
    } catch {
      // Preserve the cancellation error if the instrument also fails during cleanup.
    }
  };
  const abortLoad = () => cancelLoad(abortError());
  const timeout = setTimeout(() => {
    cancelLoad(new DOMException('Piano sample loading timed out', 'TimeoutError'));
  }, timeoutMs);
  signal?.addEventListener('abort', abortLoad, { once: true });

  try {
    const module = Promise.resolve().then(() => {
      if (signal?.aborted) throw abortError();
      return loadModule ? loadModule() : importPiano();
    });
    const { SampleLoader, Scheduler, SplendidGrandPiano } = await Promise.race([module, cancelled]);
    if (signal?.aborted) throw abortError();
    const output = ctx.createGain();
    const loader = SampleLoader(ctx, {
      storage: {
        async fetch(url) {
          if (requests.signal.aborted) throw abortError();
          const response = await fetch(url, { signal: requests.signal });
          if (!response.ok) throw new Error(`Piano sample request failed (${response.status})`);
          const contentType = response.headers?.get?.('content-type');
          if (contentType && /^(text\/|application\/(json|xml))/i.test(contentType)) {
            throw new Error(`Unexpected piano sample content type: ${contentType}`);
          }
          return response;
        },
      },
    });
    const scheduler = Scheduler(ctx);
    let decodedBuffers = 0;
    let failed = false;
    let disposed = false;
    let destination: AudioNode | undefined;
    const fail = () => {
      if (failed || disposed) return;
      failed = true;
      onRuntimeError?.();
    };
    let piano: ReturnType<typeof SplendidGrandPiano> | undefined;
    const dispose = (): void => {
      if (disposed) return;
      disposed = true;
      requests.abort();
      try {
        piano?.dispose();
      } finally {
        scheduler.stop();
        output.disconnect();
        destination = undefined;
      }
    };

    try {
      piano = SplendidGrandPiano(ctx, {
        destination: output,
        loader: {
          async load(preset, options) {
            const buffers = await loader.load(preset, typeof options === 'function' ? { onProgress: options } : options);
            decodedBuffers = buffers.size;
            return buffers;
          },
        },
        scheduler: {
          schedule(event, dispatch) {
            return scheduler.schedule(event, scheduled => {
              if (failed || disposed || typeof scheduled !== 'object') return;
              let started = false;
              try {
                // A stop function can be returned even when dispatch creates no voice.
                dispatch({ ...scheduled, onStart: () => { started = true; } });
              } catch {
                fail();
                return;
              }
              if (!started) fail();
            });
          },
          stop: () => scheduler.stop(),
        },
      });
      disposePartial = dispose;
      await Promise.race([piano.ready, cancelled]);
      if (signal?.aborted) throw abortError();
      if (decodedBuffers === 0) throw new Error('No piano samples decoded');
    } catch (error) {
      dispose();
      throw error;
    }

    const instrument = piano;
    return {
      sharedOutput: true,
      noteOn(_ctx, dest, note) {
        if (failed || disposed) return;
        try {
          if (destination !== dest) {
            if (destination) output.disconnect();
            output.connect(dest);
            destination = dest;
          }
          instrument.start({
            note: note.midi,
            time: note.startTime,
            duration: note.durationSec,
            velocity: Math.round(note.velocity * 127),
          });
        } catch {
          fail();
        }
      },
      stopAll() {
        if (disposed) return;
        try {
          instrument.stop();
        } finally {
          scheduler.stop();
          output.disconnect();
          destination = undefined;
        }
      },
      dispose,
    };
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abortLoad);
  }
}
