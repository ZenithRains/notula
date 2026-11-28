// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { compile, type RenderOptions } from '../src/index.js';
import { checkMicroInvariants, checkScoreInvariants } from './helpers/invariants.js';

const repertoire: { name: string; snippet: string; options: RenderOptions[]; wraps?: boolean }[] = [
  {
    name: 'Bach style chorale with crossing and suspensions',
    wraps: true,
    // Over the bass G, C resolves to B. Over F, E resolves to D.
    // The inner voices cross when the tenor moves above the alto in the cadence.
    snippet: String.raw`\grandStaff {
      \staff { \clef treble \time 4/4
        << { e'2 c'2~ | c'4 b4 e'2~ | e'4 d'4 c'4 a4 | c'1\fermata |. }
        \\ { g2 e'2 | d'4 g4 b2 | c'2 a2 | g1 |. } >>
      }
      \staff { \clef bass \time 4/4
        << { c2 a2 | g2 f'2 | c'2 f2 | e1 |. }
        \\ { c,2 a,2 | g,1 | f,1 | c,1\fermata |. } >>
      }
    }`,
    options: [{}, { maxWidth: 44 }],
  },
  {
    name: 'Mozart style phrase with ornaments and Alberti bass',
    snippet: String.raw`\grandStaff {
      \staff { \clef treble \key d \major \time 2/4
        \acciaccatura { e''16 } fis''8( a''8 g''8 e''8) |
        \grace { fis''16 e''16 } d''4\turn cis''8 d''8 |
        e''4\trill d''8 cis''8 | d''2 |.
      }
      \staff { \clef bass \key d \major \time 2/4
        d8 a8 fis8 a8 | d8 a8 fis8 a8 |
        a,8 g8 cis8 g8 | d2 |.
      }
    }`,
    options: [{}, { maxWidth: 44 }],
  },
  {
    name: 'Chopin style nocturne with pedal and a slur across systems',
    wraps: true,
    snippet: String.raw`\grandStaff {
      \staff { \clef treble \key ees \major \time 3/4
        g'8( bes'8 ees''4 d''4 | c''4. bes'8 aes'4 |
        \ottava 1 bes''8 c'''8 ees'''4 d'''4 | c'''4 bes''4 \ottava 0 g'4) |.
      }
      \staff { \clef bass \key ees \major \time 3/4
        <ees, bes, g>2\arpeggioUp\sustainOn <ees bes>4\sustainOff |
        <aes, ees c'>2\arpeggioDown\sustainOn <aes ees'>4\sustainOff |
        <bes, f d'>2\arpeggioUp\sustainOn <bes f'>4\sustainOff |
        <ees, bes, g>2.\arpeggioDown |.
      }
    }`,
    options: [{}, { maxWidth: 36 }],
  },
  {
    name: 'Late Romantic chromatic modulation with cancellation and cautionaries',
    snippet: String.raw`\clef treble \key e \major \time 4/4
      <e' gis' b'>2 <ais' cis'' e'' g''>2 |
      <bis' dis'' fis'' a''>4 <cis'' e'' gis''>4 <bes' des'' f'' aes''>2 |
      \key f \major <a' c'' f''>4 <ges' bes' des''>4 <g'! b'? d''>4 <fis'? a' c'' ees''>4 |
      <g' bes' e''>2 <f'! a' c'' f''>2 |.`,
    options: [{}, { maxWidth: 44 }],
  },
  {
    name: 'Jazz phrase with chord symbols, degrees and harmonic spans',
    snippet: String.raw`\clef treble \key c \major \time 4/4
      e'8\ch "Cmaj9"\deg "3"_"I"^\bracket "Upper neighbor" g'8 a'8 g'8\bracketEnd e'2 |
      fis'4\ch "D7b9"\deg "#4"_"V7/V"_\bracket "Secondary dominant" a'8 c''8
      b'4\ch "G13"\deg "7"_"V7" g'4\bracketEnd |
      f'4\ch "Dm9"_"ii" b'4\ch "G7alt"_"V7" e'2\ch "Cmaj9"_"I" |.`,
    options: [{}, { maxWidth: 44 }],
  },
  {
    name: 'Free cadenza with mixed tuplets, tremolo and breath marks',
    snippet: String.raw`\clef treble \cadenzaOn
      e'4( \tuplet 3/2 { g'8 bes'8 d''8 }
      \tuplet 5/4 { e''16 f''16 fis''16 g''16 bes''16 } c'''4)\breathe |
      <ees'' g''>8\tremolo 16 <d'' f''>8\tremolo 16 c''2\caesura |
      \tuplet 3/2 { g''8 ees''8 c''8 } g'4 c''2\fermata |.`,
    options: [{}, { maxWidth: 36 }],
  },
  {
    name: 'Grand staff first and second endings with editorial notes and pedal',
    wraps: true,
    snippet: String.raw`\grandStaff {
      \staff { \clef treble \key f \major \time 3/4
        |: a'4\ch "Fmaj7" c''8 d''8 e''4 |
        \volta 1 \parenthesize g''4\ch "C7/E" f''4 e''4 :|
        \volta 2 \parenthesize d''4\ch "Gm7" e''4\ch "C7" f''4\ch "F6" |.
      }
      \staff { \clef bass \key f \major \time 3/4
        |: f,2\sustainOn <c e a>4\sustainOff |
        e,2\sustainOn <c g bes>4\sustainOff :|
        g,4\sustainOn c4 <f, f>4\sustainOff |.
      }
    }`,
    options: [{}, { maxWidth: 36 }],
  },
  {
    name: 'Two voices in narrow columns with unisons, seconds and dotted ties',
    wraps: true,
    snippet: String.raw`\clef treble \time 4/4
      << { e'8. f'16 g'4 g'4. a'8~ | a'4 g'8. f'16 e'2 |
           d'8. e'16 f'4 e'4~ e'4 | d'2 c'2 |. }
      \\ { e'8. e'16 f'4 a'4. g'8~ | g'4 f'8. e'16 d'2 |
           d'8. d'16 e'4 d'4~ d'4 | b2 c'2 |. } >>`,
    options: [{ maxWidth: 36 }, { maxWidth: 48 }],
  },
  {
    name: 'Compact inline harmonic chords and a melodic answer',
    snippet: String.raw`\clef treble \key a \minor \time 2/4
      <a c' e'>4_"i" <gis d' e'>4_"V7" |
      a'8( b'16 c''16 d''8 gis'8) | a'2_"i" |.`,
    options: [{ mode: 'compact' }, { mode: 'compact', maxWidth: 36 }],
  },
];

