# Changelog

Notable changes to Notula are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version headings record development milestones from the repository history.

## [Unreleased]

## [0.8.1] - 2026-11-29

### Fixed

- Recalibrated the built-in offline **Felt Piano** synthesizer (`src/audio/felt-piano.ts`) to match the blind-tested cinematic felt tone: restored two-stage piano strike-to-body decay envelope, routed felt hammer transient directly to `noteOut` (bypassing string attack attenuation), upgraded room reverb IR to 1.6s 2-pole progressively damped stereo decay with 18ms pre-delay (`wet = 0.22`), removed the 9-point `WaveShaper` from the Felt master bus, tuned lowpass (`Q = 0.7`, `baseCut = 1900 Hz`) and soundboard EQ (`+2.2 dB @ 185 Hz`, `-3.2 dB @ 3200 Hz`), and softened attack, `±1.8 cents` twin detune, and fuller release tails.
- Fixed dark-mode logo/favicon contrast by adding an adaptive SVG favicon (`docs/assets/favicon.svg`) using `@media (prefers-color-scheme: dark)` while preserving the pure `#dc2626` vermilion dot, and updated `dev.html` to switch `logo-light.svg` / `logo-dark.svg` via `<picture>`.

## [0.8.0] - 2026-11-29

### Added

- Zero-dependency on-demand sampled Steinway grand piano (`sound: 'grand'`, default in `notula/audio`) loading only the `(midi, velocityLayer)` samples required by the current score, with bounded per-`AudioContext` decoded LRU cache (`48` entries / `96 MiB`), shared in-flight request deduplication, 60-second per-provider circuit breaker, `sampleBaseUrl`, `sampleFetcher`, `sampleTimeoutMs`, and `onSoundState` (`'loading' | 'grand' | 'fallback' | 'felt'`).
- Golden-calibrated offline **Felt Piano** Web Audio synthesizer (`sound: 'felt'` and automatic fallback) featuring an 8-harmonic warm `PeriodicWave`, twin detuned strings, steel-string inharmonic overtone, felt hammer noise transient, 3-band soundboard EQ, shared stereo room `ConvolverNode`, and adaptive velocity/register lowpass sweep.

### Changed

- **Behavioral:** `new NotulaPlayer().play(ir)` in `notula/audio` now defaults to on-demand sampled grand piano (`sound: 'grand'`) with silent fallback to offline Felt Piano (pass `{ sound: 'felt' }` for 100% offline playback; importing and SVG rendering remain 100% offline). Kept `notula/obsidian` transport-free with zero browser `fetch` in its bundle graph.

### Fixed

- Hardened `NotulaPlayer` lifecycle races: allocated new `sessionId` before invoking prior stop callbacks, added a `ctx.resume()` startup deadline for iOS Safari, computed `baseStart` after preparation, rejected closed caller-owned contexts, and preserved natural release tails on score completion.

## [0.7.0] - 2026-11-29

### Added

- Exported the `./obsidian` subpath (`notula/obsidian`) for the Obsidian plugin adapter, added `tests/docs-sync.test.ts` to keep version and documentation references aligned, and configured Release Please alongside monthly grouped `devDependencies` updates.

### Changed

- **Breaking:** Defaulted score rendering to `standalone: true` (pass `{ standalone: false }` for Bravura font `<text>`), and removed unintended internal math, layout, parser, and integration helpers (`hasOwn`, `rational`, `cmp`, `makeGlyphBox`, `shiftItem*`, `parseFenceParams`, `MAX_PLAYBACK_OCCURRENCES`, etc.) from public `notula`, `notula/audio`, and `notula/integrations` entrypoints.
- Updated the Obsidian plugin for Community Plugins review requirements, replacing undocumented internal `vault.config` access with Obsidian's public `getAvailablePathForAttachment` API, applying sentence-case settings labels, stripping bundled `smplr` `console.warn`/`console.log` calls, adding scroll/download timer cleanup on unload, and documenting network sample playback disclosures.
- Synchronized `llms.txt`, `docs/SYNTAX.md`, `docs/INTEGRATIONS.md`, and `THIRD_PARTY_NOTICES.md` (`130` Bravura glyphs) with current package entrypoints and syntax; split CI timing suites into a serial pass with existing thresholds preserved.

