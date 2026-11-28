// SPDX-License-Identifier: MIT
import type { RenderOptions } from '../../src/index.js';

export const phase3Families = ['crossStaff', 'clusters', 'polyphony', 'longWrap'] as const;
export type Phase3Family = typeof phase3Families[number];

export function mulberry32(initial: number): () => number {
  let state = initial >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let bits = Math.imul(state ^ (state >>> 15), state | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 0x100000000;
  };
}

export interface Phase3Case {
  family: Phase3Family;
  seed: number;
  snippet: string;
  options: RenderOptions;
  expected: { measures: number; voices: number[][]; requireWrapped?: boolean };
}

const raw = String.raw;
const bars = (parts: readonly string[]) => parts.join(' | ') + ' |.';
const grand = (upper: string, lower: string, time = '2/4') => raw`\grandStaff {
  \staff { \clef treble \time ${time} ${upper} }
  \staff { \clef bass \time ${time} ${lower} }
}`;

export function phase3Case(family: Phase3Family, seed: number): Phase3Case {
  const random = mulberry32(seed);
  const count = (n: number) => Math.floor(random() * n);
  const pick = <T>(choices: readonly T[]) => choices[count(choices.length)]!;
  const options: RenderOptions = { maxWidth: 28 + count(17) };
  const score = (snippet: string, measures: number, voices: number[][], requireWrapped = false): Phase3Case =>
    ({ family, seed, snippet, options, expected: { measures, voices, requireWrapped } });
  const pitch = () => pick(["c'", "d'", "e'", "f'", "g'", "a'", "b'", "c''"]);
  const command = (name: string) => '\\' + name;
  const dyn = () => pick(['p', 'mf', 'ff', 'fff']);

  if (family === 'crossStaff') {
    const measures = 1 + count(4);
    const upper: string[] = [];
    const lower: string[] = [];
    for (let bar = 0; bar < measures; bar++) {
      const low = pick(['e', 'f', 'g', 'a', 'b', 'd,', "e'"]);
      const high = pick(["c'", "e'", "g'", "b'", "d''", 'f']);
      const otherLow = pick(['d', 'f', 'a', 'c,']);
      const otherHigh = pick(["d'", "f'", "a'", "c''"]);
      const chord = `<${low} ${high === low ? "g'" : high}>`;
      const pedal = count(2) ? raw`\sustainOn` : '';
      const release = pedal ? raw`\sustainOff` : '';
      switch (count(3)) {
        case 0:
          upper.push(raw`\staffUp ${otherHigh}32[ \staffDown ${otherLow}32 \staffUp ${otherHigh}32 ${pitch()}32] s8 s4`);
          lower.push(raw`\staffDown ${low}32[~ \staffUp ${low}32 ${high}32 \staffDown ${low}32] ${low}8${pedal}${command(dyn())} ${otherLow}4${release}`);
          break;
        case 1:
          upper.push(raw`\staffUp s8${command(dyn())}\< ${otherHigh}8 ${otherHigh}4\!`);
          lower.push(raw`\staffDown \tuplet 3/2 { ${chord}16[(${pedal} \staffUp ${high}16 \staffDown ${low}16]) } s8 ${otherLow}4${release}`);
          break;
        default:
          upper.push(raw`\staffUp ${otherHigh}16 ${pitch()}16 ${otherHigh}8 ${pitch()}4`);
          lower.push(raw`\staffDown ${low}16[(${pedal} ${chord}16 \staffUp ${high}16 \staffDown ${otherLow}16]) ${low}4${release}`);
      }
    }
    return score(grand(bars(upper), bars(lower)), measures, [upper.map(() => 1), lower.map(() => 1)]);
  }

  if (family === 'clusters') {
    const measures = 2 + count(3);
    const parts = Array.from({ length: measures }, () => {
      const alphabet = 'cdefgab';
      const start = count(7);
      const length = 4 + count(3);
      const notes = Array.from({ length }, (_, i) => {
        const index = start + i;
        return alphabet[index % 7] + pick(['', 'is', 'es']) + "'".repeat(1 + Math.floor(index / 7));
      });
      const tied = count(length - 1);
      const first = notes.map((note, i) => (i % 2 === 0 ? raw`\parenthesize ` : '') +
        note + (i === tied ? '~' : pick(['!', '?', ''])));
      const next = notes.slice();
      const last = next[length - 1]!;
      next[length - 1] = last.replace(/^[a-g](?:is|es)?/, letter => letter[0] + (letter.endsWith('is') ? 'es' : 'is'));
      const arp = pick(['arpeggio', 'arpeggioUp', 'arpeggioDown']);
      return raw`<${first.join(' ')}>8[${command(arp)} <${next.join(' ')}>8] ${pitch()}4`;
    });
    return score(raw`\clef treble \time 2/4 ${bars(parts)}`, measures, [parts.map(() => 1)]);
  }

  if (family === 'polyphony') {
    const measures = 3 + count(3);
    const melody = pick(["a''", "b''", "c'''", "d'''"]);
    const chord = pick(['C7b9', 'F#m7b5', 'Bbmaj7/D', 'E7/G#']);
    const degree = pick(['2', '#4', 'b6', '7']);
    const ornaments = pick(['turn', 'mordent', 'prall', 'trill']);
    const lead = pick(["c'", "e'", "g'", "c''"]);
    const counter = pick(["b", "d'", "a'", "e''"]);
    const opening = raw`|: << { \acciaccatura { e'16 f'16 } ${lead}16[ ${pitch()}16 ${lead}8] c'4\tremolo 16 }
      \\ { ${counter}8[ ${pitch()}8] d'4\sustainOn } >>`;
    const firstEnding = raw`\volta 1 \ottava 1 ${melody}8${command(ornaments)}\ch "${chord}"\deg "${degree}"^\bracket "Answer"
      a''8 g''4\bracketEnd\sustainOff \ottava 0 :|`;
    const last = raw`\volta 2 \grace { e''16 f''16 g''16 } ${pitch()}8${command(dyn())} e'8 d'4`;
    const extra = Array.from({ length: measures - 3 }, () => raw`${pitch()}8 c'8 e'4`);
    return score(raw`\clef treble \time 2/4 ${opening} ${firstEnding} ${bars([last, ...extra])}`,
      measures, [[2, ...Array<number>(measures - 1).fill(1)]]);
  }

  const measures = 12 + count(5);
  const parts = Array.from({ length: measures }, (_, i) => {
    if (i === 0) return raw`c'4(\bracket "Phrase" ${pitch()}4`;
    if (i === measures - 1) return raw`${pitch()}4 c'4)\bracketEnd`;
    if (i % 4 === 1) return raw`${pitch()}8. ${pitch()}16 ${pitch()}4`;
    if (i % 4 === 2) return raw`${pitch()}16[ ${pitch()}16 ${pitch()}8] ${pitch()}4`;
    if (i % 4 === 3) return raw`${pitch()}4\ch "${pick(['C', 'G7', 'Dm/F'])}" ${pitch()}4`;
    return raw`${pitch()}2`;
  });
  if (count(2)) {
    const bass = parts.map(() => pick(['c4 g,4', 'e4 c4', '<g, d>2', 'f,8 a,8 c4']));
    return score(grand(bars(parts), bars(bass)), measures, [parts.map(() => 1), bass.map(() => 1)], true);
  }
  return score(raw`\clef treble \time 2/4 ${bars(parts)}`, measures, [parts.map(() => 1)], true);
}