describe('Original MIT golden repertoire', () => {
  it.each(repertoire)('$name', ({ snippet, options, wraps }) => {
    const results = options.map(renderOptions => {
      const compiled = compile(snippet, renderOptions);
      if (wraps && renderOptions.maxWidth !== undefined) {
        expect(compiled.layout.systems?.length, `Expected wrapping at ${renderOptions.maxWidth} sp\n${snippet}`).toBeGreaterThan(1);
      }
      const { p0, p1 } = checkScoreInvariants(snippet, renderOptions);
      return {
        diagnostics: compiled.diagnostics.map(diagnostic => ({ options: renderOptions, ...diagnostic })),
        failures: [...p0, ...p1].map(violation => ({ options: renderOptions, ...violation })),
      };
    });
    const diagnostics = results.flatMap(result => result.diagnostics);
    const failures = results.flatMap(result => result.failures);
    expect({ diagnostics, failures }, snippet).toEqual({ diagnostics: [], failures: [] });
  });

  it('Micro inline prose token matrix', () => {
    const expressions = [
      String.raw`\note{4.} = 84 \rest{8}`,
      String.raw`\clef{bass} \time{6/8}`,
      String.raw`\rn{V^6_5/V} \deg{#4} \rn{I}`,
      // Exercise the explicit chord spelling and the inline lead-sheet chord tokens.
      String.raw`\ch "Bbm9/Eb" Bbm9/Eb F#7b9/A#`,
      String.raw`\pp \mf \ff \fermata`,
    ];
    const failures = expressions.flatMap(expression => [undefined, 1.2, 1.6].flatMap(heightEm => {
      const { p0, p1 } = checkMicroInvariants(expression, { heightEm });
      return [...p0, ...p1].map(violation => ({ expression, heightEm, ...violation }));
    }));
    expect(failures).toEqual([]);
  });
});
