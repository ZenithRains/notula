import {
  BRAVURA_METRICS,
  NotulaPlayer,
  analyze,
  attachPlaybackHighlight,
  compile,
  compileMicro,
  emitSvg,
  layoutScore,
  parse,
  renderToString,
  type AudioVoiceBackend,
  type CompileResult,
  type LayoutTree,
  type PlaybackHighlightController,
  type PlaybackTimeline,
  type RenderOptions,
} from '../src/index.js';
import { createPanoramaScroll } from '../src/integrations/panorama-scroll.js';
import { cadenzaShowcase, furElise, moonlight, prelude20, raindrop } from './classical-presets.js';

interface Preset {
  readonly label: string;
  readonly code: string;
  readonly wrapWidth?: number;
}

const PRESETS: readonly Preset[] = [
  {
    label: '1. Bach Minuet (G Major)',
    code: `% J.S. Bach / Petzold Minuet in G major (3/4)
\\clef treble \\key g \\major \\time 3/4
d''4 g'8 a' b' c'' | d''4 g'4 g'4 | e''4 c''8 d'' e'' fis'' | g''4 g'4 g'4 |.
`,
  },
  {
    label: '2. 16th Beams & Beamlets',
    code: `% Auto-beaming, 4/4 half-bar split, and secondary beamlets
\\clef treble \\time 4/4
c'8 d' e' f' g' a' b' c'' | c'8. d'16 e'16 f'8. g'16 e'8 c'16 r4 |.
`,
  },
  {
    label: '3. Dense Accidentals & Seconds',
    code: `% Second-interval displacement, 4-note cluster, right-to-left accidental stack
\\clef treble \\time 4/4
<c' d'>4 <a' b'>8 <c' d' e' f'>4 <c' d' e'>4. |
<cis' eis' gis' bis'>4 <des' f' aes' ces''>8 <ais' b'>4 <b' c'' d'' e''>4. |.
`,
  },
  {
    label: '4. Ledger Lines & cis4 Clearance',
    code: `% Ledger line extension and accidental-vs-ledger clearance
\\clef treble \\time 4/4
cis'4 a4 c''''4 <a b>4 | a1 |
`,
  },
  {
    label: '5. Bass & Tenor Key Templates',
    code: `% Bass clef with 5 flats in 6/8 compound meter
\\clef bass \\key des \\major \\time 6/8
des8 f aes des' f' aes' | ges'8 ees' c' aes f des |.
`,
  },
  {
    label: '6. Gourlay Duration Spacing',
    code: `% Non-linear horizontal spacing from whole note to 32nd rest
\\clef treble \\time 4/4
c'1 | c'2 d'2 | c'4 d' e' f' | c'16 d' e' f' g'8 a' b'8. r32 r32 r4 |.
`,
  },
  {
    label: '7. Minuet (\\relative, Slurs & Repeat)',
    code: `% 4-bar Minuet with \\relative, slurs, tuplet, and repeat barline
\\clef treble \\key g \\major \\time 3/4
\\relative c'' {
  |: d4 g,8( a b c) | d4 g,4 g4 | \\tuplet 3/2 { e'8( d c } b4 a4) | g2. :|
}
`,
  },
  {
    label: '8. Cadenza (\\cadenzaOn, Grace, 5:4, Tie)',
    code: `% Free-meter cadenza with acciaccatura, 5:4 tuplet, tie, and phrasing slur
\\clef treble \\cadenzaOn
\\acciaccatura { fis''8 } g''4( e''8 \\tuplet 5/4 { d''16 c'' b' a' g' } fis'4 ~ fis'8[ e'8] d'2) |.
`,
  },
  {
    label: '9. Pedagogy (Highlights, Roman Numerals & Fingerings)',
    code: `% Semantic highlights, Roman numerals, figured bass, above labels & fingerings
\\clef treble \\key c \\major \\time 4/4
<c' e' g' c''>4-1_"I" \\hl primary { <f' a' c''>4_"IV" } <g' b'@leading d'' f''>4^"Dom.7"_"V^7" <c' e' g' c''>4-5_"I" |
\\hl secondary { d'8-2( e'8-3^"Passing" } f'8-4 \\hl leading { b'8-5) } c''4^"Cadence"_"V^6_5/V" c''4_"I" |.
`,
  },
  {
    label: '10. SATB 4-Part Chorale (Grand Staff + 2 Voices)',
    code: `% 4-part chorale: Grand Staff with 2 voices per staff, unison/2nd collisions & Roman numerals
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    << { e'4 g'4 a'4 b'4@leading | c''4 d''4 b'4@leading c''4 | f'4 e'4 d'4 d'4 | e'1 |. } \\\\
       { c'4 e'4 f'4 g'4 | e'4 f'4 g'4 g'4 | d'4 e'4 c'4 b4@leading | c'1 |. } >>
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    << { g4 c'4 c'4 d'4 | g4 a4 d'4 e'4 | a4 g4 a4 f4 | g1 |. } \\\\
       { c4_"I" c4_"I^6" f4_"IV" g4_"V" | a4_"vi" d4_"ii^6" g4_"V^7" c4_"I" | d4_"ii" c4_"I^6" f4_"ii^6_5" g,4_"V^7" | c1_"I" |. } >>
  }
}
`,
  },
  {
    label: '11. Responsive System Breaking (8-Bar Piano)',
    wrapWidth: 72,
    code: `% 8-bar Grand Staff with automatic DP system breaking and cross-system tie & slur
\\grandStaff {
  \\staff {
    \\clef treble \\key g \\major \\time 3/4
    \\relative c'' {
      d4 g,8( a b c) | d4 g,4 g4 | e'8( d c b a g) | fis4( a4 d4~ |
      d8 b g a b c) | b4( g4 c4) | a8( fis d e fis d) | g2. |.
    }
  }
  \\staff {
    \\clef bass \\key g \\major \\time 3/4
    g2 b4 | b4 d'4 b4 | c'2. | d'4 c'4 b4 |
    g2 e4 | d2 c4 | d2 d4 | g,2. |.
  }
}
`,
  },
  {
    label: '12. Pickup (\\partial), Cut Time (C|) & Repeat',
    code: `% Cut time (C|), dotted-quarter pickup (\\partial 4.), 2 voices, Grand Staff, repeat & Roman numerals
\\grandStaff {
  \\staff {
    \\clef treble \\key g \\major \\time C| \\partial 4.
    \\relative c'' {
      d8 e8 fis8 |: << { g4 b4 d2 | e4 c4 a2 } \\\\ { b,4 d4 g2 | g4 e4 fis2 } >> :| g1 |.
    }
  }
  \\staff {
    \\clef bass \\key g \\major \\time C| \\partial 4.
    r4. |: g,4_"I" g4_"I" b2_"I^6" | c4_"IV" a,4_"ii" d2_"V" :| g,1_"I" |.
  }
}
`,
  },
  {
    label: '13. Articulations, Dynamics & Fermata (Grand Staff)',
    wrapWidth: 58,
    code: `% Slurred staccato/tenuto, tied accent (-> ~ -.), \\sfz & \\fp, rest \\fermata, dynamics above Roman numerals
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    e'8-.( f'8-. g'8-- a'8--) g'4-> ~ g'4-. |
    f'4-^\\sfz e'4 d'4\\fp r4\\fermata |
    e'8-.( g'8-. c''8-- b'8--) a'4-> ~ a'4-. |
    g'4-> f'4 e'2\\fermata |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    c4\\p_"I" g,4 c4 e4 |
    d4\\sfz_"ii" c4 g,4_"V^7" r4\\fermata |
    c4\\mp_"I" e4 f4_"IV" d4 |
    g4_"V^7" g,4 c2\\pp_"I" |.
  }
}
`,
  },
  {
    label: '14. Key Modulation & Cancellations',
    wrapWidth: 52,
    code: `% G major (1#) -> C major (natural cancellation) -> Bb major (2b) across Grand Staff with narrow wrap
\\grandStaff {
  \\staff {
    \\clef treble \\key g \\major \\time 4/4
    g'4 a'4 b'4 c''4 | d''4 b'4 g'2 |
    \\key c \\major
    c''4 b'4 a'4 g'4 | f'4 e'4 d'2 |
    \\key bes \\major
    bes'4 a'4 g'4 f'4 | ees'4 d'4 c'2 | bes'1 |.
  }
  \\staff {
    \\clef bass \\key g \\major \\time 4/4
    g,4_"I" b,4 d4 g4 | d4_"V" a,4 d2 |
    \\key c \\major
    c4_"I" g,4 c4 e4 | f4_"IV" c4 g,2_"V" |
    \\key bes \\major
    bes,4_"I" f,4 bes,4 d4 | ees4_"IV" g,4 f,2_"V^7" | bes,1_"I" |.
  }
}
`,
  },
  {
    label: '15. Dynamic Hairpins & Tied Swell',
    wrapWidth: 58,
    code: `% Continuous \\p \\< ... \\f across tied pitch, \\> to \\!, interior \\sfz, Roman numerals & wrap
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    c'2\\p\\< ~ c'2 ~ | c'4 d'4\\sfz e'4 f'4\\f |
    g'2\\> e'2\\! | d'4 c'4 b4 d'4 |
    c'2\\mp\\< ~ c'4 d'4\\f | e'1\\pp |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    c2\\p\\<_"I" g2 | a4_"vi" f4\\sfz_"IV" c'4_"I" a4\\f_"vi" |
    g2\\>_"V" c'2\\!_"I" | f4_"ii^6" e4 g4_"V^7" g,4 |
    c2\\mp\\<_"I" f2\\f_"IV" | c1\\pp_"I" |.
  }
}
`,
  },
  {
    label: '16. Tempo & Grace Engraving (AUD-06 + GRC-02)',
    code: `% Tempo markings (metronome, dotted unit, text-only) & GRC-02/GRC-03 grace engraving
\\clef treble \\key c \\major \\time 4/4
\\tempo "Allegro" 4 = 120
\\acciaccatura { g'8 } fis'4 \\grace { d'8. e'16 } c'4 \\grace { c'8 d'16 e'16 } g'2 |
\\tempo "Meno mosso" 4. = 66
\\grace { c'4 d'8 } e'4 \\grace { e'16[ f'16] g'16 } a'4 g'2 |
\\tempo "a tempo"
\\acciaccatura { b'16 c''16 } d''4 c''4 b'4 c''4 |.
`,
  },
  {
    label: '17. Measure Rests, Cautionaries & Unison Beams',
    code: `% 3/4 Grand Staff: \\measureRest (incl. \\fermata & silent LH), cross-bar tie chain, (?) cautionaries & unison beams
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 3/4
    \\measureRest\\fermata |
    << { c'8 d'8 e'4 g'4 } \\\\ { c'8 e'8 c'2 } >>
    r4 fis'2~ |
    fis'8~ fis'8 f'4 \\grace { bes'?8 } a'4 |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 3/4
    \\measureRest\\fermata |
    \\measureRest |
    d2._"V" |
    d2_"V" g,4_"I" |.
  }
}
`,
  },
  {
    label: '18. Volta 1st & 2nd Endings',
    wrapWidth: 52,
    code: `% 1st & 2nd endings with multi-measure volta brackets, narrow wrap splitting, dynamics & Roman numerals
\\clef treble \\key c \\major \\time 4/4
\\tempo "Allegretto" 4 = 112
|: c'4\\p_"I" d'4 e'4 f'4 | g'4^"Common"_"V" e'4 c'2 |
\\volta 1 d'4\\f\\<_"ii" e'4 f'4 g'4 | a'4 g'4 f'4\\ff d'4 :|
\\volta 2 e'4\\mf_"iii" g'4 c''4 b'4 | c''2^"Cadence"_"I" c'2 ||
`,
  },
  {
    label: '19. Baroque Ornaments (Trill, Prall, Mordent, Turn)',
    code: `% Key-aware ornaments (trill, prall, mordent, turn), chord trill, stacked marks & crescendo trill
\\clef treble \\key g \\major \\time 4/4
\\tempo "Moderato" 4 = 96
e'4\\trill fis'4\\prall g'4\\mordent a'4\\turn |
<g' b' d''>2\\trill e''4-.->^\\trill\\fermata^"Cadenza" d''4 |
b'4\\prall c''4\\mordent d''2\\p\\<\\trill~ |
d''4\\f e''4 a'4\\turn g'4 |.
`,
  },
  {
    label: '20. Ottava Brackets (8va / 8vb Grand Staff)',
    wrapWidth: 48,
    code: `% Grand Staff with RH 8va wrapping into (8va) across break, LH 8vb bass octaves, ornaments, slurs & hairpins
\\grandStaff {
  \\staff {
    \\clef treble \\key g \\major \\time 4/4
    \\tempo "Andante" 4 = 92
    g'4(\\mp b'4 \\ottava 1 d''4\\< g''4 |
    b''4\\trill a''4 g''2\\f) |
    e'''4(\\prall d'''4 c'''4 b''4 |
    a''4\\mordent\\> g''4 fis''2\\p\\!) |
    \\ottava 0 d''4(\\mp c''4 b'4 a'4 |
    g'2\\pp) r2 |.
  }
  \\staff {
    \\clef bass \\key g \\major \\time 4/4
    g,4\\mp_"I" b,4 d2 |
    \\ottava -1 g,,4_"I" b,,4 d,2\\f |
    c,4_"IV" b,,4 a,,4 g,,4 |
    d,,2\\>_"V" d,2\\p\\! |
    \\ottava 0 g,4\\mp_"I" a,4 b,4 d4 |
    g,2\\pp_"I" r2 |.
  }
}
`,
  },
  {
    label: '21. Piano Sustain Pedal (Ped. / * & Nocturne)',
    wrapWidth: 52,
    code: `% Nocturne-inspired G major 3/4 Grand Staff with LH arpeggios, Ped./*, syncopated re-pedal, trill, slurs & hairpins
\\grandStaff {
  \\staff {
    \\clef treble \\key g \\major \\time 3/4
    \\tempo "Andante cantabile" 4 = 72
    b'4(\\p\\< d''2\\trill |
    g''4\\f) fis''8(\\prall\\> e''8 d''8 c''8\\p\\!) |
    b'4(\\mp a'8 g'8 fis'8\\trill g'8 |
    a'2\\> g'4\\pp) |.
  }
  \\staff {
    \\clef bass \\key g \\major \\time 3/4
    g,8\\sustainOn_"I" d8 b8 d'8 b8 d8 |
    c8\\sustainOff\\sustainOn_"IV" g8 c'8 e'8 c'8 g8 |
    d8\\sustainOff\\sustainOn_"V^7" a8 c'8 d'8 c'8 a8\\sustainOff |
    g,8\\sustainOn_"I" d8 b8 d'8 g4\\sustainOff |.
  }
}
`,
  },
  {
    label: '22. Rolled Chord Arpeggios (Up & Down)',
    wrapWidth: 52,
    code: `% Eb major piano/harp Grand Staff: \\arpeggio, \\arpeggioUp, \\arpeggioDown (dense accidentals), \\sustainOn/\\sustainOff & cadence
\\grandStaff {
  \\staff {
    \\clef treble \\key ees \\major \\time 4/4
    \\tempo "Espressivo" 4 = 84
    <ees' g' bes' ees''>2\\arpeggio\\p\\< <bes d' f' aes'>2\\arpeggioUp |
    <ces' ees' ges' bes'>2\\arpeggioDown\\mf\\> <bes d' f' aes'>2\\arpeggioUp\\p\\! |
    <ees' g' bes' ees''>1\\arpeggio\\pp |.
  }
  \\staff {
    \\clef bass \\key ees \\major \\time 4/4
    <ees, bes, ees>2\\arpeggio\\sustainOn_"I" <bes, f aes>2_"V^7" |
    <ces, ges, ces>2\\sustainOff\\sustainOn_"bVI" <bes, f bes>2\\sustainOff\\sustainOn_"V^7" |
    <g, d g b>2\\arpeggio\\sustainOff_"V/vi" <ees, bes, ees>2\\arpeggio_"I" |.
  }
}
`,
  },
  {
    label: '23. Breath Marks, Caesura & CutOut Accidentals',
    wrapWidth: 52,
    code: `% F-minor / Eb-major chromatic chorale-nocturne: \\breathe, \\caesura & ACC-04 cutout accidental interlocking
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    \\tempo "Lento espressivo" 4 = 68
    <f' aes' c''>2\\p\\< <beses fes'>4 <f' aes' c''>4\\mf\\breathe |
    <ces' ees' ges' bes'>4\\mp <ees' bes' g''>4 <e' b' g''>4 r4\\breathe |
    <ees' bes' g''>4\\mf <beses fes'>4 <e' b' g''>4\\f\\caesura r8 c''8\\pp( |
    des''4\\p <bes' g''>4 <aes' f''>2) |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    <f, c f>2\\sustainOn_"i" <ges, des fes>4 <f, c f>4\\sustainOff\\breathe |
    <aes, ees aes>4\\sustainOn_"III" <ces ges ces'>4 <g, d b>4\\sustainOff r4\\breathe |
    <ees, bes, ees>4\\sustainOn_"bVII" <ges, des ges>4 <g, d g>4\\sustainOff\\caesura r4 |
    <f, c f>2\\sustainOn_"i" <c g c'>4 <f, c f>4\\sustainOff |.
  }
}
`,
  },
  {
    label: '24. Stem Tremolos & Polyphonic Cross-System Slurs',
    wrapWidth: 52,
    code: `% Dramatic 4-bar Grand Staff: whole/half/quarter/8th stem tremolos, polyphonic mixed-direction & tuplet cross-system slurs
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    \\tempo "Allegro agitato" 4 = 108
    <c' e' g'>1\\tremolo 16\\p\\< |
    << { c''4\\mf d''4 e''4( \\tuplet 3/2 { g''8 a''8 b''8 } | c'''4) b''4\\f\\> a''4\\tremolo 16 g''4\\mp\\! } \\\\ { e'2\\tremolo 16 g'4( c''4 | d'4) e'4 f'2\\tremolo 16 } >>
    e'8\\tremolo 32 f'8\\tremolo 32 g'4\\tremolo 16 <e' g' c''>2\\tremolo 16\\ff |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    <c, c>1\\tremolo 16\\p\\<\\sustainOn_"I" |
    <c, c>2\\mf\\sustainOff\\sustainOn_"I" <g, g>2\\tremolo 32_"V" |
    <a, a>2\\sustainOff\\sustainOn_"vi" <f, f>2\\tremolo 16_"IV" |
    <g, g>2\\tremolo 32\\sustainOff\\sustainOn_"V" <c, c>2\\ff\\sustainOff_"I" |.
  }
}
`,
  },
  {
    label: '25. Partial-Chord Ties & Suspensions (4-3 / 7-6)',
    wrapWidth: 52,
    code: `% Palestrina/Bach-style Grand Staff suspension & partial-chord tie showcase (TIE-05)
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    \\tempo "Andante sostenuto" 4 = 72
    <c'~ e' g'>2 <c' f' a'>4 <d' f' g'>4 |
    <c' e' g'~>4 <d' f' g'>4 <b d' g'>4 <d' f'~ g'>4 |
    <c' e' f'>4 <c' e'~ g'>4 <b e' gis'>2 |
    <a c'~ e'>4 <g c' d'~>4 <g b d'>4 <c' e' g'>4 |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    c2~_"I" c4_"IV^6_4" b,4_"V^6_5" |
    c4_"I" a,4_"ii^6" g,2~_"V^7" |
    g,4_"V^7-6" c4_"I" e2_"V/vi" |
    f4_"IV^6" g,4_"V^4-3" g,4_"V" c4_"I" |.
  }
}
`,
  },
  {
    label: '26. Scale Degrees (^1-^7) & Acciaccatura Slurs',
    wrapWidth: 52,
    code: `% Tonal scale-degree carets (DEG-01) & automatic acciaccatura slurs (GRC-04)
\\clef treble \\key c \\major \\time 4/4
\\tempo "Moderato" 4 = 96
c'4^\\deg "1"_"I" d'4^\\deg "2" e'4^\\deg "3"_"I^6" fis'4@pivot^\\deg "#4"_"V6/V" |
\\acciaccatura { a'8 } g'4^\\deg "5"_"V" aes'4@accent_\\deg "b6"_"bVI" \\acciaccatura { b'16 c''16 } d''4^\\deg "2"_"V^7" b'4@leading^\\deg "n7"_"V^7" |
c''4^\\deg "1"_"I" a'4^\\deg "6"_"vi" f'4^\\deg "4"_"IV" <d' g' b'>4_\\deg "5"_"V" |
\\acciaccatura { d''8 } c''1^\\deg "1"_"I" |.
`,
  },
  {
    label: '27. Octave Clefs (Tenor treble_8 & Bass_8)',
    wrapWidth: 52,
    code: `% Modern choral Tenor (treble_8) & Double Bass (bass_8) Grand Staff (CLEF-04)
\\grandStaff {
  \\staff {
    \\clef treble_8 \\key d \\major \\time 4/4
    \\tempo "Andante cantabile" 4 = 84
    a4 b8( cis'8) d'4 a4 | \\clef treble^8 g''4( a''8 b''8) a''2 |
    \\clef treble_8 b4 a8( g8) fis4 e4 | d1 |.
  }
  \\staff {
    \\clef bass_8 \\key d \\major \\time 4/4
    d,2_"I" g,2_"IV" | d,2_"I^6" a,2_"V" |
    b,4_"vi" e,4_"ii^6" a,2_"V^7" | d,1_"I" |.
  }
}
`,
  },
  {
    label: '28. Lead-Sheet Chord Symbols (\\ch) & Dual Analysis',
    wrapWidth: 52,
    code: `% Jazz-classical dual analysis: Lead-Sheet chords (\\ch) & Roman numerals (CHORD-SYM-01)
\\clef treble \\key bes \\major \\time 4/4
\\tempo "Swing ballad" 4 = 76
d'4\\ch "Bbmaj7/D"_"IV^6" f'4^\\ch "G7#11"_"V^7/V"( b'!8 a'8 cis''4) |
c''4\\ch "Cm7"_"ii^7"( bes'8 a'8) g'4\\ch "F7b9"_"V^7" ges'4 |
f'4\\ch "F#dim7"_"viio7"( fis'8 a'8) c''4( d''4) |
bes'2\\ch "Bb6"_"I"( a'8 g'8 f'4) |.
`,
  },
  {
    label: '29. Analysis Brackets (\\bracket Motiv / HC / PAC)',
    wrapWidth: 52,
    code: `% Form & cadence analysis brackets across Grand Staff + \\break (BRK-01)
\\grandStaff {
  \\staff {
    \\clef treble \\key c \\major \\time 4/4
    \\grace { d''16 } c''8[@primary(\\bracket "Motiv a" b'8 a'8 g'8]) e''4~ e''4 |
    d''4( c''4 b'2) | \\break
    a'4( c''4)\\bracketEnd b'4 c''4 |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 4/4
    <c, g, e>2\\sustainOn_"I" <f, c f>2\\sustainOff_"IV" |
    <d, a, f>2\\sustainOn_"ii"_\\bracket "HC" <g, d f>2\\sustainOff_"V^7"\\bracketEnd |
    <f, c f>2_"IV" <g, d f>4\\sustainOn_"V^7"_\\bracket "PAC"
    <c, g, e>4\\sustainOff_"I"\\bracketEnd |.
  }
}
`,
  },
  {
    label: '30. Editorial Noteheads (\\parenthesize)',
    wrapWidth: 52,
    code: `% Editorial / implied parenthesized noteheads across break, chord, cautionary & arpeggio (PAR-01)
\\clef treble \\key c \\major \\time 4/4
\\parenthesize c''4( \\parenthesize des''?4.
<e'' \\parenthesize f''@primary>8\\arpeggioUp) g''4~ | \\break
\\parenthesize g''4 a''8 gis''!8 <cis'' \\parenthesize c'''>4. r8 |.
`,
  },
  {
    label: '31. Sprint 2 Capstone Showcase (Grand Staff)',
    wrapWidth: 24,
    code: `% Sprint 2 Capstone: \\ch + \\bracket + \\tempo + \\volta + \\parenthesize + pedal + treble_8
\\grandStaff {
  \\staff {
    \\clef treble_8 \\key c \\major \\time 2/4
    \\tempo "Moderato" 4 = 108
    |: c'4\\ch "C"(\\bracket "Phrase A" \\parenthesize d'4) |
    \\volta 1 e'4\\ch "Em" f'4 :|
    \\volta 2 g'4\\bracketEnd\\ch "G" r4 |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 2/4
    |: c2\\sustainOn_\\bracket "Pedal"_"I" |
    g,2\\sustainOff_"V" :|
    <g, d>4\\sustainOff\\bracketEnd_"V" r4 |.
  }
}
`,
  },
  {
    label: '32. Cross-Staff Kneed Beaming (Piano Arpeggio)',
    wrapWidth: 52,
    code: String.raw`\grandStaff {
  \staff { \clef treble \time 2/4 s2\p\< | s2\mf | s2\> | s2\p |. }
  \staff {
    \clef bass \time 2/4
    << { c16[ g \staffUp c' e'( g'8) e'16 \staffDown g] |
         d16[ a \staffUp d' f' a'8 f'16 \staffDown a] |
         g,16[ d \staffUp g' b' a'8 f'16 \staffDown d] |
         c16[ g \staffUp c' e' g'8 e'16 \staffDown c] |. }
       \\
       { c,2\sustainOn | d,2\sustainOff\sustainOn | g,2\sustainOff\sustainOn | c,2\sustainOff |. } >>
  }
}
`,
  },
  { label: '33. Beethoven — Für Elise (Cross-Staff)', code: furElise },
  { label: '34. Chopin — Prelude Op. 28 No. 20 (Harmonic Analysis)', code: prelude20 },
  { label: '35. Beethoven — Moonlight Sonata I (mm. 3–6)', code: moonlight },
  { label: '36. Chopin — Raindrop Prelude Op. 28 No. 15 (mm. 5–8)', code: raindrop },
  { label: '37. Expressive Cadenza Showcase', code: cadenzaShowcase },
];

