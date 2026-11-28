// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { analyze, compile, parse, type RenderOptions } from '../src/index.js';
import { checkMicroInvariants, checkScoreInvariants } from './helpers/invariants.js';
import { mulberry32, phase3Case, phase3Families } from './helpers/phase3-cases.js';

const seed = 0x4e4f5455;

interface ScoreCase {
  snippet: string;
  options?: RenderOptions;
}

function generateScores(): Record<string, ScoreCase[]> {
  const random = mulberry32(seed);
  const pick = <T>(choices: readonly T[]): T => choices[Math.floor(random() * choices.length)]!;
  const clefs = ['treble', 'bass', 'alto', 'tenor', 'treble_8', 'bass_8'];
  const keys = ['c', 'g', 'd', 'f', 'bes', 'ees'];
  const pitches = ["c'", "d'", "e'", "f'", "g'", "a'", "b'", "c''"];
  const widths = [24, 32, 40, 52, undefined];
  const meters = [
    { time: '2/4', durations: ['8', '8', '4'] },
    { time: '3/4', durations: ['4.', '8', '4'] },
    { time: '4/4', durations: ['4', '8', '8', '2'] },
    { time: '6/8', durations: ['8', '8', '8', '4.'] },
    { time: 'C', durations: ['4', '4', '2'] },
    { time: 'C|', durations: ['2.', '4'] },
  ];

  function bars(count: number, makeBar: (index: number) => string): string {
    return Array.from({ length: count }, (_, index) => makeBar(index)).join(' | ') + ' |.';
  }

  function voiceBar(low = false): string {
    const shared = low ? pick(['c', 'd', 'e']) : pick(["c'", "d'", "e'"]);
    const [upper, lower, upperChord, lowerChord] = low
      ? ['cis?', 'des!', '<e fes g>', '<c d>']
      : ["cis'?", "des'!", "<e' fes' g'>", "<c' d'>"];
    const v1 = `${shared}4 ${upper}8.( ${upperChord}16) ${shared}4~ ${shared}4`;
    const v2 = `${shared}4 ${lower}8. ${lowerChord}16 g${low ? '' : "'"}2`;
    return String.raw`<< { ${v1} } \\ { ${v2} } >>`;
  }

  function polyphonyBars(count: number, low: boolean): string {
    // Each complete polyphony block closes its own measure.
    return Array.from({ length: count }, () => voiceBar(low)).join(' ') + ' |.';
  }

  function featureBars(count: number, firstFeature: number): string {
    const library = [
      () => String.raw`<cis'! d' fes'? g'>4. <cisis' d' feses' g'>8 <cis' des' f' a'>2`,
      () => String.raw`\tuplet 3/2 { ${pick(pitches)}8 ${pick(pitches)}8 ${pick(pitches)}8 }
        \tuplet 5/4 { ${pick(pitches)}16 ${pick(pitches)}16 ${pick(pitches)}16 ${pick(pitches)}16 ${pick(pitches)}16 } r2`,
      () => String.raw`\acciaccatura { ${pick(pitches)}16 } ${pick(pitches)}4(
        \grace { ${pick(pitches)}16 ${pick(pitches)}16 } ${pick(pitches)}4) ${pick(pitches)}2`,
      // The middle pitch of the first chord ties across the change to the top pitch.
      () => "<c' e'~ g'>4 <c' e' a'>4 <d' f' a'>4~ <d' f' a'>4",
      () => String.raw`c'4\trill d'4\prall e'4\mordent f'4\turn`,
      () => String.raw`\ottava 1 d'''4 e'''4 \ottava -1 c,4 d,4 \ottava 0`,
      () => String.raw`c'4\sustainOn\p d'4_"I" e'4_"V7/V" f'4\sustainOff`,
      () => String.raw`<d' f' a'>4\arpeggio <e' g' b'>4\arpeggioUp
        <f' a' c''>4\arpeggioDown ${pick(pitches)}4`,
      () => String.raw`${pick(pitches)}4\tremolo 8\breathe ${pick(pitches)}4\tremolo 16\caesura
        <c' e' g'>4\tremolo 16 r4`,
      () => String.raw`c'4\ch "${pick(['Em7', 'F#7b9/A#', 'Bbmaj7/D'])}"\deg "5"
        d'4_\deg "#4" e'4_"V^6_5/V" f'4\deg "b3"`,
      () => String.raw`c'4\bracket "A" d'4 e'4\bracketEnd f'4`,
      () => String.raw`c'4_\bracket "P" \parenthesize d'4 e'4\bracketEnd f'4`,
    ];
    return bars(count, index => library[index === 0 ? firstFeature : Math.floor(random() * library.length)]!());
  }

  const groups: Record<string, ScoreCase[]> = {
    display: [], polyphony: [], grandStaff: [], compact: [], combinations: [], spans: [],
  };
  const closureBars = (index: number) => {
    const pitch = pick(["c''", "d''", "e''", "f''"]);
    const shift = index % 2 ? -1 : 1;
    const bracket = index % 2 ? String.raw`_\bracket "Lower phrase"` : String.raw`\bracket "Upper phrase"`;
    return String.raw`\ottava ${shift} ${pitch}4${bracket}(\sustainOn e''2 ${pitch}4~ | \break
      ${pitch}4 f''4 g''2 | \break
      d''4 \parenthesize e''4 f''4) ${pitch}4\sustainOff\bracketEnd \ottava 0 |.`;
  };

  for (let index = 0; index < 24; index++) {
    const clef = clefs[index % clefs.length]!;
    const key = keys[(index + Math.floor(index / keys.length)) % keys.length]!;
    const meter = meters[(index + Math.floor(index / meters.length)) % meters.length]!;
    const count = 1 + index % 8;
    const maxWidth = widths[index % widths.length];
    const prefix = String.raw`\clef ${clef} \key ${key} \major`;
    const free = index % 4 === 0;
    const body = bars(count, bar => {
      const durations = free && bar % 2 === 0 ? ['16', '16', '8', '2.'] : meter.durations;
      return durations.map(duration => `${pick(pitches)}${duration}`).join(' ');
    });
    groups.display!.push({
      snippet: `${prefix} ${free ? String.raw`\cadenzaOn` : String.raw`\time ${meter.time}`} ${body}`,
      options: { maxWidth },
    });
    groups.polyphony!.push({
      snippet: String.raw`${prefix} \time 4/4 ${polyphonyBars(1 + index % 4, index % 2 === 0)}`,
      options: { maxWidth },
    });
    const grandCount = 2 + index % 3;
    groups.grandStaff!.push({
      snippet: String.raw`\grandStaff {
        \staff { \clef treble \time 4/4 ${polyphonyBars(grandCount, false)} }
        \staff { \clef bass \time 4/4 ${polyphonyBars(grandCount, true)} }
      }`,
      options: { maxWidth },
    });
    groups.compact!.push({
      snippet: String.raw`${prefix} \time 4/4 ${featureBars(1 + index % 3, index % 12)}`,
      options: { mode: 'compact', maxWidth },
    });
    groups.combinations!.push({
      snippet: String.raw`${prefix} \time 4/4 ${featureBars(2 + index % 4, index % 12)}`,
      options: { maxWidth },
    });

    const first = pick(pitches);
    const second = pick(pitches);
    const third = pick(pitches);
    groups.spans!.push({
      snippet: index % 3 === 0
        ? String.raw`\clef treble \time 4/4 \tempo "Mosso" 4 = ${88 + index}
          |: ${first}2 ${second}2 | \volta 1 ${third}1 :| \volta 2 ${first}1 ||`
        : String.raw`\clef treble \time 4/4 \tempo "Andante" 8. = ${56 + index} ${closureBars(index)}`,
      options: { maxWidth },
    });
  }
  return groups;
}

