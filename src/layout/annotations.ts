import { clamp } from '../core/number.js';
import { hasOwn, type BaseDurationDen, type ParsedLeadSheetChord } from '../dsl/ast.js';
import { isSafeCssColor } from '../core/color.js';
import type { AnalysisBracketIR, ScaleDegreeIR, TempoMarkIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { cubicPoint } from './ties-slurs.js';
import {
  shiftItem,
  makeGlyphBox,
  type BBox,
  type BelowLabelSpec,
  type BezierCurveShape,
  type ChordSymbolLocalSpec,
  type ColumnLayout,
  type GlyphBox,
  type LayoutItem,
  type LineShape,
  type PolygonShape,
  type TextBox,
} from './types.js';

export const DEFAULT_PALETTE: Readonly<Record<string, string>> = {
  primary: '#2563eb',
  blue: '#2563eb',
  leading: '#dc2626',
  red: '#dc2626',
  accent: '#dc2626',
  passing: '#15803d',
  green: '#15803d',
  secondary: '#d97706',
  amber: '#d97706',
  orange: '#d97706',
  pivot: '#7c3aed',
  purple: '#7c3aed',
  muted: '#6b7280',
  gray: '#6b7280',
};

export const PEDAGOGY_CONSTANTS = {
  fingeringGap: 0.55,
  fingeringStackGap: 0.25,
  aboveFontSizeSp: 1.35,
  belowFontSizeSp: 1.45,
  aboveGap: 0.65,
  aboveStaggerGap: 0.25,
  belowGap: 0.65,
  textColumnGap: 0.45,
  figScale: 1.05,
  figStackMinGap: 0.18,
} as const;

export const BRACKET_CONSTANTS = {
  labelFontSizeSp: 1.0,
  labelPadSp: 0.60,
  minFragmentWidthSp: 1.2,
  seamInsetSp: 0.20,
  hookLengthSp: 0.65,
  obstacleGapSp: 0.40,
  labelGapSp: 0.25,
} as const;

export function resolveHighlightColor(
  tagOrHex: string | undefined,
  customPalette?: Readonly<Record<string, string>>
): string | undefined {
  if (!tagOrHex) return undefined;
  for (const pal of [customPalette, DEFAULT_PALETTE]) {
    if (pal && hasOwn(pal, tagOrHex)) {
      const val = pal[tagOrHex];
      if (isSafeCssColor(val)) return val;
    }
  }
  if (tagOrHex.startsWith('#') && isSafeCssColor(tagOrHex)) {
    return tagOrHex;
  }
  return DEFAULT_PALETTE.primary;
}

const CHAR_WIDTH_MAP: Readonly<Record<string, number>> = {
  I: 0.36, i: 0.30, V: 0.72, v: 0.52, X: 0.70, x: 0.52,
  '♭': 0.44, '♯': 0.50, '°': 0.40, 'ø': 0.56, '/': 0.38, '+': 0.56,
};

export function estimateTextWidthSp(
  text: string,
  fontSizeSp: number,
  italic = false,
  safetyBoost = 1.08
): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0xffff) {
      units += 1.3;
    } else if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      units += 1.0;
    } else if (code >= 0x2600 && code <= 0x27bf) {
      units += 1.1;
    } else if (hasOwn(CHAR_WIDTH_MAP, ch)) {
      units += CHAR_WIDTH_MAP[ch]!;
    } else if ("lj.,:;'|! ".includes(ch)) {
      units += 0.34;
    } else if ('MWmw@%&QGO'.includes(ch)) {
      units += 0.78;
    } else {
      units += ch >= 'A' && ch <= 'Z' ? 0.64 : 0.56;
    }
  }
  return units * fontSizeSp * (italic ? 1.04 : 1.0) * safetyBoost;
}

export function makeTextBox(
  text: string,
  x: number,
  y: number,
  fontSizeSp: number,
  align: 'start' | 'center' | 'end',
  role: TextBox['role'],
  options?: {
    italic?: boolean;
    bold?: boolean;
    color?: string;
    highlightTag?: string;
    safetyBoost?: number;
  }
): TextBox {
  const baseSafety = options?.safetyBoost ?? (role === 'romanRoot' ? 1.04 : 1.08);
  const boldBoost = role === 'chordSymbol' && options?.bold ? 1.12 : 1.0;
  const safetyBoost = baseSafety * boldBoost;
  const w = estimateTextWidthSp(text, fontSizeSp, options?.italic, safetyBoost);
  const ascent = fontSizeSp * 0.78;
  const descent = fontSizeSp * 0.22;
  const minX = align === 'center' ? x - w / 2 : align === 'end' ? x - w : x;
  const maxX = minX + w;
  return {
    kind: 'text',
    text,
    x,
    y,
    fontSizeSp,
    align,
    role,
    italic: options?.italic,
    bold: options?.bold,
    color: options?.color,
    highlightTag: options?.highlightTag,
    bbox: {
      minX,
      minY: y - descent,
      maxX,
      maxY: y + ascent,
    },
  };
}

export interface ParsedRomanNumeral {
  readonly isHarmonic: boolean;
  readonly rootText: string;
  readonly figures: readonly string[];
  readonly secondary?: string;
}