const MICRO_SAMPLE_EXPR = '\\rn "V^6_5/V"';

const dslInput = document.getElementById('dslInput') as HTMLTextAreaElement;
const modeSelect = document.getElementById('modeSelect') as HTMLSelectElement;
const debugToggle = document.getElementById('debugToggle') as HTMLInputElement;
const zoomRange = document.getElementById('zoomRange') as HTMLInputElement;
const zoomValue = document.getElementById('zoomValue') as HTMLSpanElement;
const justifyToggle = document.getElementById('justifyToggle') as HTMLInputElement;
const targetWidthInput = document.getElementById('targetWidthInput') as HTMLInputElement;
const wrapToggle = document.getElementById('wrapToggle') as HTMLInputElement;
const panoramaToggle = document.getElementById('panoramaToggle') as HTMLInputElement;
const resumeFollowBtn = document.getElementById('resumeFollowBtn') as HTMLButtonElement;
const maxWidthInput = document.getElementById('maxWidthInput') as HTMLInputElement;
const standaloneToggle = document.getElementById('standaloneToggle') as HTMLInputElement;
const playBtn = document.getElementById('playBtn') as HTMLButtonElement;
const speedSelect = document.getElementById('speedSelect') as HTMLSelectElement;
const soundSelect = document.getElementById('soundSelect') as HTMLSelectElement;
const soundStatus = document.getElementById('soundStatus') as HTMLSpanElement;
const bpmInput = document.getElementById('bpmInput') as HTMLInputElement;
const bpmHint = document.getElementById('bpmHint') as HTMLSpanElement;
const copySvgBtn = document.getElementById('copySvgBtn') as HTMLButtonElement;
const downloadSvgBtn = document.getElementById('downloadSvgBtn') as HTMLButtonElement;
const previewStage = document.getElementById('previewStage') as HTMLDivElement;
const proseBody = document.getElementById('proseBody') as HTMLDivElement;
const diagList = document.getElementById('diagList') as HTMLUListElement;
const diagCount = document.getElementById('diagCount') as HTMLSpanElement;
const layoutStats = document.getElementById('layoutStats') as HTMLSpanElement;
const metricsBadge = document.getElementById('metricsBadge') as HTMLSpanElement;
const presetsBar = document.getElementById('presetsBar') as HTMLElement;

