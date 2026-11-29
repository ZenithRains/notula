import { clamp, clampFinite } from '../core/number.js';
import type { AudioNoteEvent } from './timeline.js';

interface FeltContextAssets {
  wave?: PeriodicWave;
  hammer?: AudioBuffer;
  reverb?: AudioBuffer;
}

export interface FeltMasterBus {
  readonly input: AudioNode;
  readonly masterGain: GainNode;
  readonly compressor: DynamicsCompressorNode;
}

const feltAssets = new WeakMap<AudioContext, FeltContextAssets>();
const isFn = (v: unknown): v is (...args: never[]) => unknown => typeof v === 'function';

function nextRand(state: { s: number }): number {
  state.s = (Math.imul(state.s, 1664525) + 1013904223) >>> 0;
  return state.s / 2147483648 - 1;
}

function getFeltAssets(ctx: AudioContext): FeltContextAssets {
  let assets = feltAssets.get(ctx);
  if (assets) return assets;
  assets = {};
  const sampleRate = clampFinite(ctx.sampleRate, 8000, 192000) ?? 48000;

  if (isFn(ctx.createPeriodicWave)) {
    assets.wave = ctx.createPeriodicWave(
      new Float32Array(8),
      Float32Array.of(0, 1.0, 0.42, 0.20, 0.09, 0.04, 0.018, 0.008),
    );
  }

  if (isFn(ctx.createBuffer) && isFn(ctx.createBufferSource)) {
    const hammerLen = Math.max(64, Math.round(sampleRate * 0.018));
    const hammer = ctx.createBuffer(1, hammerLen, sampleRate);
    const data = hammer.getChannelData(0);
    const rng = { s: 0x9e3779b9 };
    let lp = 0;
    for (let i = 0; i < hammerLen; i++) {
      const t = i / hammerLen;
      const env = Math.sin(Math.PI * Math.min(1, t * 3.5)) * Math.pow(1 - t, 1.8);
      lp += (nextRand(rng) - lp) * 0.38;
      data[i] = lp * env;
    }
    assets.hammer = hammer;
  }

  if (isFn(ctx.createConvolver) && isFn(ctx.createBuffer)) {
    const irLen = Math.max(256, Math.round(sampleRate * 1.6));
    const reverb = ctx.createBuffer(2, irLen, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = reverb.getChannelData(ch);
      const rng = { s: ch === 0 ? 0x13579bdf : 0x2468ace1 };
      let lp1 = 0;
      let lp2 = 0;
      for (let i = 0; i < irLen; i++) {
        const tSec = i / sampleRate;
        const preFade = Math.min(1, tSec / 0.018);
        const decay = 0.65 * Math.exp(-tSec * 3.8) + 0.35 * Math.exp(-tSec * 1.7);
        const damp = Math.min(0.94, 0.62 + tSec * 0.22);
        const alpha = 1 - damp;
        lp1 += (nextRand(rng) - lp1) * alpha;
        lp2 += (lp1 - lp2) * alpha;
        data[i] = lp2 * decay * preFade;
      }
    }
    assets.reverb = reverb;
  }

  feltAssets.set(ctx, assets);
  return assets;
}

