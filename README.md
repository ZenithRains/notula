# Notula

**Notula** is a clean-room, MIT-licensed, zero-runtime-dependency **music snippet engraving engine** for the web, Markdown, music theory pedagogy, and AI documentation — inspired by KaTeX.

- **Sync pure-function pipeline**: `DSL -> AST -> Music IR -> sp-unit LayoutTree -> SVG`
- **3-Tier Embedding**: `Micro-Inline` (`1.2–1.6 em`, lead-sheet & slash chords `F#m7`/`Bbmaj7/D`, scale degrees `\deg{3}`/`\deg{#4}`/`\deg{b6}`, inline clefs incl. octave clefs `treble_8`/`treble^8`/`bass_8`/`bass^8`, time signatures, dynamics, ornaments, `\breathe`/`\caesura`, notes, rests, Roman numerals & figured bass), `Compact-Inline`, and responsive multi-system `Display Block` (`1–16+` measures, `\partial` pickups, `C`/`C|` meters, `\measureRest`, octave clefs `treble_8`/`treble^8`/`bass_8`/`bass^8`, key cancellations, cross-system curves & tuplet continuations)
- **Expressive & Pedagogical Engraving**: Articulations, steady dynamics (`\ppp`–`\fff` / `\sfz` / `\fp`), cross-system hairpins, tempo marks, Volta 1st/2nd endings (`\volta 1|2`) with isolated sustain pedal state, Baroque ornaments (`\trill`/`\prall`/`\mordent`/`\turn`), `8va`/`8vb` ottava brackets, `Ped.`/`*` sustain pedals, rolled arpeggios, `\breathe`/`\caesura`, stem `\tremolo 8|16|32`, automatic `\acciaccatura` slurs, tie-aware & `cutOut`-interlocking accidentals, parenthesized / editorial noteheads (`\parenthesize`, `PAR-01`), `\hl <role> { ... }`, Display/Compact Lead-Sheet & slash chord symbols (`\ch "Bbmaj7/D"` / `^\ch "G7#11"` with Bravura accidentals), Roman numerals + figured bass (`_"V^6_5/V"`), scale-degree carets (`^\deg "#4"` / `_\deg "b6"`), labeled horizontal analysis brackets (`\bracket "Motiv a"` / `_\bracket "PAC"` ... `\bracketEnd`, `BRK-01`), fingerings, and labels (showcased together in Playground Preset 31, `Cycles 9–24` Sprint 2 capstone)
- **Polyphony & Grand Staff**: Two voices per staff (`<< { ... } \\ { ... } >>`), cross-voice accidental reconciliation, unison merging, collinear 2nds, voice-aware cross-system slur clearance (`SLUR-05`), SATB / piano Grand Staff with parametric curly brace
- **Cross-Staff Beaming**. Use `\staffUp` and `\staffDown` in a two-staff `\grandStaff` to move subsequent notes and chords of a voice between staves. Mixed beam groups use inward-facing stems and reserve inter-staff clearance. Playback and highlighting retain the original event identity. Playground Preset 32 shows a piano arpeggio with sustain and a `52 sp` wrap.
- **Zero-Font Standalone SVG Export**: Embed pre-extracted Bravura 1.482 outlines (123 glyphs) directly as `<path>` (`standalone: true`) — zero `@font-face` or external CSS needed
- **Web Audio Playback**: Built-in `NotulaPlayer` synthesizer with follow-along highlight, repeats/Volta isolation, ties, grace notes, discrete tempo clock, continuous hairpin gain contours, ornaments, sustain pedal, rolled arpeggios, breath phrasing, stem tremolos, and multi-staff polyphony

---

## Quick Start

```ts
import { renderToString, compile } from 'notula';
import { playScore } from 'notula/audio';

// 1. Display Block (with zero-font standalone SVG paths)
const svg = renderToString('\\clef treble \\key g \\major \\time 3/4 d\'\'4 g\'8( a\' b\' c\'\') | d\'\'4 g\'2 |.', {
  pxPerSp: 12,
  maxWidth: 60,
  standalone: true,
});

// 2. Micro-Inline (1.2–1.6 em, safe in prose)
const micro = renderToString('\\rn "V^6_5/V"', { mode: 'micro', standalone: true });

// 3. Compact-Inline
const compact = renderToString('\\clef treble <c\' e\' g\' b\'>4', {
  mode: 'compact',
  sizeUnit: 'em',
  emPerSp: 0.25,
  standalone: true,
});

// 4. Web Audio Playback
const { ir } = compile('\\clef treble c\'4 e\' g\' c\'\'1 |.');
playScore(ir, { bpm: 108 });
```

## Markdown / Rehype / Obsidian Integration

```ts
import { notulaMarkdownItPlugin, createRehypeNotulaPlugin, renderNotulaInElement } from 'notula/integrations';

// markdown-it
md.use(notulaMarkdownItPlugin, { standalone: true });

// unified / rehype
processor.use(createRehypeNotulaPlugin({ standalone: true }));

// Browser auto-render with ResizeObserver wrapping
const handle = renderNotulaInElement(document.body, { standalone: true, autoResize: true });
```

See [examples/obsidian-plugin/](examples/obsidian-plugin/README.md) for the Obsidian Markdown block reference adapter.

### Obsidian Community Plugin Release (`npm run build:obsidian`)

Build a zero-dependency, self-contained Obsidian Community Plugin bundle (`main.js`, `manifest.json`, and `styles.css` with dark-mode `currentColor` adaptation, responsive `ResizeObserver` wrapping, inline `notula:`/`notula-compact:` rendering, and lazy Web Audio playback):

```bash
npm run build:obsidian
```

Then copy the generated files from `dist-obsidian/` into your vault's `.obsidian/plugins/notula-scores/` folder:

- `dist-obsidian/main.js`
- `dist-obsidian/manifest.json`
- `dist-obsidian/styles.css`

Enable **Notula Music Scores** in Obsidian Settings -> Community plugins.

## License

- Source code: **MIT** ([LICENSE](file:///Users/catoarcus/Scores/LICENSE))
- SMuFL font & extracted glyph outlines (`Bravura` 1.482): **SIL OFL 1.1** ([THIRD_PARTY_NOTICES.md](file:///Users/catoarcus/Scores/THIRD_PARTY_NOTICES.md))
