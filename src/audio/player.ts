import { parse } from '../dsl/parser.js';
import { analyze } from '../ir/analyze.js';
import type { ScoreIR } from '../ir/types.js';
import { pushMapArray } from '../shared.js';
import { buildPlaybackTimeline, type AudioNoteEvent, type PlaybackTimeline } from './timeline.js';

export interface AudioVoiceNote {
  readonly midi: number;
  readonly frequencyHz: number;
  readonly startTime: number;
  readonly durationSec: number;
  readonly velocity: number;
  readonly sustainVelocity?: number;
  readonly isGrace?: boolean;
}

export interface AudioVoiceBackend {
  /** Route all voices to the session mixer when the instrument has one shared output. */
  readonly sharedOutput?: boolean;
  noteOn(ctx: AudioContext, dest: AudioNode, note: AudioVoiceNote): void;
  stopAll?(ctx: AudioContext): void;
  dispose?(): void;
}

export interface AudioPlayerOptions {
  readonly bpm?: number;
  readonly playbackRate?: number;
  readonly expandRepeats?: boolean;
  readonly waveform?: 'piano' | 'triangle' | 'sine';
  readonly volume?: number; // 0..1, default 0.35
  readonly backend?: AudioVoiceBackend;
  readonly onEvent?: (activeEventIds: readonly string[], elapsedSec: number) => void;
  readonly onActiveEvents?: (activeEventIds: readonly string[], elapsedSec: number) => void;
  readonly onEnd?: () => void;
}

const CLOCK_EPS = 1e-9;
const pianoWaves = new WeakMap<AudioContext, PeriodicWave>();

export class NotulaPlayer {
  private ctx: AudioContext | null = null;
  private backend?: AudioVoiceBackend;
  private masterGain: GainNode | null = null;
  private activeNodes: OscillatorNode[] = [];
  private rafId: number | null = null;
  private pollTimer: ReturnType<typeof globalThis.setInterval> | null = null;
  private playing = false;
  private disposing = false;
  private sessionId = 0;
  private activeCallback: ((activeEventIds: readonly string[], elapsedSec: number) => void) | null =
    null;
  private baseStart: number | null = null;
  private playbackRate = 1;
  private lastElapsedSec = 0;
  private lastTotalDurationSec = 0;
  private prevActiveKey = '';

  /** An optional caller-owned context can be shared with a sampled instrument. */
  constructor(private readonly audioContext?: AudioContext) {}

  isPlaying(): boolean {
    return this.playing;
  }

  play(scoreOrDsl: ScoreIR | string, options: AudioPlayerOptions = {}): PlaybackTimeline {
    if (!this.disposing) this.stop();
    if (
      this.playing ||
      this.pollTimer !== null ||
      this.rafId !== null ||
      this.activeNodes.length > 0 ||
      this.masterGain !== null
    ) {
      this.stopInternal(false);
    }

    const ir = typeof scoreOrDsl === 'string' ? analyze(parse(scoreOrDsl)) : scoreOrDsl;
    const bpm =
      options.bpm !== undefined && Number.isFinite(options.bpm)
        ? Math.max(10, Math.min(600, options.bpm))
        : undefined;
    const timeline = buildPlaybackTimeline(ir, {
      bpm,
      expandRepeats: options.expandRepeats,
    });
    if (this.disposing) return timeline;
    const rate = Number.isFinite(options.playbackRate)
      ? Math.max(0.25, Math.min(4, options.playbackRate!))
      : 1;

    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;

    if (this.backend !== options.backend) {
      this.backend?.dispose?.();
      this.backend = options.backend;
    }
    const backend = this.backend;

    if ((!AudioCtx && !this.audioContext) || (timeline.events.length === 0 && timeline.totalDurationSec <= 0)) {
      options.onEnd?.();
      return timeline;
    }

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = this.audioContext ?? new AudioCtx!();
    }
    const ctx = this.ctx;
    this.playing = true;
    const mySession = ++this.sessionId;
    this.activeCallback = options.onActiveEvents ?? null;
    this.baseStart = null;
    this.playbackRate = rate;
    this.lastElapsedSec = 0;
    this.lastTotalDurationSec = timeline.totalDurationSec;
    this.prevActiveKey = '';