metricsBadge.textContent = `${BRAVURA_METRICS.fontName} ${BRAVURA_METRICS.fontVersion} (${BRAVURA_METRICS.glyphCount} glyphs)`;

let activePresetIndex = 0;
let lastStaffDsl = PRESETS[0]!.code;
const builtInPlayer = new NotulaPlayer();
let player = builtInPlayer;
let grandPlayer: NotulaPlayer | undefined;
let grandContext: AudioContext | undefined;
let grandBackend: Promise<AudioVoiceBackend | undefined> | undefined;
let grandLoadFailed = false;
let playbackRequest = 0;
let pendingPlayback = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const panoramaPaddingX = 1.2;
let followActive = true;
const panoramaScroll = createPanoramaScroll(previewStage);
let playbackTimeline: PlaybackTimeline | undefined;
let noteheadCenters = new Map<string, number>();
let activeX: number | undefined;
let pan: { id: number; startX: number; scrollLeft: number; moved: boolean } | undefined;
let touchStart: { x: number; y: number } | undefined;
let activeHighlight: PlaybackHighlightController | null = null;
let lastCompiledRes = compile(PRESETS[0]!.code, {});

function isPanorama(): boolean {
  return modeSelect.value === 'display' && panoramaToggle.checked;
}

function stopPlaybackUi(): void {
  playbackRequest++;
  pendingPlayback = false;
  player.stop();
  activeHighlight?.clear();
  panoramaScroll.cancel();
  followActive = true;
  activeX = undefined;
  playbackTimeline = undefined;
  resumeFollowBtn.hidden = true;
  playBtn.textContent = '▶ Play';
  playBtn.classList.remove('playing');
}