const ROMAN_RE =
  /^([b#]?)(IV|III|II|I|VII|VI|V|iv|iii|ii|i|vii|vi|v|N|Ger|Fr|It)([o°%ø+]?)(\^[0-9b#n]+(?:_[0-9b#n]+)*|(?:\d+(?:\/\d+)*))?(?:\/([b#]?(?:IV|III|II|I|VII|VI|V|iv|iii|ii|i|vii|vi|v)))?$/;

function accPrefixSymbol(ch?: string): string {
  return ch === 'b' ? '♭' : ch === '#' ? '♯' : '';
}

export function parseRomanNumeral(raw: string): ParsedRomanNumeral {
  const trimmed = raw.trim();
  const m = ROMAN_RE.exec(trimmed);
  if (!m) {
    return { isHarmonic: false, rootText: trimmed, figures: [] };
  }

  const acc = accPrefixSymbol(m[1]);
  const roman = m[2]!;
  let qual = m[3] ?? '';
  if (qual === 'o') qual = '°';
  if (qual === '%') qual = 'ø';

  const figRaw = m[4] ?? '';
  const figures = figRaw.startsWith('^')
    ? figRaw.slice(1).split('_').filter((s) => s.length > 0)
    : figRaw.length > 0
      ? figRaw.split('/').filter((s) => s.length > 0)
      : [];

  let secondary: string | undefined;
  if (m[5]) {
    const s = m[5];
    const sAcc = accPrefixSymbol(s[0]);
    const sBody = sAcc ? s.slice(1) : s;
    secondary = `/${sAcc}${sBody}`;
  }

  return {
    isHarmonic: true,
    rootText: `${acc}${roman}${qual}`,
    figures,
    secondary,
  };
}

interface MutBBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function newMutBBox(initMin = Infinity, initMax = -Infinity): MutBBox {
  return { minX: initMin, maxX: initMax, minY: initMin, maxY: initMax };
}

function mergeBBox(acc: MutBBox, b: BBox): void {
  acc.minX = Math.min(acc.minX, b.minX);
  acc.maxX = Math.max(acc.maxX, b.maxX);
  acc.minY = Math.min(acc.minY, b.minY);
  acc.maxY = Math.max(acc.maxY, b.maxY);
}

function makeFlushLeftGlyph(
  glyphName: SmuflGlyphName,
  leftX: number,
  role: GlyphBox['role'],
  metrics: SmuflMetrics,
  scale: number,
  color?: string,
  highlightTag?: string,
  flushLeft = true
): GlyphBox {
  const ox = flushLeft ? leftX - metrics.glyphs[glyphName].bBoxSW[0] * scale : leftX;
  return makeGlyphBox(glyphName, ox, 0, role, metrics, scale, undefined, color, highlightTag);
}

function itemsUnionBBox(items: readonly LayoutItem[]): MutBBox {
  const box = newMutBBox();
  for (const it of items) mergeBBox(box, getItemBBox(it));
  return box;
}

function pushShiftedItems(
  src: readonly LayoutItem[],
  dx: number,
  dy: number,
  dest: LayoutItem[],
  acc?: MutBBox
): void {
  for (const it of src) {
    let moved = dx !== 0 ? shiftItem(it, 'x', dx) : it;
    if (dy !== 0) moved = shiftItem(moved, 'y', dy);
    dest.push(moved);
    if (acc) {
      mergeBBox(acc, getItemBBox(moved));
    }
  }
}

function figbassGlyphForChar(ch: string): SmuflGlyphName | null {
  if (ch >= '0' && ch <= '9') return `figbass${ch}` as SmuflGlyphName;
  if (ch === '#') return 'figbassSharp';
  if (ch === 'b') return 'figbassFlat';
  if (ch === 'n') return 'figbassNatural';
  return null;
}

export function buildFiguredBassStack(
  figures: readonly string[],
  fontSizeSp: number,
  metrics: SmuflMetrics,
  scale: number,
  color?: string,
  highlightTag?: string,
  fallbackTextRole: TextBox['role'] = 'romanFigure'
): { items: LayoutItem[]; width: number; minY: number; maxY: number } {
  if (figures.length === 0) {
    return { items: [], width: 0, minY: 0, maxY: 0 };
  }

  interface RawRow {
    readonly items: LayoutItem[];
    readonly localMinY: number;
    readonly localMaxY: number;
    readonly width: number;
  }

  const rows: RawRow[] = [];
  for (const fig of figures) {
    const rowItems: LayoutItem[] = [];
    let rx = 0;
    const rowBox = newMutBBox();
    rowBox.maxX = 0;
    let first = true;

    for (const ch of fig) {
      const gName = figbassGlyphForChar(ch);
      let it: GlyphBox | TextBox;
      if (gName) {
        it = makeFlushLeftGlyph(gName, rx, 'figbass', metrics, scale, color, highlightTag, first);
        rx = it.x + metrics.glyphs[gName].advanceWidth * scale;
      } else {
        it = makeTextBox(ch, rx, 0, fontSizeSp, 'start', fallbackTextRole, { color, highlightTag });
        rx = it.bbox.maxX;
      }
      rowItems.push(it);
      mergeBBox(rowBox, it.bbox);
      first = false;
    }

    if (rowItems.length > 0) {
      rows.push({
        items: rowItems,
        localMinY: rowBox.minY,
        localMaxY: rowBox.maxY,
        width: rowBox.maxX,
      });
    }
  }

  if (rows.length === 0) {
    return { items: [], width: 0, minY: 0, maxY: 0 };
  }

  const items: LayoutItem[] = [];
  const rowShifts = new Array<number>(rows.length).fill(0);
  const lastIdx = rows.length - 1;
  const anchorMinY = rows.length === 1 ? 0.35 : -0.05;
  rowShifts[lastIdx] = anchorMinY - rows[lastIdx]!.localMinY;
  let prevMaxY = rows[lastIdx]!.localMaxY + rowShifts[lastIdx]!;

  for (let r = lastIdx - 1; r >= 0; r--) {
    const targetMinY = prevMaxY + PEDAGOGY_CONSTANTS.figStackMinGap;
    rowShifts[r] = targetMinY - rows[r]!.localMinY;
    prevMaxY = rows[r]!.localMaxY + rowShifts[r]!;
  }

  let maxW = 0;
  const totalBox = newMutBBox();
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    maxW = Math.max(maxW, row.width);
    pushShiftedItems(row.items, 0, rowShifts[r]!, items, totalBox);
  }

  return { items, width: maxW, minY: totalBox.minY, maxY: totalBox.maxY };
}

export function buildRomanNumeralItems(
  raw: string,
  fontSizeSp: number,
  metrics: SmuflMetrics,
  color?: string,
  highlightTag?: string,
  role: 'analysisBelow' | 'romanRoot' | 'microText' = 'romanRoot'
): { items: LayoutItem[]; width: number; minY: number; maxY: number } {
  const parsed = parseRomanNumeral(raw);
  if (!parsed.isHarmonic) {
    const tb = makeTextBox(raw, 0, 0, fontSizeSp, 'start', role === 'romanRoot' ? 'analysisBelow' : role, {
      color,
      highlightTag,
    });
    return { items: [tb], width: tb.bbox.maxX - tb.bbox.minX, minY: tb.bbox.minY, maxY: tb.bbox.maxY };
  }

  const items: LayoutItem[] = [];
  const box = newMutBBox(0, 0);
  const micro = role === 'microText';
  const raisedPlus = micro && parsed.figures.length === 1 && parsed.rootText.endsWith('+');
  const mkHarmonicText = (txt: string, x: number, y = 0, size = fontSizeSp): TextBox => {
    const tb = makeTextBox(txt, x, y, size, 'start', role, {
      color,
      highlightTag,
      safetyBoost: 1.04,
    });
    items.push(tb);
    mergeBBox(box, tb.bbox);
    return tb;
  };
  let cursorX = mkHarmonicText(raisedPlus ? parsed.rootText.slice(0, -1) : parsed.rootText, 0).bbox.maxX;

  if (parsed.figures.length > 0) {
    const fontRatio = fontSizeSp / PEDAGOGY_CONSTANTS.belowFontSizeSp;
    const single = parsed.figures.length === 1;
    const scale = micro
      ? fontSizeSp * 0.49 / metrics.glyphs.figbass6.height
      : PEDAGOGY_CONSTANTS.figScale * (single ? 1 : 0.88) * fontRatio;
    const figStack = buildFiguredBassStack(
      parsed.figures,
      fontSizeSp * 0.72,
      metrics,
      scale,
      color,
      highlightTag,
      role === 'microText' ? 'microText' : 'romanFigure'
    );
    const figureTop = fontSizeSp * (single ? 0.79 : 0.93);
    const figureY = micro ? figureTop - figStack.maxY : 0;
    if (raisedPlus) {
      const plusSize = fontSizeSp * 0.58;
      const figureCenter = (figStack.minY + figStack.maxY) / 2 + figureY;
      cursorX = mkHarmonicText('+', cursorX, figureCenter - plusSize * 0.29, plusSize).bbox.maxX;
    }
    cursorX += raisedPlus ? 0.04 : 0.08;
    pushShiftedItems(figStack.items, cursorX, figureY, items, box);
    cursorX = box.maxX;
  }

  if (parsed.secondary) {
    cursorX = mkHarmonicText(parsed.secondary, cursorX + 0.08).bbox.maxX;
  }

  return { items, width: cursorX, minY: box.minY, maxY: box.maxY };
}

const SCALE_DEGREE_ACC_GLYPH: Readonly<Record<'#' | 'b' | 'n', SmuflGlyphName>> = {
  '#': 'figbassSharp',
  b: 'figbassFlat',
  n: 'figbassNatural',
};

export function buildScaleDegreeLocalItems(
  deg: ScaleDegreeIR,
  scale: number,
  metrics: SmuflMetrics,
  color?: string,
  highlightTag?: string,
  caretClearance?: number
): { items: LayoutItem[]; width: number; minY: number; maxY: number; digitCenterX: number } {
  const rawItems: LayoutItem[] = [];
  let digitStartX = 0;

  if (deg.accidental) {
    const accBox = makeFlushLeftGlyph(
      SCALE_DEGREE_ACC_GLYPH[deg.accidental],
      0,
      'figbass',
      metrics,
      scale,
      color,
      highlightTag
    );
    rawItems.push(accBox);
    digitStartX = accBox.bbox.maxX + 0.06 * scale;
  }

  const digit = makeFlushLeftGlyph(
    `figbass${deg.degree}` as SmuflGlyphName,
    digitStartX,
    'figbass',
    metrics,
    scale,
    color,
    highlightTag
  );
  rawItems.push(digit);

  const cx = (digit.bbox.minX + digit.bbox.maxX) / 2;
  const caretBase = caretClearance === undefined ? digit.bbox.maxY : itemsUnionBBox(rawItems).maxY;
  const y0 = caretBase + (caretClearance ?? 0.14) * scale;
  const halfW = Math.max(0.32 * scale, (digit.bbox.maxX - digit.bbox.minX) * 0.56);
  const chevronH = 0.34 * scale;
  const strokeT = 0.11 * scale;

  const caret: PolygonShape = {
    kind: 'polygon',
    role: 'degreeCaret',
    points: [
      { x: cx - halfW, y: y0 + strokeT },
      { x: cx, y: y0 + chevronH + strokeT },
      { x: cx + halfW, y: y0 + strokeT },
      { x: cx + halfW, y: y0 },
      { x: cx, y: y0 + chevronH },
      { x: cx - halfW, y: y0 },
    ],
    ...(color !== undefined ? { color } : {}),
    ...(highlightTag !== undefined ? { highlightTag } : {}),
  };
  rawItems.push(caret);

  const rawBox = itemsUnionBBox(rawItems);

  const shiftX = rawBox.minX !== 0 ? -rawBox.minX : 0;
  const items = shiftX !== 0 ? rawItems.map((it) => shiftItem(it, 'x', shiftX)) : rawItems;

  return {
    items,
    width: rawBox.maxX - rawBox.minX,
    minY: rawBox.minY,
    maxY: rawBox.maxY,
    digitCenterX: cx + shiftX,
  };
}

export const ACC_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  '#': 'accidentalSharp',
  '##': 'accidentalDoubleSharp',
  x: 'accidentalDoubleSharp',
  b: 'accidentalFlat',
  bb: 'accidentalDoubleFlat',
  n: 'accidentalNatural',
};

