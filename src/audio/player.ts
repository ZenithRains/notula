import { parse } from '../dsl/parser.js';
import { clampFinite } from '../core/number.js';
import { analyze } from '../ir/analyze.js';
import type { ScoreIR } from '../ir/types.js';
import { buildPlaybackTimeline, type AudioNoteEvent, type PlaybackTimeline } from './timeline.js';
import { buildFeltMasterBus, scheduleFeltNote } from './felt-piano.js';
import {
  isSampledPianoUnavailable,
  isSamplePlaybackSupported,
  normalizeSampleBaseUrl,
  prepareSampledPiano,
  type SampleFetcher,
} from './sampled-piano.js';

export type AudioSoundMode = 'grand' | 'felt';
export type AudioSoundState = 'loading' | 'grand' | 'fallback' | 'felt';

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
  readonly sound?: AudioSoundMode;
  readonly waveform?: 'piano' | 'triangle' | 'sine';
  readonly volume?: number; // 0..1, default 0.35
  readonly backend?: AudioVoiceBackend;
  readonly sampleBaseUrl?: string;
  readonly sampleFetcher?: SampleFetcher;
  readonly sampleTimeoutMs?: number;
  readonly onSoundState?: (state: AudioSoundState) => void;
  readonly onEvent?: (activeEventIds: readonly string[], elapsedSec: number) => void;
  readonly onActiveEvents?: (activeEventIds: readonly string[], elapsedSec: number) => void;
  readonly onEnd?: () => void;
}

interface ScheduledNote {
  readonly ev: AudioNoteEvent;
  readonly offsetSec: number;
  readonly durationSec: number;
  readonly velocity: number;
}

const CLOCK_EPS = 1e-9;
const DEFAULT_SAMPLE_TIMEOUT_MS = 2_500;
const isFn = (v: unknown): v is (...args: never[]) => unknown => typeof v === 'function';

function emitSafe<T>(cb: ((value: T) => void) | undefined, value: T): void {
  if (!cb) return;
  try {
    cb(value);
  } catch {
    // Host UI callback errors must not break audio scheduling or breaker state.
  }
}

function buildScheduledNotes(
  timeline: PlaybackTimeline,
  rate: number,
  collectOnsets: boolean,
): {
  scheduled: ScheduledNote[];
  onsetGroups: Array<{ onsetSec: number; ids: string[] }>;
} {
  const byStartTime = new Map<number, Set<string>>();
  const chords = new Map<string, { size: number; rank: number; shortest: number }>();
  const chordKey = (ev: AudioNoteEvent) => `${ev.startSec}:${ev.eventId}`;

  for (const ev of timeline.events) {
    if (collectOnsets) {
      const millis = Math.round(ev.startSec * 1000);
      let ids = byStartTime.get(millis);
      if (!ids) byStartTime.set(millis, (ids = new Set()));
      ids.add(ev.eventId);
    }
    if (ev.expression?.blockChord) {
      const key = chordKey(ev);
      const chord = chords.get(key) ?? { size: 0, rank: 0, shortest: Infinity };
      chord.size += 1;
      chord.shortest = Math.min(chord.shortest, ev.durationSec);
      chords.set(key, chord);
    }
  }

  const scheduled: ScheduledNote[] = [];
  for (const ev of timeline.events) {
    const chord = ev.expression?.blockChord ? chords.get(chordKey(ev)) : undefined;
    const rank = chord ? chord.rank++ : 0;
    const last = (chord?.size ?? 1) - 1;
    const dur = ev.durationSec / rate;
    const delay = chord && last ? (Math.min(chord.shortest / rate / 2, 0.005) * rank) / last : 0;
    const weight =
      ev.sustainVelocity === undefined
        ? (ev.expression?.downbeat ? 1.02 : 1) * (rank > 0 && rank < last ? 0.98 : 1)
        : 1;
    const safeVel = clampFinite(ev.velocity * weight, 0.01, 1) ?? 0.72;
    scheduled.push({
      ev,
      offsetSec: ev.startSec / rate + delay,
      durationSec: dur - delay,
      velocity: safeVel,
    });
  }

  const onsetGroups = Array.from(byStartTime, ([ms, ids]) => ({
    onsetSec: ms / 1000,
    ids: Array.from(ids),
  }));
  return { scheduled, onsetGroups };
}

