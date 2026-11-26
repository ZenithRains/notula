import { BRAVURA_METRICS, compile, renderToString } from '../src/index.js';

interface Preset {
  readonly label: string;
  readonly code: string;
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
];

const MICRO_SAMPLE_EXPR = '\\rn "V^6_5/V"';

const dslInput = document.getElementById('dslInput') as HTMLTextAreaElement;
const modeSelect = document.getElementById('modeSelect') as HTMLSelectElement;
const debugToggle = document.getElementById('debugToggle') as HTMLInputElement;
const zoomRange = document.getElementById('zoomRange') as HTMLInputElement;
const zoomValue = document.getElementById('zoomValue') as HTMLSpanElement;
const justifyToggle = document.getElementById('justifyToggle') as HTMLInputElement;
const targetWidthInput = document.getElementById('targetWidthInput') as HTMLInputElement;
const copySvgBtn = document.getElementById('copySvgBtn') as HTMLButtonElement;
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

function renderProseShowcase(): void {
  const fSharp = renderToString('F#', { mode: 'micro' });
  const bFlat = renderToString('Bb', { mode: 'micro' });
  const dottedQ = renderToString('\\note 4.', { mode: 'micro' });
  const rnDom = renderToString('\\rn "V^6_5/V"', { mode: 'micro' });
  const figBass = renderToString('\\fig "#6/4/3"', { mode: 'micro' });
  const compactChord = renderToString('\\clef treble <c\' e\' g\' b\'>4', {
    mode: 'compact',
    sizeUnit: 'em',
    emPerSp: 0.28,
  });
  const compactMotif = renderToString('\\clef treble c\'8( d\'8 e\'8 f\'8)', {
    mode: 'compact',
    sizeUnit: 'em',
    emPerSp: 0.28,
  });

  proseBody.innerHTML = `
    <p>
      在 G 大调和声进行中，导音 <span class="notula-micro">${fSharp}</span> 倾向于上行解决到主音，而降七级音 <span class="notula-micro">${bFlat}</span> 常作为下属方向离调的标志；附点四分音符 <span class="notula-micro">${dottedQ}</span> 与重属七和弦第一转位 <span class="notula-micro">${rnDom}</span>（数字低音 <span class="notula-micro">${figBass}</span>）均可在行高不破裂的前提下直接嵌入正文。
    </p>
    <p>
      In Harmonic Analysis, a compact Cmaj7 chord <span class="notula-compact">${compactChord}</span> or a 4-note turning motif <span class="notula-compact">${compactMotif}</span> embeds inline with automatic time-signature omission and tight margins.
    </p>
  `;
}

function renderPresets(): void {
  presetsBar.innerHTML = '';
  PRESETS.forEach((preset, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-btn${idx === activePresetIndex ? ' active' : ''}`;
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      activePresetIndex = idx;
      if (modeSelect.value === 'micro') {
        modeSelect.value = 'display';
      }
      dslInput.value = preset.code;
      lastStaffDsl = preset.code;
      renderPresets();
      updateScore();
    });
    presetsBar.appendChild(btn);
  });
}

function updateScore(): void {
  const mode = modeSelect.value as 'display' | 'compact' | 'micro';
  const pxPerSp = Number(zoomRange.value) || 12;
  zoomValue.textContent = `${pxPerSp} px/sp`;

  const targetWidth =
    mode === 'display' && justifyToggle.checked ? Number(targetWidthInput.value) : undefined;
  const res = compile(dslInput.value, {
    mode,
    pxPerSp,
    debug: debugToggle.checked,
    targetWidth,
  });

  if (mode === 'micro') {
    previewStage.innerHTML = `<div style="font-size: 32px; background: #fff; padding: 18px 24px; border: 1px solid var(--border); border-radius: 8px; line-height: 1.5;">Sample inline text ${res.svg} continues smoothly.</div>`;
    layoutStats.textContent = `mode: micro · width: ${res.layout.width.toFixed(3)} em · y: [${res.layout.minY.toFixed(3)}, ${res.layout.maxY.toFixed(3)}] em`;
  } else {
    previewStage.innerHTML = res.svg;
    layoutStats.textContent = `mode: ${mode} · width: ${res.layout.width.toFixed(2)} sp · y: [${res.layout.minY.toFixed(2)}, ${res.layout.maxY.toFixed(2)}] sp · measures: ${res.ir.measures.length}${res.layout.overflowed ? ' · OVERFLOW' : ''}`;
  }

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
renderPresets();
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
  renderPresets();
  updateScore();
});
debugToggle.addEventListener('change', updateScore);
zoomRange.addEventListener('input', updateScore);
justifyToggle.addEventListener('change', () => {
  targetWidthInput.disabled = !justifyToggle.checked;
  updateScore();
});
targetWidthInput.addEventListener('input', updateScore);

copySvgBtn.addEventListener('click', async () => {
  const svg = previewStage.innerHTML;
  await navigator.clipboard.writeText(svg);
  const orig = copySvgBtn.textContent;
  copySvgBtn.textContent = 'Copied!';
  setTimeout(() => {
    copySvgBtn.textContent = orig;
  }, 1200);
});