export function buildFeltMasterBus(ctx: AudioContext, volume: number): FeltMasterBus {
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.ratio.value = 3.5;

  const masterGain = ctx.createGain();
  masterGain.gain.value = volume;
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  let input: AudioNode = compressor;
  const assets = getFeltAssets(ctx);
  if (assets.reverb && isFn(ctx.createConvolver)) {
    const wet = 0.22;
    const split = ctx.createGain();
    const dryGain = ctx.createGain();
    dryGain.gain.value = 1 - wet * 0.35;
    const wetGain = ctx.createGain();
    wetGain.gain.value = wet * 1.15;
    const convolver = ctx.createConvolver();
    convolver.buffer = assets.reverb;
    split.connect(dryGain);
    dryGain.connect(compressor);
    split.connect(convolver);
    convolver.connect(wetGain);
    wetGain.connect(compressor);
    input = split;
  }

  if (isFn(ctx.createBiquadFilter)) {
    const lowShelf = ctx.createBiquadFilter();
    lowShelf.type = 'lowshelf';
    lowShelf.frequency.value = 185;
    if (lowShelf.gain) lowShelf.gain.value = 2.2;

    const midDip = ctx.createBiquadFilter();
    midDip.type = 'peaking';
    midDip.frequency.value = 3200;
    if (midDip.Q) midDip.Q.value = 1.0;
    if (midDip.gain) midDip.gain.value = -3.2;

    const highShelf = ctx.createBiquadFilter();
    highShelf.type = 'highshelf';
    highShelf.frequency.value = 6500;
    if (highShelf.gain) highShelf.gain.value = -1.5;

    lowShelf.connect(midDip);
    midDip.connect(highShelf);
    highShelf.connect(input);
    input = lowShelf;
  }

  return { input, masterGain, compressor };
}

function setDetunedFreq(osc: OscillatorNode, frequency: number, cents: number, startTime: number): void {
  if (osc.detune && isFn(osc.detune.setValueAtTime)) {
    osc.frequency.setValueAtTime(frequency, startTime);
    osc.detune.setValueAtTime(cents, startTime);
  } else {
    osc.frequency.setValueAtTime(frequency * Math.pow(2, cents / 1200), startTime);
  }
}

