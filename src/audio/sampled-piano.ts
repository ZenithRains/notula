import { clamp, clampFinite } from '../core/number.js';
import type { AudioVoiceBackend, AudioVoiceNote } from './player.js';

export interface SampleFetchResult {
  readonly status: number;
  readonly contentType?: string;
  readonly arrayBuffer: () => Promise<ArrayBuffer>;
}

export type SampleFetcher = (url: string, signal?: AbortSignal) => Promise<SampleFetchResult>;

export const DEFAULT_SAMPLE_BASE_URL =
  'https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/samples';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const PP_MIDIS = [
  23, 27, 29, 31, 33, 35, 37, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 56, 57,
  58, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 80, 81, 82, 83, 85, 86,
  87, 89, 90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108,
] as const;
const MP_MIDIS = [...PP_MIDIS.slice(0, 41), 88, ...PP_MIDIS.slice(41)] as const;
const FF_MIDIS = [
  23, 27, 29, 31, 33, 35, 37, 38, 40, 41, 43, 45, 47, 48, 50, 52, 53, 55, 56, 57,
  58, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 80, 81, 82, 83, 85, 86,
  88, 89, 91, 93, 95, 96, 97, 98, 99, 100, 102, 103, 104, 105, 106, 107, 108,
] as const;

const MAX_CACHE_ENTRIES = 48;
const MAX_CACHE_BYTES = 96 * 1024 * 1024;
const MAX_SAMPLE_BYTES = 4 * 1024 * 1024;
const MAX_CONCURRENCY = 6;
const MAX_ACTIVE_VOICES = 64;
const BREAKER_COOLDOWN_MS = 60_000;

interface SampleSpec {
  readonly name: string;
  readonly sampleMidi: number;
  readonly playbackRate: number;
  readonly cutoffHz?: number;
}

interface DecodedEntry {
  readonly buffer: AudioBuffer;
  readonly bytes: number;
}

interface DecodedLru {
  readonly map: Map<string, DecodedEntry>;
  bytes: number;
}

interface InFlightFetch {
  readonly promise: Promise<ArrayBuffer>;
  readonly controller: AbortController;
  subscribers: number;
}

const decodedCaches = new WeakMap<AudioContext, DecodedLru>();
const fetcherIds = new WeakMap<SampleFetcher, number>();
const inFlightFetches = new Map<string, InFlightFetch>();
const breakerUntil = new Map<string, number>();
let nextFetcherId = 1;

const isFn = (v: unknown): v is (...args: never[]) => unknown => typeof v === 'function';

function getFetcherId(fetcher: SampleFetcher): number {
  let id = fetcherIds.get(fetcher);
  if (id === undefined) {
    id = nextFetcherId++;
    fetcherIds.set(fetcher, id);
  }
  return id;
}

export function normalizeSampleBaseUrl(baseUrl?: string): string {
  const raw = (baseUrl ?? DEFAULT_SAMPLE_BASE_URL).trim();
  return (raw || DEFAULT_SAMPLE_BASE_URL).replace(/\/+$/, '');
}

function breakerKey(baseUrl: string, fetcher: SampleFetcher): string {
  return `${getFetcherId(fetcher)}:${baseUrl}`;
}

export function isSamplePlaybackSupported(ctx: AudioContext): boolean {
  return isFn(ctx.decodeAudioData) && isFn(ctx.createBufferSource);
}

export function isSampledPianoUnavailable(baseUrl: string, fetcher: SampleFetcher): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const until = breakerUntil.get(breakerKey(baseUrl, fetcher));
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  breakerUntil.delete(breakerKey(baseUrl, fetcher));
  return false;
}

function tripBreaker(baseUrl: string, fetcher: SampleFetcher): void {
  breakerUntil.set(breakerKey(baseUrl, fetcher), Date.now() + BREAKER_COOLDOWN_MS);
}

function clearBreaker(baseUrl: string, fetcher: SampleFetcher): void {
  breakerUntil.delete(breakerKey(baseUrl, fetcher));
}

