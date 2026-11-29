import type { AudioVoiceBackend } from '../src/index.js';
import {
  decodePianoSpriteBackend,
  getCachedPianoSpriteBackend,
} from '../src/audio/piano-sprite.js';

export const PIANO_SPRITE_URL = './samples/piano-sprite.mp3';
export const PIANO_SPRITE_TIMEOUT_MS = 4000;

export { getCachedPianoSpriteBackend };

export interface LoadPianoSpriteOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly url?: string;
}

export async function loadPianoSpriteBackend(
  ctx: AudioContext,
  options: LoadPianoSpriteOptions = {},
): Promise<AudioVoiceBackend> {
  const cached = getCachedPianoSpriteBackend(ctx);
  if (cached) return cached;
  if (typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') {
    throw new Error('Web Audio buffer playback unavailable');
  }
  if (typeof fetch !== 'function') {
    throw new Error('fetch unavailable');
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? PIANO_SPRITE_TIMEOUT_MS;
  const externalSignal = options.signal;

  const onExternalAbort = (): void => {
    controller.abort();
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
      throw new Error('Piano sprite loading aborted');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let timedOut = false;
  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const res = await fetch(options.url ?? PIANO_SPRITE_URL, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Piano sprite HTTP ${res.status}`);
    }
    const contentType = res.headers?.get?.('content-type') ?? '';
    if (contentType && /^(text\/|application\/(json|xml))/i.test(contentType)) {
      throw new Error(`Unexpected piano sprite content-type: ${contentType}`);
    }
    const bytes = await res.arrayBuffer();
    if (controller.signal.aborted) {
      throw new Error(timedOut ? 'Piano sprite load timed out' : 'Piano sprite loading aborted');
    }
    if (!bytes || bytes.byteLength === 0) {
      throw new Error('Empty piano sprite payload');
    }
    const backend = await decodePianoSpriteBackend(ctx, bytes);
    if (controller.signal.aborted) {
      throw new Error(timedOut ? 'Piano sprite load timed out' : 'Piano sprite loading aborted');
    }
    return backend;
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
