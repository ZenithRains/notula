# Third-Party Notices

This repository is licensed under the **MIT License** (see `LICENSE`).
The following third-party standards, assets, and software are used in accordance with their respective licenses.

---

## 1. Bravura Font & Metadata (Steinberg Media Technologies GmbH)
- **Source**: https://github.com/steinbergmedia/bravura
- **License**: SIL Open Font License (OFL) 1.1
- **Local License Text**: `assets/fonts/OFL.txt`
- **Usage**:
  - Metric constants (`engravingDefaults`, `glyphBBoxes`, `glyphAdvanceWidths`, `glyphsWithAnchors`) extracted from official `redist/Bravura.json` into `spec/smufl-mvp-metrics.json`.
  - Pre-extracted standalone SVG glyph outlines for the 130 Bravura SMuFL glyphs generated from official `redist/otf/Bravura.otf` into `src/metrics/bravura-glyph-paths.ts` under SIL OFL 1.1 terms.
  - Font rendering via Bravura WOFF2 under SIL OFL 1.1 terms (preserving copyright notice and Reserved Font Name; font files are not sold individually).

## 2. SMuFL Specification & Glyph Names (W3C Music Notation Community Group)
- **Source**: https://github.com/w3c/smufl
- **Specification**: Standard Music Font Layout (SMuFL)
- **Usage**: Canonical glyph names and Unicode Private Use Area (PUA) codepoint mappings extracted from `metadata/glyphnames.json`.

## 3. smplr & SplendidGrandPiano (Playground and Obsidian Sound Engine)

- `smplr` 1.2.1 declares the MIT License. The notice below uses the package author, danigb, and the bundled release's 2026 date. [Tagged README](https://github.com/danigb/smplr/blob/v1.2.1/README.md#license) · [Tagged package metadata](https://github.com/danigb/smplr/blob/v1.2.1/package.json) · [Release](https://github.com/danigb/smplr/releases/tag/v1.2.1)
- `SplendidGrandPiano` uses Steinway samples with four velocity layers. AKAI released the samples into the public domain in early 2000. The upstream collection credits kinwie with fixing the samples, converting them to FLAC, and mapping them to SFZ with ARIA extensions. `smplr` fetches the Ogg or M4A versions from the `smpldsnds` mirror. [smplr piano documentation](https://github.com/danigb/smplr#splendidgrandpiano), [upstream sample credits](https://github.com/sfzinstruments/SplendidGrandPiano), [sample mirror](https://github.com/smpldsnds/sfzinstruments-splendid-grand-piano)
- The published `notula/audio` entry ships a zero-dependency on-demand Web Audio sampler (`sound: 'grand'`, default) that fetches only the public-domain `SplendidGrandPiano` Steinway samples needed for the current score from `smpldsnds.github.io` on `play()` (importing and SVG rendering make zero network requests). Failed loads, CSP blocks, or the 2.5-second timeout fall back silently to the built-in offline Felt Piano synthesizer (with a 60-second circuit breaker); callers can force 100% offline playback with `sound: 'felt'` or self-host samples via `sampleBaseUrl`.
- The Notula website (`public/samples/piano-sprite.mp3`, website-only and excluded from the published npm package) and the Obsidian plugin (`obsidian-notula-scores`) bundle a single-file 19-anchor Steinway Audio Sprite (MP3) generated reproducibly via `scripts/build-piano-sprite.mjs` from the public-domain `SplendidGrandPiano` MF layer (AKAI Public Domain / kinwie).

```text
MIT License

Copyright (c) 2026 danigb

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