export const CHORD_SYMBOL_CONSTANTS = {
  displayScale: 0.62,
  rootFontSizeSp: 2.8,
  qualityFontSizeSp: 2.25,
  slashFontSizeSp: 2.4,
  bassFontSizeSp: 2.65,
  rootAccGapSp: 0.08,
  rootAccYSp: 1.45,
  rootAccScale: 0.65,
  qualGapSp: 0.04,
  qualAccGapSp: 0.05,
  qualAccYSp: 1.25,
  qualAccScale: 0.52,
  bassAccGapSp: 0.06,
  bassAccYSp: 1.35,
  bassAccScale: 0.62,
} as const;

export interface LeadSheetChordBuildOptions {
  readonly scale?: number;
  readonly textRole?: TextBox['role'];
  readonly boldRoot?: boolean;
  readonly boldText?: boolean;
  readonly color?: string;
  readonly highlightTag?: string;
}

export function buildLeadSheetChordLocalItems(
  chord: ParsedLeadSheetChord,
  metrics: SmuflMetrics,
  options: LeadSheetChordBuildOptions = {}
): { items: LayoutItem[]; width: number; minX: number; maxX: number; minY: number; maxY: number } {
  const scale = options.scale ?? 1.0;
  const textRole = options.textRole ?? 'chordSymbol';
  const boldRoot = options.boldRoot ?? false;
  const boldText = options.boldText ?? false;
  const { color, highlightTag } = options;

  const items: LayoutItem[] = [];
  let cursorX = 0;

  const pushText = (text: string, baseFontSize: number, baseGapX = 0, bold = false): void => {
    const tb = makeTextBox(text, cursorX + baseGapX * scale, 0, baseFontSize * scale, 'start', textRole, {
      ...(bold ? { bold: true } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(highlightTag !== undefined ? { highlightTag } : {}),
    });
    items.push(tb);
    cursorX = tb.bbox.maxX;
  };

  const pushAcc = (acc: string | undefined, baseGapX: number, baseY: number, baseAccScale: number): void => {
    if (!acc || !hasOwn(ACC_GLYPH_MAP, acc)) return;
    const gName = ACC_GLYPH_MAP[acc]!;
    const accScale = baseAccScale * scale;
    const gm = metrics.glyphs[gName];
    const g = makeGlyphBox(
      gName,
      cursorX + baseGapX * scale - gm.bBoxSW[0] * accScale,
      baseY * scale,
      'accidental',
      metrics,
      accScale,
      undefined,
      color,
      highlightTag
    );
    items.push(g);
    cursorX = g.bbox.maxX;
  };

  pushText(chord.root, CHORD_SYMBOL_CONSTANTS.rootFontSizeSp, 0, boldRoot);
  pushAcc(
    chord.rootAccidental,
    CHORD_SYMBOL_CONSTANTS.rootAccGapSp,
    CHORD_SYMBOL_CONSTANTS.rootAccYSp,
    CHORD_SYMBOL_CONSTANTS.rootAccScale
  );

  if (chord.quality.length > 0) {
    const altRe = /(##|x|#|bb|b)(?=\d)/g;
    const micro = textRole === 'microText';
    const afterAccGap = micro ? 0.16 : CHORD_SYMBOL_CONSTANTS.qualGapSp;
    let lastIdx = 0;
    let am: RegExpExecArray | null;
    while ((am = altRe.exec(chord.quality)) !== null) {
      if (am.index > lastIdx) {
        pushText(
          chord.quality.slice(lastIdx, am.index),
          CHORD_SYMBOL_CONSTANTS.qualityFontSizeSp,
          lastIdx > 0 ? afterAccGap : CHORD_SYMBOL_CONSTANTS.qualGapSp,
          boldText
        );
      }
      const acc = am[1]!;
      const accScale = CHORD_SYMBOL_CONSTANTS.qualAccScale;
      const gm = metrics.glyphs[ACC_GLYPH_MAP[acc]!];
      const accY = CHORD_SYMBOL_CONSTANTS.qualityFontSizeSp * 0.35
        - (gm.bBoxSW[1] + gm.bBoxNE[1]) * accScale / 2;
      pushAcc(acc, micro ? 0.16 : CHORD_SYMBOL_CONSTANTS.qualAccGapSp,
        micro ? accY : CHORD_SYMBOL_CONSTANTS.qualAccYSp, accScale);
      lastIdx = am.index + am[0].length;
    }
    if (lastIdx < chord.quality.length) {
      pushText(
        chord.quality.slice(lastIdx),
        CHORD_SYMBOL_CONSTANTS.qualityFontSizeSp,
        lastIdx > 0 ? afterAccGap : CHORD_SYMBOL_CONSTANTS.qualGapSp,
        boldText
      );
    }
  }

  if (chord.bass) {
    pushText('/', CHORD_SYMBOL_CONSTANTS.slashFontSizeSp, CHORD_SYMBOL_CONSTANTS.qualGapSp, boldText);
    pushText(chord.bass, CHORD_SYMBOL_CONSTANTS.bassFontSizeSp, CHORD_SYMBOL_CONSTANTS.qualGapSp, boldRoot);
    pushAcc(
      chord.bassAccidental,
      CHORD_SYMBOL_CONSTANTS.bassAccGapSp,
      CHORD_SYMBOL_CONSTANTS.bassAccYSp,
      CHORD_SYMBOL_CONSTANTS.bassAccScale
    );
  }

  const box = itemsUnionBBox(items);
  return {
    items,
    width: box.maxX - box.minX,
    minX: box.minX,
    maxX: box.maxX,
    minY: box.minY,
    maxY: box.maxY,
  };
}

export function buildChordSymbolLocalSpec(
  chord: ParsedLeadSheetChord,
  headCenterRelX: number,
  color: string | undefined,
  highlightTag: string | undefined,
  metrics: SmuflMetrics
): ChordSymbolLocalSpec {
  const built = buildLeadSheetChordLocalItems(chord, metrics, {
    scale: CHORD_SYMBOL_CONSTANTS.displayScale,
    textRole: 'chordSymbol',
    boldRoot: true,
    boldText: true,
    color,
    highlightTag,
  });
  const items = headCenterRelX !== 0 ? built.items.map((it) => shiftItem(it, 'x', headCenterRelX)) : built.items;
  return {
    items,
    minX: built.minX + headCenterRelX,
    maxX: built.maxX + headCenterRelX,
    minY: built.minY,
    maxY: built.maxY,
  };
}

export function buildBelowAnnotationLocalItems(
  labels: readonly string[],
  centerRelX: number,
  color: string | undefined,
  highlightTag: string | undefined,
  metrics: SmuflMetrics,
  scaleDegrees?: readonly ScaleDegreeIR[]
): BelowLabelSpec | null {
  const belowDegrees = (scaleDegrees ?? []).filter((d) => d.placement === 'below');
  if (labels.length === 0 && belowDegrees.length === 0) return null;

  const items: LayoutItem[] = [];
  const box = newMutBBox();
  let cursorTopY = Infinity;
  let hasRow = false;
  const appendRow = (built: { items: LayoutItem[]; minY: number; maxY: number }, anchorX: number): void => {
    const shiftX = centerRelX - anchorX;
    const shiftY = !hasRow ? 0 : cursorTopY - built.maxY;
    pushShiftedItems(built.items, shiftX, shiftY, items, box);
    cursorTopY = built.minY + shiftY - 0.35;
    hasRow = true;
  };

  for (const label of labels) {
    const built = buildRomanNumeralItems(
      label,
      PEDAGOGY_CONSTANTS.belowFontSizeSp,
      metrics,
      color,
      highlightTag,
      'romanRoot'
    );
    appendRow(built, built.width / 2);
  }
  for (const deg of belowDegrees) {
    const built = buildScaleDegreeLocalItems(deg, 1.0, metrics, color, highlightTag);
    appendRow(built, built.digitCenterX);
  }

  return { items, ...box };
}

export function getItemBBox(item: LayoutItem): BBox {
  if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
    return item.bbox;
  }
  if (item.kind === 'line') {
    const ht = item.thickness / 2;
    if (
      item.role === 'analysisBracket' &&
      Math.abs(item.x1 - item.x2) < 1e-6 &&
      Math.abs(item.y1 - item.y2) > 1e-6
    ) {
      return {
        minX: Math.min(item.x1, item.x2) - ht,
        maxX: Math.max(item.x1, item.x2) + ht,
        minY: Math.min(item.y1, item.y2),
        maxY: Math.max(item.y1, item.y2),
      };
    }
    const horizontalPad = item.role === 'hairpin' || item.role === 'stem' ? ht : 0;
    return {
      minX: Math.min(item.x1, item.x2) - horizontalPad,
      maxX: Math.max(item.x1, item.x2) + horizontalPad,
      minY: Math.min(item.y1, item.y2) - ht,
      maxY: Math.max(item.y1, item.y2) + ht,
    };
  }
  const pts = item.kind === 'polygon' ? item.points : [...item.outer, ...item.inner];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of pts) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  return { minX, maxX, minY, maxY };
}

