<div align="center">
  <p>
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/wordmark-dark.svg">
      <img src="docs/assets/wordmark-light.svg" alt="Notula" width="220">
    </picture>
  </p>
  <p>
    <a href="https://github.com/ZenithRains/notula/actions/workflows/ci.yml"><img src="https://github.com/ZenithRains/notula/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-78716c?style=flat-square" alt="License: MIT"></a>
    <img src="https://img.shields.io/badge/runtime_deps-0-78716c?style=flat-square" alt="0 runtime deps">
    <img src="https://img.shields.io/badge/index-107%20kB%20gz-78716c?style=flat-square" alt="Index: about 107 kB gzip">
  </p>
</div>

Notula renders short music examples to SVG for the web and Markdown.

[Local Playground](#local-playground) · [Syntax](docs/SYNTAX.md) · [Integrations](docs/INTEGRATIONS.md) · [llms.txt](llms.txt) · [中文](README.zh-CN.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="The opening four bars of Beethoven’s Pathétique Sonata with dotted rhythms and a nine-note flourish" width="840">
</picture>

*Beethoven, Piano Sonata No. 8 in C minor, Op. 13 (Pathétique), I. Grave, mm. 1 to 4.* [Breitkopf & Härtel, Leipzig, 1862, p. 121](https://imslp.org/wiki/Special:ReverseLookup/243128)

<details>
<summary>Notula DSL source</summary>

```text
\grandStaff {
  \staff {
    \clef treble \key c \minor \time C
    <ees g c'>4\fp~ <ees g c'>16.[ <g c' g'>32 <g b d'>16. <g c' ees'>32]
    <a! c' ees'>4( <b d'>8) r8 |
    <b! d' f'>4\fp~ <b d' f'>16.[ <b d' f'>32 <b d' g'>16. <b d' aes'>32]
    <b d' aes'>4( <c' ees' g'>8) r8 | \break
    <fis' a'! c''>4\fp~ <fis' a' c''>16.[ <fis' a' c''>32
    <fis' a' d''>16. <fis' a' ees''>32]
    <fis' a' ees''>4\sf( <d' g' d''>16-.) r32
    <fis' a' c''>32[ <fis' a' d''>16. <fis' a' ees''>32] |
    <fis' a'! ees''>4\sf\>( <d' g' d''>8\p\<[-. <g' c'' e''!>8]
    <aes' c'' f''!>8[)-. aes''8\sf]\!~
    aes''32[ g''64( aes'' bes'' aes'' g'' f'']
    ees''!64[ d'' c'' bes']
    \tuplet 9/8 { aes'128[ g' f' ees' d' f' aes' f' d']) } |
  }
  \staff {
    \clef bass \key c \minor \time C
    <c, ees, g, c>4~ <c, ees, g, c>16.[ ees32 d16. c32]
    fis4( g8) r16. aes,!32 |
    aes4~ aes16.[ aes32 g16. f!32] ees4~ ees8 r16. ees32 | \break
    ees'4~ ees'16.[ ees'32 d'16. c'32]
    c'4( b16-.) r32 ees'32[ d'16. c'32] |
    c'4( b8[ <bes c' e'!>8] <aes! c' f'!>8)-. r8 <bes,, bes,>4\sf |
  }
}
```

</details>

## Quick start

Once Notula is published to npm, install it in your project.

```sh
npm install notula
```

For a checkout, see the [local tarball installation steps](docs/INTEGRATIONS.md).

```ts
import { renderToString } from 'notula';
import { playScore } from 'notula/audio';

const source = String.raw`\clef treble \time 3/4 c'4 e' g' | c''2. |.`;
const svg = renderToString(source);

// Call from a click or other user gesture in the browser.
playScore(source, { bpm: 96 });
```

Importing `notula` and rendering SVG are 100% offline with zero network requests. The zero-dependency `notula/audio` entry defaults to an on-demand sampled grand piano (`sound: 'grand'`), fetching only the public-domain Steinway samples needed for the current score from `smpldsnds.github.io` on `play()`. If loading fails, is blocked by CSP, or exceeds 2.5 seconds, playback falls back silently to the built-in offline **Felt Piano** synth (with a 60-second circuit breaker). Pass `{ sound: 'felt' }` for 100% offline playback, `{ sampleBaseUrl }` for a self-hosted mirror, `{ sampleFetcher }` for custom transports, or `{ backend }` for a custom `AudioVoiceBackend`. [Integration guide](docs/INTEGRATIONS.md#optional-sampled-piano)

### Local Playground

Run these commands from a checkout and open the URL printed in the terminal.

```sh
npm ci && npm run dev
```

The Playground defaults to **Grand Piano (smplr)**. Rendering and editing scores make zero sample requests. Pressing **Play** fetches public-domain Steinway samples from `smpldsnds.github.io` when needed. If loading fails or reaches the 2.5-second timeout, playback switches automatically to the built-in synth and shows **Offline fallback**. Select **Built-in Piano (Offline)** in the sound menu for immediate local playback.

With Node.js 22.18 or later, run `npm run docs:assets` after `npm run build:lib` to regenerate the logo and previews.

## Obsidian playback

The Obsidian plugin defaults to **Grand piano (smplr)**. It fetches samples only on **Play** and falls back to the offline synth if loading fails or reaches the 2.5-second timeout. Choose **Built-in synth (offline)** under **Sound source**, select **Synth** in a block toolbar, or add `% notula: sound=builtin` to a block for local playback. The toolbar’s **Export image** menu offers **Copy PNG**, **Save PNG (2×)**, and **Save SVG**. [Plugin guide and network disclosure](examples/obsidian-plugin/README.md)

## Dense chords

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/chords-dark.svg">
  <img src="docs/assets/chords-light.svg" alt="Rachmaninoff’s Tempo primo with dense chords, double sharps, and low bass octaves" width="840">
</picture>

*Rachmaninoff, Prelude in C-sharp minor, Op. 3 No. 2, first four bars of Tempo primo. 2-staff piano reduction of the four-staff original, with editorial pedal cues.* [A. Gutheil, Moscow, 1893 edition, later printing, pp. 4 and 5](https://sibleydigitalscores.lib.rochester.edu/files/original/413984/39087018824120piano.pdf#page=4)

<details>
<summary>Notula DSL source</summary>

```text
\grandStaff {
  \staff {
    \clef treble \key cis \minor \time C
    << {
      r8 <cis'' e'' gis'' cis'''>8\fff[-> <e'' gis'' b'' e'''>->
      <dis'' fisis'' ais'' dis'''>]-> r8 <d'' fis'' bis'' d'''>8-> r8 <bis' dis'' fis'' bis''!>8-> |
      r8 <cis'' e'' gis'' cis'''>8\sffff[-> <e'' gis'' b'' e'''>->
      <dis'' fisis'' ais'' dis'''>]-> r8 <d'' fis'' bis'' d'''>8-> r8 <bis' dis'' fis'' bis''!>8-> | \break
      r8 <cis'' e'' gis'' cis'''>8[-> <gis'' cis''' gis'''>-> <fis'' cis''' fis'''>]->
      r8 <e'' fis'' a'' e'''>8-> r8 <dis'' fis'' a'' dis'''>8-> |
      r8 <e'' gis'' b'' e'''>8[-> <b'' e''' b'''>-> <a'' e''' a'''>]->
      r8 <gis'' ais'' cis''' gis'''>8-> r8 <fisis'' ais'' cis''' fisis'''>8-> |
    } \\ {
      <cis e gis cis'>2-> <a! a'!>4-> <gis gis'>4-> |
      <cis e gis cis'>2-> <a! a'!>4-> <gis gis'>4-> |
      <cis e gis cis'>2-> <c' c''>4-> <b b'>4-> |
      <e gis b e'>2-> <e' e''>4-> <dis' dis''>4-> |
    } >>
  }
  \staff {
    \clef bass \key cis \minor \time C
    << {
      r8 <e gis cis' e'>8[-> <gis b e' gis'>-> <fisis ais dis' fisis'>]->\sustainOff
      r8 <fis bis d' fis'>8-> r8 <dis fis bis! dis'>8-> |
      r8 <e gis cis' e'>8[-> <gis b e' gis'>-> <fisis ais dis' fisis'>]->\sustainOff
      r8 <fis bis d' fis'>8-> r8 <dis fis bis! dis'>8-> | \break
      r8 <e gis cis' e'>8[-> <b cis' gis' b'>-> <a cis' fis' a'>]->\sustainOff
      r8 <fis a e' fis'>8-> r8 <fis a dis' fis'>8-> |
      r8 <gis b e' gis'>8[-> <dis'! e' b' dis''!>-> <cis' e' a' cis''>]->\sustainOff
      r8 <ais cis' gis' ais'>8-> r8 <ais cis' fisis' ais'>8-> |
    } \\ {
      <cis,, e,, gis,, cis,>2->\sustainOn <a,,! a,!>4-> <gis,, gis,>4-> |
      <cis,, e,, gis,, cis,>2->\sustainOn <a,,! a,!>4-> <gis,, gis,>4-> |
      <cis,, e,, gis,, cis,>2->\sustainOn <c, c>4-> <b,, b,>4-> |
      <e,, gis,, b,, e,>2->\sustainOn <e, e>4-> <dis, dis>4-> |
    } >>
  }
}
```

</details>

## Expressive cadenza

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cadenza-dark.svg">
  <img src="docs/assets/cadenza-light.svg" alt="Liszt’s first Liebestraum cadenza with cross-staff beams, octave brackets, and editorial pedal cues" width="840">
</picture>

*Liszt, Liebestraum No. 3 in A-flat major, S. 541, first cadenza. Cross-staff engraving with editorial pedal cues.* [Fr. Kistner, Leipzig, 1850, p. 18](https://s9.imslp.org/files/imglnks/usimg/6/63/IMSLP13549-Liszt_-_S541_Liebestraume_%28kistner_1st_ed%29.pdf#page=17)

<details>
<summary>Notula DSL source</summary>

```text
\grandStaff {
  \staff {
    \clef treble \key aes \major \cadenzaOn
    s2. | r16 s8.
    <fes' aes'>8[ <ees' g'> <aes' des''> <g' bes'>
    <des'' fes''>\< <bes' ees''> <fes'' aes''> <ees'' g''> <aes'' des'''> <g'' bes''>
    \ottava 1 <des''' fes'''> <bes'' ees'''> <fes''' aes'''> <ees''' g'''>\!
    <aes''' des''''> <g''' bes'''>
    <des'''' fes''''>( <bes''' ees''''> <des'''' fes''''> <bes''' ees''''> <aes''' des''''> <g''' bes'''>)
    <fes''' aes'''>( <ees''' g'''> <fes''' aes'''> <ees''' g'''> <des''' fes'''> <bes'' ees'''>)] \ottava 0
    | \break
    <aes'' des'''>8[( <g'' bes''> <aes'' des'''> <g'' bes''> <fes''! aes''> <ees'' g''>)
    <des'' fes''>( <bes' ees''> <des'' fes''> <bes' ees''> <aes' des''> <g' bes'>)]
    <aes' des''>8\<[ <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>
    <aes' des''> <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>]\!
    <aes' des''>8\>[ <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>
    <aes' des''> <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>]\!
    r16 r16\fermata d''!4 ||
  }
  \staff {
    \clef bass \key aes \major \cadenzaOn
    ees,8\p[( bes, des g \staffUp bes des'] \staffDown |
    \clef treble fes'8[ ees')] r16 s8.
    fes'8[ ees' aes' g' des'' bes' fes'' ees'' aes'' g'' des''' bes'' fes''' ees'''
    \ottava 1 aes'''( g''' aes''' g''' fes''' ees''') des'''( bes'' des''' bes'' aes'' g'')] \ottava 0
    | \break
    fes''!8[( ees'' fes'' ees'' des'' bes') aes'( g' aes' g' fes' ees')]
    fes'8\sustainOn[ ees' fes' ees' fes' ees' fes' ees' fes' ees' fes' ees'8\sustainOff]
    fes'8\sustainOn[ ees' fes' ees' fes' ees' fes' ees' fes' ees' fes' ees']
    r2.\sustainOff ||
  }
}
```

</details>

## How It Works & Engraving Standards

Four pure stages parse the DSL into an AST, resolve it into Music IR, lay it out as a LayoutTree, and emit SVG or mount it in the DOM. Web Audio derives its playback timeline from Music IR. The layout uses staff spaces (`sp`), with positive coordinates pointing up from the middle staff line at `y = 0`. The same geometry supports standalone SVG music glyphs as `<path>` elements and DOM mounting with `createElementNS` without `innerHTML`.

Engraving references include Elaine Gould’s *Behind Bars*, Ted Ross’s *The Art of Music Engraving and Processing*, and Gardner Read’s *Music Notation*. Nonlinear duration spacing draws on John S. Gourlay’s *Spacing a Line of Music* (1987, OSU-CISRC-10/87-TR35). The scripts in `scripts/` reproduce the extraction of glyph metrics and outlines from the W3C Music Notation Community Group’s SMuFL data and Steinberg Bravura 1.482, licensed under SIL OFL 1.1. [SMuFL 1.4](https://www.w3.org/2021/03/smufl14/) · [Bravura 1.482](https://github.com/steinbergmedia/bravura/releases/tag/bravura-1.482) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Notula is an independent, clean-room implementation released under MIT. The 16 Markdown files in `spec/` set out engraving rules and review criteria. Tests check geometric invariants and run deterministic fuzzing and a repertoire suite that includes an original Bach-style chorale.

Notula is designed for web, Markdown, and teaching examples, from one inline symbol to roughly 16 bars with responsive wrapping. Multi-page publishing and part extraction are outside its scope.

Source code is licensed under [MIT](LICENSE); bundled Bravura glyph metrics and outlines are licensed under SIL OFL 1.1 (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [assets/fonts/OFL.txt](assets/fonts/OFL.txt)). While in `0.x`, minor releases (`0.x.0`) may refine public API defaults or exports; the core music DSL remains backward-compatible unless noted in [CHANGELOG.md](CHANGELOG.md).