function midiToSpn(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 2}`;
}

function nearestMidi(list: readonly number[], target: number): number {
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(list[lo - 1]! - target) <= Math.abs(list[lo]! - target)) {
    return list[lo - 1]!;
  }
  return list[lo]!;
}

export function resolveSampleSpec(midi: number, velocity: number): SampleSpec {
  const clampedMidi = clamp(Math.round(midi), 21, 108);
  const vel127 = clamp(Math.round((clampFinite(velocity, 0.01, 1) ?? 0.72) * 127), 1, 127);

  let list: readonly number[];
  let prefixFor: (m: number) => string;
  let cutoffHz: number | undefined;

  if (vel127 <= 40) {
    list = PP_MIDIS;
    prefixFor = () => 'PP';
    cutoffHz = 1000;
  } else if (vel127 <= 67) {
    list = PP_MIDIS;
    prefixFor = () => 'PP';
  } else if (vel127 <= 84) {
    list = MP_MIDIS;
    prefixFor = m => (m === 100 || m >= 107 ? 'PP' : 'Mp');
  } else if (vel127 <= 100) {
    list = MP_MIDIS;
    prefixFor = m => (m === 108 ? 'PP' : (m >= 37 && m <= 72 ? 'MF' : 'Mf'));
  } else {
    list = FF_MIDIS;
    prefixFor = m => (m >= 95 ? 'Mf' : 'FF');
  }

  const sampleMidi = nearestMidi(list, clampedMidi);
  const semitoneShift = clamp(clampedMidi - sampleMidi, -12, 12);
  return {
    name: `${prefixFor(sampleMidi)} ${midiToSpn(sampleMidi)}`,
    sampleMidi,
    playbackRate: Math.pow(2, semitoneShift / 12),
    cutoffHz,
  };
}

function preferredExtensions(): readonly ('ogg' | 'm4a')[] {
  if (typeof document !== 'undefined' && isFn(document.createElement)) {
    try {
      const audio = document.createElement('audio');
      if (isFn(audio.canPlayType)) {
        const canOgg = audio.canPlayType('audio/ogg; codecs="vorbis"');
        const canM4a = audio.canPlayType('audio/mp4; codecs="mp4a.40.2"');
        if (!canOgg && canM4a) return ['m4a', 'ogg'];
      }
    } catch {
      // Ignore probe failures in synthetic DOMs.
    }
  }
  return ['ogg', 'm4a'];
}

function getDecodedLru(ctx: AudioContext): DecodedLru {
  let lru = decodedCaches.get(ctx);
  if (!lru) {
    lru = { map: new Map(), bytes: 0 };
    decodedCaches.set(ctx, lru);
  }
  return lru;
}

function getCachedBuffer(lru: DecodedLru, key: string): AudioBuffer | undefined {
  const entry = lru.map.get(key);
  if (!entry) return undefined;
  lru.map.delete(key);
  lru.map.set(key, entry);
  return entry.buffer;
}

function putCachedBuffer(lru: DecodedLru, key: string, buffer: AudioBuffer): void {
  const channels = Math.max(1, buffer.numberOfChannels || 1);
  const bytes = Math.max(4, (buffer.length || 0) * channels * 4);
  const existing = lru.map.get(key);
  if (existing) {
    lru.bytes -= existing.bytes;
    lru.map.delete(key);
  }
  lru.map.set(key, { buffer, bytes });
  lru.bytes += bytes;

  while (lru.map.size > MAX_CACHE_ENTRIES || (lru.bytes > MAX_CACHE_BYTES && lru.map.size > 1)) {
    const oldestKey = lru.map.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = lru.map.get(oldestKey);
    lru.map.delete(oldestKey);
    if (oldest) lru.bytes -= oldest.bytes;
  }
}

function makeAbortError(): Error {
  const err = new Error('Sample loading aborted');
  err.name = 'AbortError';
  return err;
}

function fetchBytesDeduped(
  url: string,
  fetcher: SampleFetcher,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  if (signal.aborted) return Promise.reject(makeAbortError());
  const key = `${getFetcherId(fetcher)}:${url}`;
  let entry = inFlightFetches.get(key);
  if (entry && entry.controller.signal.aborted) {
    inFlightFetches.delete(key);
    entry = undefined;
  }
  if (!entry) {
    const controller = new AbortController();
    const promise = Promise.resolve().then(async () => {
      const res = await fetcher(url, controller.signal);
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Sample request failed (${res.status})`);
      }
      if (res.contentType && /^(text\/|application\/(json|xml))/i.test(res.contentType)) {
        throw new Error(`Unexpected sample content type: ${res.contentType}`);
      }
      const bytes = await res.arrayBuffer();
      if (!bytes || bytes.byteLength === 0) throw new Error('Empty sample buffer');
      if (bytes.byteLength > MAX_SAMPLE_BYTES) throw new Error('Sample exceeds size limit');
      return bytes;
    }).finally(() => {
      if (inFlightFetches.get(key) === entry) inFlightFetches.delete(key);
    });
    // Avoid unhandled rejection if all subscribers abort before upstream settles.
    void promise.catch(() => {});
    entry = { promise, controller, subscribers: 0 };
    inFlightFetches.set(key, entry);
  }

  entry.subscribers += 1;
  const activeEntry = entry;
  return new Promise<ArrayBuffer>((resolve, reject) => {
    let settled = false;
    const release = () => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      activeEntry.subscribers -= 1;
      if (activeEntry.subscribers <= 0) {
        // Evict BEFORE aborting so an immediate replay never joins the cancelled entry.
        if (inFlightFetches.get(key) === activeEntry) inFlightFetches.delete(key);
        activeEntry.controller.abort();
      }
    };
    const onAbort = () => {
      release();
      reject(makeAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    activeEntry.promise.then(
      bytes => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        activeEntry.subscribers -= 1;
        resolve(bytes);
      },
      err => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', onAbort);
        activeEntry.subscribers -= 1;
        reject(err);
      },
    );
  });
}

