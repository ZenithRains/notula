// The first four presets transcribe public-domain scores from printed editions.
// Nohl, Neue Briefe Beethovens (Cotta, 1867), p. 28:
// https://www.lvbeethoven.org/wp-content/uploads/2018/12/Nohl_02.jpg
export const furElise = String.raw`\grandStaff {
  \staff {
    \clef treble \key a \minor \time 3/8 \partial 8
    e''16\pp[ dis''] |
    e''16[ dis'' e'' b' d'' c''] |
    a'8 r16 \staffDown c'16[ \staffUp e' a'] |
    b'8 r16 \staffDown e'16[ \staffUp gis' b'] |
    c''8 r16 e'16[ e'' dis''] |
  }
  \staff {
    \clef bass \key a \minor \time 3/8 \partial 8
    r8 | \measureRest |
    a,16\sustainOn[ e a] s8 s16\sustainOff |
    e,16\sustainOn[ e gis] s8 s16\sustainOff |
    a,16\sustainOn[ e a] s8 s16\sustainOff |
  }
}
`;

// Breitkopf & Härtel, first German edition (1839), plate 6088, p. 32.
// The Roman numerals are editorial. Measure 4 tonicizes G.
// The final E-flat in m. 3 restores the key signature, as in Chopin’s annotated copies.
// https://s9.imslp.org/files/imglnks/usimg/9/95/IMSLP85374-PMLP02344-Chopin_Op_28_Breitkopf_6088_first.pdf#page=32
export const prelude20 = String.raw`\grandStaff {
  \staff {
    \clef treble \key c \minor \time C
    <c' ees' g'>4\ff( <c' ees' aes'>4 <ees' g'>8.[ <d' f'>16] <c' ees'>4) |
    <c' ees'>4( <des' f'>4 <c' ees'>8.[ <bes des'>16]) s4 |
    d'4\<( e'4 g'8.[ f'16] <c' ees'>4 |
    <c' d'>4 <d' g'>4 <c' d' fis' b'>8.[ a'16] <b d' g'>4)\! |
  }
  \staff {
    \clef bass \key c \minor \time C
    <c, c g>4_"i" <f,, f, aes>4_"iv" <g,, g, g b>4_"V^7" <c, g, c ees g>4_"i" |
    <aes,, aes, ees aes>4_"VI" <des,, des, f aes>4_"IV/VI"
    <ees,, ees, des ees g>4_"V^7/VI" <aes,, aes, c ees aes c'>4_"VI" |
    <g,, g, d f b>4_"V^7" <c,, c, e g bes c'>4_"V^7/iv"
    <f,, f, aes c'>4_"iv" <c, c g>4_"i" |
    <d, a, d fis>4_"V^7/V" <g,, g, g b>4_"V"
    <d,, d,>4_"V^7/V" <g,, g,>4_"V" |
  }
}
`;

// Beethoven's Werke, series 16, no. 137 (Breitkopf & Härtel, 1862), p. 15.
// https://s9.imslp.org/files/imglnks/usimg/1/19/IMSLP51726-PMLP01458-Beethoven_Werke_Breitkopf_Serie_16_No_137_Op_27_No_2.pdf#page=1
export const moonlight = String.raw`\grandStaff {
  \staff {
    \clef treble \key cis \minor \time C|
    << {
      s1 | s1 |
      r2 r4 gis'8.\pp[ gis'16] |
      gis'2. gis'8.[ gis'16] |
    } \\ {
      \tuplet 3/2 { a8[( cis' e'] } \tuplet 3/2 { a[ cis' e']) }
      \tuplet 3/2 { a[( d' fis'] } \tuplet 3/2 { a[ d' fis']) } |
      \tuplet 3/2 { fis[( ais e'] } \tuplet 3/2 { fis[ b e'] }
      \tuplet 3/2 { fis[ b dis'] } \tuplet 3/2 { e[ a dis']) } |
      \staffDown \tuplet 3/2 { e[( gis cis']) } \staffUp
      \tuplet 3/2 { gis[( cis' e']) } \tuplet 3/2 { gis[( cis' e']) } \tuplet 3/2 { gis[( cis' e']) } |
      \tuplet 3/2 { gis[ dis' fis'] } \tuplet 3/2 { gis[ dis' fis'] }
      \tuplet 3/2 { gis[ dis' fis'] } \tuplet 3/2 { gis[ dis' fis'] } |
    } >>
  }
  \staff {
    \clef bass \key cis \minor \time C|
    <a,, a,>2 <fis,, fis,>2 | <gis,, gis,>2 <gis,, gis,>2 |
    <cis, gis, cis>1 | <bis,, gis, bis,>1 |
  }
}
`;

