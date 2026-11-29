import { describe, expect, it } from 'vitest';
import { compile } from '../src/index.js';
import { fromLilypond } from '../src/lilypond/index.js';

const raw = String.raw;

// Original snippets model the recurring output patterns of each model.
const corpus = [
  {
    name: 'ChatGPT: named PianoStaff variables and score metadata',
    lilypond: raw`
      \version "2.24.3"
      \header { title = "Miniature" subtitle = "Two staves" }
      upper = \relative c' { \clef treble \time 4/4 c4 d e f | g1 }
      lower = \relative c { \clef bass \time 4/4 c2 g | c1 }
      \score {
        \new PianoStaff << \new Staff = "upper" \upper \new Staff = "lower" \lower >>
        \layout { }
        \midi { \tempo 4 = 84 }
      }`,
    measures: [2, 2], pitches: [[60, 62, 64, 65, 67], [48, 43, 48]],
  },
  {
    name: 'ChatGPT: GrandStaff with staff configuration and absolute pitches',
    lilypond: raw`
      \version "2.24.2"
      \paper { indent = 0 }
      \score {
        \new GrandStaff <<
          \new Staff \with { instrumentName = "Piano" } { \absolute { <c' e' g'>1 } }
          \new Staff { \clef "bass" c1 }
        >>
        \layout {} \midi {}
      }`,
    measures: [1, 1], pitches: [[60, 64, 67], [48]],
  },
  {
    name: 'ChatGPT: two named voices on the upper staff',
    lilypond: raw`
      \header { title = "Chorale study" }
      soprano = { \voiceOne e'1 }
      alto = { \voiceTwo c'1 }
      \score {
        \new PianoStaff <<
          \new Staff << \new Voice = "S" \soprano \new Voice = "A" \alto >>
          \new Staff { \clef bass c1 }
        >>
        \layout {} \midi {}
      }`,
    measures: [1, 1], pitches: [[64, 60], [48]], voices: 2,
  },
  {
    name: 'ChatGPT: root context, wrapped variables, rest and layout breaks',
    lilypond: raw`
      top = { \numericTimeSignature \time 3/4 c'2. | \break d'2. \bar "|." }
      bottom = { \time 3/4 \clef bass c2. | R2. \bar "|." }
      \score { \new PianoStaff = "keyboard" << \new Staff \top \new Staff \bottom >>
        \header { piece = "Practice" } \layout {} \midi {} }`,
    measures: [2, 2], pitches: [[60, 62], [48]], breakAfter: true, rests: 1,
  },
  {
    name: 'Claude: global headers merged with a single voice',
    lilypond: raw`
      global = { \key g \major \time 3/4 }
      right = \relative c' { g'4^\markup "Theme % A" \( a b\) | g2. }
      \new Staff = "solo" << \global \right >>`,
    measures: [2], pitches: [[67, 69, 71, 67]], key: 1, meter: '3/4', label: 'Theme % A', slurs: 1,
  },
  {
    name: 'Claude: shared headers hoisted past voices and tweaks preserve the chord',
    lilypond: raw`
      global = { \time 2/4 \key f \major }
      \score {
        \new Staff <<
          \new Voice { \voiceOne \once \override NoteHead.color = #red \tweak color #blue <f' a'>2^\markup { Motif A! } }
          \global
          \new Voice { \voiceTwo \revert Staff.NoteHead.color c'2 }
        >>
      }`,
    measures: [1], pitches: [[65, 69, 60]], key: -1, meter: '2/4', label: 'Motif A!', voices: 2,
  },
  {
    name: 'Claude: complete engraving and instrument property arguments',
    lilypond: raw`
      \new Staff {
        \set Staff.instrumentName = \markup { "First voice" }
        \set Staff.shortInstrumentName = "I"
        \set Staff.midiInstrument = #"acoustic grand"
        \set autoBeaming = ##f
        \override TextScript.extra-offset = #'(0 . 2)
        \override Staff.NoteHead.font-size = #-1.5
        \barNumberCheck #1
        \slurUp \slurDown \slurNeutral \tieUp \tieDown \dynamicUp \dynamicDown
        c'2^\markup { "弦楽 %} \\include" } \tweak font-size -2.5 d'2
        \defaultTimeSignature \noBreak \pageBreak \noPageBreak
      }`,
    measures: [1], pitches: [[60, 62]], label: raw`弦楽 %} \include`,
  },
  {
    name: 'Claude: third voice is omitted once with opaque quoted text',
    lilypond: raw`
      \new Staff <<
        { e'1^\markup "keeps { } << >> \"echo\" %" }
        \\ { c'1 }
        \\ \new Voice { \voiceThree g1 }
        \\ \new Voice { \voiceFour f1 }
      >>`,
    measures: [1], pitches: [[64, 60]], label: 'keeps { } << >> "echo" %', omitted: ['Voice'], voices: 2,
  },
  {
    name: 'DeepSeek: CJK comments and a relative triplet',
    lilypond: raw`
      %{ 注释包含 %{ 和 \transpose %} % 行注释含有中文
      tune = \relative c' {
        \time 2/4
        \times 2/3 { c8 d e } f4 | % 第二小节
        g2
      }
      \score { \tune }`,
    measures: [2], pitches: [[60, 62, 64, 65, 67]], tuplets: 1,
  },
  {
    name: 'DeepSeek: two endings followed by a separate passage',
    lilypond: raw`
      \relative c' {
        \time 2/4
        \repeat volta 2 { c4 d | }
        \alternative { { e2 | } { f2 } }
        g4 a \bar "|." % 尾声
      }`,
    measures: [4], pitches: [[60, 62, 64, 65, 67, 69]], voltaEnd: 2,
  },
  {
    name: 'DeepSeek: backward references in a repeat without alternatives',
    lilypond: raw`
      first = { c'4 d' e' f' }
      tune = { \first }
      \score { \repeat volta 2 { \tune \bar "|" } g'1 }
      % 结束`,
    measures: [2], pitches: [[60, 62, 64, 65, 67]], repeat: true,
  },
  {
    name: 'DeepSeek: an explicit Dutch language and short flats',
    lilypond: raw`
      \language "nederlands"
      \relative c' { \key es \major \time 2/4 es4 as | bes2 }
      % 降音`,
    measures: [2], pitches: [[63, 68, 70]], key: -3, meter: '2/4',
  },
  {
    name: 'Gemini: English double accidentals and an English key',
    lilypond: raw`
      \language "english"
      \absolute { \key fs \major \time 4/4 fs'4 gf' css'' bff' }
      \addlyrics { One two three four }
      \chordmode { fis1 }
      \chords { c1 }
      \lyricmode { Ignore this }`,
    measures: [1], pitches: [[66, 66, 74, 69]], key: 6, omitted: ['addlyrics', 'chordmode', 'chords', 'lyricmode'],
  },
  {
    name: 'Gemini: repeated rests and spacers before music',
    lilypond: raw`
      \language "english"
      \new Staff { \time 4/4 R1*4 | s1*2 | \ottava #1 af'1\unaCorda-\unaCorda \ottava #0 }`,
    measures: [7], pitches: [[68]], omitted: ['unaCorda'], rests: 4, spacers: 2,
  },
  {
    name: 'Gemini: chord-name context and ignored expressive techniques',
    lilypond: raw`
      \language "english"
      \score {
        <<
          \new ChordNames \chordmode { c1 }
          \new Staff { \key bf \major bf'2\trillSpan\startTrillSpan\glissando af'2\stopTrillSpan\espressivo\treCorde\segno\coda }
        >>
      }`,
    measures: [1], pitches: [[70, 68]], key: -2,
    omitted: ['ChordNames', 'trillSpan', 'startTrillSpan', 'glissando', 'stopTrillSpan', 'espressivo', 'treCorde', 'segno', 'coda'],
  },
  {
    name: 'Gemini: English anchors and chords alongside a dotted measure rest',
    lilypond: raw`
      \language "english"
      part = \relative ef' { \time 3/4 R2. | <ef gf bf>2. }
      \score { \new Staff { \part } }`,
    measures: [2], pitches: [[63, 66, 70]], meter: '3/4', rests: 1,
  },
  {
    name: 'ChatGPT: fingerings with individual color tweaks',
    lilypond: raw`
      \new Staff {
        c'4_\tweak color #red -1 d'4^\tweak color #blue -2
        e'4-\tweak color #red -3 f'4_\tweak color #blue \fermata
      }`,
    measures: [1], pitches: [[60, 62, 64, 65]],
    fingerings: [[{ digit: 1, placement: 'below' }], [{ digit: 2, placement: 'above' }], [{ digit: 3, placement: 'above' }], []],
  },
  {
    name: 'Claude: two independently phrased voices under a shared meter',
    lilypond: raw`
      global = { \time 2/4 }
      \new Staff << \global
        \new Voice { \voiceOne g'4 a' | b'2 }
        \new Voice { \voiceTwo c'2 | d'4 e' }
      >>`,
    measures: [2], pitches: [[67, 69, 60, 71, 62, 64]], meter: '2/4', voices: 2,
  },
  {
    name: 'DeepSeek: LilyPond 2.24 alternative inside the repeated body',
    lilypond: raw`
      \version "2.24.4"
      \repeat volta 2 { c'1 \alternative { { d'1 } { e'1 } } }
      f'1 \bar "|."`,
    measures: [4], pitches: [[60, 62, 64, 65]], voltaEnd: 2,
  },
  {
    name: 'LilyPond 2.24 numbered alternatives inside the repeated body',
    lilypond: raw`\repeat volta 2 { c'1 \alternative { \volta 1 { d'1 } \volta 2 { e'1 } } } f'1`,
    measures: [4], pitches: [[60, 62, 64, 65]], voltaEnd: 2,
  },
  {
    name: 'Gemini: full-bar rests across two time signatures',
    lilypond: raw`
      \score { \new Staff {
        \time 2/4 R1
        \time 3/4 R2.*2 | g'2. \bar "|."
      } }`,
    measures: [5], pitches: [[67]], meter: '2/4', rests: 4,
  },
] as const;

