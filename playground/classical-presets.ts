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
