import { parse } from '../dsl/parser.js';
import { analyze } from '../ir/analyze.js';
import type { ScoreIR } from '../ir/types.js';
import { buildPlaybackTimeline, type AudioNoteEvent, type PlaybackTimeline } from './timeline.js';

export interface AudioPlayerOptions {
  readonly bpm?: number;
  readonly expandRepeats?: boolean;
  readonly waveform?: 'piano' | 'triangle' | 'sine';
  readonly volume?: number; // 0..1, default 0.35
  readonly onEvent?: (activeEventIds: readonly string[], elapsedSec: number) => void;
  readonly onEnd?: () => void;
}

export class NotulaPlayer {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private activeNodes: Array<{ osc: OscillatorNode; gain: GainNode }> = [];
  private timers: number[] = [];
  private playing = false;

  isPlaying(): boolean {
    return this.playing;
  }

  play(scoreOrDsl: ScoreIR | string, options: AudioPlayerOptions = {}): PlaybackTimeline {
    this.stop();

    const ir = typeof scoreOrDsl === 'string' ? analyze(parse(scoreOrDsl)) : scoreOrDsl;
    const bpm =
      options.bpm !== undefined && Number.isFinite(options.bpm)
        ? Math.max(10, Math.min(600, options.bpm))
        : undefined;
    const timeline = buildPlaybackTimeline(ir, {
      bpm,
      expandRepeats: options.expandRepeats,
    });

    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext ??
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        : undefined;

    if (!AudioCtx || (timeline.events.length === 0 && timeline.totalDurationSec <= 0)) {
      options.onEnd?.();
      return timeline;
    }

    if (timeline.events.length === 0) {
      this.playing = true;
      const endTid = globalThis.setTimeout(
        () => {
          if (!this.playing) return;
          this.playing = false;
          this.activeNodes = [];
          options.onEnd?.();
        },
        Math.ceil((timeline.totalDurationSec + 0.05) * 1000)
      );
      this.timers.push(endTid as unknown as number);
      return timeline;
    }

    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx();
    }
    const ctx = this.ctx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.ratio.value = 4;
    const masterGain = ctx.createGain();
    const volume =
      options.volume !== undefined && Number.isFinite(options.volume)
        ? Math.max(0.02, Math.min(1, options.volume))
        : 0.35;
    masterGain.gain.value = volume;
    compressor.connect(masterGain);
    masterGain.connect(ctx.destination);
    this.masterGain = masterGain;

    const waveform = options.waveform ?? 'piano';
    const baseStart = ctx.currentTime + 0.05;
    this.playing = true;

    const byStartTime = new Map<number, AudioNoteEvent[]>();
    for (const ev of timeline.events) {
      this.scheduleNote(ctx, compressor, baseStart + ev.startSec, ev, waveform);
      const tKey = Math.round(ev.startSec * 1000);
      const list = byStartTime.get(tKey) ?? [];
      list.push(ev);
      byStartTime.set(tKey, list);
    }

    if (options.onEvent) {
      for (const [ms, group] of byStartTime.entries()) {
        const ids = Array.from(new Set(group.map((g) => g.eventId)));
        const tid = globalThis.setTimeout(() => {
          if (this.playing) options.onEvent?.(ids, ms / 1000);
        }, ms + 50);
        this.timers.push(tid as unknown as number);
      }
    }

    const endTid = globalThis.setTimeout(
      () => {
        if (!this.playing) return;
        this.playing = false;
        this.activeNodes = [];
        options.onEnd?.();
      },
      Math.ceil((timeline.totalDurationSec + 0.15) * 1000)
    );
    this.timers.push(endTid as unknown as number);

    return timeline;
  }

  stop(): void {
    this.playing = false;
    for (const tid of this.timers) {
      globalThis.clearTimeout(tid);
    }
    this.timers = [];

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      try {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0, now, 0.015);
      } catch {
        // Ignore already-closed context errors
      }
    }

    for (const node of this.activeNodes) {
      try {
        node.osc.stop(this.ctx ? this.ctx.currentTime + 0.03 : 0);
      } catch {
        // Ignore already stopped oscillators
      }
    }
    this.activeNodes = [];
  }

  private scheduleNote(
    ctx: AudioContext,
    dest: AudioNode,
    startTime: number,
    ev: AudioNoteEvent,
    waveform: 'piano' | 'triangle' | 'sine'
  ): void {
    if (
      !Number.isFinite(ev.frequencyHz) ||
      ev.frequencyHz <= 0 ||
      !Number.isFinite(ev.durationSec) ||
      !Number.isFinite(startTime)
    ) {
      return;
    }
    const dur = Math.max(
      0.004,
      ev.durationSec * (ev.sustainVelocity === undefined ? 0.96 : 1)
    );
    const attack = Math.min(0.008, dur * 0.25);
    const release = Math.min(0.06, Math.max(0.004, dur * 0.28));
    const stopTime = startTime + dur + release;
    const safeVel = Number.isFinite(ev.velocity) ? Math.max(0.01, Math.min(1, ev.velocity)) : 0.72;
    const peakGain = Math.min(0.32, 0.24 * safeVel);

    const env = ctx.createGain();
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
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2600, startTime);
      filter.frequency.exponentialRampToValueAtTime(1100, startTime + dur);
      filter.connect(env);
      env.connect(dest);

      const osc1 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.setValueAtTime(ev.frequencyHz, startTime);
      osc1.connect(filter);
      osc1.start(startTime);
      osc1.stop(stopTime + 0.02);

      const osc2 = ctx.createOscillator();
      const overtoneGain = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(ev.frequencyHz * 2, startTime);
      overtoneGain.gain.value = 0.22;
      osc2.connect(overtoneGain);
      overtoneGain.connect(filter);
      osc2.start(startTime);
      osc2.stop(stopTime + 0.02);

      this.activeNodes.push({ osc: osc1, gain: env }, { osc: osc2, gain: overtoneGain });
    } else {
      env.connect(dest);
      const osc = ctx.createOscillator();
      osc.type = waveform;
      osc.frequency.setValueAtTime(ev.frequencyHz, startTime);
      osc.connect(env);
      osc.start(startTime);
      osc.stop(stopTime + 0.02);
      this.activeNodes.push({ osc, gain: env });
    }
  }
}

export function playScore(scoreOrDsl: ScoreIR | string, options: AudioPlayerOptions = {}): NotulaPlayer {
  const player = new NotulaPlayer();
  player.play(scoreOrDsl, options);
  return player;
}