export class NotulaPlayer {
  private ctx: AudioContext | null = null;
  private callerBackend?: AudioVoiceBackend;
  private sessionBackend?: AudioVoiceBackend;
  private masterGain: GainNode | null = null;
  private activeNodes: AudioScheduledSourceNode[] = [];
  private rafId: number | null = null;
  private pollTimer: ReturnType<typeof globalThis.setInterval> | null = null;
  private resumeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private pendingLoad: AbortController | null = null;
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
  constructor(
    private readonly audioContext?: AudioContext,
    private readonly defaultSampleFetcher?: SampleFetcher,
  ) {}

  isPlaying(): boolean {
    return this.playing;
  }

  play(scoreOrDsl: ScoreIR | string, options: AudioPlayerOptions = {}): PlaybackTimeline {
    const ir = typeof scoreOrDsl === 'string' ? analyze(parse(scoreOrDsl)) : scoreOrDsl;
    const timeline = buildPlaybackTimeline(ir, options);
    if (this.disposing) return timeline;

    // Allocate the new session ID BEFORE invoking any external stop callbacks so reentrant
    // calls from the old session's onActiveEvents cannot hijack or be clobbered by this call.
    const mySession = ++this.sessionId;
    if (
      this.playing ||
      this.pollTimer !== null ||
      this.rafId !== null ||
      this.resumeTimer !== null ||
      this.pendingLoad !== null ||
      this.activeNodes.length > 0 ||
      this.masterGain !== null ||
      this.sessionBackend !== undefined
    ) {
      this.stopInternal(true, mySession);
    }
    if (this.disposing || this.sessionId !== mySession) return timeline;

    const rate = clampFinite(options.playbackRate, 0.25, 4) ?? 1;
    const AudioCtx =
      globalThis.AudioContext ??
      (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;

    if (this.callerBackend !== options.backend) {
      const prevCallerBackend = this.callerBackend;
      this.callerBackend = options.backend;
      prevCallerBackend?.dispose?.();
      if (this.disposing || this.sessionId !== mySession) return timeline;
    }
    const callerBackend = this.callerBackend;

    if (
      (!AudioCtx && !this.audioContext) ||
      (this.audioContext && this.audioContext.state === 'closed') ||
      (timeline.events.length === 0 && timeline.totalDurationSec <= 0)
    ) {
      options.onEnd?.();
      return timeline;
    }

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = this.audioContext ?? new AudioCtx!();
    }
    const ctx = this.ctx;
    const sessionPlaying = () => this.playing && this.sessionId === mySession;
    this.resetState(true, options.onActiveEvents ?? null, timeline.totalDurationSec, rate);

    const volume = clampFinite(options.volume, 0.02, 1) ?? 0.35;
    const waveform = options.waveform ?? 'piano';
    const soundMode: AudioSoundMode =
      options.sound ?? (waveform === 'triangle' || waveform === 'sine' ? 'felt' : 'grand');
    const timeoutMs = clampFinite(options.sampleTimeoutMs, 50, 30_000) ?? DEFAULT_SAMPLE_TIMEOUT_MS;
    const { scheduled, onsetGroups } = buildScheduledNotes(timeline, rate, Boolean(options.onEvent));
    let nextOnsetIdx = 0;

    const stepTick = (rawElapsed: number): void => {
      if (!sessionPlaying()) return;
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
          if (!sessionPlaying()) return;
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
        // Preserve activeNodes / masterGain / sessionBackend so natural release tails and
        // reverb decay cleanly; explicit stop(), dispose(), or a new play() fades them out.
        options.onEnd?.();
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
        const activeIds = Array.from(activeSet).sort();
        const activeKey = activeIds.join('\u0000');
        if (activeKey !== this.prevActiveKey) {
          this.prevActiveKey = activeKey;
          this.activeCallback(activeIds, elapsed);
        }
      }
    };

    const abortUnstartedSession = (): void => {
      if (!sessionPlaying()) return;
      const cb = this.activeCallback;
      const masterGain = this.masterGain;
      this.stopInternal(false);
      masterGain?.disconnect();
      cb?.([], 0);
      if (this.sessionId !== mySession + 1) return;
      options.onEnd?.();
    };