const robustness = [
  {
    name: 'Robustness: line comment does not change common time into cut time',
    lilypond: raw`\time C% 保留普通拍
| c1`,
    measures: [1], pitches: [[48]], meter: '4/4', source: raw`\time C | c1`, warnings: ['IR_STRAY_BARLINE'],
  },
  {
    name: 'Robustness: attached cut-time bar survives an adjacent block comment',
    lilypond: raw`\time C|%{ 中文注释 %}c'1`,
    measures: [1], pitches: [[60]], meter: '2/2', source: raw`\time C| c'1`,
  },
  {
    name: 'Robustness: pitch language is captured at the variable definition',
    lilypond: raw`
      \language "english"
      first = { ef'1 }
      \language "nederlands"
      \first | as'1`,
    measures: [2], pitches: [[63, 68]],
  },
  {
    name: 'Robustness: a late global time signature governs full-measure rests',
    lilypond: raw`
      global = { \time 2/4 }
      \new Staff << { R1*2 } \global >>`,
    measures: [4], pitches: [[]], meter: '2/4', rests: 4,
  },
  {
    name: 'Robustness: staff-local meter does not leak into a sibling staff',
    lilypond: raw`
      \new PianoStaff <<
        \new Staff { \time 2/4 R1 }
        \new Staff { \clef bass \time 2/4 R2*2 }
      >>`,
    measures: [2, 2], pitches: [[], []], meter: '2/4', rests: 4,
  },
  {
    name: 'Robustness: explicit voice separator keeps bare branches parallel',
    lilypond: raw`<< c'1 \\ e'1 >>`,
    measures: [1], pitches: [[60, 64]], voices: 2,
  },
] as const;