function collectNonStaffBoxes(items: readonly LayoutItem[]): BBox[] {
  const out: BBox[] = [];
  for (const it of items) {
    if (!(it.kind === 'line' && it.role === 'staffLine')) out.push(getItemBBox(it));
  }
  return out;
}

export function overlapYRangeAtX(
  boxes: readonly BBox[],
  xMin: number,
  xMax: number,
  initMinY = Infinity,
  initMaxY = -Infinity
): { minY: number; maxY: number } {
  let minY = initMinY;
  let maxY = initMaxY;
  for (const b of boxes) {
    if (b.maxX >= xMin - 0.1 && b.minX <= xMax + 0.1) {
      minY = Math.min(minY, b.minY);
      maxY = Math.max(maxY, b.maxY);
    }
  }
  return { minY, maxY };
}

function colAnchorCenterX(col: ColumnLayout, x: number): number {
  return (
    x +
    (col.heads.length > 0
      ? (col.heads[0]!.glyph.bbox.minX + col.heads[0]!.glyph.bbox.maxX) / 2
      : 0.59)
  );
}

function colAnnotationContext(
  col: ColumnLayout,
  x: number,
  palette: Readonly<Record<string, string>> | undefined
): { headCenterX: number; evHl: string | undefined; color: string | undefined } {
  const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
  return {
    headCenterX: colAnchorCenterX(col, x),
    evHl,
    color: resolveHighlightColor(evHl, palette),
  };
}