function updateBpmUi(): void {
  const raw = bpmInput.value.trim();
  const parsed = raw === '' ? NaN : Number(raw);
  if (raw !== '' && Number.isFinite(parsed)) {
    const clamped = Math.max(10, Math.min(600, parsed));
    bpmHint.textContent = `BPM (Fixed: ${clamped})`;
    return;
  }
  const metTempos = (lastCompiledRes.ir.tempos ?? []).filter(
    (t) => t.quarterBpm !== undefined && Number.isFinite(t.quarterBpm)
  );
  const beat0Bpm = metTempos.find((t) => t.measureIndex === 0 && t.beatStart.num === 0)?.quarterBpm;
  const initBpm = Math.max(10, Math.min(600, beat0Bpm ?? 100));
  const hasMidChanges = metTempos.some((t) => t.measureIndex > 0 || t.beatStart.num !== 0);
  bpmHint.textContent = hasMidChanges ? `BPM (Auto: ${initBpm}…)` : `BPM (Auto: ${initBpm})`;
}

function renderProseShowcase(): void {
  const standalone = standaloneToggle.checked;
  const fSharp = renderToString('F#', { mode: 'micro', standalone });
  const bFlat = renderToString('Bb', { mode: 'micro', standalone });
  const dottedQ = renderToString('\\note 4.', { mode: 'micro', standalone });
  const rnDom = renderToString('\\rn "V^6_5/V"', { mode: 'micro', standalone });
  const figBass = renderToString('\\fig "#6/4/3"', { mode: 'micro', standalone });
  const altoClef = renderToString('\\clef{alto}', { mode: 'micro', standalone });
  const tenorOctClef = renderToString('\\clef{treble_8}', { mode: 'micro', standalone });
  const time68 = renderToString('\\time 6/8', { mode: 'micro', standalone });
  const chordFsm7 = renderToString('F#m7', { mode: 'micro', standalone });
  const chordBbmaj7D = renderToString('Bbmaj7/D', { mode: 'micro', standalone });
  const dynMf = renderToString('\\mf', { mode: 'micro', standalone });
  const fermata = renderToString('\\fermata', { mode: 'micro', standalone });
  const deg3 = renderToString('\\deg{3}', { mode: 'micro', standalone });
  const degSharp4 = renderToString('\\deg{#4}', { mode: 'micro', standalone });
  const degFlat6 = renderToString('\\deg{b6}', { mode: 'micro', standalone });
  const compactChord = renderToString('\\clef treble <c\' e\' g\' b\'>4', {
    mode: 'compact',
    sizeUnit: 'em',
    emPerSp: 0.28,
    standalone,
  });
  const compactMotif = renderToString('\\clef treble c\'8( d\'8 e\'8 f\'8)', {
    mode: 'compact',
    sizeUnit: 'em',
    emPerSp: 0.28,
    standalone,
  });

  proseBody.innerHTML = `
    <p>
      在 G 大调和声进行中，导音 <span class="notula-micro">${fSharp}</span> 倾向于上行解决到主音，而降七级音 <span class="notula-micro">${bFlat}</span> 常作为下属方向离调的标志；附点四分音符 <span class="notula-micro">${dottedQ}</span> 与重属七和弦第一转位 <span class="notula-micro">${rnDom}</span>（数字低音 <span class="notula-micro">${figBass}</span>）均可在行高不破裂的前提下直接嵌入正文。
    </p>
    <p>
      In Harmonic Analysis, a compact Cmaj7 chord <span class="notula-compact">${compactChord}</span> or a 4-note turning motif <span class="notula-compact">${compactMotif}</span> embeds inline with automatic time-signature omission and tight margins.
    </p>
    <p>
      In Lead-Sheet &amp; Theory Notes, inline clefs <span class="notula-micro">${altoClef}</span> / <span class="notula-micro">${tenorOctClef}</span>, compound meters <span class="notula-micro">${time68}</span>, chord symbols <span class="notula-micro">${chordFsm7}</span> → <span class="notula-micro">${chordBbmaj7D}</span>, scale degrees <span class="notula-micro">${deg3}</span> / <span class="notula-micro">${degSharp4}</span> / <span class="notula-micro">${degFlat6}</span>, dynamics <span class="notula-micro">${dynMf}</span>, and phrasing marks <span class="notula-micro">${fermata}</span> flow smoothly inside prose.
    </p>
  `;
}

