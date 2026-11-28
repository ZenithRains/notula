# Notula syntax

Enter a short score in the [local Playground](../README.md#local-playground) (`npm ci && npm run dev`) or pass it to `renderToString`. A percent sign starts a comment that lasts to the end of the line.

```text
\clef treble \key g \major \time 3/4
\relative c'' { d4 g,8( a b c) | d4 g,4 g4 | g2. |. }
```

## Pitch and rhythm

| Syntax | Meaning |
| --- | --- |
| `c d e f g a b` | Letter names. `c` is C3, `c'` is middle C, and `c,` is C2. Add apostrophes or commas to change octaves. |
| `fis`, `ees`, `bes` | F sharp, E flat, and B flat. Use `is` for sharp, `es` for flat, `isis` for double sharp (`fisis`), and `eses` for double flat (`beses`). Spell the pitch you want to hear, including alterations supplied by the key signature. |
| `fis'!`, `fis'?` | Force an accidental or request a parenthesized courtesy accidental. |
| `\relative c' { c4 e g c }` | Choose the nearest diatonic octave as the phrase proceeds. Add apostrophes or commas for octave shifts. |
| `\clef treble`, `\key c \minor`, `\time 6/8` | Set the clef, key, and time signature. `\time C` and `\time C\|` give common and cut time. |
| `c'4 d' e'8.` | A quarter note, an inherited quarter note, and a dotted eighth note. Base durations are `1 2 4 8 16 32 64 128` with up to two dots. |
| `<c' e' g'>4 r4 s4` | A chord, a visible rest, and a silent spacer. Use `\measureRest` for a whole-measure rest. |
| `\tuplet 3/2 { c'8 d' e' }` | Three notes in the time of two. Use `[` and `]` on notes to specify a beam group. |
| `\partial 8`, `\cadenzaOn` | Set a pickup length or begin a free-meter passage. Pickup base durations are `1 2 4 8 16 32` with up to two dots. `\cadenzaOff` returns to measured time. |

## Voices and staves

Use `<< { ... } \\ { ... } >>` for two simultaneous voices in one staff. Use `\grandStaff` with two `\staff` blocks for piano notation. Within a grand staff, `\staffUp` and `\staffDown` move subsequent notes and chords to the specified staff, including notes within a beam.

```text
\grandStaff {
  \staff { \clef treble \time 2/4 s2 |. }
  \staff {
    \clef bass \time 2/4
    << { c8[ g \staffUp c' e'] |. } \\ { c,2 |. } >>
  }
}
```

## Expression and form

| Syntax | Meaning |
| --- | --- |
| `c'8( d' e' f')`, `g'4~ g'8` | Slur a phrase or tie repeated pitches. |
| `c'4-.`, `c'4->`, `c'4--`, `c'4-^`, `c'4\fermata` | Staccato, accent, tenuto, marcato, and fermata. |
| `c'4\p\< d' e'\f`, `e'4\> d' c'\!` | Add dynamics and hairpins. Close a hairpin with `\!` or a compatible steady dynamic. Dynamics are `\ppp \pp \p \mp \mf \f \ff \fff \sf \sfz \sffff \fp`. |
| `\tempo "Andante" 4 = 84`, `c'4\breathe`, `c'4\caesura` | Set tempo or mark a break in the phrase. Tempo beat units are `1 2 4 8 16 32` with at most one dot. |
| `c'4\trill`, `\prall`, `\mordent`, `\turn` | Add an ornament after a note. Use `\grace { d'16 }` or `\acciaccatura { d'16 }` before its main note. |
| `c'4\sustainOn d'4\sustainOff` | Press and release the damper pedal. |
| `\ottava 1`, `\ottava -1`, `\ottava 0` | Start an octave-up or octave-down bracket, or end it. |
| `c'4\tremolo 16`, `<c' e' g'>4\arpeggioUp` | Add a stem tremolo (`8`, `16`, or `32`) or a rolled chord (`\arpeggio`, `\arpeggioUp`, or `\arpeggioDown`). |
| `\|`, `\|\|`, `\|.`, `\|:`, `:\|`, `:\|:` | Ordinary, double, final, and repeat barlines. Use `\volta 1` and `\volta 2` for alternate endings. |
| `\break` | Begin another system in display mode. |

## Teaching marks

| Syntax | Meaning |
| --- | --- |
| `\hl primary { c'4 d' }` | Color a passage using a named role from the highlight palette. |
| `c'4\ch "Bbmaj7/D"` | Place a lead-sheet or slash chord symbol above the staff. |
| `g'4_"V^6_5/V"`, `g'4^"Dominant"` | Place a Roman numeral with inversion figures below the staff, or a text label above it. |
| `fis'4^\deg "#4"`, `ees'4_\deg "b3"` | Label a scale degree above or below the staff. |
| `c'4_\bracket "Cadence" d' e'\bracketEnd` | Mark a span with a labeled bracket. Omit the underscore for a bracket above the staff. |
| `\parenthesize c'4`, `<\parenthesize c' e' g'>4` | Parenthesize an editorial notehead or an individual chord tone. |

## Embedding modes

| Mode | Use |
| --- | --- |
| `display` | A score block. Set `maxWidth` in staff spaces (`sp`) for automatic system wrapping. The Playground's Panorama control shows the score as a scrollable single system. |
| `compact` | A staff fragment in running text. Use `sizeUnit: 'em'` to size it with surrounding text. |
| `micro` | One symbol or theory expression, such as `F#m7`, `\note 4.`, `\rest 8`, `\rn "V^6_5/V"`, `\fig "6/4"`, or `\deg{#4}`. The `\note` and `\rest` commands accept `1 2 4 8 16 32` with up to two dots. |

The default, `standalone: true`, embeds music glyph outlines as SVG `<path>` elements. Use `standalone: false` to render music glyphs as Bravura font `<text>` elements and load Bravura in the host. Text annotations can still use text fonts. The README previews use music glyph outlines throughout.

Notula supports up to two voices per staff. It is designed for short examples in a single SVG, with system wrapping in display mode. See [Integrations](INTEGRATIONS.md) for embedding in websites and notes.