const seedLabel = `0x${seed.toString(16)}`;

describe('Notula deterministic score invariants', () => {
  const groups = generateScores();
  it('exercises wrapping, annotations and cross-system spans', () => {
    const snippets = Object.values(groups).flatMap(cases => cases.map(({ snippet }) => snippet));
    expect(new Set(snippets).size).toBeGreaterThanOrEqual(130);

    const grandStaff = groups.grandStaff![0]!;
    const grand = compile(grandStaff.snippet, grandStaff.options);
    expect(grand.layout.systems?.length).toBeGreaterThan(1);
    expect(grand.layout.items.some(item => item.role === 'brace')).toBe(true);
    expect(grand.ir.staves.every(staff => staff.measures.every(measure => measure.voices.length === 2))).toBe(true);

    const spanning = groups.spans![1]!;
    const span = compile(spanning.snippet, spanning.options);
    const staff = span.ir.staves[0]!;
    expect(span.layout.systems?.length).toBeGreaterThanOrEqual(3);
    expect(staff.analysisBrackets).toHaveLength(1);
    expect(staff.ottavas).toHaveLength(1);
    expect(staff.pedals).toHaveLength(2);
    expect(staff.ties).toHaveLength(1);
    expect(staff.slurs).toHaveLength(1);
    expect(span.layout.items.some(item => item.role === 'tempoGlyph')).toBe(true);

    const repeat = groups.spans![0]!;
    const volta = compile(repeat.snippet, repeat.options);
    expect(volta.layout.items.filter(item => item.role === 'voltaLabel')).toHaveLength(2);
  });

  let nextCaseIndex = 0;
  for (const [group, cases] of Object.entries(groups)) {
    const startIndex = nextCaseIndex;
    nextCaseIndex += cases.length;
    it(group, () => {
      const failures: string[] = [];
      cases.forEach(({ snippet, options }, index) => {
        const { p0, p1 } = checkScoreInvariants(snippet, options);
        const syntax = analyze(parse(snippet)).diagnostics;
        const violations = [...p0, ...p1, ...syntax.map(({ severity, code, message }) => ({
          level: severity, code, message,
        }))];
        if (violations.length) {
          failures.push(JSON.stringify({ caseIndex: startIndex + index, seed: seedLabel, options, violations, snippet }));
        }
      });
      expect(failures.length, failures.join('\n')).toBe(0);
    });
  }
});