describe('clean-room LilyPond corpus', () => {
  it('covers at least 20 distinct model-pattern snippets', () => {
    expect(new Set(corpus.map(({ lilypond }) => lilypond.trim())).size).toBeGreaterThanOrEqual(20);
  });

  it.each([...corpus, ...robustness])('$name', ({ lilypond, measures, pitches, ...expected }) => {
    const result = fromLilypond(lilypond);
    expect(result.ok, result.reason).toBe(true);
    expect(result.omitted).toEqual('omitted' in expected ? expected.omitted : []);
    const { ir, diagnostics } = compile(result.source);
    expect(diagnostics.map(({ severity, code }) => ({ severity, code }))).toEqual(
      'warnings' in expected ? expected.warnings.map(code => ({ severity: 'warning', code })) : [],
    );
    expect(ir.staves.map(staff => staff.measures.length)).toEqual(measures);
    expect(ir.staves.map(staff => staff.measures.flatMap(measure =>
      measure.events.flatMap(event => event.kind === 'notes' ? event.notes.map(note => note.midi) : []),
    ))).toEqual(pitches);

    const first = ir.measures[0]!;
    const events = ir.staves.flatMap(staff => staff.measures.flatMap(measure => measure.events));
    if ('meter' in expected) expect(`${first.time.numerator}/${first.time.denominator}`).toBe(expected.meter);
    if ('label' in expected) expect(first.events[0]).toMatchObject({ annotations: { above: [expected.label] } });
    if ('key' in expected) expect(first.key.fifths).toBe(expected.key);
    if ('voices' in expected) expect(first.voices).toHaveLength(expected.voices);
    if ('slurs' in expected) expect(ir.slurs).toHaveLength(expected.slurs);
    if ('tuplets' in expected) expect(ir.tuplets).toHaveLength(expected.tuplets);
    if ('breakAfter' in expected) expect(first.breakAfter).toBe(expected.breakAfter);
    if ('rests' in expected) {
      expect(events.filter(event => event.kind === 'rest' && event.fullMeasure)).toHaveLength(expected.rests);
    }
    if ('spacers' in expected) expect(events.filter(event => event.kind === 'spacer')).toHaveLength(expected.spacers);
    if ('fingerings' in expected) {
      expect(events.map(event => event.kind === 'notes' ? event.annotations?.fingerings ?? [] : [])).toEqual(expected.fingerings);
    }
    if ('repeat' in expected) {
      expect(first.openingBarline).toBe('|:');
      expect(first.barline).toBe(':|');
    }
    if ('voltaEnd' in expected) {
      expect(ir.voltas).toEqual([expect.objectContaining({ ending2End: expected.voltaEnd, ending2Closed: true })]);
    }
    if ('source' in expected) expect(result.source).toBe(expected.source);
  });
});

