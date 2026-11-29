import type { AudioVoiceBackend, AudioVoiceNote } from '../src/index.js';
import { PIANO_SPRITE_ANCHORS, type PianoSpriteAnchor } from './piano-sprite-map.js';

export const PIANO_SPRITE_URL = './samples/piano-sprite.m4a';
export const PIANO_SPRITE_TIMEOUT_MS = 4000;

const MAX_ACTIVE_VOICES = 64;
const decodedBuffers = new WeakMap<AudioContext, AudioBuffer>();

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function findNearestAnchor(midi: number): PianoSpriteAnchor {
  let lo = 0;
  let hi = PIANO_SPRITE_ANCHORS.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (PIANO_SPRITE_ANCHORS[mid]!.midi < midi) lo = mid + 1;
    else hi = mid;
  }
  if (
    lo > 0 &&
    Math.abs(PIANO_SPRITE_ANCHORS[lo - 1]!.midi - midi) <=
      Math.abs(PIANO_SPRITE_ANCHORS[lo]!.midi - midi)
  ) {
    return PIANO_SPRITE_ANCHORS[lo - 1]!;
  }
  return PIANO_SPRITE_ANCHORS[lo]!;
}

function createSpriteBackend(buffer: AudioBuffer): AudioVoiceBackend {
  const activeVoices = new Set<AudioBufferSourceNode>();

  return {
    noteOn(ctx: AudioContext, dest: AudioNode, note: AudioVoiceNote): void {
      if (typeof ctx.createBufferSource !== 'function') return;
      const clampedMidi = clamp(Math.round(note.midi), 21, 108);
      const anchor = findNearestAnchor(clampedMidi);
      const semitoneShift = clampedMidi - anchor.midi;
      const playbackRate = Math.pow(2, semitoneShift / 12);

      const vel = clamp(Number.isFinite(note.velocity) ? note.velocity : 0.72, 0.02, 1);
      const dur = Math.max(0.03, Number.isFinite(note.durationSec) ? note.durationSec : 0.4);
      const startTime = Math.max(ctx.currentTime, note.startTime);

      // Available playback duration from the sprite slice after rate scaling.
      const maxSliceSec = Math.max(0.06, anchor.durationSec / playbackRate);
      const registerNorm = (clampedMidi - 21) / 87;
      const baseRelease = note.sustainVelocity !== undefined ? 0.52 : 0.34 - registerNorm * 0.14;
      const holdDur = Math.min(dur, Math.max(0.03, maxSliceSec - 0.04));
      const releaseEnd = Math.min(startTime + maxSliceSec, startTime + holdDur + baseRelease);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.setValueAtTime(playbackRate, startTime);

      const env = ctx.createGain();
      const peakGain = Math.pow(vel, 1.35) * 1.15;
      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(peakGain, startTime + 0.003);
      env.gain.setValueAtTime(peakGain, startTime + holdDur);
      env.gain.exponentialRampToValueAtTime(0.0001, Math.max(startTime + holdDur + 0.025, releaseEnd));

      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        // Velocity-sensitive tone shaping: warm on pp, open Steinway brilliance on ff.
        const cutoffHz = clamp(1200 + Math.pow(vel, 1.55) * 9500 + registerNorm * 2200, 900, 16000);
        filter.frequency.setValueAtTime(cutoffHz, startTime);
        source.connect(filter);
        filter.connect(env);
      } else {
        source.connect(env);
      }
      env.connect(dest);

      if (activeVoices.size >= MAX_ACTIVE_VOICES) {
        const oldest = activeVoices.values().next().value;
        if (oldest) {
          activeVoices.delete(oldest);
          try {
            oldest.stop(startTime);
          } catch {
            // Ignore already-stopped source.
          }
        }
      }
      activeVoices.add(source);
      source.onended = () => {
        activeVoices.delete(source);
        try {
          source.disconnect();
          env.disconnect();
        } catch {
          // Ignore disconnect errors.
        }
      };

      const sliceDurToRead = Math.min(anchor.durationSec, (releaseEnd - startTime + 0.02) * playbackRate);
      source.start(startTime, anchor.startSec, Math.max(0.04, sliceDurToRead));
    },

    stopAll(ctx: AudioContext): void {
      const stopAt = ctx.currentTime + 0.02;
      for (const source of activeVoices) {
        try {
          source.stop(stopAt);
        } catch {
          // Ignore already-stopped source.
        }
      }
      activeVoices.clear();
    },
  };
}

export function getCachedPianoSpriteBackend(ctx: AudioContext): AudioVoiceBackend | undefined {
  const cached = decodedBuffers.get(ctx);
  return cached ? createSpriteBackend(cached) : undefined;
}

export interface LoadPianoSpriteOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly url?: string;
}

export async function loadPianoSpriteBackend(
  ctx: AudioContext,
  options: LoadPianoSpriteOptions = {},
): Promise<AudioVoiceBackend> {
  const cached = decodedBuffers.get(ctx);
  if (cached) return createSpriteBackend(cached);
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
    const decoded = await ctx.decodeAudioData(bytes.slice(0));
    if (controller.signal.aborted) {
      throw new Error(timedOut ? 'Piano sprite load timed out' : 'Piano sprite loading aborted');
    }
    decodedBuffers.set(ctx, decoded);
    return createSpriteBackend(decoded);
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