// Breitkopf & Härtel, first German edition (1839), plate 6088, p. 20.
// The excerpt ends during a phrase. The opening dynamic carries over from m. 1.
// https://s9.imslp.org/files/imglnks/usimg/9/95/IMSLP85374-PMLP02344-Chopin_Op_28_Breitkopf_6088_first.pdf#page=20
export const raindrop = String.raw`\grandStaff {
  \staff {
    \clef treble \key des \major \time C
    << {
      f''8.\p([ des''16] aes'2 bes'4 |
      c''2. des''4 |
      ees''8.[ f''16] <bes' ges''>2 f''4 |
      f''4. ees''8 des''4) c''8([ des''8]) |
    } \\ {
      s1 | <ees' ges'>2. <des' f'>4 |
      c'2. <des' aes'>4 |
      c'2 s2 |
    } >>
  }
  \staff {
    \clef bass \key des \major \time C
    des8\sustainOn[ aes <des' f'> aes] aes[ aes aes aes]\sustainOff |
    s8\sustainOn aes8[ aes aes] bes\sustainOff\sustainOn[ aes] s8 aes8\sustainOff |
    \staffUp ges'8\sustainOn[ \staffDown aes16\sustainOff\sustainOn \staffUp aes'16 \staffDown
    aes8 aes] aes[ aes aes aes]\sustainOff |
    \staffUp aes'8\sustainOn[ \staffDown aes \staffUp ges' \staffDown aes]\sustainOff
    aes\sustainOn[ <des' f'> aes <des' f'>] |
  }
}
`;

// An original A minor piano cadenza.
export const cadenzaShowcase = String.raw`\clef treble \key a \minor \cadenzaOn
\acciaccatura { e'32[ f' gis'] } a'4\p\<
\tuplet 5/4 { b'16[ c'' d'' e'' f''] } e''4\trill |
\ottava 1 a'''8[ gis''' f''' e'''] d'''4\tremolo 32\f \ottava 0 |
b'8[ gis'] <a c' e' a'>2\arpeggio\pp\sustainOn r4\sustainOff |.
`;

