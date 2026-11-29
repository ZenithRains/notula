import type { ScoreIR } from '../ir/types.js';
import { browserSampleFetcher } from './browser-fetch.js';
import {
  NotulaPlayer as TransportFreeNotulaPlayer,
  type AudioPlayerOptions,
  type AudioSoundMode,
  type AudioSoundState,
  type AudioVoiceBackend,
  type AudioVoiceNote,
} from './player.js';

export {
  buildPlaybackTimeline,
  midiToFrequency,
  type AudioNoteEvent,
  type GainContourPoint,
  type PlaybackTimeline,
  type PlaybackVisualSpan,
  type TimelineOptions,
} from './timeline.js';
export {
  type AudioPlayerOptions,
  type AudioSoundMode,
  type AudioSoundState,
  type AudioVoiceBackend,
  type AudioVoiceNote,
};
export {
  DEFAULT_SAMPLE_BASE_URL,
  type SampleFetcher,
  type SampleFetchResult,
} from './sampled-piano.js';
export {
  PIANO_SPRITE_ANCHORS,
  createPianoSpriteBackend,
  decodeBase64Audio,
  decodePianoSpriteBackend,
  getCachedPianoSpriteBackend,
  type PianoSpriteAnchor,
} from './piano-sprite.js';
export * from './highlight.js';

export class NotulaPlayer extends TransportFreeNotulaPlayer {
  constructor(audioContext?: AudioContext) {
    super(audioContext, browserSampleFetcher);
  }
}

export function playScore(
  scoreOrDsl: ScoreIR | string,
  options: AudioPlayerOptions = {},
): NotulaPlayer {
  const player = new NotulaPlayer();
  player.play(scoreOrDsl, options);
  return player;
}
