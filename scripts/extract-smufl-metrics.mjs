#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const BRAVURA_JSON_URL =
  'https://raw.githubusercontent.com/steinbergmedia/bravura/master/redist/Bravura.json';
const SMUF_GLYPHNAMES_URL =
  'https://raw.githubusercontent.com/w3c/smufl/gh-pages/metadata/glyphnames.json';
const BRAVURA_OFL_URL =
  'https://raw.githubusercontent.com/steinbergmedia/bravura/master/redist/OFL.txt';
const BRAVURA_WOFF2_URL =
  'https://raw.githubusercontent.com/steinbergmedia/bravura/master/redist/woff/Bravura.woff2';

const MVP_GLYPHS = [
  // Clefs (7)
  'gClef',
  'gClef8vb',
  'gClef8va',
  'fClef',
  'fClef8vb',
  'fClef8va',
  'cClef',
  // Noteheads & parentheses (5)
  'noteheadWhole',
  'noteheadHalf',
  'noteheadBlack',
  'noteheadParenthesisLeft',
  'noteheadParenthesisRight',
  // Flags
  'flag8thUp',
  'flag8thDown',
  'flag16thUp',
  'flag16thDown',
  'flag32ndUp',
  'flag32ndDown',
  'flag64thUp',
  'flag64thDown',
  'flag128thUp',
  'flag128thDown',
  // Rests
  'restWhole',
  'restHalf',
  'restQuarter',
  'rest8th',
  'rest16th',
  'rest32nd',
  'rest64th',
  'rest128th',
  // Accidentals (7)
  'accidentalDoubleFlat',
  'accidentalFlat',
  'accidentalNatural',
  'accidentalSharp',
  'accidentalDoubleSharp',
  'accidentalParensLeft',
  'accidentalParensRight',
  // Dots (1)
  'augmentationDot',
  // Time signatures (12)
  'timeSig0',
  'timeSig1',
  'timeSig2',
  'timeSig3',
  'timeSig4',
  'timeSig5',
  'timeSig6',
  'timeSig7',
  'timeSig8',
  'timeSig9',
  'timeSigCommon',
  'timeSigCutCommon',
  // Barline repeat dot (1)
  'repeatDot',
  // Phase 2 Tuplets (11)
  'tuplet0',
  'tuplet1',
  'tuplet2',
  'tuplet3',
  'tuplet4',
  'tuplet5',
  'tuplet6',
  'tuplet7',
  'tuplet8',
  'tuplet9',
  'tupletColon',
  // Phase 2 Grace slashes (2)
  'graceNoteSlashStemUp',
  'graceNoteSlashStemDown',
  // Phase 2 + Cycle 3 Articulations & Fermatas (10)
  'articStaccatoAbove',
  'articStaccatoBelow',
  'articAccentAbove',
  'articAccentBelow',
  'articTenutoAbove',
  'articTenutoBelow',
  'articMarcatoAbove',
  'articMarcatoBelow',
  'fermataAbove',
  'fermataBelow',
  // Cycle 3 Dynamics
  'dynamicPPP',
  'dynamicPP',
  'dynamicPiano',
  'dynamicMP',
  'dynamicMF',
  'dynamicForte',
  'dynamicFF',
  'dynamicFFF',
  'dynamicSforzando1',
  'dynamicSforzato',
  'dynamicFortePiano',
  // Metronome notes
  'metNoteWhole',
  'metNoteHalfUp',
  'metNoteQuarterUp',
  'metNote8thUp',
  'metNote16thUp',
  'metNote32ndUp',
  'metAugmentationDot',
  // Phase 2A Fingerings (6)
  'fingering0',
  'fingering1',
  'fingering2',
  'fingering3',
  'fingering4',
  'fingering5',
  // Phase 2A Figured bass (13)
  'figbass0',
  'figbass1',
  'figbass2',
  'figbass3',
  'figbass4',
  'figbass5',
  'figbass6',
  'figbass7',
  'figbass8',
  'figbass9',
  'figbassSharp',
  'figbassFlat',
  'figbassNatural',
  // Cycle 10 Baroque & Classical Ornaments (4)
  'ornamentTrill',
  'ornamentShortTrill',
  'ornamentMordent',
  'ornamentTurn',
  // Cycle 11 Ottava Brackets (4)
  'ottavaAlta',
  'ottavaBassaVb',
  'octaveParensLeft',
  'octaveParensRight',
  // Cycle 12 Piano Sustain Pedal (2)
  'keyboardPedalPed',
  'keyboardPedalUp',
  // Cycle 13 Chord Arpeggios (4)
  'wiggleArpeggiatoUp',
  'wiggleArpeggiatoDown',
  'wiggleArpeggiatoUpArrow',
  'wiggleArpeggiatoDownArrow',
  // Cycle 14 Breath Marks & Caesura (2)
  'breathMarkComma',
  'caesura',
  // Cycle 15 Stem Tremolos (3)
  'tremolo1',
  'tremolo2',
  'tremolo3',
];

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status} ${res.statusText}`);
  }
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status} ${res.statusText}`);
  }
  return res.text();
}