const presetButtons: HTMLButtonElement[] = [];

function syncActivePreset(): void {
  presetButtons.forEach((btn, idx) => {
    const isActive = idx === activePresetIndex;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  });
}

function initPresets(): void {
  presetsBar.innerHTML = '';
  presetButtons.length = 0;
  PRESETS.forEach((preset, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-btn';
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      activePresetIndex = idx;
      if (modeSelect.value === 'micro') {
        modeSelect.value = 'display';
      }
      dslInput.value = preset.code;
      lastStaffDsl = preset.code;
      if (preset.wrapWidth !== undefined && !isPanorama()) {
        wrapToggle.checked = true;
        maxWidthInput.disabled = false;
        maxWidthInput.value = String(preset.wrapWidth);
        justifyToggle.checked = false;
        targetWidthInput.disabled = true;
      } else {
        wrapToggle.checked = false;
        maxWidthInput.disabled = true;
      }
      bpmInput.value = '';
      syncActivePreset();
      updateScore();
    });
    presetButtons.push(btn);
    presetsBar.appendChild(btn);
  });
  syncActivePreset();
}

function compilePanorama(source: string, options: RenderOptions): CompileResult {
  const ast = parse(source);
  const ir = analyze(ast);
  const staves = ir.staves.map(staff => ({
    ...staff,
    measures: staff.measures.map(measure => ({ ...measure, breakAfter: undefined })),
  }));
  const measures = ir.measures.map(measure => ({ ...measure, breakAfter: undefined }));
  const layout = layoutScore({ ...ir, staves, measures }, options);
  return { ast, ir, diagnostics: ir.diagnostics, layout, svg: emitSvg(layout, options) };
}