    const startClockedPlayback = (
      activeBackend: AudioVoiceBackend | undefined,
      useFelt: boolean,
    ): void => {
      if (!sessionPlaying()) return;
      if (ctx.state !== 'running') {
        abortUnstartedSession();
        return;
      }
      try {
        if (activeBackend && activeBackend !== callerBackend) {
          this.sessionBackend = activeBackend;
        }
        const baseStart = ctx.currentTime + 0.05;
        this.baseStart = baseStart;

        if (scheduled.length > 0) {
          let dest: AudioNode;
          if (useFelt && !activeBackend) {
            const bus = buildFeltMasterBus(ctx, volume);
            this.masterGain = bus.masterGain;
            dest = bus.input;
          } else {
            const compressor = ctx.createDynamicsCompressor();
            compressor.threshold.value = -14;
            compressor.ratio.value = 4;
            const masterGain = ctx.createGain();
            this.masterGain = masterGain;
            masterGain.gain.value = volume;
            if (isFn(ctx.createWaveShaper)) {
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
            dest = compressor;
          }

          for (const item of scheduled) {
            if (!sessionPlaying()) return;
            this.scheduleNote(
              ctx,
              dest,
              baseStart + item.offsetSec,
              item.ev,
              waveform,
              rate,
              item.durationSec,
              item.velocity,
              activeBackend,
              useFelt,
            );
            if (!sessionPlaying()) return;
          }
        }

        if (!sessionPlaying()) return;
        const tick = (): void => stepTick((ctx.currentTime - baseStart) * rate);
        const raf = isFn(globalThis.requestAnimationFrame) ? globalThis.requestAnimationFrame : null;
        const tickFromClock = (): void => {
          this.rafId = null;
          if (!sessionPlaying() || ctx.state !== 'running') return;
          tick();
          if (sessionPlaying() && raf) this.rafId = raf(tickFromClock);
        };

        if (raf) this.rafId = raf(tickFromClock);

        this.pollTimer = globalThis.setInterval(() => {
          if (!sessionPlaying()) return;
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

    const ensureRunningThen = (onReady: () => void): void => {
      if (ctx.state === 'running') {
        onReady();
        return;
      }
      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        let settled = false;
        const resumeDeadline = Math.max(timeoutMs, DEFAULT_SAMPLE_TIMEOUT_MS);
        const myResumeTimer = globalThis.setTimeout(() => {
          if (this.resumeTimer === myResumeTimer) this.resumeTimer = null;
          if (settled || !sessionPlaying()) return;
          settled = true;
          abortUnstartedSession();
        }, resumeDeadline);
        this.resumeTimer = myResumeTimer;

        const clearResume = () => {
          globalThis.clearTimeout(myResumeTimer);
          if (this.resumeTimer === myResumeTimer) this.resumeTimer = null;
        };

        void Promise.resolve(ctx.resume()).then(
          () => {
            clearResume();
            if (settled || !sessionPlaying()) return;
            settled = true;
            onReady();
          },
          () => {
            clearResume();
            if (settled || !sessionPlaying()) return;
            settled = true;
            abortUnstartedSession();
          },
        );
        return;
      }
      abortUnstartedSession();
    };

    // 1. Caller-supplied custom backend: never touch built-in sampled piano.
    if (callerBackend) {
      ensureRunningThen(() => startClockedPlayback(callerBackend, false));
      return timeline;
    }

    // 2. Explicit basic oscillator waveforms ('triangle' | 'sine').
    if (waveform === 'triangle' || waveform === 'sine') {
      ensureRunningThen(() => startClockedPlayback(undefined, false));
      return timeline;
    }

    // 3. Explicit offline Felt Piano mode.
    if (soundMode === 'felt') {
      emitSafe(options.onSoundState, 'felt');
      if (!sessionPlaying()) return timeline;
      ensureRunningThen(() => startClockedPlayback(undefined, true));
      return timeline;
    }

    // 4. Default 'grand' sampled piano mode with capability check, breaker, and Felt fallback.
    const fetcher = options.sampleFetcher ?? this.defaultSampleFetcher;
    if (!fetcher || !isSamplePlaybackSupported(ctx)) {
      emitSafe(options.onSoundState, 'felt');
      if (!sessionPlaying()) return timeline;
      ensureRunningThen(() => startClockedPlayback(undefined, true));
      return timeline;
    }

    const baseUrl = normalizeSampleBaseUrl(options.sampleBaseUrl);
    if (isSampledPianoUnavailable(baseUrl, fetcher)) {
      emitSafe(options.onSoundState, 'fallback');
      if (!sessionPlaying()) return timeline;
      ensureRunningThen(() => startClockedPlayback(undefined, true));
      return timeline;
    }

    emitSafe(options.onSoundState, 'loading');
    if (!sessionPlaying()) return timeline;

    const loadController = new AbortController();
    this.pendingLoad = loadController;
    const samplePromise = prepareSampledPiano(
      ctx,
      scheduled.map(item => ({ midi: item.ev.midi, velocity: item.velocity })),
      { baseUrl, fetcher, timeoutMs, signal: loadController.signal },
    );
    // Prevent unhandled rejections if the session aborts before resume settles.
    void samplePromise.catch(() => {});

    ensureRunningThen(() => {
      void samplePromise.then(
        sampledBackend => {
          if (this.pendingLoad === loadController) this.pendingLoad = null;
          if (!sessionPlaying()) {
            sampledBackend.dispose?.();
            return;
          }
          if (ctx.state !== 'running') {
            sampledBackend.dispose?.();
            abortUnstartedSession();
            return;
          }
          emitSafe(options.onSoundState, 'grand');
          if (!sessionPlaying()) {
            sampledBackend.dispose?.();
            return;
          }
          startClockedPlayback(sampledBackend, false);
        },
        () => {
          if (this.pendingLoad === loadController) this.pendingLoad = null;
          if (!sessionPlaying()) return;
          if (ctx.state !== 'running') {
            abortUnstartedSession();
            return;
          }
          emitSafe(options.onSoundState, 'fallback');
          if (!sessionPlaying()) return;
          startClockedPlayback(undefined, true);
        },
      );
    });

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
        const backend = this.callerBackend;
        this.callerBackend = undefined;
        backend?.dispose?.();
      } finally {
        this.disposing = false;
        if (ctx && ctx !== this.audioContext && isFn(ctx.close) && ctx.state !== 'closed') {
          void Promise.resolve(ctx.close()).catch(() => {});
        }
      }
    }
  }

  private resetState(
    playing: boolean,
    cb: ((activeEventIds: readonly string[], elapsedSec: number) => void) | null,
    totalDurationSec: number,
    rate = this.playbackRate,
  ): void {
    this.playing = playing;
    this.activeCallback = cb;
    this.baseStart = null;
    this.playbackRate = rate;
    this.lastElapsedSec = 0;
    this.lastTotalDurationSec = totalDurationSec;
    this.prevActiveKey = '';
  }

  private stopInternal(emitCallback: boolean, preserveSessionId?: number): void {
    const wasPlaying = this.playing;
    const cb = this.activeCallback;
    const elapsed = Math.max(
      0,
      Math.min(
        this.lastTotalDurationSec,
        this.baseStart !== null && this.ctx
          ? (this.ctx.currentTime - this.baseStart) * this.playbackRate
          : this.lastElapsedSec,
      ),
    );

    if (preserveSessionId === undefined) {
      this.sessionId += 1;
    }
    this.resetState(false, null, 0);
    this.clearClockLoops();

    // Detach all owned session resources BEFORE invoking any external abort/stop/dispose hooks
    // so a reentrant play() inside a hook never gets its new nodes/timers clobbered.
    const prevCtx = this.ctx;
    const pending = this.pendingLoad;
    this.pendingLoad = null;
    const masterGain = this.masterGain;
    this.masterGain = null;
    const activeBackend = this.sessionBackend ?? this.callerBackend;
    const ownedSessionBackend = this.sessionBackend;
    this.sessionBackend = undefined;
    const prevNodes = this.activeNodes;
    this.activeNodes = [];

    pending?.abort();

    if (prevCtx && masterGain) {
      const now = prevCtx.currentTime;
      try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(0, now, 0.015);
      } catch {
        // Ignore already-closed context errors.
      }
      try {
        activeBackend?.stopAll?.(prevCtx);
      } catch {
        // A failed backend must not interrupt session cleanup.
      }
    }
    ownedSessionBackend?.dispose?.();

    for (const node of prevNodes) {
      try {
        node.stop(prevCtx ? prevCtx.currentTime + 0.03 : 0);
      } catch {
        // Ignore already stopped sources.
      }
    }

    if (emitCallback && wasPlaying) {
      cb?.([], elapsed);
    }
  }

