import { clamp } from '../core/number.js';
import type { AudioVoiceBackend, AudioVoiceNote } from './player.js';
import { PIANO_SPRITE_ANCHORS, type PianoSpriteAnchor } from './piano-sprite-map.js';

export { PIANO_SPRITE_ANCHORS, type PianoSpriteAnchor };

const MAX_VOICES = 64;
const buffers = new WeakMap<AudioContext, AudioBuffer>();
const pendingMap = new WeakMap<AudioContext, Promise<AudioBuffer>>();

interface Voice {
  readonly s: AudioBufferSourceNode;
  readonly g: GainNode;
  readonly f?: BiquadFilterNode;
}

function nearestAnchor(anchors: readonly PianoSpriteAnchor[], midi: number): PianoSpriteAnchor {
  let lo = 0;
  let hi = anchors.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (anchors[mid]!.midi < midi) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && Math.abs(anchors[lo - 1]!.midi - midi) <= Math.abs(anchors[lo]!.midi - midi)
    ? anchors[lo - 1]!
    : anchors[lo]!;
}

export function decodeBase64Audio(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function createPianoSpriteBackend(
  buffer: AudioBuffer,
  anchors: readonly PianoSpriteAnchor[] = PIANO_SPRITE_ANCHORS,
): AudioVoiceBackend {
  const voices = new Set<Voice>();
  return {
    noteOn(ctx: AudioContext, dest: AudioNode, note: AudioVoiceNote): void {
      if (typeof ctx.createBufferSource !== 'function' || !anchors.length) return;
      const m = clamp(Math.round(note.midi), 21, 108);
      const a = nearestAnchor(anchors, m);
      const rate = Math.pow(2, (m - a.midi) / 12);
      const vel = clamp(Number.isFinite(note.velocity) ? note.velocity : 0.72, 0.02, 1);
      const dur = Math.max(0.03, Number.isFinite(note.durationSec) ? note.durationSec : 0.4);
      const t0 = Math.max(ctx.currentTime, note.startTime);
      const maxSec = Math.max(0.06, a.durationSec / rate);
      const reg = (m - 21) / 87;
      const rel = note.sustainVelocity !== undefined ? 0.52 : 0.34 - reg * 0.14;
      const hold = Math.min(dur, Math.max(0.03, maxSec - 0.04));
      const tEnd = Math.min(t0 + maxSec, t0 + hold + rel);

      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.playbackRate.setValueAtTime(rate, t0);

      const g = ctx.createGain();
      const peak = Math.pow(vel, 1.35) * 1.15;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(peak, t0 + 0.003);
      g.gain.setValueAtTime(peak, t0 + hold);
      g.gain.exponentialRampToValueAtTime(0.0001, Math.max(t0 + hold + 0.025, tEnd));

      let f: BiquadFilterNode | undefined;
      if (typeof ctx.createBiquadFilter === 'function') {
        f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.setValueAtTime(clamp(1200 + Math.pow(vel, 1.55) * 9500 + reg * 2200, 900, 16000), t0);
        s.connect(f);
        f.connect(g);
      } else {
        s.connect(g);
      }
      g.connect(dest);

      if (voices.size >= MAX_VOICES) {
        const old = voices.values().next().value;
        if (old) {
          voices.delete(old);
          try {
            old.g.gain.cancelScheduledValues(t0);
            old.g.gain.setValueAtTime(Math.max(0.0001, old.g.gain.value), t0);
            old.g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.015);
            old.s.stop(t0 + 0.02);
          } catch {
            // ignore
          }
        }
      }

      const v: Voice = { s, g, f };
      voices.add(v);
      s.onended = () => {
        voices.delete(v);
        try {
          s.disconnect();
          f?.disconnect();
          g.disconnect();
        } catch {
          // ignore
        }
      };
      s.start(t0, a.startSec, Math.max(0.04, Math.min(a.durationSec, (tEnd - t0 + 0.02) * rate)));
    },

    stopAll(ctx: AudioContext): void {
      const stopAt = ctx.currentTime + 0.02;
      for (const v of voices) {
        try {
          v.s.stop(stopAt);
        } catch {
          // ignore
        }
      }
      voices.clear();
    },
  };
}

export function getCachedPianoSpriteBackend(
  ctx: AudioContext,
  anchors: readonly PianoSpriteAnchor[] = PIANO_SPRITE_ANCHORS,
): AudioVoiceBackend | undefined {
  const b = buffers.get(ctx);
  return b ? createPianoSpriteBackend(b, anchors) : undefined;
}

export async function decodePianoSpriteBackend(
  ctx: AudioContext,
  bytes: ArrayBuffer | Uint8Array,
  anchors: readonly PianoSpriteAnchor[] = PIANO_SPRITE_ANCHORS,
): Promise<AudioVoiceBackend> {
  const b = buffers.get(ctx);
  if (b) return createPianoSpriteBackend(b, anchors);
  if (typeof ctx.decodeAudioData !== 'function' || typeof ctx.createBufferSource !== 'function') {
    throw new Error('Web Audio unavailable');
  }
  let p = pendingMap.get(ctx);
  if (!p) {
    let copy: ArrayBuffer;
    if (bytes instanceof Uint8Array) {
      copy = new ArrayBuffer(bytes.byteLength);
      new Uint8Array(copy).set(bytes);
    } else {
      copy = bytes.slice(0);
    }
    if (!copy.byteLength) throw new Error('Empty sprite');
    p = new Promise<AudioBuffer>((resolve, reject) => {
      try {
        const ret = ctx.decodeAudioData(copy, resolve, err => reject(err ?? new Error('Decode failed')));
        if (ret && typeof ret.then === 'function') ret.then(resolve, reject);
      } catch (err) {
        reject(err);
      }
    }).then(
      decoded => {
        buffers.set(ctx, decoded);
        pendingMap.delete(ctx);
        return decoded;
      },
      err => {
        pendingMap.delete(ctx);
        throw err;
      },
    );
    pendingMap.set(ctx, p);
  }
  return createPianoSpriteBackend(await p, anchors);
}
