# Changelog

Notable changes to Notula are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Version headings record development milestones from the repository history.

## [Unreleased]

## [0.9.2] - 2026-11-30

### Added

- Obsidian **Live Preview** inline notation rendering via a lightweight CodeMirror 6 `ViewPlugin` (`notula:...` and `notula-compact:...`), expanding back to source on cursor entry and rendering inline SVG when the cursor leaves.
- `\pitch <name>` support in `Micro-Inline` mode (e.g. `\pitch fis` → `F♯`), with clean fallback on unrecognized commands instead of drawing raw `\command` text.

### Fixed

- Balanced single-digit Roman numeral superscript sizing and baseline (e.g. `V7`, `ii7`, `vii°7`) to match stacked inversions (`V6/5/V`) in `Micro-Inline` mode.
- Improved `Compact-Inline` optical vertical alignment, right-side breathing room, and CJK/Latin mixed-prose line-height stability.
- Unified `notula-micro-wrap` / `notula-compact-wrap` wrapper classes in `renderNotulaInElement` to match `markdown-it` and `rehype`.

## [0.9.1] - 2026-11-30

### Added

- Self-contained `<notula-score>` Web Component subpath (`notula/element`, built as standalone `dist-lib/element.js`) for zero-build HTML, teaching notes, and AI Artifacts, supporting `lang="notula" | "lilypond"` and `theme="auto" | "light" | "dark"`.
- Interactive 15-second **Live AI Chat Streaming Demo** on the Notula website showcasing completed-measure streaming (`mountNotulaBlock` + `fromLilypond`) and offline Steinway playback.

### Changed

- Rewrote `README.md`, `README.zh-CN.md`, and `docs/INTEGRATIONS.md` top sections to highlight `v0.9.x` capabilities (`notula/lilypond`, dynamic `import()` streaming chat mounting, `<notula-score>`, and inline music notation) and removed stale pre-publish / legacy `smplr` references.
- Polished `mountNotulaBlock` floating pill hover states and spacing.

## [0.9.0] - 2026-11-30

### Added

- Standalone clean-room `notula/lilypond` subpath (`fromLilypond`, `4.44 KiB` gzipped, zero runtime/DOM/audio/layout dependencies) implementing a 3-tier semantic contract (Tier A silent ignore, Tier B omitted-feature list for restrained footnotes, Tier C explicit rejection rather than mis-rendered music), bounded top-level variable expansion, `\language "english"`, and `\repeat volta 2` (including LilyPond 2.24 inside-body `\alternative` and `\volta 1/2`).
- Completed-Measures-Only streaming helper (`extractCompletedPrefix`) and lightweight audio-decoupled chat UI mounter (`mountNotulaBlock`) in `notula/integrations`, with React StrictMode-safe single-subtree lifecycle, cached `ScoreIR` resize reflow, monotonic `min-height` ratchet during streaming, responsive rastral scaling (`8.0` / `9.2` / `10.0 px/sp`, `overflow-x: auto`), dark/light adaptive palette, collapsible tall scores, floating `▶/■` + `</>` pill (with `>8px` drag guard and optional `onPlay` hook), and zero static `notula/audio` dependency.
- Orthogonal `languages` (default `['notula']`) and `preprocess` (`{ source, notice?, reject? }`) hooks unified across `notulaMarkdownItPlugin`, `createRehypeNotulaPlugin`, and `renderNotulaInElement`, with lossless native code-block fallback and XSS-safe 11px muted grey footnotes.

### Changed

- Updated `docs/INTEGRATIONS.md` with LLM chat UI recipes (opt-in `notula/lilypond`, React/Svelte streaming `mountNotulaBlock`, and page-level singleton `AudioContext` lazy playback).

### Fixed

- Bounded `data-hl` highlight tag length to 64 code units in `src/dsl/parser.ts`, converted `\tempo` lexer diagnostic scanning to an $O(n)$ monotonic cursor, and added reciprocal `dist-lib` subpath sourcemap isolation gates.

## [0.8.2] - 2026-11-29

### Added

- Shared pure-TypeScript multi-anchor Steinway Audio Sprite playback engine (`createPianoSpriteBackend`, `decodePianoSpriteBackend`, `getCachedPianoSpriteBackend`, `decodeBase64Audio`, `PIANO_SPRITE_ANCHORS`) exported from `notula/audio` and `notula/obsidian` (zero binary audio in `dist-lib/`, zero runtime dependencies, Safari 14.0 callback `decodeAudioData` compatible, 15ms voice-stealing fade-out, and full filter/gain node disconnection).
- Reproducible cross-platform 44.1 kHz MP3 Steinway Audio Sprite builder (`scripts/build-piano-sprite.mjs`) with automated `mpg123` gapless priming offset calibration for the Notula website and Obsidian plugin.

### Changed

- Simplified the `notula/obsidian` block toolbar by removing the redundant per-block sound toggle button, added a 150ms anti-flicker delay before showing `Loading…` so local offline sprite decodes play without visual flicker, and updated Settings labels to offline wording (`Grand piano (offline)` / `Felt piano (synth)`) while preserving full `data.json` (`'smplr' | 'builtin'`) compatibility.
- Preserved natural release tails on the final chord in the Playground by resetting only UI state on `onEnd` without hard-stopping the player.

### Fixed

- Resolved reference-less `\relative { ... }` first pitched events as absolute pitch before anchoring subsequent relative notes (`REL-01`), and updated `llms.txt` to default LLMs to absolute pitch.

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
