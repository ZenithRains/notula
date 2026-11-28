# Notula

Notula renders short music examples to SVG for the web and Markdown.

[Live Playground](https://zenithrains.github.io/notula/) · [Syntax](docs/SYNTAX.md) · [中文](README.zh-CN.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="The opening of Für Elise on a piano grand staff with cross-staff beams" width="840">
</picture>

*Beethoven, Für Elise, WoO 59, pickup and mm. 1–4 (Poco moto). Cross-staff re-engraving in pure SVG paths.* [Nohl edition, 1867](https://www.lvbeethoven.org/wp-content/uploads/2018/12/Nohl_02.jpg)

## Quick start

```ts
import { renderToString } from 'notula';
import { playScore } from 'notula/audio';

const source = String.raw`\clef treble \time 3/4 c'4 e' g' | c''2. |.`;
const svg = renderToString(source, { standalone: true });

// Call from a click or other user gesture in the browser.
playScore(source, { bpm: 96 });
```

Run the Playground from a local checkout.

```sh
npm ci && npm run dev
```

The package is built from source until it is published to npm. Run `npm run build:lib` to create the local package in `dist-lib/`. With Node 22.18 or later, run `npm run docs:assets` after the library build to regenerate the previews.

## Harmonic analysis

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pedagogy-dark.svg">
  <img src="docs/assets/pedagogy-light.svg" alt="Chopin's C minor prelude with Roman numerals below the bass staff" width="840">
</picture>

*Chopin, Prelude in C minor, Op. 28 No. 20, mm. 1–4 (Largo). Editorial Roman numeral harmonic analysis.* [Breitkopf & Härtel edition, 1839](https://s9.imslp.org/files/imglnks/usimg/9/95/IMSLP85374-PMLP02344-Chopin_Op_28_Breitkopf_6088_first.pdf#page=32)

## Reference

[Syntax](docs/SYNTAX.md) · [Markdown and Obsidian integration](examples/obsidian-plugin/README.md) · [MIT License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