// Beethoven, Piano Sonata No. 8 in C minor, Op. 13, I. Grave, mm. 1 to 4.
// Ludwig van Beethovens Werke, series 16, no. 131 (Breitkopf & Härtel, Leipzig, 1862), p. 121.
// The printed cresc. in m. 4 is shown as an opening hairpin.
// Parallel voice-leading slurs between chord attacks share a single curve.
// https://imslp.org/wiki/Special:ReverseLookup/243128
export const pathetiqueGrave = String.raw`\grandStaff {
  \staff {
    \clef treble \key c \minor \time C
    <ees g c'>4\fp~ <ees g c'>16.[ <g c' g'>32 <g b d'>16. <g c' ees'>32]
    <a! c' ees'>4( <b d'>8) r8 |
    <b! d' f'>4\fp~ <b d' f'>16.[ <b d' f'>32 <b d' g'>16. <b d' aes'>32]
    <b d' aes'>4( <c' ees' g'>8) r8 | \break
    <fis' a'! c''>4\fp~ <fis' a' c''>16.[ <fis' a' c''>32
    <fis' a' d''>16. <fis' a' ees''>32]
    <fis' a' ees''>4\sf( <d' g' d''>16-.) r32
    <fis' a' c''>32[ <fis' a' d''>16. <fis' a' ees''>32] |
    <fis' a'! ees''>4\sf\>( <d' g' d''>8\p\<[-. <g' c'' e''!>8]
    <aes' c'' f''!>8[)-. aes''8\sf]\!~
    aes''32[ g''64( aes'' bes'' aes'' g'' f'']
    ees''!64[ d'' c'' bes']
    \tuplet 9/8 { aes'128[ g' f' ees' d' f' aes' f' d']) } |
  }
  \staff {
    \clef bass \key c \minor \time C
    <c, ees, g, c>4~ <c, ees, g, c>16.[ ees32 d16. c32]
    fis4( g8) r16. aes,!32 |
    aes4~ aes16.[ aes32 g16. f!32] ees4~ ees8 r16. ees32 | \break
    ees'4~ ees'16.[ ees'32 d'16. c'32]
    c'4( b16-.) r32 ees'32[ d'16. c'32] |
    c'4( b8[ <bes c' e'!>8] <aes! c' f'!>8)-. r8 <bes,, bes,>4\sf |
  }
}
`;

// Liszt, Liebestraum No. 3 in A-flat major, S. 541, first cadenza.
// Fr. Kistner (Leipzig, 1850), plate 1751, p. 18.
// The last notes of the opening left-hand sweep are shown on the upper staff.
// Pedal cues in the closing alternation are editorial.
// https://s9.imslp.org/files/imglnks/usimg/6/63/IMSLP13549-Liszt_-_S541_Liebestraume_(kistner_1st_ed).pdf#page=17
export const liebestraumCadenza = String.raw`\grandStaff {
  \staff {
    \clef treble \key aes \major \cadenzaOn
    s2. | r16 s8.
    <fes' aes'>8[ <ees' g'> <aes' des''> <g' bes'>
    <des'' fes''>\< <bes' ees''> <fes'' aes''> <ees'' g''> <aes'' des'''> <g'' bes''>
    \ottava 1 <des''' fes'''> <bes'' ees'''> <fes''' aes'''> <ees''' g'''>\!
    <aes''' des''''> <g''' bes'''>
    <des'''' fes''''>( <bes''' ees''''> <des'''' fes''''> <bes''' ees''''> <aes''' des''''> <g''' bes'''>)
    <fes''' aes'''>( <ees''' g'''> <fes''' aes'''> <ees''' g'''> <des''' fes'''> <bes'' ees'''>)] \ottava 0
    | \break
    <aes'' des'''>8[( <g'' bes''> <aes'' des'''> <g'' bes''> <fes''! aes''> <ees'' g''>)
    <des'' fes''>( <bes' ees''> <des'' fes''> <bes' ees''> <aes' des''> <g' bes'>)]
    <aes' des''>8\<[ <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>
    <aes' des''> <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>]\!
    <aes' des''>8\>[ <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>
    <aes' des''> <g' bes'> <aes' des''> <g' bes'> <aes' des''> <g' bes'>]\!
    r16 r16\fermata d''!4 ||
  }
  \staff {
    \clef bass \key aes \major \cadenzaOn
    ees,8\p[( bes, des g \staffUp bes des'] \staffDown |
    \clef treble fes'8[ ees')] r16 s8.
    fes'8[ ees' aes' g' des'' bes' fes'' ees'' aes'' g'' des''' bes'' fes''' ees'''
    \ottava 1 aes'''( g''' aes''' g''' fes''' ees''') des'''( bes'' des''' bes'' aes'' g'')] \ottava 0
    | \break
    fes''!8[( ees'' fes'' ees'' des'' bes') aes'( g' aes' g' fes' ees')]
    fes'8\sustainOn[ ees' fes' ees' fes' ees' fes' ees' fes' ees' fes' ees'8\sustainOff]
    fes'8\sustainOn[ ees' fes' ees' fes' ees' fes' ees' fes' ees' fes' ees']
    r2.\sustainOff ||
  }
}
`;