export function layoutFingerings(
  globalColumns: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  existingItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): {
  fingerings: GlyphBox[];
  colFingeringBounds: Map<string, { minY: number; maxY: number }>;
} {
  const fingerings: GlyphBox[] = [];
  const allBoxes = collectNonStaffBoxes(existingItems);

  const colFingeringBounds = new Map<string, { minY: number; maxY: number }>();
  for (const { col, x } of globalColumns) {
    const anns = col.event.annotations;
    if (!anns || anns.fingerings.length === 0) continue;

    const { headCenterX, evHl, color } = colAnnotationContext(col, x, palette);

    let colMinY = -2.0;
    let colMaxY = 2.0;
    const eventPlaced: BBox[] = [];
    for (const side of ['above', 'below'] as const) {
      const isAbove = side === 'above';
      let cursor = isAbove ? -Infinity : Infinity;
      for (const f of anns.fingerings) {
        if (f.placement !== side) continue;
        const gName = `fingering${f.digit}` as SmuflGlyphName;
        const gm = metrics.glyphs[gName];
        const gx = headCenterX - (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
        const env = overlapYRangeAtX(allBoxes, gx + gm.bBoxSW[0], gx + gm.bBoxNE[0], -2.0, 2.0);
        const gy = isAbove
          ? Math.max(cursor, env.maxY + PEDAGOGY_CONSTANTS.fingeringGap) - gm.bBoxSW[1]
          : Math.min(cursor, env.minY - PEDAGOGY_CONSTANTS.fingeringGap) - gm.bBoxNE[1];
        const gb = makeGlyphBox(gName, gx, gy, 'fingering', metrics, 1, col.event.id, color, evHl);
        fingerings.push(gb);
        eventPlaced.push(gb.bbox);
        if (isAbove) {
          cursor = gb.bbox.maxY + PEDAGOGY_CONSTANTS.fingeringStackGap;
          colMaxY = Math.max(colMaxY, env.maxY, gb.bbox.maxY);
        } else {
          cursor = gb.bbox.minY - PEDAGOGY_CONSTANTS.fingeringStackGap;
          colMinY = Math.min(colMinY, env.minY, gb.bbox.minY);
        }
      }
    }

    allBoxes.push(...eventPlaced);
    colFingeringBounds.set(col.event.id, { minY: colMinY, maxY: colMaxY });
  }

  return { fingerings, colFingeringBounds };
}

export function layoutTextAnnotations(
  globalColumns: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  existingItems: readonly LayoutItem[],
  colFingeringBounds: ReadonlyMap<string, { minY: number; maxY: number }>,
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics,
  minXBound = 0,
  gapItems: readonly (LineShape | PolygonShape)[] = []
): { belowItems: LayoutItem[]; aboveItems: LayoutItem[] } {
  const belowItems: LayoutItem[] = [];
  const aboveItems: LayoutItem[] = [];

  const allBoxes = collectNonStaffBoxes(existingItems);
  const gapBoxes = gapItems.map((item) => {
    if (item.kind !== 'line') return getItemBBox(item);
    const half = item.thickness / 2;
    return {
      minX: item.x1 - half, maxX: item.x1 + half,
      minY: Math.min(item.y1, item.y2), maxY: Math.max(item.y1, item.y2),
    };
  });

  // Unified system-wide harmonic baseline (PED-04)
  let globalLowestInkY = -2.2;
  for (const b of allBoxes) {
    globalLowestInkY = Math.min(globalLowestInkY, b.minY);
  }
  let maxBelowLocalMaxY = 0;
  for (const { col } of globalColumns) {
    if (col.belowLabelLocal) {
      maxBelowLocalMaxY = Math.max(maxBelowLocalMaxY, col.belowLabelLocal.maxY);
    }
  }
  const yBelow = Math.min(globalLowestInkY, -2.2) - PEDAGOGY_CONSTANTS.belowGap - maxBelowLocalMaxY;

  const placedBelowBoxes: BBox[] = [];
  for (const { col, x } of globalColumns) {
    if (!col.belowLabelLocal) continue;
    const absMinX = x + col.belowLabelLocal.minX;
    const clampDx = absMinX < minXBound ? minXBound - absMinX : 0;
    const xMin = col.belowLabelLocal.minX + x + clampDx;
    const xMax = col.belowLabelLocal.maxX + x + clampDx;
    const gapFloor = overlapYRangeAtX(gapBoxes, xMin, xMax).minY;
    let rowY = Math.min(yBelow, gapFloor - PEDAGOGY_CONSTANTS.belowGap - col.belowLabelLocal.maxY);
    for (const prev of placedBelowBoxes) {
      if (xMax + 0.2 >= prev.minX && xMin <= prev.maxX + 0.2) {
        rowY = Math.min(rowY, prev.minY - 0.35 - col.belowLabelLocal.maxY);
      }
    }
    const placedBox = newMutBBox();
    pushShiftedItems(col.belowLabelLocal.items, x + clampDx, rowY, belowItems, placedBox);
    placedBelowBoxes.push(placedBox);
  }

  // Above analytical labels & scale degrees checking ALL horizontally overlapping placed items (PED-04, DEG-01, CHORD-SYM-01)
  const placedAboveBoxes: BBox[] = [];
  const staffTopInkY = 2.0 + metrics.engravingDefaults.staffLineThickness / 2;
  const computeAboveMinY = (xMin: number, xMax: number, eventId: string, floorMaxY = 2.0): number => {
    const env = overlapYRangeAtX(allBoxes, xMin, xMax, -2.0, floorMaxY);
    const gapTop = overlapYRangeAtX(gapBoxes, xMin, xMax).maxY;
    const fingTop = colFingeringBounds.get(eventId)?.maxY ?? -Infinity;
    let baseMinY = Math.max(env.maxY, gapTop, fingTop) + PEDAGOGY_CONSTANTS.aboveGap;

    for (const prev of placedAboveBoxes) {
      if (xMax + 0.2 >= prev.minX && xMin <= prev.maxX + 0.2) {
        baseMinY = Math.max(baseMinY, prev.maxY + PEDAGOGY_CONSTANTS.aboveStaggerGap);
      }
    }
    return baseMinY;
  };

  for (const { col, x } of globalColumns) {
    const anns = col.event.annotations;
    const aboveDegrees = (anns?.scaleDegrees ?? []).filter((d) => d.placement === 'above');
    const chordLocal = col.chordSymbolLocal;
    if ((!anns || (anns.above.length === 0 && aboveDegrees.length === 0)) && !chordLocal) continue;

    const { headCenterX, evHl, color } = colAnnotationContext(col, x, palette);
    const pushAbove = (
      builtItems: readonly LayoutItem[],
      minX: number,
      maxX: number,
      minY: number,
      dx: number,
      floorMaxY = 2.0
    ): void => {
      const baseMinY = computeAboveMinY(minX, maxX, col.event.id, floorMaxY);
      const box = newMutBBox();
      pushShiftedItems(builtItems, dx, baseMinY - minY, aboveItems, box);
      placedAboveBoxes.push(box);
    };

    for (const label of anns?.above ?? []) {
      const probe = makeTextBox(label, headCenterX, 0, PEDAGOGY_CONSTANTS.aboveFontSizeSp, 'center', 'analysisAbove', {
        color,
        highlightTag: evHl,
      });
      const dx = probe.bbox.minX < minXBound ? minXBound - probe.bbox.minX : 0;
      pushAbove([probe], probe.bbox.minX + dx, probe.bbox.maxX + dx, probe.bbox.minY, dx);
    }

    for (const deg of aboveDegrees) {
      const built = buildScaleDegreeLocalItems(deg, 1.0, metrics, color, evHl);
      const dx = Math.max(minXBound, headCenterX - built.digitCenterX);
      pushAbove(built.items, dx, dx + built.width, built.minY, dx);
    }

    if (chordLocal) {
      const absMinX = x + chordLocal.minX;
      const clampDx = absMinX < minXBound ? minXBound - absMinX : 0;
      const dx = x + clampDx;
      pushAbove(chordLocal.items, chordLocal.minX + dx, chordLocal.maxX + dx, chordLocal.minY, dx, staffTopInkY);
    }
  }

  return { belowItems, aboveItems };
}

export function layoutAnnotations(
  globalColumns: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  existingItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics,
  minXBound = 0
): { fingerings: GlyphBox[]; belowItems: LayoutItem[]; aboveItems: LayoutItem[] } {
  const { fingerings, colFingeringBounds } = layoutFingerings(
    globalColumns,
    existingItems,
    palette,
    metrics
  );
  const { belowItems, aboveItems } = layoutTextAnnotations(
    globalColumns,
    [...existingItems, ...fingerings],
    colFingeringBounds,
    palette,
    metrics,
    minXBound
  );
  return { fingerings, belowItems, aboveItems };
}

export const TEMPO_CONSTANTS = {
  fontSizeSp: 1.45,
  boldSafetyBoost: 1.06,
  metGlyphScale: 0.55,
  minLowerInkY: 3.2,
  clearanceGap: 0.85,
  horizontalGap: 0.75,
  staggerGap: 0.85,
} as const;

const MET_NOTE_GLYPHS: Readonly<Partial<Record<BaseDurationDen, SmuflGlyphName>>> = {
  1: 'metNoteWhole',
  2: 'metNoteHalfUp',
  4: 'metNoteQuarterUp',
  8: 'metNote8thUp',
  16: 'metNote16thUp',
  32: 'metNote32ndUp',
};

export function tempoNoteGlyphForUnit(unit: BaseDurationDen): SmuflGlyphName {
  return MET_NOTE_GLYPHS[unit] ?? 'metNoteQuarterUp';
}

export interface TempoLocalSpec {
  readonly items: readonly LayoutItem[];
  readonly width: number;
  readonly relMinY: number;
  readonly relMaxY: number;
}

export function buildTempoMarkLocalItems(
  tempo: TempoMarkIR,
  metrics: SmuflMetrics
): TempoLocalSpec {
  const hasText = tempo.text !== undefined && tempo.text.length > 0;
  const hasMet =
    tempo.beatUnit !== undefined && tempo.bpm !== undefined && Number.isFinite(tempo.bpm);
  if (!hasText && !hasMet) {
    return { items: [], width: 0, relMinY: 0, relMaxY: 0 };
  }

  const items: LayoutItem[] = [];
  const mkText = (txt: string, x: number): TextBox =>
    makeTextBox(txt, x, 0, TEMPO_CONSTANTS.fontSizeSp, 'start', 'tempoText', {
      bold: true,
      safetyBoost: TEMPO_CONSTANTS.boldSafetyBoost,
    });

  let cursorX = 0;
  if (hasText) {
    const tb = mkText(hasMet ? `${tempo.text!} (` : tempo.text!, 0);
    items.push(tb);
    cursorX = tb.bbox.maxX + 0.14;
  }

  if (hasMet) {
    const metSc = TEMPO_CONSTANTS.metGlyphScale;
    const pushMetGlyph = (gName: SmuflGlyphName, offsetX: number): void => {
      const gb = makeFlushLeftGlyph(gName, offsetX, 'tempoGlyph', metrics, metSc);
      items.push(gb);
      cursorX = gb.bbox.maxX;
    };
    pushMetGlyph(tempoNoteGlyphForUnit(tempo.beatUnit!), cursorX);

    if (tempo.beatDots === 1) {
      pushMetGlyph('metAugmentationDot', cursorX + 0.12);
    }

    const bpmStr = Number(tempo.bpm!.toFixed(2)).toString();
    items.push(mkText(hasText ? `= ${bpmStr})` : `= ${bpmStr}`, cursorX + 0.22));
  }

  const box = itemsUnionBBox(items);

  return { items, width: box.maxX, relMinY: box.minY, relMaxY: box.maxY };
}

function cubicCritParams(v0: number, v1: number, v2: number, v3: number): number[] {
  const A = -v0 + 3 * v1 - 3 * v2 + v3;
  const B = 2 * (v0 - 2 * v1 + v2);
  const C = v1 - v0;
  const out: number[] = [];
  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) > 1e-12) {
      const t = -C / B;
      if (t > 0 && t < 1) out.push(t);
    }
    return out;
  }
  const disc = B * B - 4 * A * C;
  if (disc < 0) return out;
  const sq = Math.sqrt(disc);
  for (const r of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) {
    if (r > 0 && r < 1) out.push(r);
  }
  return out;
}