  private clearClockLoops(): void {
    if (this.rafId !== null) {
      if (isFn(globalThis.cancelAnimationFrame)) globalThis.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.pollTimer !== null) {
      globalThis.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.resumeTimer !== null) {
      globalThis.clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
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
    safeVel: number,
    backend: AudioVoiceBackend | undefined,
    useFelt: boolean,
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

    const env = backend || useFelt ? null : ctx.createGain();
    const contour = backend?.sharedOutput ? undefined : ev.gainContour;
    const hasContour =
      contour !== undefined &&
      contour.length > 0 &&
      (contour.length > 1 || Math.abs(contour[0]!.multiplier - 1) > 1e-6);

    let noteOut: AudioNode = dest;
    if (hasContour) {
      const contourGain = ctx.createGain();
      const cg = contourGain.gain;
      const clampMult = (m: number): number => (Number.isFinite(m) ? Math.max(0.01, m) : 1);
      const pt0 = contour[0]!;
      let prevOffset = Number.isFinite(pt0.offsetSec) ? Math.max(0, pt0.offsetSec) : 0;
      cg.setValueAtTime(clampMult(pt0.multiplier), startTime + prevOffset / rate);
      for (let i = 1; i < contour.length; i++) {
        const pt = contour[i]!;
        if (!Number.isFinite(pt.offsetSec) || pt.offsetSec < 0) continue;
        const time = startTime + pt.offsetSec / rate;
        if (Math.abs(pt.offsetSec - prevOffset) <= 1e-9) {
          cg.setValueAtTime(clampMult(pt.multiplier), time);
        } else {
          cg.linearRampToValueAtTime(clampMult(pt.multiplier), time);
          prevOffset = pt.offsetSec;
        }
      }
      contourGain.connect(dest);
      noteOut = contourGain;
    }

    if (backend) {
      backend.noteOn(ctx, noteOut, {
        midi: ev.midi,
        frequencyHz: ev.frequencyHz,
        startTime,
        durationSec,
        velocity: safeVel,
        sustainVelocity: ev.sustainVelocity,
        isGrace: ev.isGrace,
      });
      return;
    }

    if (useFelt) {
      scheduleFeltNote(ctx, noteOut, startTime, ev, rate, durationSec, safeVel, this.activeNodes);
      return;
    }

    const dur = ev.isGrace
      ? durationSec * 0.72
      : Math.max(0.004 / rate, durationSec * (ev.sustainVelocity === undefined ? 0.96 : 1));
    const attack = Math.min(ev.isGrace ? 0.004 : 0.008, dur * 0.25);
    const release = ev.isGrace
      ? Math.max(0, durationSec - dur)
      : Math.min(0.06, Math.max(0.004, dur * 0.28));
    const attackEnd = startTime + attack;
    const noteEnd = startTime + dur;
    const stopTime = noteEnd + release;
    const peakGain = 0.24 * safeVel;

    const gain = env!.gain;
    gain.setValueAtTime(0.0001, startTime);
    gain.linearRampToValueAtTime(peakGain, attackEnd);
    const safeSustainVel = clampFinite(ev.sustainVelocity, 0.01, 1);
    if (safeSustainVel !== undefined) {
      const sustainGain = 0.24 * safeSustainVel;
      const dropTime = Math.min(noteEnd, attackEnd + Math.min(0.04, dur * 0.25));
      if (dropTime > attackEnd) gain.linearRampToValueAtTime(sustainGain, dropTime);
      else gain.setValueAtTime(sustainGain, attackEnd);
      if (noteEnd > dropTime) {
        gain.exponentialRampToValueAtTime(Math.max(0.0005, sustainGain * 0.85), noteEnd);
      }
    } else {
      gain.exponentialRampToValueAtTime(Math.max(0.0005, peakGain * 0.45), noteEnd);
    }
    gain.exponentialRampToValueAtTime(0.0001, stopTime);

    env!.connect(noteOut);
    const osc = ctx.createOscillator();
    osc.type = waveform === 'sine' ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(ev.frequencyHz, startTime);
    osc.connect(env!);
    osc.start(startTime);
    osc.stop(stopTime + 0.02);
    this.activeNodes.push(osc);
  }
}

export function playScore(scoreOrDsl: ScoreIR | string, options: AudioPlayerOptions = {}): NotulaPlayer {
  const player = new NotulaPlayer();
  player.play(scoreOrDsl, options);
  return player;
}
