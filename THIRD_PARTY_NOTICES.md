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
  - Pre-extracted standalone SVG glyph outlines for the 123 Bravura SMuFL glyphs generated from official `redist/otf/Bravura.otf` into `src/metrics/bravura-glyph-paths.ts` under SIL OFL 1.1 terms.
  - Font rendering via Bravura WOFF2 under SIL OFL 1.1 terms (preserving copyright notice and Reserved Font Name; font files are not sold individually).

## 2. SMuFL Specification & Glyph Names (W3C Music Notation Community Group)
- **Source**: https://github.com/w3c/smufl
- **Specification**: Standard Music Font Layout (SMuFL)
- **Usage**: Canonical glyph names and Unicode Private Use Area (PUA) codepoint mappings extracted from `metadata/glyphnames.json`.

## 3. smplr & SplendidGrandPiano (Playground Optional Sound Engine)

- `smplr` by danigb is licensed under the MIT License, as declared in its `package.json` and README. [smplr repository and license declaration](https://github.com/danigb/smplr#license)
- `SplendidGrandPiano` uses Steinway samples with four velocity layers. AKAI released the samples into the public domain in early 2000. The upstream collection credits kinwie with fixing the samples, converting them to FLAC, and mapping them to SFZ with ARIA extensions. `smplr` fetches the Ogg or M4A versions from the `smpldsnds` mirror. [smplr piano documentation](https://github.com/danigb/smplr#splendidgrandpiano), [upstream sample credits](https://github.com/sfzinstruments/SplendidGrandPiano), [sample mirror](https://github.com/smpldsnds/sfzinstruments-splendid-grand-piano)
- The optional engine is a Playground development dependency, excluded from `dist-lib`. The Playground fetches samples only after the user opts in to Grand Piano.
