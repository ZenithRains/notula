import type { DynamicKind, PitchLetter } from './dsl/ast.js';

export function isSforzando(kind: DynamicKind): kind is 'sf' | 'sfz' | 'sffff' {
  return kind === 'sf' || kind === 'sfz' || kind === 'sffff';
}

export const STEADY_DYNAMIC_VELOCITIES: Readonly<Record<Exclude<DynamicKind, 'sf' | 'sfz' | 'sffff' | 'fp'>, number>> = {
  ppp: 0.24,
  pp: 0.34,
  p: 0.46,
  mp: 0.59,
  mf: 0.72,
  f: 0.84,
  ff: 0.94,
  fff: 1,
};

export function pushMapArray<K, V>(map: Map<K, V[]>, key: K, val: V): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(val);
}

export const LETTER_SEMITONE: Record<PitchLetter, number> = {
  c: 0,
  d: 2,
  e: 4,
  f: 5,
  g: 7,
  a: 9,
  b: 11,
};

export const LETTER_INDEX: Record<PitchLetter, number> = {
  c: 0,
  d: 1,
  e: 2,
  f: 3,
  g: 4,
  a: 5,
  b: 6,
};

export const SHARP_ORDER: readonly PitchLetter[] = ['f', 'c', 'g', 'd', 'a', 'e', 'b'];

export const FLAT_ORDER: readonly PitchLetter[] = ['b', 'e', 'a', 'd', 'g', 'c', 'f'];