// Liszt, La Campanella, S. 141 No. 3, first four full bars of the theme.
// The right hand uses one voice for the melody and alternating bell notes.
// https://github.com/musetrainer/library/blob/master/scores/La_Campanella_-_Grandes_Etudes_de_Paganini_No._3_-_Franz_Liszt.mxl
export const laCampanella = String.raw`\grandStaff {
  \staff {
    \clef treble \key gis \minor \time 6/8
    \ottava 1
    b''16\p-.[ dis''''-. b''-. dis''''-. ais''-. dis''''-.]
    gis''16[ dis''''-. fisis''-. dis''''-. gis''-. dis''''-.] |
    ais''16[ dis''''-. dis'' dis''''-. \ottava 0 dis'' dis'''-.]
    e''16-.[ dis'''-. dis''-. dis'''-. cis''-. dis'''-.] |
    b'16-.[ dis'''-. b'-. dis'''-. ais'-. dis'''-.]
    gis'16-.[ dis'''-. fisis'-. dis'''-. gis'-. dis'''-.] |
    ais'16-.[ dis'''-. dis'-. dis''-. \ottava 1 dis''-. dis'''-.]
    dis'''16-.[ dis''''-. dis'''-. dis''''-. cis'''-. dis''''-.] \ottava 0 |
  }
  \staff {
    \clef treble \key gis \minor \time 6/8
    <gis dis' b'>8-. r4 <b gis' dis''>8-. r4 |
    <dis' ais' fisis''>8-. r4 <fisis' ais'>8-. r4 |
    gis'8-. r4 <b cisis' eis'>8-. r4 |
    <dis' fisis'>8-. r8 r2 |
  }
}
`;

// Rachmaninoff, Prelude in C-sharp minor, Op. 3 No. 2, first four bars of Tempo primo.
// A. Gutheil (Moscow, 1893), plate A. 6516 G., pp. 4 and 5, later printing.
// 2-staff piano reduction of the four-staff original, preserving both hands' pitches.
// The two hands share dynamics in the reduction. Pedal cues are editorial.
// https://sibleydigitalscores.lib.rochester.edu/files/original/413984/39087018824120piano.pdf#page=4
export const rachmaninoffPrelude = String.raw`\grandStaff {
  \staff {
    \clef treble \key cis \minor \time C
    << {
      r8 <cis'' e'' gis'' cis'''>8\fff[-> <e'' gis'' b'' e'''>->
      <dis'' fisis'' ais'' dis'''>]-> r8 <d'' fis'' bis'' d'''>8-> r8 <bis' dis'' fis'' bis''!>8-> |
      r8 <cis'' e'' gis'' cis'''>8\sffff[-> <e'' gis'' b'' e'''>->
      <dis'' fisis'' ais'' dis'''>]-> r8 <d'' fis'' bis'' d'''>8-> r8 <bis' dis'' fis'' bis''!>8-> | \break
      r8 <cis'' e'' gis'' cis'''>8[-> <gis'' cis''' gis'''>-> <fis'' cis''' fis'''>]->
      r8 <e'' fis'' a'' e'''>8-> r8 <dis'' fis'' a'' dis'''>8-> |
      r8 <e'' gis'' b'' e'''>8[-> <b'' e''' b'''>-> <a'' e''' a'''>]->
      r8 <gis'' ais'' cis''' gis'''>8-> r8 <fisis'' ais'' cis''' fisis'''>8-> |
    } \\ {
      <cis e gis cis'>2-> <a! a'!>4-> <gis gis'>4-> |
      <cis e gis cis'>2-> <a! a'!>4-> <gis gis'>4-> |
      <cis e gis cis'>2-> <c' c''>4-> <b b'>4-> |
      <e gis b e'>2-> <e' e''>4-> <dis' dis''>4-> |
    } >>
  }
  \staff {
    \clef bass \key cis \minor \time C
    << {
      r8 <e gis cis' e'>8[-> <gis b e' gis'>-> <fisis ais dis' fisis'>]->\sustainOff
      r8 <fis bis d' fis'>8-> r8 <dis fis bis! dis'>8-> |
      r8 <e gis cis' e'>8[-> <gis b e' gis'>-> <fisis ais dis' fisis'>]->\sustainOff
      r8 <fis bis d' fis'>8-> r8 <dis fis bis! dis'>8-> | \break
      r8 <e gis cis' e'>8[-> <b cis' gis' b'>-> <a cis' fis' a'>]->\sustainOff
      r8 <fis a e' fis'>8-> r8 <fis a dis' fis'>8-> |
      r8 <gis b e' gis'>8[-> <dis'! e' b' dis''!>-> <cis' e' a' cis''>]->\sustainOff
      r8 <ais cis' gis' ais'>8-> r8 <ais cis' fisis' ais'>8-> |
    } \\ {
      <cis,, e,, gis,, cis,>2->\sustainOn <a,,! a,!>4-> <gis,, gis,>4-> |
      <cis,, e,, gis,, cis,>2->\sustainOn <a,,! a,!>4-> <gis,, gis,>4-> |
      <cis,, e,, gis,, cis,>2->\sustainOn <c, c>4-> <b,, b,>4-> |
      <e,, gis,, b,, e,>2->\sustainOn <e, e>4-> <dis, dis>4-> |
    } >>
  }
}
`;

