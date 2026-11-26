import { BRAVURA_METRICS, compile } from '../src/index.js';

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
];

const dslInput = document.getElementById('dslInput') as HTMLTextAreaElement;
const debugToggle = document.getElementById('debugToggle') as HTMLInputElement;
const zoomRange = document.getElementById('zoomRange') as HTMLInputElement;
const zoomValue = document.getElementById('zoomValue') as HTMLSpanElement;
const justifyToggle = document.getElementById('justifyToggle') as HTMLInputElement;
const targetWidthInput = document.getElementById('targetWidthInput') as HTMLInputElement;
const copySvgBtn = document.getElementById('copySvgBtn') as HTMLButtonElement;
const previewStage = document.getElementById('previewStage') as HTMLDivElement;
const diagList = document.getElementById('diagList') as HTMLUListElement;
const diagCount = document.getElementById('diagCount') as HTMLSpanElement;
const layoutStats = document.getElementById('layoutStats') as HTMLSpanElement;
const metricsBadge = document.getElementById('metricsBadge') as HTMLSpanElement;
const presetsBar = document.getElementById('presetsBar') as HTMLElement;

metricsBadge.textContent = `${BRAVURA_METRICS.fontName} ${BRAVURA_METRICS.fontVersion} (${BRAVURA_METRICS.glyphCount} glyphs)`;

let activePresetIndex = 0;

function renderPresets(): void {
  presetsBar.innerHTML = '';
  PRESETS.forEach((preset, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-btn${idx === activePresetIndex ? ' active' : ''}`;
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      activePresetIndex = idx;
      dslInput.value = preset.code;
      renderPresets();
      updateScore();
    });
    presetsBar.appendChild(btn);
  });
}

function updateScore(): void {
  const pxPerSp = Number(zoomRange.value) || 12;
  zoomValue.textContent = `${pxPerSp} px/sp`;

  const targetWidth = justifyToggle.checked ? Number(targetWidthInput.value) : undefined;
  const res = compile(dslInput.value, {
    pxPerSp,
    debug: debugToggle.checked,
    targetWidth,
  });

  previewStage.innerHTML = res.svg;
  layoutStats.textContent = `width: ${res.layout.width.toFixed(2)} sp · y: [${res.layout.minY.toFixed(2)}, ${res.layout.maxY.toFixed(2)}] sp · measures: ${res.ir.measures.length}${res.layout.overflowed ? ' · OVERFLOW' : ''}`;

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
updateScore();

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
