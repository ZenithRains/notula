# Third-Party Notices

This repository is licensed under the **MIT License** (see `LICENSE`).
The following third-party open standards and font assets/metadata are used in accordance with their respective licenses:

---

## 1. Bravura Font & Metadata (Steinberg Media Technologies GmbH)
- **Source**: https://github.com/steinbergmedia/bravura
- **License**: SIL Open Font License (OFL) 1.1
- **Local License Text**: `assets/fonts/OFL.txt`
- **Usage**:
  - Metric constants (`engravingDefaults`, `glyphBBoxes`, `glyphAdvanceWidths`, `glyphsWithAnchors`) extracted from official `redist/Bravura.json` into `spec/smufl-mvp-metrics.json`.
  - Pre-extracted standalone SVG glyph outlines for the 98 Bravura SMuFL glyphs generated from official `redist/otf/Bravura.otf` into `src/metrics/bravura-glyph-paths.ts` under SIL OFL 1.1 terms.
  - Font rendering via Bravura WOFF2 under SIL OFL 1.1 terms (preserving copyright notice and Reserved Font Name; font files are not sold individually).

## 2. SMuFL Specification & Glyph Names (W3C Music Notation Community Group)
- **Source**: https://github.com/w3c/smufl
- **Specification**: Standard Music Font Layout (SMuFL)
- **Usage**: Canonical glyph names and Unicode Private Use Area (PUA) codepoint mappings extracted from `metadata/glyphnames.json`.