describe('Notula deterministic micro invariants', () => {
  it('covers every height with a varied mix of tokens and expressions', () => {
    const random = mulberry32(seed);
    const families = [
      [String.raw`\note{8.}`, String.raw`\note{16..}`, String.raw`\rest{4.}`],
      [String.raw`\clef{alto}`, String.raw`\clef{bass}`, String.raw`\time{6/8}`],
      [String.raw`\rn{V^6_5/V}`, String.raw`\rn{bII}`, String.raw`\rn{iv^6}`],
      [String.raw`\deg{3}`, String.raw`\deg{#4}`, String.raw`\deg{b6}`],
      ['Bbm7/Eb', 'F#7b9/A#', 'Em7'],
      [String.raw`\pp`, String.raw`\fff`, String.raw`\fermata`, String.raw`\trill`],
      ['# bb n', String.raw`\breathe \caesura`, String.raw`\note{2} = 72`],
    ];
    const heights = [undefined, 1.2, 1.45, 1.6, 0, -1, NaN];
    const failures: string[] = [];
    const contexts = ['', '#', 'bb', 'G7', 'Dm/F', 'A', 'n'];
    const expressions = new Set<string>();
    heights.forEach((heightEm, h) => families.forEach((family, f) => {
      const token = family[Math.floor(random() * family.length)]!;
      const context = contexts[h]!;
      const snippet = context.length === 0 ? token : `${token} ${context}`;
      expressions.add(snippet);
      const { p0, p1 } = checkMicroInvariants(snippet, { heightEm });
      const violations = [...p0, ...p1];
      if (violations.length) {
        failures.push(JSON.stringify({
          caseIndex: h * families.length + f, seed: seedLabel, heightEm: String(heightEm), violations, snippet,
        }));
      }
    }));
    expect(expressions.size).toBeGreaterThanOrEqual(36);
    expect(failures.length, failures.join('\n')).toBe(0);
  });
});