// Chopin, Fantaisie-Impromptu in C-sharp minor, Op. 66, mm. 5 to 8.
// Pitches and rhythms follow Scholtz, via the public-domain Mutopia score.
// The left-hand sextuplets are written as pairs of triplets.
// https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=1693
export const fantaisieImpromptu = String.raw`\grandStaff {
  \staff {
    \clef treble \key cis \minor \time C|
    r16 gis'\p[( a' gis'] fisis'[ gis' cis'' e'']
    dis''[ cis'' dis'' cis''] bis'[ cis'' e'' gis'']) |
    r16 gis'[( a' gis'] fisis'[ gis' cis'' e'']
    dis''[ cis'' dis'' cis''] bis'[ cis'' e'' gis'']) |
    r16 a'[( cis'' dis''] fis''[ a'' cis''' dis''']
    \ottava 1 b'''[ a''' gis''' fis'''] e'''[ dis''' fis''' cis''']) \ottava 0 |
    bis''16[( dis''' a'' gis''] fis''[ a'' e'' dis''])
    fis''[( cis'' bis' dis''] a'[ gis' b' a']) |
  }
  \staff {
    \clef bass \key cis \minor \time C|
    \tuplet 3/2 { cis8[ gis cis'] } \tuplet 3/2 { e'8[ cis' gis] }
    \tuplet 3/2 { e8[ gis cis'] } \tuplet 3/2 { e'8[ cis' gis] } |
    \tuplet 3/2 { cis8[ gis cis'] } \tuplet 3/2 { e'8[ cis' gis] }
    \tuplet 3/2 { e8[ gis cis'] } \tuplet 3/2 { e'8[ cis' gis] } |
    \tuplet 3/2 { dis8[ a cis'] } \tuplet 3/2 { fis'8[ cis' a] }
    \tuplet 3/2 { fis8[ cis' dis'] } \tuplet 3/2 { a'8[ dis' cis'] } |
    \tuplet 3/2 { gis,8[ dis fis] } \tuplet 3/2 { bis8[ fis dis] }
    \tuplet 3/2 { gis,8[ dis fis] } \tuplet 3/2 { bis8[ fis dis] } |
  }
}
`;

export const bachMinuet = String.raw`% Christian Petzold, Minuet in G from the Notebook for Anna Magdalena Bach
\clef treble \key g \major \time 3/4
d''4 g'8 a' b' c'' | d''4 g'4 g'4 |
e''4 c''8 d'' e'' fis'' | g''4 g'4 g'4 |
`;