    const volume =
      options.volume !== undefined && Number.isFinite(options.volume)
        ? Math.max(0.02, Math.min(1, options.volume))
        : 0.35;
    const waveform = options.waveform ?? 'piano';

    const byStartTime = new Map<number, AudioNoteEvent[]>();
    const chords = new Map<string, { size: number; rank: number; shortest: number }>();
    const chordKey = (ev: AudioNoteEvent) => `${ev.startSec}:${ev.eventId}`;
    for (const ev of timeline.events) {
      pushMapArray(byStartTime, Math.round(ev.startSec * 1000), ev);
      if (ev.expression?.blockChord) {
        const key = chordKey(ev);
        const chord = chords.get(key) ?? { size: 0, rank: 0, shortest: Infinity };
        chord.size++;
        chord.shortest = Math.min(chord.shortest, ev.durationSec);
        chords.set(key, chord);
      }
    }
    const onsetGroups = Array.from(byStartTime.entries())
      .map(([ms, group]) => ({
        onsetSec: ms / 1000,
        ids: Array.from(new Set(group.map((g) => g.eventId))),
      }))
      .sort((a, b) => a.onsetSec - b.onsetSec);
    let nextOnsetIdx = 0;

    const stepTick = (rawElapsed: number): void => {
      if (!this.playing || this.sessionId !== mySession) return;
      if (rawElapsed < 0) return;
      const elapsed = Math.max(0, rawElapsed);
      this.lastElapsedSec = Math.min(timeline.totalDurationSec, elapsed);

      if (options.onEvent) {
        while (
          nextOnsetIdx < onsetGroups.length &&
          elapsed >= onsetGroups[nextOnsetIdx]!.onsetSec - CLOCK_EPS
        ) {
          const grp = onsetGroups[nextOnsetIdx]!;
          nextOnsetIdx += 1;
          options.onEvent(grp.ids, grp.onsetSec);
          if (!this.playing || this.sessionId !== mySession) return;
        }
      }

      if (elapsed >= timeline.totalDurationSec - CLOCK_EPS) {
        this.clearClockLoops();
        this.playing = false;
        this.baseStart = null;
        this.lastElapsedSec = timeline.totalDurationSec;
        const cb = this.activeCallback;
        this.activeCallback = null;
        if (this.prevActiveKey !== '') {
          this.prevActiveKey = '';
          cb?.([], timeline.totalDurationSec);
          if (this.sessionId !== mySession) return;
        }
        options.onEnd?.();
        if (this.sessionId === mySession) {
          this.activeNodes = [];
          if (!backend) this.masterGain = null;
        }
        return;
      }

      if (this.activeCallback) {
        const activeSet = new Set<string>();
        for (const span of timeline.visualSpans) {
          if (span.startSec - CLOCK_EPS > elapsed) break;
          if (elapsed < span.endSec - CLOCK_EPS) {
            activeSet.add(span.eventId);
          }
        }
        const activeIds = Array.from(activeSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const activeKey = activeIds.join('\u0000');
        if (activeKey !== this.prevActiveKey) {
          this.prevActiveKey = activeKey;
          this.activeCallback(activeIds, elapsed);
        }
      }
    };

    const abortUnstartedSession = (): void => {
      if (!this.playing || this.sessionId !== mySession) return;
      const cb = this.activeCallback;
      const masterGain = this.masterGain;
      this.stopInternal(false);
      masterGain?.disconnect();
      cb?.([], 0);
      if (this.sessionId !== mySession + 1) return;
      options.onEnd?.();
    };

    const startClockedPlayback = (): void => {
      if (!this.playing || this.sessionId !== mySession) return;
      if (ctx.state !== 'running') {
        abortUnstartedSession();
        return;
      }
      try {
        const baseStart = ctx.currentTime + 0.05;
        this.baseStart = baseStart;

        if (timeline.events.length > 0) {
          const compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -14;
          compressor.ratio.value = 4;
          const masterGain = ctx.createGain();
          this.masterGain = masterGain;
          masterGain.gain.value = volume;
          if (typeof ctx.createWaveShaper === 'function') {
            // Leave headroom for peaks that pass through the compressor's attack.
            const limiterInput = ctx.createGain();
            limiterInput.gain.value = 0.5;
            const limiter = ctx.createWaveShaper();
            limiter.curve = Float32Array.of(-0.97, -0.9, -0.75, -0.48, 0, 0.48, 0.75, 0.9, 0.97);
            compressor.connect(limiterInput);
            limiterInput.connect(limiter);
            limiter.connect(masterGain);
          } else {
            compressor.connect(masterGain);
          }
          masterGain.connect(ctx.destination);

          for (const ev of timeline.events) {
            const chord = ev.expression?.blockChord ? chords.get(chordKey(ev)) : undefined;
            // The timeline already orders simultaneous pitches from low to high.
            const rank = chord ? chord.rank++ : 0;
            const last = (chord?.size ?? 1) - 1;
            const dur = ev.durationSec / rate;
            const delay = chord && last ? Math.min(chord.shortest / rate / 2, 0.005) * rank / last : 0;
            const weight = ev.sustainVelocity === undefined
              ? (ev.expression?.downbeat ? 1.02 : 1) * (rank > 0 && rank < last ? 0.98 : 1)
              : 1;
            this.scheduleNote(
              ctx, compressor, baseStart + ev.startSec / rate + delay,
              ev, waveform, rate, dur - delay, ev.velocity * weight, backend
            );
          }
        }

        const tick = (): void => stepTick((ctx.currentTime - baseStart) * rate);
        const tickFromClock = (): void => {
          this.rafId = null;
          if (!this.playing || this.sessionId !== mySession) return;
          if (ctx.state !== 'running') return;
          tick();
          if (
            this.playing &&
            this.sessionId === mySession &&
            typeof globalThis.requestAnimationFrame === 'function'
          ) {
            this.rafId = globalThis.requestAnimationFrame(tickFromClock);
          }
        };

        if (typeof globalThis.requestAnimationFrame === 'function') {
          this.rafId = globalThis.requestAnimationFrame(tickFromClock);
        }

        this.pollTimer = globalThis.setInterval(() => {
          if (!this.playing || this.sessionId !== mySession) return;
          if (ctx.state === 'closed') {
            this.stopInternal(true);
            if (this.sessionId === mySession + 1) options.onEnd?.();
          } else if (ctx.state === 'running') tick();
        }, 40);

        tick();
      } catch {
        abortUnstartedSession();
      }
    };

    if (ctx.state === 'running') {
      startClockedPlayback();
    } else if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      void ctx.resume().then(startClockedPlayback, abortUnstartedSession);
    } else {
      abortUnstartedSession();
    }

