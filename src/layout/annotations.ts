import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import {
  makeGlyphBox,
  shiftItemX,
  shiftItemY,
  type BBox,
  type BelowLabelSpec,
  type BezierCurveShape,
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
} as const;

export function resolveHighlightColor(
  tagOrHex: string | undefined,
  customPalette?: Readonly<Record<string, string>>
): string | undefined {
  if (!tagOrHex) return undefined;
  if (customPalette && customPalette[tagOrHex]) return customPalette[tagOrHex];
  if (DEFAULT_PALETTE[tagOrHex]) return DEFAULT_PALETTE[tagOrHex];
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(tagOrHex)) {
    return tagOrHex;
  }
  return DEFAULT_PALETTE.primary;
}

export function estimateTextWidthSp(text: string, fontSizeSp: number, italic = false): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      units += 1.0;
    } else if ('ilIj1.,:;\'|! '.includes(ch)) {
      units += 0.34;
    } else if ('MWmwV@%&QGO'.includes(ch)) {
      units += 0.78;
    } else if (/[A-Z]/.test(ch)) {
      units += 0.64;
    } else {
      units += 0.56;
    }
  }
  const italicBoost = italic ? 1.04 : 1.0;
  return units * fontSizeSp * italicBoost * 1.08;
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
  }
): TextBox {
  const w = estimateTextWidthSp(text, fontSizeSp, options?.italic);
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

export function parseRomanNumeral(raw: string): ParsedRomanNumeral {
  const trimmed = raw.trim();
  const m = ROMAN_RE.exec(trimmed);
  if (!m) {
    return { isHarmonic: false, rootText: trimmed, figures: [] };
  }

  const acc = m[1] === 'b' ? '♭' : m[1] === '#' ? '♯' : '';
  const roman = m[2]!;
  let qual = m[3] ?? '';
  if (qual === 'o') qual = '°';
  if (qual === '%') qual = 'ø';

  const figRaw = m[4] ?? '';
  let figures: string[] = [];
  if (figRaw.startsWith('^')) {
    figures = figRaw
      .slice(1)
      .split('_')
      .filter((s) => s.length > 0);
  } else if (figRaw.length > 0) {
    figures = figRaw.split('/').filter((s) => s.length > 0);
  }

  let secondary: string | undefined;
  if (m[5]) {
    const s = m[5];
    const sAcc = s.startsWith('b') ? '♭' : s.startsWith('#') ? '♯' : '';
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

function figbassGlyphForChar(ch: string): SmuflGlyphName | null {
  if (ch >= '0' && ch <= '9') return `figbass${ch}` as SmuflGlyphName;
  if (ch === '#') return 'figbassSharp';
  if (ch === 'b') return 'figbassFlat';
  if (ch === 'n') return 'figbassNatural';
  return null;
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
  let cursorX = 0;
  let minY = 0;
  let maxY = 0;

  const rootBox = makeTextBox(parsed.rootText, cursorX, 0, fontSizeSp, 'start', role, {
    color,
    highlightTag,
  });
  items.push(rootBox);
  cursorX = rootBox.bbox.maxX;
  minY = Math.min(minY, rootBox.bbox.minY);
  maxY = Math.max(maxY, rootBox.bbox.maxY);

  if (parsed.figures.length > 0) {
    cursorX += 0.12;
    const scale = parsed.figures.length === 1 ? PEDAGOGY_CONSTANTS.figScale : PEDAGOGY_CONSTANTS.figScale * 0.88;
    const rowStep = 1.05 * scale;
    const baseTopY = parsed.figures.length === 1 ? 0.45 : 0.45 + (parsed.figures.length - 1) * rowStep * 0.55;

    let maxRowW = 0;
    for (let rIdx = 0; rIdx < parsed.figures.length; rIdx++) {
      const fig = parsed.figures[rIdx]!;
      const rowY = baseTopY - rIdx * rowStep;
      let rx = cursorX;
      for (const ch of fig) {
        const gName = figbassGlyphForChar(ch);
        if (gName) {
          const gm = metrics.glyphs[gName];
          const gb = makeGlyphBox(gName, rx, rowY, 'figbass', metrics, scale, undefined, color, highlightTag);
          items.push(gb);
          rx += gm.advanceWidth * scale;
          minY = Math.min(minY, gb.bbox.minY);
          maxY = Math.max(maxY, gb.bbox.maxY);
        } else {
          const tb = makeTextBox(ch, rx, rowY, fontSizeSp * 0.72, 'start', 'romanFigure', {
            color,
            highlightTag,
          });
          items.push(tb);
          rx = tb.bbox.maxX;
          minY = Math.min(minY, tb.bbox.minY);
          maxY = Math.max(maxY, tb.bbox.maxY);
        }
      }
      maxRowW = Math.max(maxRowW, rx - cursorX);
    }
    cursorX += maxRowW;
  }

  if (parsed.secondary) {
    cursorX += 0.08;
    const secBox = makeTextBox(parsed.secondary, cursorX, 0, fontSizeSp, 'start', role, {
      color,
      highlightTag,
    });
    items.push(secBox);
    cursorX = secBox.bbox.maxX;
    minY = Math.min(minY, secBox.bbox.minY);
    maxY = Math.max(maxY, secBox.bbox.maxY);
  }

  return { items, width: cursorX, minY, maxY };
}

export function buildBelowAnnotationLocalItems(
  labels: readonly string[],
  centerRelX: number,
  color: string | undefined,
  highlightTag: string | undefined,
  metrics: SmuflMetrics
): BelowLabelSpec | null {
  if (labels.length === 0) return null;

  const items: LayoutItem[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let rowBaselineY = 0;

  for (let i = 0; i < labels.length; i++) {
    const built = buildRomanNumeralItems(
      labels[i]!,
      PEDAGOGY_CONSTANTS.belowFontSizeSp,
      metrics,
      color,
      highlightTag,
      'romanRoot'
    );
    const shiftX = centerRelX - built.width / 2;
    const shiftY = rowBaselineY;

    for (const it of built.items) {
      const moved = shiftItemY(shiftItemX(it, shiftX), shiftY);
      items.push(moved);
      if (moved.kind === 'glyph' || moved.kind === 'text') {
        minX = Math.min(minX, moved.bbox.minX);
        maxX = Math.max(maxX, moved.bbox.maxX);
        minY = Math.min(minY, moved.bbox.minY);
        maxY = Math.max(maxY, moved.bbox.maxY);
      }
    }
    rowBaselineY -= (built.maxY - built.minY) + 0.35;
  }

  return { items, minX, maxX, minY, maxY };
}

function getItemBBox(item: LayoutItem): BBox {
  if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
    return item.bbox;
  }
  if (item.kind === 'line') {
    const ht = item.thickness / 2;
    return {
      minX: Math.min(item.x1, item.x2),
      maxX: Math.max(item.x1, item.x2),
      minY: Math.min(item.y1, item.y2) - ht,
      maxY: Math.max(item.y1, item.y2) + ht,
    };
  }
  if (item.kind === 'polygon') {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const pt of item.points) {
      minX = Math.min(minX, pt.x);
      maxX = Math.max(maxX, pt.x);
      minY = Math.min(minY, pt.y);
      maxY = Math.max(maxY, pt.y);
    }
    return { minX, maxX, minY, maxY };
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const pt of [...item.outer, ...item.inner]) {
    minX = Math.min(minX, pt.x);
    maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y);
    maxY = Math.max(maxY, pt.y);
  }
  return { minX, maxX, minY, maxY };
}

export function layoutAnnotations(
  globalColumns: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  existingItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): { fingerings: GlyphBox[]; belowItems: LayoutItem[]; aboveItems: TextBox[] } {
  const fingerings: GlyphBox[] = [];
  const belowItems: LayoutItem[] = [];
  const aboveItems: TextBox[] = [];

  // Build spatial boxes for all non-annotation layout items
  const allBoxes = existingItems
    .filter((it) => !(it.kind === 'line' && it.role === 'staffLine'))
    .map(getItemBBox);

  const getVertEnvelopeAtX = (xMin: number, xMax: number): { minY: number; maxY: number } => {
    let minY = -2.0;
    let maxY = 2.0;
    for (const b of allBoxes) {
      if (b.maxX >= xMin - 0.1 && b.minX <= xMax + 0.1) {
        minY = Math.min(minY, b.minY);
        maxY = Math.max(maxY, b.maxY);
      }
    }
    return { minY, maxY };
  };

  // Step 4: Fingerings (PED-03)
  const colFingeringBounds = new Map<string, { minY: number; maxY: number }>();
  for (const { col, x } of globalColumns) {
    const anns = col.event.annotations;
    if (!anns || anns.fingerings.length === 0) continue;

    const headCenterX =
      x +
      (col.heads.length > 0
        ? (col.heads[0]!.glyph.bbox.minX + col.heads[0]!.glyph.bbox.maxX) / 2
        : 0.59);
    const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
    const color = resolveHighlightColor(evHl, palette);

    const env = getVertEnvelopeAtX(headCenterX - 0.45, headCenterX + 0.45);
    let topCursor = env.maxY + PEDAGOGY_CONSTANTS.fingeringGap;
    let botCursor = env.minY - PEDAGOGY_CONSTANTS.fingeringGap;

    const aboveFings = anns.fingerings.filter((f) => f.placement === 'above');
    const belowFings = anns.fingerings.filter((f) => f.placement === 'below');

    let colMinY = env.minY;
    let colMaxY = env.maxY;

    for (const f of aboveFings) {
      const gName = `fingering${f.digit}` as SmuflGlyphName;
      const gm = metrics.glyphs[gName];
      const gx = headCenterX - (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
      const gy = topCursor - gm.bBoxSW[1];
      const gb = makeGlyphBox(gName, gx, gy, 'fingering', metrics, 1, col.event.id, color, evHl);
      fingerings.push(gb);
      allBoxes.push(gb.bbox);
      topCursor = gb.bbox.maxY + PEDAGOGY_CONSTANTS.fingeringStackGap;
      colMaxY = Math.max(colMaxY, gb.bbox.maxY);
    }

    for (const f of belowFings) {
      const gName = `fingering${f.digit}` as SmuflGlyphName;
      const gm = metrics.glyphs[gName];
      const gx = headCenterX - (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
      const gy = botCursor - gm.bBoxNE[1];
      const gb = makeGlyphBox(gName, gx, gy, 'fingering', metrics, 1, col.event.id, color, evHl);
      fingerings.push(gb);
      allBoxes.push(gb.bbox);
      botCursor = gb.bbox.minY - PEDAGOGY_CONSTANTS.fingeringStackGap;
      colMinY = Math.min(colMinY, gb.bbox.minY);
    }

    colFingeringBounds.set(col.event.id, { minY: colMinY, maxY: colMaxY });
  }

  // Step 5: Unified system-wide harmonic baseline (PED-04)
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

  for (const { col, x } of globalColumns) {
    if (!col.belowLabelLocal) continue;
    for (const it of col.belowLabelLocal.items) {
      belowItems.push(shiftItemY(shiftItemX(it, x), yBelow));
    }
  }

  // Step 6: Above analytical labels checking ALL horizontally overlapping placed labels (PED-04)
  const placedAboveBoxes: BBox[] = [];
  for (const { col, x } of globalColumns) {
    const anns = col.event.annotations;
    if (!anns || anns.above.length === 0) continue;

    const headCenterX =
      x +
      (col.heads.length > 0
        ? (col.heads[0]!.glyph.bbox.minX + col.heads[0]!.glyph.bbox.maxX) / 2
        : 0.59);
    const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
    const color = resolveHighlightColor(evHl, palette);

    for (const label of anns.above) {
      const probe = makeTextBox(label, headCenterX, 0, PEDAGOGY_CONSTANTS.aboveFontSizeSp, 'center', 'analysisAbove', {
        color,
        highlightTag: evHl,
      });
      const env = getVertEnvelopeAtX(probe.bbox.minX, probe.bbox.maxX);
      const fingTop = colFingeringBounds.get(col.event.id)?.maxY ?? -Infinity;
      let baseMinY = Math.max(env.maxY, fingTop, 2.0) + PEDAGOGY_CONSTANTS.aboveGap;

      for (const prev of placedAboveBoxes) {
        if (probe.bbox.maxX + 0.2 >= prev.minX && probe.bbox.minX <= prev.maxX + 0.2) {
          baseMinY = Math.max(baseMinY, prev.maxY + PEDAGOGY_CONSTANTS.aboveStaggerGap);
        }
      }

      const descent = probe.y - probe.bbox.minY;
      const tb = makeTextBox(
        label,
        headCenterX,
        baseMinY + descent,
        PEDAGOGY_CONSTANTS.aboveFontSizeSp,
        'center',
        'analysisAbove',
        { color, highlightTag: evHl }
      );
      aboveItems.push(tb);
      placedAboveBoxes.push(tb.bbox);
    }
  }

  return { fingerings, belowItems, aboveItems };
}