*Note: `0.7.0` is the first public npm release of `notula` and also ships the `0.6.1` unbeamed tuplet bracket collision fix and Obsidian hover-toolbar PNG/SVG export.*

## [0.6.1] - 2026-11-28

### Added

- Obsidian plugin image export menu (`Copy PNG`, `Save PNG (2x)`, `Save SVG`) in the hover toolbar, exporting the active `Wrap`/`Pano` score with padding, zero chrome, print-light white/ink defaults (plus theme/transparent options), playback highlight stripping, ultra-wide canvas downscaling safeguards, and mobile Vault attachment fallback.

### Fixed

- Unbeamed tuplet brackets now probe real stem positions, reserve numeral half-height and hook-tip clearances, and avoid collisions with member stems, hooks, and neighbor accidentals across ascending, descending, and two-voice passages.
- Mitigated Obsidian Live Preview edit-button overlap with Notula's `</>` toggle and hardened export cleanup on block unload.

## [0.6.0] - 2026-11-28

### Added

- Expressive and pedagogical engraving: Volta 1st/2nd endings, Baroque ornaments (`\trill`, `\prall`, `\mordent`, `\turn`), `8va`/`8vb` ottava brackets, piano sustain pedal (`Ped.`/`*`), rolled chord arpeggios, Bravura `cutOut` accidental interlocking, `\breathe`/`\caesura`, measured stem tremolos, `64th`/`128th` flags and rests, partial-chord ties, automatic `\acciaccatura` slurs, octave-transposing clefs (`treble_8`, `treble^8`, `bass_8`, `bass^8`), scale-degree carets (`\deg`), Display/Compact lead-sheet chord symbols (`\ch`), horizontal analysis brackets (`\bracket`), editorial parenthesized noteheads (`\parenthesize`), and cross-staff kneed beaming (`\staffUp`/`\staffDown`).
- Pluggable `AudioVoiceBackend` interface, subtle musical micro-expression, playback speed control, and optional lazy-loaded `smplr` (`SplendidGrandPiano`) playback in the Playground and Obsidian plugin (with 2.5s offline fallback and built-in offline synth toggle).
- Pre-bundled Obsidian Community Plugin release build (`npm run build:obsidian`) with `MarkdownRenderChild` lifecycle, zoom, speed, Panorama horizontal scroll view, `</>` score/source toggle, and `@media print` styling.
- Vectorized `[N]otula` wordmark & icon, theme-aware classical showcase SVGs (Beethoven Op. 13 *Pathétique*, Liszt *Liebestraum* No. 3, Rachmaninoff Op. 3 No. 2), blind-tested `llms.txt`, integration guides (`docs/INTEGRATIONS.md`), and Obsidian release checklist.

### Changed

- Browser and Obsidian score mounts build SVG DOM nodes directly without `innerHTML`.
- Shared debounced `ResizeObserver`, document-level render budgets (`maxBlocks`/`maxInline`), chronological audio event caps, annotation length caps, and Unicode Bidi/control-char sanitization hardened against multi-block and pathological inputs.

## [0.5.0]

### Added

- Standalone SVG music glyph paths, Web Audio playback, and Markdown integrations.
- An Obsidian build for score rendering and playback in Reading view and Live Preview.

## [0.4.0]

### Added

- Two-voice notation, piano grand staff, and width-based system wrapping.

## [0.3.0]

### Added

- Inline and display embedding modes, passage highlights, and harmonic annotations.

## [0.2.0]

### Added

- Free-meter passages, tuplets, grace notes, and repeat barlines.

## [0.1.0]

### Added

- Staff engraving for short single-voice examples and a local Playground.