describe('high-density stress combinations', () => {
  const adjacentChords = String.raw`\clef treble \time 2/4
    fis'8\ch "F#m7b5" b'8\ch "B7alt" a'8\deg "6" gis'8 |
    e''8\ch "Emaj9/G#" dis''8\ch "D#7b9" cis''8 b'8 |.`;
  const trebleStack = (peak: string) => String.raw`\clef treble \time 2/4
    |: e''4 fis''4 |
    \tempo "Con moto" 8 = 112 \volta 1 \ottava 1
    ${peak}8\trill\deg "5"\ch "F#m7b5"^\bracket "Upper answer"
    a''8\ch "B7alt" c'''4\bracketEnd \ottava 0 :|
    \volta 2 g''8\trill\deg "3"\ch "Emaj9" e''8 e''4 |.`;
  const bassStack = (dynamic: string) => String.raw`\clef bass \time 2/4
    << { c2 | e2 | d2 |. } \\ { f,2\sustainOn_"I"_\bracket "Bass"${dynamic} |
    <c, e,>2\sustainOff\bracketEnd | <g,, d,>2 |. } >>`;
  const denseAccidentals = (upper: string, lower: string) => String.raw`\clef treble \time 2/4
    << { ${upper}8. <eis' g' b'>16 <cis'' e'' gis''>4 |
         <dis' fis' ais'>8 <e' gis' b'>8 <cisis' d'' f''>4 |. }
    \\ { ${lower}8. <ees' ges' bes'>16 <des'' fes'' aes''>4 |
         <des' f' bes'>8 <ees' ges' bes'>8 <des' ees'' ges''>4 |. } >>`;

  const cases = [
    ...[24, 32].flatMap(maxWidth => [
      { name: 'adjacent long chord symbols', snippet: adjacentChords, maxWidth },
      ...["g''", "a''", "c'''"].map(peak => ({ name: `treble stack on ${peak}`, snippet: trebleStack(peak), maxWidth })),
      ...[String.raw`\ff`, String.raw`\fff`].map(dynamic => ({
        name: `low bass pedal and ${dynamic}`, snippet: bassStack(dynamic), maxWidth,
      })),
    ]),
    ...[
      ["<cis'! eis'? gis'!>", "<des'? fes'! aes'?>"],
      ["<cisis' d' fis'>", "<deses' ees' ges'>"],
      ["<cis''! d''? fisis''>", "<des''? ees'' ges''!>"],
      ["<bis dis' fis'!>", "<ces'! ees'? ges'>"],
    ].map(([upper, lower], index) => ({
      name: `dense accidentals voicing ${index + 1}`,
      snippet: denseAccidentals(upper!, lower!), maxWidth: 28,
    })),
  ];

  it.each(cases)('$name at $maxWidth sp', ({ snippet, maxWidth }) => {
    const { p0, p1 } = checkScoreInvariants(snippet, { maxWidth });
    const diagnostics = analyze(parse(snippet)).diagnostics;
    expect({ diagnostics, p0, p1 }, snippet).toEqual({ diagnostics: [], p0: [], p1: [] });
  });
});

describe('Phase 3 seeded engraving combinations', () => {
  it('accepts cross-staff ties curving past beam tips', () => {
    // The tie strips clear the beam even where their rectangular extents overlap.
    for (const seed of [0x4e4f54e6, 0x4e4f54f6, 0x4e4f5598]) {
      const { snippet, options, expected } = phase3Case('crossStaff', seed);
      const { p0, p1 } = checkScoreInvariants(snippet, options, { expected });
      expect({ p0, p1 }, `seed 0x${seed.toString(16)}\n${snippet}`).toEqual({ p0: [], p1: [] });
    }
  });

  const trialsPerFamily = 24;
  for (const [familyIndex, family] of phase3Families.entries()) {
    it(`${family} (${trialsPerFamily} seeds)`, () => {
      const failures: string[] = [];
      for (let trial = 0; trial < trialsPerFamily; trial++) {
        const trialSeed = (seed + familyIndex * 0x10000 + trial) >>> 0;
        const { snippet, options, expected } = phase3Case(family, trialSeed);
        const { p0, p1 } = checkScoreInvariants(snippet, options, { expected });
        if (p0.length || p1.length) {
          failures.push(JSON.stringify({ seed: `0x${trialSeed.toString(16)}`, options, p0, p1, snippet }));
        }
      }
      expect(failures.length, failures.join('\n')).toBe(0);
    });
  }
});