async function fetchBuffer(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status} ${res.statusText}`);
  }
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

function parseCodepointToChar(codepoint) {
  if (typeof codepoint !== 'string' || !codepoint.startsWith('U+')) {
    throw new Error(`Invalid SMuFL codepoint format: ${String(codepoint)}`);
  }
  const hex = codepoint.slice(2);
  const num = Number.parseInt(hex, 16);
  if (!Number.isInteger(num)) {
    throw new Error(`Failed to parse hex codepoint: ${codepoint}`);
  }
  return String.fromCodePoint(num);
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

function generateTsModule(output) {
  const glyphRows = [];
  let previousCodepoint = 0;
  for (const g of Object.values(output.glyphs)) {
    const codepoint = Number.parseInt(g.codepoint.slice(2), 16);
    const width = round6(g.bBoxNE[0] - g.bBoxSW[0]);
    const row = [codepoint - previousCodepoint, ...g.bBoxSW, ...g.bBoxNE];
    if (g.advanceWidth !== width || g.anchors !== null) row.push(g.advanceWidth === width ? null : g.advanceWidth);
    if (g.anchors !== null) row.push(g.anchors);
    glyphRows.push(row);
    previousCodepoint = codepoint;
  }
  const meta = {
    fontName: output.fontName,
    fontVersion: output.fontVersion,
    unit: output.unit,
    glyphCount: output.glyphCount,
    engravingDefaults: output.engravingDefaults,
  };

  return `// Auto-generated by scripts/extract-smufl-metrics.mjs. Do not edit manually.

export type SmuflGlyphName =
${MVP_GLYPHS.map((name) => `  | '${name}'`).join('\n')};

export interface GlyphMetric {
  readonly codepoint: string;
  readonly unicode: string;
  readonly bBoxSW: readonly [number, number];
  readonly bBoxNE: readonly [number, number];
  readonly width: number;
  readonly height: number;
  readonly advanceWidth: number;
  readonly anchors: Readonly<Record<string, readonly [number, number]>> | null;
}

export interface EngravingDefaults {
  readonly arrowShaftThickness: number;
  readonly barlineSeparation: number;
  readonly beamSpacing: number;
  readonly beamThickness: number;
  readonly bracketThickness: number;
  readonly dashedBarlineDashLength: number;
  readonly dashedBarlineGapLength: number;
  readonly dashedBarlineThickness: number;
  readonly hBarThickness: number;
  readonly hairpinThickness: number;
  readonly legerLineExtension: number;
  readonly legerLineThickness: number;
  readonly lyricLineThickness: number;
  readonly octaveLineThickness: number;
  readonly pedalLineThickness: number;
  readonly repeatBarlineDotSeparation: number;
  readonly repeatEndingLineThickness: number;
  readonly slurEndpointThickness: number;
  readonly slurMidpointThickness: number;
  readonly staffLineThickness: number;
  readonly stemThickness: number;
  readonly subBracketThickness: number;
  readonly textEnclosureThickness: number;
  readonly textFontFamily: readonly string[];
  readonly thickBarlineThickness: number;
  readonly thinBarlineThickness: number;
  readonly thinThickBarlineSeparation: number;
  readonly tieEndpointThickness: number;
  readonly tieMidpointThickness: number;
  readonly tupletBracketThickness: number;
}

export interface SmuflMetrics {
  readonly fontName: string;
  readonly fontVersion: number;
  readonly unit: string;
  readonly glyphCount: number;
  readonly engravingDefaults: EngravingDefaults;
  readonly glyphs: Readonly<Record<SmuflGlyphName, GlyphMetric>>;
}

type PackedGlyphTuple = readonly [
  codepointDelta: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  advanceWidth?: number | null,
  anchors?: GlyphMetric['anchors'],
];

const GLYPH_NAMES: readonly SmuflGlyphName[] = ${JSON.stringify(Object.keys(output.glyphs))};
const GLYPH_ROWS: readonly PackedGlyphTuple[] = ${JSON.stringify(glyphRows)};

const ROUND6 = (n: number): number => Math.round(n * 1e6) / 1e6;

