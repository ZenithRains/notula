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
  <img src="docs/assets/hero-light.svg" alt="The opening of Für Elise on a piano grand staff with cross-staff beams" width="840">
</picture>

*Beethoven, Für Elise, WoO 59, pickup and mm. 1 to 4 (Poco moto). Cross-staff re-engraving in pure SVG paths.* [Nohl edition, 1867](https://www.lvbeethoven.org/wp-content/uploads/2018/12/Nohl_02.jpg)

## Quick start

```ts
import { renderToString } from 'notula';
import { playScore } from 'notula/audio';

const source = String.raw`\clef treble \time 3/4 c'4 e' g' | c''2. |.`;
const svg = renderToString(source, { standalone: true });

// Call from a click or other user gesture in the browser.
playScore(source, { bpm: 96 });
```

The default voice is synthesized locally with Web Audio. See the [integration guide](docs/INTEGRATIONS.md#optional-sampled-piano) for sampled piano via `AudioVoiceBackend`.

### Local Playground

Run these commands from a checkout and open the URL printed in the terminal.

```sh
npm ci && npm run dev
```

Before the npm release, run `npm run build:lib` followed by `npm pack` and install the resulting tarball in your app. With Node.js 22.18 or later, run `npm run docs:assets` after the library build to regenerate the logo and previews.

## Obsidian playback

The Obsidian plugin defaults to **Built-in Synth (Offline)** with zero network requests. Opting into **Grand Piano (smplr)** downloads public-domain Steinway samples from `smpldsnds.github.io` on Play. If samples are unavailable, playback falls back to the offline synth. [Plugin guide and network disclosure](examples/obsidian-plugin/README.md#playback-and-network-use)

## Harmonic analysis

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pedagogy-dark.svg">
  <img src="docs/assets/pedagogy-light.svg" alt="Chopin's C minor prelude with Roman numerals below the bass staff" width="840">
</picture>

*Chopin, Prelude in C minor, Op. 28 No. 20, mm. 1 to 4 (Largo). Editorial Roman numeral harmonic analysis.* [Breitkopf & Härtel edition, 1839](https://s9.imslp.org/files/imglnks/usimg/9/95/IMSLP85374-PMLP02344-Chopin_Op_28_Breitkopf_6088_first.pdf#page=32)

## Expressive cadenza

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/cadenza-dark.svg">
  <img src="docs/assets/cadenza-light.svg" alt="An A minor piano cadenza with beamed grace notes, a quintuplet, trill, ottava bracket, tremolo, and pedal" width="840">
</picture>

*Original piano cadenza in A minor. A free-meter run climbs through a quintuplet and an octave-up tremolo before settling on a rolled tonic chord with pedal.*

<details>
<summary>Notula DSL source</summary>

```text
\clef treble \key a \minor \cadenzaOn
\acciaccatura { e'32[ f' gis'] } a'4\p\<
\tuplet 5/4 { b'16[ c'' d'' e'' f''] } e''4\trill |
\ottava 1 a'''8[ gis''' f''' e'''] d'''4\tremolo 32\f \ottava 0 |
b'8[ gis'] <a c' e' a'>2\arpeggio\pp\sustainOn r4\sustainOff |.
```

</details>

## How It Works & Engraving Standards

Four pure stages parse the DSL into an AST, resolve it into Music IR, lay it out as a LayoutTree, and emit SVG or mount it in the DOM. Web Audio derives its playback timeline from Music IR. The layout uses staff spaces (`sp`), with positive coordinates pointing up from the middle staff line at `y = 0`. The same geometry supports standalone SVG music glyphs as `<path>` elements and DOM mounting with `createElementNS` without `innerHTML`.

Engraving references include Elaine Gould’s *Behind Bars*, Ted Ross’s *The Art of Music Engraving and Processing*, and Gardner Read’s *Music Notation*. Nonlinear duration spacing draws on John S. Gourlay’s *Spacing a Line of Music* (1987, OSU-CISRC-10/87-TR35). The scripts in `scripts/` reproduce the extraction of glyph metrics and outlines from the W3C Music Notation Community Group’s SMuFL data and Steinberg Bravura 1.482, licensed under SIL OFL 1.1. [SMuFL 1.4](https://www.w3.org/2021/03/smufl14/) · [Bravura 1.482](https://github.com/steinbergmedia/bravura/releases/tag/bravura-1.482) · [Third-party notices](THIRD_PARTY_NOTICES.md)

Notula is an independent, clean-room implementation released under MIT. The 16 Markdown files in `spec/` set out engraving rules and review criteria. Tests check geometric invariants and run deterministic fuzzing and a repertoire suite that includes an original Bach-style chorale.

Notula is designed for web, Markdown, and teaching examples, from one inline symbol to roughly 16 bars with responsive wrapping. Multi-page publishing and part extraction are outside its scope.