export function scheduleFeltNote(
  ctx: AudioContext,
  dest: AudioNode,
  startTime: number,
  ev: AudioNoteEvent,
  rate: number,
  durationSec: number,
  safeVel: number,
  activeNodes: AudioScheduledSourceNode[],
): void {
  const assets = getFeltAssets(ctx);
  const reg = clamp((ev.midi - 24) / 72, 0, 1);
  const dur = ev.isGrace
    ? durationSec * 0.72
    : Math.max(0.004 / rate, durationSec * (ev.sustainVelocity === undefined ? 0.96 : 1));
  const hash = Math.imul(ev.midi * 1009 + Math.round(ev.startSec * 1000), 2654435761) >>> 24;
  const effVel = clamp(safeVel * (0.98 + 0.04 * hash / 255), 0.01, 1);
  const attack = ev.isGrace
    ? Math.min(0.004, dur * 0.25)
    : Math.min(dur * 0.25, 0.006 + (1 - effVel) * 0.009);
  const naturalDecay = 4.6 - reg * 3.1;
  const release = ev.isGrace
    ? Math.max(0.06, durationSec - dur)
    : Math.max(0.16, Math.min(0.42, 0.22 + (1 - reg) * 0.20));
  const attackEnd = startTime + attack;
  const noteEnd = startTime + dur;
  const stopTime = noteEnd + release;
  const peakGain = 0.24 * effVel;

  const env = ctx.createGain();
  const gain = env.gain;
  gain.setValueAtTime(0.0001, startTime);
  gain.linearRampToValueAtTime(peakGain, attackEnd);
  const safeSustainVel = clampFinite(ev.sustainVelocity, 0.01, 1);
  if (safeSustainVel !== undefined) {
    const sustainGain = 0.24 * safeSustainVel;
    const dropTime = Math.min(noteEnd, attackEnd + Math.min(0.04, dur * 0.25));
    if (dropTime > attackEnd) gain.linearRampToValueAtTime(sustainGain, dropTime);
    else gain.setValueAtTime(sustainGain, attackEnd);
    if (noteEnd > dropTime) {
      const endLevel = sustainGain * Math.exp(-(noteEnd - dropTime) / Math.max(0.4, naturalDecay));
      gain.exponentialRampToValueAtTime(Math.max(0.0005, endLevel), noteEnd);
    }
  } else {
    const stage1Time = attackEnd + Math.min(0.16, dur * 0.35);
    const bodyLevel = Math.max(0.0005, peakGain * (0.58 - reg * 0.12));
    if (stage1Time > attackEnd && stage1Time < noteEnd) {
      gain.exponentialRampToValueAtTime(bodyLevel, stage1Time);
      const endLevel = bodyLevel * Math.exp(-(noteEnd - stage1Time) / Math.max(0.4, naturalDecay));
      gain.exponentialRampToValueAtTime(Math.max(0.0005, endLevel), noteEnd);
    } else {
      const endLevel = peakGain * Math.exp(-dur / Math.max(0.4, naturalDecay));
      gain.exponentialRampToValueAtTime(Math.max(0.0005, endLevel), noteEnd);
    }
  }
  gain.exponentialRampToValueAtTime(0.0001, stopTime);

  let noteOut: AudioNode = dest;
  if (isFn(ctx.createStereoPanner)) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = (reg - 0.5) * 0.55;
    panner.connect(dest);
    noteOut = panner;
  }
  env.connect(noteOut);

  const sampleRate = clampFinite(ctx.sampleRate, 8000, 192000) ?? 48000;
  const baseCut = 1900;
  const startCut = Math.min(sampleRate * 0.42, baseCut * (0.65 + effVel * 0.85) * (0.75 + reg * 0.55));
  const endCut = Math.max(320, Math.min(startCut, baseCut * (0.34 + reg * 0.26)));
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  if (filter.Q) filter.Q.value = 0.7;
  filter.frequency.setValueAtTime(startCut, startTime);
  filter.frequency.exponentialRampToValueAtTime(endCut, startTime + Math.min(dur + 0.2, 0.55));
  filter.connect(env);

  const oscA = ctx.createOscillator();
  if (assets.wave && isFn(oscA.setPeriodicWave)) oscA.setPeriodicWave(assets.wave);
  else oscA.type = 'triangle';
  setDetunedFreq(oscA, ev.frequencyHz, -1.8, startTime);
  oscA.connect(filter);
  oscA.start(startTime);
  oscA.stop(stopTime + 0.02);

  const oscB = ctx.createOscillator();
  const oscBGain = ctx.createGain();
  oscBGain.gain.value = 0.78;
  if (assets.wave && isFn(oscB.setPeriodicWave)) oscB.setPeriodicWave(assets.wave);
  else oscB.type = 'triangle';
  setDetunedFreq(oscB, ev.frequencyHz, 1.8, startTime);
  oscB.connect(oscBGain);
  oscBGain.connect(filter);
  oscB.start(startTime);
  oscB.stop(stopTime + 0.02);

  const overtone = ctx.createOscillator();
  const overtoneGain = ctx.createGain();
  overtone.type = 'sine';
  overtone.frequency.setValueAtTime(ev.frequencyHz * (2.002 + reg * 0.008), startTime);
  overtoneGain.gain.setValueAtTime(0.14 * effVel, startTime);
  overtoneGain.gain.exponentialRampToValueAtTime(0.0005, startTime + Math.min(0.45, Math.max(0.08, dur * 0.6)));
  overtone.connect(overtoneGain);
  overtoneGain.connect(filter);
  overtone.start(startTime);
  overtone.stop(stopTime + 0.02);

  activeNodes.push(oscA, oscB, overtone);

  if (assets.hammer && isFn(ctx.createBufferSource)) {
    const hammerSrc = ctx.createBufferSource();
    hammerSrc.buffer = assets.hammer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(650 + reg * 1100 + effVel * 400, startTime);
    if (bp.Q) bp.Q.value = 1.1;
    const hammerGain = ctx.createGain();
    hammerGain.gain.setValueAtTime(0.16 * effVel * effVel, startTime);
    hammerSrc.connect(bp);
    bp.connect(hammerGain);
    hammerGain.connect(noteOut);
    hammerSrc.start(startTime);
    hammerSrc.stop(startTime + 0.025);
    activeNodes.push(hammerSrc);
  }
}