function unpackGlyphs(): SmuflMetrics['glyphs'] {
  let codepoint = 0;
  return Object.fromEntries(GLYPH_ROWS.map(([delta, sx, sy, nx, ny, adv, anchors = null], index) => {
    codepoint += delta;
    const width = ROUND6(nx - sx);
    return [GLYPH_NAMES[index]!, {
      codepoint: 'U+' + codepoint.toString(16).toUpperCase(),
      unicode: String.fromCodePoint(codepoint),
      bBoxSW: [sx, sy],
      bBoxNE: [nx, ny],
      width,
      height: ROUND6(ny - sy),
      advanceWidth: adv ?? width,
      anchors,
    } satisfies GlyphMetric];
  })) as unknown as SmuflMetrics['glyphs'];
}

export const BRAVURA_METRICS: SmuflMetrics = {
  ${JSON.stringify(meta).slice(1, -1)},
  glyphs: unpackGlyphs(),
};
`;
}

async function main() {
  if (MVP_GLYPHS.length !== 130) {
    throw new Error(`Expected 130 MVP glyphs, got ${MVP_GLYPHS.length}`);
  }

  console.log('Fetching Bravura metadata, SMuFL glyphnames, OFL.txt, and Bravura.woff2...');
  const [bravura, glyphnames, oflText, woff2Buf] = await Promise.all([
    fetchJson(BRAVURA_JSON_URL),
    fetchJson(SMUF_GLYPHNAMES_URL),
    fetchText(BRAVURA_OFL_URL),
    fetchBuffer(BRAVURA_WOFF2_URL),
  ]);

  if (!bravura.engravingDefaults || !bravura.glyphBBoxes || !bravura.glyphsWithAnchors) {
    throw new Error('Bravura.json missing required top-level fields (engravingDefaults, glyphBBoxes, glyphsWithAnchors)');
  }

  const glyphs = {};
  for (const name of MVP_GLYPHS) {
    const smuflEntry = glyphnames[name];
    if (!smuflEntry) {
      throw new Error(`Missing glyph in W3C glyphnames.json: ${name}`);
    }
    const bbox = bravura.glyphBBoxes[name];
    if (!bbox || !Array.isArray(bbox.bBoxSW) || !Array.isArray(bbox.bBoxNE)) {
      throw new Error(`Missing glyphBBoxes entry in Bravura.json for: ${name}`);
    }

    const advanceWidth = bravura.glyphAdvanceWidths?.[name];
    if (typeof advanceWidth !== 'number') {
      throw new Error(`Missing glyphAdvanceWidths entry in Bravura.json for: ${name}`);
    }

    const anchors = bravura.glyphsWithAnchors[name] ?? null;
    const width = round6(bbox.bBoxNE[0] - bbox.bBoxSW[0]);
    const height = round6(bbox.bBoxNE[1] - bbox.bBoxSW[1]);

    glyphs[name] = {
      codepoint: smuflEntry.codepoint,
      unicode: parseCodepointToChar(smuflEntry.codepoint),
      bBoxSW: bbox.bBoxSW,
      bBoxNE: bbox.bBoxNE,
      width,
      height,
      advanceWidth,
      anchors,
    };
  }

  const output = {
    $schemaNote: 'Generated by scripts/extract-smufl-metrics.mjs. Do not edit manually.',
    sources: {
      bravuraMetadata: BRAVURA_JSON_URL,
      smuflGlyphnames: SMUF_GLYPHNAMES_URL,
    },
    fontName: bravura.fontName,
    fontVersion: bravura.fontVersion,
    unit: 'sp (staff space, 1 em = 4 sp)',
    glyphCount: Object.keys(glyphs).length,
    engravingDefaults: bravura.engravingDefaults,
    glyphs,
  };

  const metricsPath = resolve(ROOT, 'spec/smufl-mvp-metrics.json');
  const tsMetricsPath = resolve(ROOT, 'src/metrics/bravura-metrics.ts');
  const oflPath = resolve(ROOT, 'assets/fonts/OFL.txt');
  const woff2Path = resolve(ROOT, 'assets/fonts/Bravura.woff2');

  await Promise.all([
    mkdir(dirname(metricsPath), { recursive: true }),
    mkdir(dirname(tsMetricsPath), { recursive: true }),
    mkdir(dirname(oflPath), { recursive: true }),
  ]);

  await Promise.all([
    writeFile(metricsPath, JSON.stringify(output, null, 2) + '\n', 'utf8'),
    writeFile(tsMetricsPath, generateTsModule(output), 'utf8'),
    writeFile(oflPath, oflText, 'utf8'),
    writeFile(woff2Path, woff2Buf),
  ]);

  console.log(
    `OK: wrote ${output.glyphCount} glyphs from ${output.fontName} ${output.fontVersion} -> spec/smufl-mvp-metrics.json & src/metrics/bravura-metrics.ts`
  );
  console.log(`OK: saved Bravura.woff2 (${woff2Buf.byteLength} bytes) & OFL.txt -> assets/fonts/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