describe('LilyPond rejection and resource limits', () => {
  it.each([
    ['transposed music', raw`\transpose c d { c1 }`, /transpose/],
    ['unsupported language', raw`\language "deutsch" c1`, /language/],
    ['variable cycle', raw`first = { \second } second = { \first } \first`, /cyclic/],
    ['self-reference', raw`part = { \part } \part`, /cyclic/],
    ['forward use', raw`\part part = { c1 }`, /Forward/],
    ['duplicate variables', raw`part = { c1 } part = { d1 } \part`, /Duplicate/],
    ['measure length mutation', raw`\set Timing.measureLength = #1 c1`, /measureLength/],
    ['measure length in layout', raw`\score { c1 \layout { \context { \Score measureLength = #1/2 } } }`, /measureLength/],
    ['transposing instrument', raw`\transposition bes c'1`, /transposition/],
    ['modal transposition', raw`\modalTranspose c d { c d e f g a b } { c1 }`, /modalTranspose/],
    ['unsupported high ottava', raw`\ottava #2 c1`, /octave shift/],
    ['unsupported low ottava', raw`\ottava #-2 c1`, /octave shift/],
    ['negative and invalid tuplets', raw`\times 2/1 { c4 } d1`, /tuplet ratio/],
    ['volta count', raw`\repeat volta 3 { c1 }`, /2/],
    ['mismatched first volta label', raw`\repeat volta 2 { c1 \alternative { \volta 2 { d1 } { e1 } } }`, /Expected 1/],
    ['mismatched second volta label', raw`\repeat volta 2 { c1 \alternative { { d1 } \volta 1 { e1 } } }`, /Expected 2/],
    ['three volta endings', raw`\repeat volta 2 { c1 \alternative { \volta 1 { d1 } \volta 2 { e1 } \volta 3 { f1 } } }`, /Expected }/],
    ['nested volta body', raw`\repeat volta 2 { c1 \repeat volta 2 { d1 } }`, /Nested/],
    ['nested volta ending', raw`\repeat volta 2 { c1 } \alternative { { d1 } { \repeat volta 2 { e1 } } }`, /Nested/],
    ['unfolded repeats', raw`\repeat unfold 2 { c1 }`, /volta/],
    ['tremolo repeats', raw`\repeat tremolo 2 { c1 }`, /volta/],
    ['cross-staff switching', raw`\change Staff = "down" c1`, /change/],
    ['duration scaling', raw`\scaleDurations 2/3 { c1 }`, /scaleDurations/],
    ['percussion staff', raw`\new DrumStaff { c1 }`, /DrumStaff/],
    ['tablature staff', raw`\new TabStaff { c1 }`, /TabStaff/],
    ['include', raw`\include "external.ly" c1`, /include/],
    ['executable Scheme in metadata', raw`\header { title = #(define x 1) } c1`, /Scheme/],
    ['inert directives only', raw`\version "2.24.4" \time 4/4 \key c \major`, /No musical output/],
    ['only omitted material', raw`\chordmode { c1 }`, /No musical output/],
    ['omission followed by rejection', raw`c1\glissando \transpose c d { d1 }`, /transpose/],
    ['rest multiplier', 'R1*33', /multiplier/],
    ['meter-adjusted rest multiplier', raw`\time 2/4 R1*17`, /multiplier/],
    ['fractional measure rest', raw`\time 3/4 R1*3`, /rest duration/],
    ['unsupported measure rest duration', raw`\time 2/4 R\breve`, /rest duration/],
    ['spacer multiplier', 's1*33', /multiplier/],
    ['bare simultaneous notes', raw`<< c'1 e'1 >>`, /simultaneous/],
    ['unnamed simultaneous branches', raw`<< { c'1 } { e'1 } >>`, /simultaneous/],
    ['ungrouped expressions before a voice separator', raw`<< { c'1 } { e'1 } \\ { g'1 } >>`, /simultaneous/],
    ['unterminated block comment', 'c1 %{ 中文', /Unclosed/],
    ['unterminated simultaneous music', '<< { c1 }', /Unclosed/],
    ['mismatched simultaneous music', raw`\score { << { c1 } }`, /Unclosed/],
    ['multiple scores', raw`\score { c1 } \score { d1 }`, /single/],
  ])('rejects %s', (_name, source, reason) => {
    expect(fromLilypond(source)).toEqual({ ok: false, source: '', omitted: [], reason: expect.stringMatching(reason) });
  });

  it('bounds UTF-16 input, variable count and expansion depth', () => {
    const input = 'c1 %' + '🎵'.repeat(32_766);
    expect(input).toHaveLength(65_536);
    expect(fromLilypond(input).ok).toBe(true);
    expect(fromLilypond(input + ' ').reason).toMatch(/Input exceeds/);
    const names = Array.from({ length: 33 }, (_, i) => 'v' + 'x'.repeat(i));
    const bindings = names.map(name => `${name} = { c1 }`);
    expect(fromLilypond(bindings.slice(1).join(' ') + ' c1').ok).toBe(true);
    expect(fromLilypond(bindings.join(' ') + ' c1').reason).toMatch(/Too many variables/);
    const chain = names.slice(0, 9).map((name, i) =>
      `${name} = { ${i ? '\\' + names[i - 1] : 'c1'} }`);
    expect(fromLilypond(chain.slice(0, 8).join(' ') + ' \\' + names[7]).ok).toBe(true);
    expect(fromLilypond(chain.join(' ') + ' \\' + names[8]).reason).toMatch(/expansion depth/);
  });

  it('rejects exponential expansion and rest lowering over the character budget', () => {
    const names = ['one', 'two', 'three', 'four', 'five'];
    const bindings = names.map((name, i) =>
      `${name} = { ${i ? ('\\' + names[i - 1] + ' ').repeat(16) : 'c1'} }`);
    const bomb = bindings.join('\n') + '\n\\five';
    expect(fromLilypond(bomb).reason).toMatch(/expansion size/);
    expect(fromLilypond('R1*32 '.repeat(200)).reason).toMatch(/output size/);
  });

  it('charges long variable references each time a short alias expands', () => {
    const name = 'long' + 'x'.repeat(16_000);
    const definition = `${name} = { c1 } alias = { \\${name} } `;
    expect(fromLilypond(definition + raw`\alias`).ok).toBe(true);
    expect(fromLilypond(definition + raw`\alias `.repeat(8))).toEqual({
      ok: false, source: '', omitted: [], reason: expect.stringMatching(/expansion size/),
    });
  });
});