export function collectObstacleBoxes(items: readonly LayoutItem[], includeCrit = true): BBox[] {
  const boxes: BBox[] = [];
  const steps = includeCrit ? 24 : 32;
  for (const item of items) {
    if (item.kind === 'line' && item.role === 'staffLine') continue;
    if (item.kind === 'bezierPath') {
      for (const p of [item.outer, item.inner]) {
        const ts: number[] = [];
        for (let s = 0; s <= steps; s++) ts.push(s / steps);
        if (includeCrit) {
          ts.push(...cubicCritParams(p[0].x, p[1].x, p[2].x, p[3].x));
          ts.push(...cubicCritParams(p[0].y, p[1].y, p[2].y, p[3].y));
          ts.sort((a, b) => a - b);
        }
        let prev = p[0];
        for (let idx = 1; idx < ts.length; idx++) {
          if (ts[idx]! - ts[idx - 1]! <= 1e-12) continue;
          const cur = cubicPoint(p[0], p[1], p[2], p[3], ts[idx]!);
          boxes.push({
            minX: Math.min(prev.x, cur.x),
            maxX: Math.max(prev.x, cur.x),
            minY: Math.min(prev.y, cur.y),
            maxY: Math.max(prev.y, cur.y),
          });
          prev = cur;
        }
      }
    } else {
      boxes.push(getItemBBox(item));
    }
  }
  return boxes;
}

