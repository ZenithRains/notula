#!/usr/bin/env node
/**
 * Build the cross-platform single-file Steinway Grand Piano Audio Sprite (MP3).
 *
 * Source samples: public-domain SplendidGrandPiano (AKAI / kinwie) via smpldsnds mirror.
 * Output:
 *   - public/samples/piano-sprite.mp3 (website & Obsidian plugin asset; never shipped in npm dist-lib)
 *   - src/audio/piano-sprite-map.ts   (shared anchor MIDI -> sprite startSec / durationSec table)
 *
 * Requires macOS /usr/bin/afconvert and LAME (/opt/homebrew/bin/lame or `lame` on PATH).
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const BASE_URLS = [
  'https://cdn.jsdelivr.net/gh/smpldsnds/sfzinstruments-splendid-grand-piano@main/samples',
  'https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/samples',
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// 19 sparse MF anchor MIDIs covering the full 88-key piano (MIDI 21..108) with <= ±2 semitone pitch shift.
const ANCHOR_MIDIS = [
  23, 27, 31, 35, 40, 45, 50, 55, 60, 64, 69, 74, 79, 83, 88, 93, 98, 103, 107,
];

const SAMPLE_RATE = 44100;
const CHANNELS = 2;
const SLICE_MAX_SEC = 4.0;
const FADE_OUT_SEC = 0.15;
const GUARD_SILENCE_SEC = 0.06;
const MP3_BITRATE_KBPS = 56; // ~495 KB for ~72s full 44.1 kHz joint-stereo MP3

function midiToSpn(midi) {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 2}`;
}

function sampleNameForMidi(midi) {
  const prefix = midi === 108 ? 'PP' : midi >= 37 && midi <= 72 ? 'MF' : 'Mf';
  return `${prefix} ${midiToSpn(midi)}`;
}

async function fetchSampleM4a(name) {
  const encoded = encodeURIComponent(`${name}.m4a`);
  let lastErr;
  for (const base of BASE_URLS) {
    const url = `${base}/${encoded}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength < 1024) throw new Error(`Unexpected small payload (${buf.byteLength}B) for ${url}`);
      return buf;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error(`Failed to fetch sample ${name}`);
}

function parseWavInt16(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV header');
  }
  let offset = 12;
  let dataStart = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    offset += 8;
    if (id === 'data') {
      dataStart = offset;
      dataSize = Math.min(size, buf.length - offset);
      break;
    }
    offset += size + (size % 2);
  }
  if (dataStart < 0) throw new Error('WAV missing data chunk');
  const sampleCount = Math.floor(dataSize / 2);
  const out = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = buf.readInt16LE(dataStart + i * 2);
  }
  return out;
}

function encodeWavInt16(pcm, sampleRate, channels) {
  const dataBytes = pcm.length * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * channels * 2, 28);
  header.writeUInt16LE(channels * 2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  const body = Buffer.from(pcm.buffer, pcm.byteOffset, dataBytes);
  return Buffer.concat([header, body]);
}

function findFirstTransientFrame(pcm, channels, threshold = 200) {
  const frames = Math.floor(pcm.length / channels);
  for (let f = 0; f < frames; f++) {
    const l = Math.abs(pcm[f * channels]);
    const r = Math.abs(pcm[f * channels + 1]);
    if (l >= threshold || r >= threshold) return f;
  }
  return 0;
}

async function main() {
  const workDir = mkdtempSync(join(tmpdir(), 'notula-piano-sprite-'));
  try {
    const maxFrames = Math.round(SLICE_MAX_SEC * SAMPLE_RATE);
    const fadeFrames = Math.round(FADE_OUT_SEC * SAMPLE_RATE);
    const guardFrames = Math.round(GUARD_SILENCE_SEC * SAMPLE_RATE);

    /** @type {Array<{ midi: number; startSec: number; durationSec: number }>} */
    const entries = [];
    /** @type {Int16Array[]} */
    const chunks = [];
    let cursorFrames = 0;

    for (const midi of ANCHOR_MIDIS) {
      const name = sampleNameForMidi(midi);
      process.stdout.write(`Fetching ${name} (MIDI ${midi})... `);
      const m4aBytes = await fetchSampleM4a(name);
      const inPath = join(workDir, `m${midi}.m4a`);
      const wavPath = join(workDir, `m${midi}.wav`);
      writeFileSync(inPath, m4aBytes);

      execFileSync('/usr/bin/afconvert', [
        '-f', 'WAVE',
        '-d', `LEI16@${SAMPLE_RATE}`,
        '-c', String(CHANNELS),
        inPath,
        wavPath,
      ]);

      const raw = parseWavInt16(readFileSync(wavPath));
      const totalFrames = Math.floor(raw.length / CHANNELS);

      // Trim leading near-silence (below -58 dBFS) up to 40ms for crisp attacks.
      const maxTrim = Math.min(Math.round(0.04 * SAMPLE_RATE), totalFrames);
      const threshold = 40;
      let trimStart = 0;
      while (trimStart < maxTrim) {
        const l = Math.abs(raw[trimStart * CHANNELS]);
        const r = Math.abs(raw[trimStart * CHANNELS + 1]);
        if (l >= threshold || r >= threshold) break;
        trimStart++;
      }
      trimStart = Math.max(0, trimStart - Math.round(0.002 * SAMPLE_RATE));

      const sliceFrames = Math.min(maxFrames, Math.max(1, totalFrames - trimStart));
      const slice = new Int16Array(sliceFrames * CHANNELS);
      for (let f = 0; f < sliceFrames; f++) {
        let gain = 1;
        const fromEnd = sliceFrames - 1 - f;
        if (fromEnd < fadeFrames) {
          const t = fromEnd / fadeFrames;
          gain = 0.5 - 0.5 * Math.cos(Math.PI * t);
        }
        const srcIdx = (trimStart + f) * CHANNELS;
        const dstIdx = f * CHANNELS;
        slice[dstIdx] = Math.round(raw[srcIdx] * gain);
        slice[dstIdx + 1] = Math.round(raw[srcIdx + 1] * gain);
      }

      const startSec = Number((cursorFrames / SAMPLE_RATE).toFixed(4));
      const durationSec = Number((sliceFrames / SAMPLE_RATE).toFixed(4));
      entries.push({ midi, startSec, durationSec });
      chunks.push(slice);
      chunks.push(new Int16Array(guardFrames * CHANNELS));
      cursorFrames += sliceFrames + guardFrames;
      console.log(`ok (${durationSec}s @ ${startSec}s)`);
    }

    const combined = new Int16Array(cursorFrames * CHANNELS);
    let writeOffset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, writeOffset);
      writeOffset += chunk.length;
    }

    const combinedWavPath = join(workDir, 'piano-sprite.wav');
    writeFileSync(combinedWavPath, encodeWavInt16(combined, SAMPLE_RATE, CHANNELS));

    const outDir = resolve(ROOT, 'public/samples');
    mkdirSync(outDir, { recursive: true });
    const outMp3Path = join(outDir, 'piano-sprite.mp3');

    // Encode full 44.1 kHz cross-platform MP3 (100% supported across Linux/macOS/Windows Electron
    // & iOS/Android WebView) with LAME Info/Xing gapless priming tag intact.
    execFileSync('lame', [
      '-b', String(MP3_BITRATE_KBPS),
      '--resample', '44.1',
      '-m', 'j',
      '-q', '0',
      '--silent',
      combinedWavPath,
      outMp3Path,
    ]);

    // Round-trip decode via mpg123 (honors LAME gapless Info tag like Web Audio decodeAudioData)
    // to verify zero priming offset.
    const roundTripWavPath = join(workDir, 'roundtrip.wav');
    execFileSync('mpg123', ['-q', '-w', roundTripWavPath, outMp3Path]);
    const origTransient = findFirstTransientFrame(combined, CHANNELS);
    const decodedTransient = findFirstTransientFrame(parseWavInt16(readFileSync(roundTripWavPath)), CHANNELS);
    const primingDeltaSec = Math.max(0, (decodedTransient - origTransient) / SAMPLE_RATE);
    console.log(
      `\nMeasured gapless MP3 priming delta: ${decodedTransient - origTransient} frames (${(primingDeltaSec * 1000).toFixed(2)} ms)`
    );

    const adjustedEntries = entries.map((e) => ({
      midi: e.midi,
      startSec: Number((e.startSec + primingDeltaSec).toFixed(4)),
      durationSec: e.durationSec,
    }));

    const sizeBytes = statSync(outMp3Path).size;
    console.log(`Wrote ${outMp3Path} (${sizeBytes} bytes, ${(sizeBytes / 1024).toFixed(1)} KB)`);

    const mapPath = resolve(ROOT, 'src/audio/piano-sprite-map.ts');
    const mapSource = [
      '// Generated by scripts/build-piano-sprite.mjs — do not edit by hand.',
      'export interface PianoSpriteAnchor {',
      '  readonly midi: number;',
      '  readonly startSec: number;',
      '  readonly durationSec: number;',
      '}',
      '',
      'const RAW_ANCHORS: readonly (readonly [number, number, number])[] = [',
      ...adjustedEntries.map((e) => `  [${e.midi}, ${e.startSec}, ${e.durationSec}],`),
      '];',
      '',
      'export const PIANO_SPRITE_ANCHORS: readonly PianoSpriteAnchor[] = RAW_ANCHORS.map(',
      '  ([midi, startSec, durationSec]) => ({ midi, startSec, durationSec }),',
      ');',
      '',
    ].join('\n');
    writeFileSync(mapPath, mapSource, 'utf8');
    console.log(`Wrote ${mapPath} (${adjustedEntries.length} anchors)`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
