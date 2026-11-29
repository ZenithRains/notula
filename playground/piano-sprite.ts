import type { AudioVoiceBackend } from '../src/index.js';
import {
  decodePianoSpriteBackend,
  getCachedPianoSpriteBackend,
} from '../src/audio/piano-sprite.js';

export const PIANO_SPRITE_URL = './samples/piano-sprite.mp3';
export const PIANO_SPRITE_MIRROR_URL =
  'https://cdn.jsdelivr.net/gh/ZenithRains/notula@main/public/samples/piano-sprite.mp3';
export const PIANO_SPRITE_HEDGE_DELAY_MS = 1800;
export const PIANO_SPRITE_PREFETCH_TIMEOUT_MS = 20_000;
export const PIANO_SPRITE_TIMEOUT_MS = 5000;

export { getCachedPianoSpriteBackend };

let cachedBytes: ArrayBuffer | undefined;
let inFlightPrefetch: Promise<ArrayBuffer> | undefined;

async function fetchValidBytes(url: string, signal: AbortSignal): Promise<ArrayBuffer> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Piano sprite HTTP ${res.status}`);
  }
  const contentType = res.headers?.get?.('content-type') ?? '';
  if (contentType && /^(text\/|application\/(json|xml))/i.test(contentType)) {
    throw new Error(`Unexpected piano sprite content-type: ${contentType}`);
  }
  const bytes = await res.arrayBuffer();
  if (!bytes || bytes.byteLength === 0) {
    throw new Error('Empty piano sprite payload');
  }
  return bytes;
}

/**
 * Start (or reuse) a single-flight background fetch of the Steinway MP3 sprite.
 * Tries the same-origin URL first, hedges with the jsDelivr mirror after 1800ms
 * (or immediately on primary failure), and allows up to 20s before giving up.
 */
export function prefetchPianoSprite(url: string = PIANO_SPRITE_URL): Promise<ArrayBuffer> {
  if (cachedBytes) return Promise.resolve(cachedBytes);
  if (inFlightPrefetch) return inFlightPrefetch;
  if (typeof fetch !== 'function') {
    return Promise.reject(new Error('fetch unavailable'));
  }

  const primaryCtrl = new AbortController();
  const mirrorCtrl = new AbortController();

  const promise = new Promise<ArrayBuffer>((resolve, reject) => {
    let settled = false;
    let primaryFailed = false;
    let mirrorStarted = false;
    let mirrorFailed = false;
    let lastError: unknown;

    const cleanupTimers = (): void => {
      window.clearTimeout(hedgeTimer);
      window.clearTimeout(overallTimer);
    };

    const win = (bytes: ArrayBuffer, loser: AbortController): void => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      cachedBytes = bytes;
      try {
        loser.abort();
      } catch {
        // Ignore abort errors on the losing request.
      }
      resolve(bytes);
    };

    const failIfAllDone = (err: unknown): void => {
      lastError = err;
      if (settled) return;
      if (primaryFailed && mirrorFailed) {
        settled = true;
        cleanupTimers();
        reject(lastError ?? new Error('Piano sprite fetch failed'));
      }
    };

    const startMirror = (): void => {
      if (settled || mirrorStarted) return;
      mirrorStarted = true;
      window.clearTimeout(hedgeTimer);
      fetchValidBytes(PIANO_SPRITE_MIRROR_URL, mirrorCtrl.signal).then(
        bytes => win(bytes, primaryCtrl),
        err => {
          mirrorFailed = true;
          failIfAllDone(err);
        },
      );
    };

    const hedgeTimer = window.setTimeout(startMirror, PIANO_SPRITE_HEDGE_DELAY_MS);
    const overallTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      primaryCtrl.abort();
      mirrorCtrl.abort();
      reject(new Error('Piano sprite background download timed out'));
    }, PIANO_SPRITE_PREFETCH_TIMEOUT_MS);

    fetchValidBytes(url, primaryCtrl.signal).then(
      bytes => win(bytes, mirrorCtrl),
      err => {
        primaryFailed = true;
        lastError = err;
        if (!mirrorStarted) startMirror();
        else failIfAllDone(err);
      },
    );
  }).finally(() => {
    if (inFlightPrefetch === promise) {
      inFlightPrefetch = undefined;
    }
  });

  inFlightPrefetch = promise;
  return promise;
}

export interface LoadPianoSpriteOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly url?: string;
}

/**
 * Wait up to `timeoutMs` (default 5000ms) for the single-flight sprite download and decode it.
 * Timeout or user Stop only cancels this play wait — it NEVER aborts the underlying download.
 */
export async function loadPianoSpriteBackend(
  ctx: AudioContext,
  options: LoadPianoSpriteOptions = {},
): Promise<AudioVoiceBackend> {
  const cached = getCachedPianoSpriteBackend(ctx);
  if (cached) return cached;
  if (typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') {
    throw new Error('Web Audio buffer playback unavailable');
  }

  const externalSignal = options.signal;
  if (externalSignal?.aborted) {
    throw new Error('Piano sprite loading aborted');
  }

  const timeoutMs = options.timeoutMs ?? PIANO_SPRITE_TIMEOUT_MS;
  const work = prefetchPianoSprite(options.url).then(bytes => decodePianoSpriteBackend(ctx, bytes));
  // Suppress unhandled rejection if this waiter exits early on Stop/timeout while work fails later.
  work.catch(() => {});

  return new Promise<AudioVoiceBackend>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(waitTimer);
      if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = (): void => finish(() => reject(new Error('Piano sprite loading aborted')));
    if (externalSignal) {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
    const waitTimer = window.setTimeout(
      () => finish(() => reject(new Error('Piano sprite play wait timed out'))),
      timeoutMs,
    );
    work.then(
      backend => finish(() => resolve(backend)),
      err => finish(() => reject(err)),
    );
  });
}