    return timeline;
  }

  stop(): void {
    this.stopInternal(true);
  }

  dispose(): void {
    if (this.disposing) return;
    this.disposing = true;
    try {
      this.stop();
    } finally {
      const ctx = this.ctx;
      this.ctx = null;
      try {
        const backend = this.backend;
        this.backend = undefined;
        backend?.dispose?.();
      } finally {
        this.disposing = false;
        if (ctx && ctx !== this.audioContext && typeof ctx.close === 'function' && ctx.state !== 'closed') {
          void Promise.resolve(ctx.close()).catch(() => {});
        }
      }
    }
  }

  private stopInternal(emitCallback: boolean): void {
    const wasPlaying = this.playing;
    const cb = this.activeCallback;
    const elapsed = Math.max(
      0,
      Math.min(
        this.lastTotalDurationSec,
        this.baseStart !== null && this.ctx
          ? (this.ctx.currentTime - this.baseStart) * this.playbackRate
          : this.lastElapsedSec
      )
    );

    this.sessionId += 1;
    this.playing = false;
    this.activeCallback = null;
    this.baseStart = null;
    this.lastElapsedSec = 0;
    this.lastTotalDurationSec = 0;
    this.prevActiveKey = '';
    this.clearClockLoops();

    const masterGain = this.masterGain;
    this.masterGain = null;
    if (this.ctx && masterGain) {
      const now = this.ctx.currentTime;
      try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(0, now, 0.015);
      } catch {
        // Ignore already-closed context errors
      }
      try {
        this.backend?.stopAll?.(this.ctx);
      } catch {
        // A failed backend must not interrupt session cleanup.
      }
    }

    for (const node of this.activeNodes) {
      try {
        node.stop(this.ctx ? this.ctx.currentTime + 0.03 : 0);
      } catch {
        // Ignore already stopped oscillators
      }
    }
    this.activeNodes = [];

    if (emitCallback && wasPlaying) {
      cb?.([], elapsed);
    }
  }

  private clearClockLoops(): void {
    if (this.rafId !== null) {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(this.rafId);
      }
      this.rafId = null;
    }
    if (this.pollTimer !== null) {
      globalThis.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleNote(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    ev: AudioNoteEvent,
    waveform: 'piano' | 'triangle' | 'sine',
    rate: number,
    durationSec: number,
    velocity: number,
    backend?: AudioVoiceBackend
  ): void {
    if (
      !Number.isFinite(ev.frequencyHz) ||
      ev.frequencyHz <= 0 ||
      !Number.isFinite(durationSec) ||
      durationSec <= 0 ||
      !Number.isFinite(startTime)
    ) {
      return;
    }
    const env = backend ? null : ctx.createGain();
    const safeVel = Number.isFinite(velocity) ? Math.max(0.01, Math.min(1, velocity)) : 0.72;
    const contour = backend?.sharedOutput ? undefined : ev.gainContour;
    const hasContour =
      contour !== undefined &&
      contour.length > 0 &&
      (contour.length > 1 || Math.abs(contour[0]!.multiplier - 1) > 1e-6);

    let noteOut: AudioNode = dest;
    if (hasContour) {
      const contourGain = ctx.createGain();
      const clampMult = (m: number): number => (Number.isFinite(m) ? Math.max(0.01, m) : 1);
      const pt0 = contour[0]!;
      let prevOffset = Number.isFinite(pt0.offsetSec) ? Math.max(0, pt0.offsetSec) : 0;
      const t0 = startTime + prevOffset / rate;
      contourGain.gain.setValueAtTime(clampMult(pt0.multiplier), t0);
      for (let i = 1; i < contour.length; i++) {
        const pt = contour[i]!;
        if (!Number.isFinite(pt.offsetSec) || pt.offsetSec < 0) continue;
        const time = startTime + pt.offsetSec / rate;
        if (Math.abs(pt.offsetSec - prevOffset) <= 1e-9) {
          contourGain.gain.setValueAtTime(clampMult(pt.multiplier), time);
        } else {
          contourGain.gain.linearRampToValueAtTime(clampMult(pt.multiplier), time);
          prevOffset = pt.offsetSec;
        }
      }
      contourGain.connect(dest);
      noteOut = contourGain;
    }

    if (!env) {
      backend!.noteOn(ctx, noteOut, {
        midi: ev.midi, frequencyHz: ev.frequencyHz, startTime, durationSec,
        velocity: safeVel, sustainVelocity: ev.sustainVelocity, isGrace: ev.isGrace,
      });
      return;
    }

    const dur = ev.isGrace
      ? durationSec * 0.72
      : Math.max(0.004 / rate, durationSec * (ev.sustainVelocity === undefined ? 0.96 : 1));
    const attack = ev.isGrace
      ? Math.min(0.004, dur * 0.25)
      : Math.min(0.008, dur * 0.25);
    const release = ev.isGrace
      ? Math.max(0, durationSec - dur)
      : Math.min(0.06, Math.max(0.004, dur * 0.28));
    const stopTime = startTime + dur + release;
    const hash = Math.imul(ev.midi * 1009 + Math.round(ev.startSec * 1000), 2654435761) >>> 24;
    const effVel = waveform === 'piano' ? safeVel * (0.98 + 0.04 * hash / 255) : safeVel;
    const peakGain = 0.24 * effVel;

    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + attack);
    if (ev.sustainVelocity !== undefined && Number.isFinite(ev.sustainVelocity)) {
      const safeSustainVel = Math.max(0.01, Math.min(1, ev.sustainVelocity));
      const sustainGain = Math.min(0.32, 0.24 * safeSustainVel);
      const dropTime = Math.min(
        startTime + dur,
        startTime + attack + Math.min(0.04, dur * 0.25)
      );
      if (dropTime > startTime + attack) {
        env.gain.linearRampToValueAtTime(sustainGain, dropTime);
      } else {
        env.gain.setValueAtTime(sustainGain, startTime + attack);
      }
      if (startTime + dur > dropTime) {
        env.gain.exponentialRampToValueAtTime(
          Math.max(0.0005, sustainGain * 0.85),
          startTime + dur
        );
      }
    } else {
      env.gain.exponentialRampToValueAtTime(Math.max(0.0005, peakGain * 0.45), startTime + dur);
    }
    env.gain.exponentialRampToValueAtTime(0.0001, stopTime);

    if (waveform === 'piano') {
      const register = Math.max(0, Math.min(1, Math.log2(ev.frequencyHz / 55) / 6));
      const cutoff = Math.min((ctx.sampleRate || 48000) * 0.45, 1800 + 2700 * effVel + 2000 * register);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, startTime);
      filter.frequency.exponentialRampToValueAtTime(
        Math.min(cutoff, 680 + 950 * register), startTime + Math.min(dur, 0.19)
      );
      filter.connect(env);
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.value = 0.44 * register - 0.22;
        panner.connect(noteOut);
        noteOut = panner;
      }
      env.connect(noteOut);

      const osc1 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(ev.frequencyHz, startTime);
      osc1.connect(filter);
      osc1.start(startTime);
      osc1.stop(stopTime + 0.02);

      const osc2 = ctx.createOscillator();
      const overtoneGain = ctx.createGain();
      let frequency = ev.frequencyHz;
      if (typeof ctx.createPeriodicWave === 'function' && typeof osc2.setPeriodicWave === 'function') {
        let wave = pianoWaves.get(ctx);
        if (!wave) {
          wave = ctx.createPeriodicWave(new Float32Array(5), Float32Array.of(0, 0, 0.55, 0.25, 0.14));
          pianoWaves.set(ctx, wave);
        }
        osc2.setPeriodicWave(wave);
      } else {
        osc2.type = 'sine';
        frequency *= 2;
      }
      osc2.frequency.setValueAtTime(frequency, startTime);
      overtoneGain.gain.setValueAtTime(0.22, startTime);
      overtoneGain.gain.exponentialRampToValueAtTime(0.001, startTime + Math.min(dur, 0.06));
      osc2.connect(overtoneGain);
      overtoneGain.connect(filter);
      osc2.start(startTime);
      osc2.stop(stopTime + 0.02);

      this.activeNodes.push(osc1, osc2);
    } else {
      env.connect(noteOut);
      const osc = ctx.createOscillator();
      osc.type = waveform;
      osc.frequency.setValueAtTime(ev.frequencyHz, startTime);
      osc.connect(env);
      osc.start(startTime);
      osc.stop(stopTime + 0.02);
      this.activeNodes.push(osc);
    }
  }
}

export function playScore(scoreOrDsl: ScoreIR | string, options: AudioPlayerOptions = {}): NotulaPlayer {
  const player = new NotulaPlayer();
  player.play(scoreOrDsl, options);
  return player;
}