function indexNoteheads(layout: LayoutTree, pxPerSp: number): Map<string, number> {
  const centers = new Map<string, { sum: number; count: number }>();
  for (const item of layout.items) {
    if (item.kind !== 'glyph' || item.role !== 'notehead') continue;
    const headX = (item.bbox.minX + item.bbox.maxX) / 2;
    const x = (headX - (layout.minX ?? 0) + panoramaPaddingX) * pxPerSp;
    const ids = new Set([item.sourceId, ...(item.sourceIds ?? [])]);
    for (const id of ids) {
      if (id === undefined) continue;
      const center = centers.get(id) ?? { sum: 0, count: 0 };
      center.sum += x;
      center.count += 1;
      centers.set(id, center);
    }
  }
  return new Map(Array.from(centers, ([id, { sum, count }]) => [id, sum / count]));
}

function scrollToActiveNote(): void {
  if (!followActive || activeX === undefined) return;
  const svg = previewStage.querySelector('svg');
  if (!svg) return;
  const { scrollLeft, clientWidth, scrollWidth } = previewStage;
  const inset = svg.getBoundingClientRect().left - previewStage.getBoundingClientRect().left
    + scrollLeft - previewStage.clientLeft + svg.clientLeft;
  const x = activeX + inset;
  // A pending smooth scroll already covers this note if it falls inside the destination window.
  const left = panoramaScroll.target ?? scrollLeft;
  if (x >= left + 0.15 * clientWidth && x <= left + 0.65 * clientWidth) return;
  const target = Math.max(0, Math.min(x - 0.35 * clientWidth, scrollWidth - clientWidth));
  if (Math.abs(target - left) < 1) return;
  panoramaScroll.to(target, !reducedMotion.matches);
}

function onActiveEvents(ids: readonly string[], elapsedSec: number): void {
  activeHighlight?.onActiveEvents(ids, elapsedSec);
  if (!isPanorama() || !playbackTimeline) return;

  const activeIds = new Set(ids);
  const centers = new Map<string, number>();
  let latestStart = -Infinity;
  for (const span of playbackTimeline.visualSpans) {
    if (span.startSec > elapsedSec + 1e-9) break;
    if (span.endSec <= elapsedSec + 1e-9 || !activeIds.has(span.eventId)) continue;
    const center = noteheadCenters.get(span.eventId);
    if (center === undefined) continue;
    if (span.startSec > latestStart + 1e-9) {
      latestStart = span.startSec;
      centers.clear();
    }
    centers.set(span.eventId, center);
  }
  // A chord has one event ID and its indexed center already averages its noteheads.
  activeX = centers.size ? Array.from(centers.values()).reduce((sum, x) => sum + x, 0) / centers.size : undefined;
  scrollToActiveNote();
}

function suspendFollow(): void {
  if (!isPanorama() || !player.isPlaying() || !followActive) return;
  panoramaScroll.cancel();
  followActive = false;
  resumeFollowBtn.hidden = false;
}

function finishPan(): void {
  const id = pan?.id;
  pan = undefined;
  previewStage.classList.remove('is-panning');
  if (id !== undefined && previewStage.hasPointerCapture(id)) previewStage.releasePointerCapture(id);
}