export interface TempoAnchorInput {
  readonly tempo: TempoMarkIR;
  readonly anchorX: number;
  readonly local?: TempoLocalSpec;
}

export function layoutTempoMarks(
  tempoInputs: readonly TempoAnchorInput[],
  existingStaff0Items: readonly LayoutItem[],
  metrics: SmuflMetrics
): LayoutItem[] {
  if (tempoInputs.length === 0) return [];
  const obstacleBoxes = collectObstacleBoxes(existingStaff0Items);
  const placed: LayoutItem[] = [];

  for (const input of tempoInputs) {
    const built = input.local ?? buildTempoMarkLocalItems(input.tempo, metrics);
    if (built.items.length === 0) continue;

    const xMin = input.anchorX;
    const xMax = input.anchorX + built.width;
    const worstOverlapMaxY = overlapYRangeAtX(obstacleBoxes, xMin, xMax).maxY;

    const targetMinY =
      worstOverlapMaxY > -Infinity
        ? Math.max(TEMPO_CONSTANTS.minLowerInkY, worstOverlapMaxY + TEMPO_CONSTANTS.clearanceGap)
        : TEMPO_CONSTANTS.minLowerInkY;
    const baselineY = targetMinY - built.relMinY;

    pushShiftedItems(built.items, xMin, baselineY, placed);
    obstacleBoxes.push({
      minX: xMin,
      maxX: xMax,
      minY: baselineY + built.relMinY,
      maxY: baselineY + built.relMaxY,
    });
  }

  return placed;
}