function decodeAudio(ctx: AudioContext, rawBytes: ArrayBuffer, signal: AbortSignal): Promise<AudioBuffer> {
  if (signal.aborted) return Promise.reject(makeAbortError());
  // Always copy before decodeAudioData because Web Audio detaches the input ArrayBuffer.
  const copy = rawBytes.slice(0);
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', onAbort);
    const done = (buf: AudioBuffer) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(buf);
    };
    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    const onAbort = () => fail(makeAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const maybePromise = ctx.decodeAudioData(copy, done, fail);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(done, fail);
      }
    } catch (err) {
      fail(err);
    }
  });
}

export interface PrepareSampledPianoOptions {
  readonly baseUrl: string;
  readonly fetcher: SampleFetcher;
  readonly timeoutMs: number;
  readonly signal: AbortSignal;
}

export interface PlannedSampleNote {
  readonly midi: number;
  readonly velocity: number;
}

export async function prepareSampledPiano(
  ctx: AudioContext,
  notes: readonly PlannedSampleNote[],
  options: PrepareSampledPianoOptions,
): Promise<AudioVoiceBackend> {
  const { baseUrl, fetcher, timeoutMs, signal } = options;
  const needed = new Set<string>();
  for (const n of notes) {
    needed.add(resolveSampleSpec(n.midi, n.velocity).name);
  }
  const names = Array.from(needed);
  const snapshot = new Map<string, AudioBuffer>();
  if (names.length === 0) return createBackendFromSnapshot(snapshot);

  const lru = getDecodedLru(ctx);
  const exts = preferredExtensions();
  const fId = getFetcherId(fetcher);
  const missing: string[] = [];

  for (const name of names) {
    let found: AudioBuffer | undefined;
    for (const ext of exts) {
      const cacheKey = `${fId}:${baseUrl}/${name}.${ext}`;
      found = getCachedBuffer(lru, cacheKey);
      if (found) break;
    }
    if (found) snapshot.set(name, found);
    else missing.push(name);
  }

  if (missing.length === 0) return createBackendFromSnapshot(snapshot);

  const loadController = new AbortController();
  let timedOut = false;
  const onCallerAbort = () => loadController.abort();
  if (signal.aborted) throw makeAbortError();
  signal.addEventListener('abort', onCallerAbort, { once: true });
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    loadController.abort();
  }, Math.max(50, timeoutMs));

  try {
    let cursor = 0;
    const workerCount = Math.min(MAX_CONCURRENCY, missing.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < missing.length) {
        if (loadController.signal.aborted) throw makeAbortError();
        const name = missing[cursor++]!;
        let decoded: AudioBuffer | undefined;
        let lastErr: unknown;
        for (const ext of exts) {
          if (loadController.signal.aborted) throw makeAbortError();
          const url = `${baseUrl}/${encodeURIComponent(name)}.${ext}`;
          const cacheKey = `${fId}:${baseUrl}/${name}.${ext}`;
          const hit = getCachedBuffer(lru, cacheKey);
          if (hit) {
            decoded = hit;
            break;
          }
          try {
            const bytes = await fetchBytesDeduped(url, fetcher, loadController.signal);
            if (loadController.signal.aborted) throw makeAbortError();
            decoded = await decodeAudio(ctx, bytes, loadController.signal);
            if (loadController.signal.aborted) throw makeAbortError();
            putCachedBuffer(lru, cacheKey, decoded);
            break;
          } catch (err) {
            lastErr = err;
            if (loadController.signal.aborted) throw err;
          }
        }
        if (!decoded) {
          // Abort sibling workers on the first terminal sample failure.
          loadController.abort();
          throw lastErr ?? new Error(`Failed to load sample: ${name}`);
        }
        snapshot.set(name, decoded);
      }
    });

    await Promise.all(workers);
    if (signal.aborted) throw makeAbortError();
    clearBreaker(baseUrl, fetcher);
    return createBackendFromSnapshot(snapshot);
  } catch (err) {
    loadController.abort();
    if (!signal.aborted) {
      tripBreaker(baseUrl, fetcher);
    }
    if (timedOut) throw new Error('Sample loading timed out');
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    signal.removeEventListener('abort', onCallerAbort);
  }
}