function updateScore(): void {
  stopPlaybackUi();
  activeHighlight?.dispose();
  activeHighlight = null;
  const mode = modeSelect.value as 'display' | 'compact' | 'micro';
  const pxPerSp = Number(zoomRange.value) || 12;
  const standalone = standaloneToggle.checked;
  zoomValue.textContent = `${pxPerSp} px/sp`;
  playBtn.disabled = speedSelect.disabled = soundSelect.disabled = mode === 'micro';
  const panorama = isPanorama();
  const wasPanorama = previewStage.classList.contains('is-panorama');
  panoramaToggle.disabled = mode !== 'display';
  previewStage.classList.toggle('is-panorama', panorama);
  previewStage.tabIndex = panorama ? 0 : -1;
  if (!panorama) finishPan();

  const maxWidth =
    mode === 'display' && wrapToggle.checked ? Number(maxWidthInput.value) : undefined;
  const targetWidth =
    mode === 'display' && !wrapToggle.checked && justifyToggle.checked
      ? Number(targetWidthInput.value)
      : undefined;
  const options: RenderOptions = {
    mode,
    pxPerSp,
    debug: debugToggle.checked,
    standalone,
    targetWidth,
    maxWidth,
    ...(panorama ? { paddingX: panoramaPaddingX } : {}),
  };
  const res = panorama ? compilePanorama(dslInput.value, options) : compile(dslInput.value, options);
  noteheadCenters = panorama ? indexNoteheads(res.layout, pxPerSp) : new Map();
  lastCompiledRes = res;
  updateBpmUi();

  if (mode === 'micro') {
    const micro = compileMicro(dslInput.value, { standalone });
    previewStage.innerHTML = `<div style="font-size: 32px; background: #fff; padding: 18px 24px; border: 1px solid var(--border); border-radius: 8px; line-height: 1.5;">Sample inline text ${micro.svg} continues smoothly.</div>`;
    layoutStats.textContent = `mode: micro${standalone ? ' · paths' : ''} · width: ${micro.widthEm.toFixed(3)} em · height: ${micro.heightEm.toFixed(3)} em`;
  } else {
    previewStage.innerHTML = res.svg;
    activeHighlight = attachPlaybackHighlight(previewStage);
    const sysCount = res.layout.systems?.length ?? 1;
    const sysText = sysCount > 1 ? ` · systems: ${sysCount}` : '';
    const pathText = standalone ? ' · paths' : '';
    layoutStats.textContent = `mode: ${mode}${pathText} · width: ${res.layout.width.toFixed(2)} sp · y: [${res.layout.minY.toFixed(2)}, ${res.layout.maxY.toFixed(2)}] sp · measures: ${res.ir.measures.length}${sysText}${res.layout.overflowed ? ' · OVERFLOW' : ''}`;
  }

  if (panorama !== wasPanorama) panoramaScroll.to(0);
  panoramaScroll.movedManually();

  diagList.innerHTML = '';
  if (res.diagnostics.length === 0) {
    diagCount.textContent = '0 issues';
    const li = document.createElement('li');
    li.className = 'ok';
    li.textContent = 'OK — parsed, analyzed, and laid out cleanly.';
    diagList.appendChild(li);
  } else {
    diagCount.textContent = `${res.diagnostics.length} issue(s)`;
    for (const d of res.diagnostics) {
      const li = document.createElement('li');
      li.className = d.severity;
      li.textContent = `[${d.severity.toUpperCase()} ${d.code}] ${d.span.start.line}:${d.span.start.column} — ${d.message}`;
      diagList.appendChild(li);
    }
  }
}

dslInput.value = PRESETS[0]!.code;
initPresets();
renderProseShowcase();
updateScore();

modeSelect.addEventListener('change', () => {
  const mode = modeSelect.value;
  if (mode === 'micro') {
    if (/\\clef|\\time|\\key|\|/.test(dslInput.value)) {
      lastStaffDsl = dslInput.value;
      dslInput.value = MICRO_SAMPLE_EXPR;
    }
  } else if (dslInput.value.trim() === MICRO_SAMPLE_EXPR) {
    dslInput.value = lastStaffDsl;
  }
  updateScore();
});
dslInput.addEventListener('input', () => {
  activePresetIndex = -1;
  syncActivePreset();
  updateScore();
});
debugToggle.addEventListener('change', updateScore);
zoomRange.addEventListener('input', updateScore);
justifyToggle.addEventListener('change', () => {
  targetWidthInput.disabled = !justifyToggle.checked;
  if (justifyToggle.checked) {
    panoramaToggle.checked = false;
    wrapToggle.checked = false;
    maxWidthInput.disabled = true;
  }
  updateScore();
});
targetWidthInput.addEventListener('input', updateScore);
wrapToggle.addEventListener('change', () => {
  maxWidthInput.disabled = !wrapToggle.checked;
  if (wrapToggle.checked) {
    panoramaToggle.checked = false;
    justifyToggle.checked = false;
    targetWidthInput.disabled = true;
  }
  updateScore();
});
maxWidthInput.addEventListener('input', updateScore);
panoramaToggle.addEventListener('change', () => {
  if (panoramaToggle.checked) {
    wrapToggle.checked = false;
    justifyToggle.checked = false;
    maxWidthInput.disabled = true;
    targetWidthInput.disabled = true;
  }
  updateScore();
});