export interface SystemBracketInput {
  readonly bracket: AnalysisBracketIR;
  readonly staffIdx: number;
  readonly startSystemIdx: number;
  readonly endSystemIdx: number;
  readonly startMinX: number;
  readonly endMaxX: number;
}

export function layoutSystemAnalysisBrackets(
  brackets: readonly SystemBracketInput[],
  sysIdx: number,
  staffStartX: number,
  preambleInkRightByStaff: readonly number[],
  closingBarlineLeftInkX: number,
  topStaffTopInkY: number,
  botStaffBotInkY: number,
  existingSystemItems: readonly LayoutItem[],
  metrics: SmuflMetrics
): LayoutItem[] {
  if (brackets.length === 0) return [];

  const obstacleBoxes = collectObstacleBoxes(existingSystemItems);
  const t = metrics.engravingDefaults.thinBarlineThickness;
  const ht = t / 2;
  const seamInset = BRACKET_CONSTANTS.seamInsetSp;
  const hookLen = BRACKET_CONSTANTS.hookLengthSp;
  const obsGap = BRACKET_CONSTANTS.obstacleGapSp;
  const labelGap = BRACKET_CONSTANTS.labelGapSp;
  const labelFontSize = BRACKET_CONSTANTS.labelFontSizeSp;
  const labelPad = BRACKET_CONSTANTS.labelPadSp;
  const minFragW = BRACKET_CONSTANTS.minFragmentWidthSp;
  const ascent = labelFontSize * 0.78;
  const descent = labelFontSize * 0.22;
  const out: LayoutItem[] = [];

  for (const entry of brackets) {
    const { bracket, staffIdx, startSystemIdx, endSystemIdx, startMinX, endMaxX } = entry;
    if (sysIdx < startSystemIdx || sysIdx > endSystemIdx) continue;

    const isStartSys = sysIdx === startSystemIdx;
    const isEndSys = sysIdx === endSystemIdx;
    const hasLeftHook = isStartSys;
    const hasRightHook = isEndSys;

    const seamLeftX =
      Math.max(staffStartX, preambleInkRightByStaff[staffIdx] ?? staffStartX) + seamInset + ht;
    const seamRightX = closingBarlineLeftInkX - seamInset - ht;

    let xStart = isStartSys ? startMinX : seamLeftX;
    let xEnd = isEndSys ? endMaxX : seamRightX;
    const labelW = isStartSys ? estimateTextWidthSp(bracket.label, labelFontSize) : 0;
    const minUsableX = Math.min(seamLeftX, xStart);
    const maxUsableX = Math.max(seamRightX, xEnd);

    if (xEnd - xStart < minFragW) {
      if (hasLeftHook && hasRightHook) {
        const halfPad = (minFragW - (xEnd - xStart)) / 2;
        xStart = Math.max(minUsableX, xStart - halfPad);
        xEnd = Math.min(maxUsableX, xEnd + halfPad);
      } else if (!hasLeftHook && hasRightHook) {
        xStart = Math.max(minUsableX, xEnd - minFragW);
      } else {
        xEnd = Math.min(maxUsableX, xStart + minFragW);
      }
    }

    const railX0 = xStart - (hasLeftHook ? ht : 0);
    const railX1 = xEnd + (hasRightHook ? ht : 0);
    const railMidX = (railX0 + railX1) / 2;
    const labelHalfW = labelW / 2;
    let centerX = railMidX;
    if (isStartSys) {
      if (maxUsableX - minUsableX >= labelW) {
        centerX = clamp(railMidX, minUsableX + labelHalfW, maxUsableX - labelHalfW);
      } else {
        centerX = Math.max(minUsableX + labelHalfW, railMidX);
      }
    }
    const xMin = isStartSys ? Math.min(railX0, centerX - labelHalfW) : railX0;
    const xMax = isStartSys ? Math.max(railX1, centerX + labelHalfW) : railX1;
    const inwardDepth = hasLeftHook || hasRightHook ? hookLen : ht;

    const isAbove = bracket.placement === 'above';
    const dir = isAbove ? 1 : -1;
    const obsEdgeY = isAbove
      ? overlapYRangeAtX(obstacleBoxes, xMin, xMax, Infinity, topStaffTopInkY).maxY
      : overlapYRangeAtX(obstacleBoxes, xMin, xMax, botStaffBotInkY, -Infinity).minY;
    const railY = obsEdgeY + dir * (obsGap + inwardDepth);

    const placed: LayoutItem[] = [
      {
        kind: 'line',
        x1: railX0,
        y1: railY,
        x2: railX1,
        y2: railY,
        thickness: t,
        role: 'analysisBracket',
      },
    ];
    for (const [hasHook, hx] of [
      [hasLeftHook, xStart],
      [hasRightHook, xEnd],
    ] as const) {
      if (hasHook) {
        placed.push({
          kind: 'line',
          x1: hx,
          y1: railY,
          x2: hx,
          y2: railY - dir * hookLen,
          thickness: t,
          role: 'analysisBracket',
        });
      }
    }
    if (isStartSys) {
      const baselineY = railY + dir * (ht + labelGap + (isAbove ? descent : ascent));
      placed.push(
        makeTextBox(bracket.label, centerX, baselineY, labelFontSize, 'center', 'analysisBracketLabel')
      );
    }

    for (const item of placed) {
      out.push(item);
      obstacleBoxes.push(getItemBBox(item));
    }
  }

  return out;
}