interface ActiveVoice {
  readonly source: AudioBufferSourceNode;
  readonly env: GainNode;
  readonly startTime: number;
  readonly stopTime: number;
}

function createBackendFromSnapshot(snapshot: Map<string, AudioBuffer>): AudioVoiceBackend {
  const voices: ActiveVoice[] = [];

  const pruneVoices = (now: number): void => {
    for (let i = voices.length - 1; i >= 0; i--) {
      if (voices[i]!.stopTime <= now) voices.splice(i, 1);
    }
  };

  return {
    sharedOutput: false,
    noteOn(ctx: AudioContext, dest: AudioNode, note: AudioVoiceNote): void {
      const spec = resolveSampleSpec(note.midi, note.velocity);
      const buffer = snapshot.get(spec.name);
      if (!buffer) return;

      const dur = Math.max(0.01, note.durationSec);
      const release = clamp(dur * 0.55, 0.12, 0.48);
      const noteEnd = note.startTime + dur;
      const stopTime = noteEnd + release;

      pruneVoices(ctx.currentTime);
      // Enforce the polyphony cap only across voices that actually overlap this note's
      // [startTime, stopTime], so upfront scheduling of long sequential passages never steals
      // earlier non-overlapping notes.
      let overlapCount = 0;
      let oldestOverlapIdx = -1;
      for (let i = 0; i < voices.length; i++) {
        const v = voices[i]!;
        if (v.stopTime > note.startTime && v.startTime < stopTime + 0.02) {
          overlapCount += 1;
          if (oldestOverlapIdx === -1) oldestOverlapIdx = i;
        }
      }
      if (overlapCount >= MAX_ACTIVE_VOICES && oldestOverlapIdx !== -1) {
        const oldest = voices.splice(oldestOverlapIdx, 1)[0];
        if (oldest) {
          const cutAt = Math.max(ctx.currentTime, note.startTime);
          try {
            oldest.env.gain.setTargetAtTime(0.0001, cutAt, 0.01);
            oldest.source.stop(cutAt + 0.03);
          } catch {
            // Ignore already stopped sources.
          }
        }
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      if (source.playbackRate) {
        if (isFn(source.playbackRate.setValueAtTime)) {
          source.playbackRate.setValueAtTime(spec.playbackRate, note.startTime);
        } else {
          source.playbackRate.value = spec.playbackRate;
        }
      }

      const env = ctx.createGain();
      const vel = clampFinite(note.velocity, 0.01, 1) ?? 0.72;
      const peakGain = 0.25 + 0.75 * vel * vel;

      env.gain.setValueAtTime(peakGain, note.startTime);
      const safeSustainVel = clampFinite(note.sustainVelocity, 0.01, 1);
      if (safeSustainVel !== undefined) {
        const sustainGain = 0.25 + 0.75 * safeSustainVel * safeSustainVel;
        const dropTime = Math.min(noteEnd, note.startTime + Math.min(0.045, dur * 0.3));
        env.gain.linearRampToValueAtTime(sustainGain, dropTime);
        env.gain.setValueAtTime(sustainGain, noteEnd);
      } else {
        env.gain.setValueAtTime(peakGain, noteEnd);
      }
      env.gain.exponentialRampToValueAtTime(0.0001, stopTime);

      if (spec.cutoffHz !== undefined && isFn(ctx.createBiquadFilter)) {
        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(spec.cutoffHz, note.startTime);
        source.connect(lpf);
        lpf.connect(env);
      } else {
        source.connect(env);
      }
      env.connect(dest);

      source.start(note.startTime);
      source.stop(stopTime + 0.02);
      voices.push({ source, env, startTime: note.startTime, stopTime: stopTime + 0.02 });
    },
    stopAll(ctx: AudioContext): void {
      const now = ctx.currentTime;
      for (const voice of voices) {
        try {
          if (voice.startTime > now) {
            voice.source.stop(now);
          } else {
            voice.env.gain.cancelScheduledValues(now);
            voice.env.gain.setTargetAtTime(0.0001, now, 0.015);
            voice.source.stop(now + 0.04);
          }
        } catch {
          // Ignore already stopped sources.
        }
      }
      voices.length = 0;
    },
    dispose(): void {
      voices.length = 0;
      snapshot.clear();
    },
  };
}

export function clearSampledPianoStateForTest(): void {
  breakerUntil.clear();
  inFlightFetches.clear();
}