const interactiveControl = 'a, button, input, select, textarea, [role="button"], [contenteditable]';
previewStage.addEventListener('pointerdown', event => {
  if (!isPanorama() || !event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return;
  if (previewStage.scrollWidth <= previewStage.clientWidth) return;
  if (event.target === previewStage) {
    if (event.clientY >= previewStage.getBoundingClientRect().top + previewStage.clientTop + previewStage.clientHeight) suspendFollow();
    return;
  }
  if (!(event.target instanceof Element) || event.target.closest(interactiveControl)) return;
  if (!event.target.closest('svg')) return;
  previewStage.setPointerCapture(event.pointerId);
  pan = { id: event.pointerId, startX: event.clientX, scrollLeft: previewStage.scrollLeft, moved: false };
});
previewStage.addEventListener('pointermove', event => {
  if (!pan || event.pointerId !== pan.id) return;
  const dx = event.clientX - pan.startX;
  if (!pan.moved) {
    if (Math.abs(dx) < 3) return;
    suspendFollow();
    pan.moved = true;
    pan.scrollLeft = previewStage.scrollLeft;
    previewStage.classList.add('is-panning');
  }
  previewStage.scrollLeft = pan.scrollLeft - dx;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  previewStage.addEventListener(type, event => {
    if (event.pointerId === pan?.id) finishPan();
  });
}
previewStage.addEventListener('wheel', event => {
  if (!event.ctrlKey && (event.deltaX !== 0 || (event.shiftKey && event.deltaY !== 0))
      && previewStage.scrollWidth > previewStage.clientWidth) suspendFollow();
}, { passive: true });
previewStage.addEventListener('scroll', () => {
  if (panoramaScroll.movedManually()) suspendFollow();
}, { passive: true });
previewStage.addEventListener('touchstart', event => {
  const touch = event.touches.length === 1 ? event.touches[0] : undefined;
  touchStart = touch ? { x: touch.clientX, y: touch.clientY } : undefined;
}, { passive: true });
previewStage.addEventListener('touchmove', event => {
  const touch = event.touches.length === 1 ? event.touches[0] : undefined;
  if (!touch || !touchStart || previewStage.scrollWidth <= previewStage.clientWidth) return;
  const dx = Math.abs(touch.clientX - touchStart.x);
  if (dx > 4 && dx > Math.abs(touch.clientY - touchStart.y)) suspendFollow();
}, { passive: true });
previewStage.addEventListener('keydown', event => {
  if (event.target === previewStage && ['ArrowLeft', 'ArrowRight'].includes(event.key)
      && previewStage.scrollWidth > previewStage.clientWidth) suspendFollow();
});
resumeFollowBtn.addEventListener('click', () => {
  previewStage.focus({ preventScroll: true });
  panoramaScroll.resumeWhenIdle(() => {
    followActive = true;
    resumeFollowBtn.hidden = true;
    scrollToActiveNote();
  });
});
standaloneToggle.addEventListener('change', () => {
  renderProseShowcase();
  updateScore();
});

bpmInput.addEventListener('input', updateBpmUi);

async function loadGrandBackend(ctx: AudioContext): Promise<AudioVoiceBackend> {
  const { SampleLoader, Scheduler, SplendidGrandPiano } = await import('smplr');
  const output = ctx.createGain();
  const requests = new AbortController();
  const loader = SampleLoader(ctx, {
    storage: {
      async fetch(url) {
        const response = await fetch(url, { signal: requests.signal });
        if (!response.ok) throw new Error(`Piano sample request failed (${response.status})`);
        return response;
      },
    },
  });
  const scheduler = Scheduler(ctx);
  let decodedBuffers = 0;
  let failed = false;
  const fail = () => {
    if (failed) return;
    failed = true;
    const request = playbackRequest;
    // Let the scheduler finish dispatching before disposing it.
    queueMicrotask(() => {
      const replay = request === playbackRequest && player === grandPlayer && player.isPlaying();
      markGrandLoadFailed();
      grandPlayer?.dispose();
      if (replay) void playFromStart();
    });
  };
  const piano = SplendidGrandPiano(ctx, {
    destination: output,
    loader: {
      async load(preset, options) {
        const buffers = await loader.load(preset, typeof options === 'function' ? { onProgress: options } : options);
        decodedBuffers = buffers.size;
        return buffers;
      },
    },
    scheduler: {
      schedule(event, dispatch) {
        return scheduler.schedule(event, scheduled => {
          if (failed || typeof scheduled !== 'object') return;
          let started = false;
          try {
            // start() returns a stop function even if dispatch creates no voice.
            dispatch({ ...scheduled, onStart: () => { started = true; } });
            if (!started) fail();
          } catch {
            fail();
          }
        });
      },
      stop: () => scheduler.stop(),
    },
  });
  try {
    await piano.ready;
    if (decodedBuffers === 0) throw new Error('No piano samples decoded');
  } catch (error) {
    requests.abort();
    piano.dispose();
    throw error;
  }

  let destination: AudioNode | undefined;
  return {
    sharedOutput: true,
    noteOn(_ctx, dest, note) {
      if (failed) return;
      try {
        if (destination !== dest) {
          output.connect(dest);
          destination = dest;
        }
        piano.start({
          note: note.midi,
          time: note.startTime,
          duration: note.durationSec,
          velocity: Math.round(note.velocity * 127),
        });
      } catch {
        fail();
      }
    },
    stopAll() {
      piano.stop();
      scheduler.stop();
      output.disconnect();
      destination = undefined;
    },
    dispose() {
      scheduler.stop();
      piano.dispose();
    },
  };
}

function markGrandLoadFailed(): void {
  grandBackend = undefined;
  grandLoadFailed = true;
  if (soundSelect.value === 'smplr') soundStatus.textContent = 'Offline fallback';
}

async function prepareGrandPiano(): Promise<AudioVoiceBackend | undefined> {
  if (!grandLoadFailed) soundStatus.textContent = 'Loading piano…';
  try {
    if (!grandContext) {
      const AudioCtx = window.AudioContext ??
        (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        grandContext = new AudioCtx();
        grandPlayer = new NotulaPlayer(grandContext);
      }
    }
    if (grandContext && grandContext.state !== 'running') {
      // Safari may require a resume request in the original user gesture.
      void grandContext.resume().catch(() => {});
    }
    if (grandLoadFailed) return undefined;
    if (grandContext) {
      grandBackend ??= loadGrandBackend(grandContext).catch(() => undefined);
      const backend = await grandBackend;
      if (backend) {
        if (soundSelect.value === 'smplr') soundStatus.textContent = '';
        return backend;
      }
    }
  } catch {
    // Context creation can also fail on browsers with audio disabled.
  }
  markGrandLoadFailed();
  return undefined;
}

async function playFromStart(): Promise<void> {
  stopPlaybackUi();
  const request = playbackRequest;
  const sampled = soundSelect.value === 'smplr';
  pendingPlayback = true;
  playBtn.textContent = '■ Stop';
  playBtn.classList.add('playing');
  const backend = sampled ? await prepareGrandPiano() : undefined;
  if (request !== playbackRequest) return;
  pendingPlayback = false;
  player = sampled ? grandPlayer ?? builtInPlayer : builtInPlayer;
  const rawBpm = bpmInput.value.trim();
  const parsedBpm = rawBpm === '' ? undefined : Number(rawBpm);
  const bpm = parsedBpm !== undefined && Number.isFinite(parsedBpm) ? parsedBpm : undefined;
  const timeline = player.play(lastCompiledRes.ir, {
    backend,
    bpm,
    playbackRate: Number(speedSelect.value) || 1,
    onActiveEvents,
    onEnd: stopPlaybackUi,
  });
  if (player.isPlaying()) playbackTimeline = timeline;
}

playBtn.addEventListener('click', () => {
  if (pendingPlayback || player.isPlaying()) stopPlaybackUi();
  else void playFromStart();
});

speedSelect.addEventListener('change', () => {
  if (player.isPlaying()) void playFromStart();
});

soundSelect.addEventListener('change', () => {
  stopPlaybackUi();
  if (soundSelect.value === 'smplr') {
    grandLoadFailed = false;
    void prepareGrandPiano();
  } else {
    soundStatus.textContent = '';
  }
});

downloadSvgBtn.addEventListener('click', () => {
  const mode = modeSelect.value as 'display' | 'compact' | 'micro';
  const pxPerSp = Number(zoomRange.value) || 12;
  const maxWidth =
    mode === 'display' && wrapToggle.checked ? Number(maxWidthInput.value) : undefined;
  const targetWidth =
    mode === 'display' && !wrapToggle.checked && justifyToggle.checked
      ? Number(targetWidthInput.value)
      : undefined;
  const standaloneSvg =
    standaloneToggle.checked && !debugToggle.checked
      ? lastCompiledRes.svg
      : isPanorama()
        ? emitSvg(lastCompiledRes.layout, { pxPerSp, paddingX: panoramaPaddingX, standalone: true })
        : renderToString(dslInput.value, {
          mode,
          pxPerSp,
          standalone: true,
          debug: false,
          targetWidth,
          maxWidth,
        });
  const blob = new Blob([standaloneSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'notula-score.svg';
  a.click();
  URL.revokeObjectURL(url);
});

copySvgBtn.addEventListener('click', async () => {
  const svg = lastCompiledRes.svg;
  await navigator.clipboard.writeText(svg);
  const orig = copySvgBtn.textContent;
  copySvgBtn.textContent = 'Copied!';
  setTimeout(() => {
    copySvgBtn.textContent = orig;
  }, 1200);
});
