import { buildRomanNumeralItems, makeTextBox, resolveHighlightColor } from '../layout/annotations.js';
import {
  makeGlyphBox,
  shiftItemX,
  type LayoutItem,
  type LayoutTree,
  type LineShape,
} from '../layout/types.js';
import {
  BRAVURA_GLYPH_PATHS,
  type GlyphPathMap,
} from '../metrics/bravura-glyph-paths.js';
import { BRAVURA_METRICS, type SmuflGlyphName, type SmuflMetrics } from '../metrics/bravura-metrics.js';

export interface MicroRenderOptions {
  readonly heightEm?: number; // default 1.45 (range 1.2 .. 1.6)
  readonly color?: string;
  readonly standalone?: boolean; // zero-font vector <path> output
  readonly glyphPaths?: GlyphPathMap;
  readonly palette?: Readonly<Record<string, string>>;
  readonly metrics?: SmuflMetrics;
}

export interface MicroLayoutResult {
  readonly tree: LayoutTree;
  readonly widthEm: number;
  readonly heightEm: number;
  readonly verticalAlignEm: number;
  readonly svg: string;
}

type MicroToken =
  | { readonly kind: 'command'; readonly name: string; readonly arg: string }
  | { readonly kind: 'word'; readonly text: string };

function tokenizeMicro(expr: string): MicroToken[] {
  const tokens: MicroToken[] = [];
  let i = 0;

  const skipWs = (): void => {
    while (i < expr.length && /\s/.test(expr[i]!)) i += 1;
  };

  while (i < expr.length) {
    skipWs();
    if (i >= expr.length) break;

    if (expr[i] === '\\') {
      i += 1;
      const cmdStart = i;
      while (i < expr.length && /[a-zA-Z]/.test(expr[i]!)) i += 1;
      const name = expr.slice(cmdStart, i);
      skipWs();
      let arg = '';
      if (i < expr.length && expr[i] === '"') {
        i += 1;
        const sStart = i;
        while (i < expr.length && expr[i] !== '"') i += 1;
        arg = expr.slice(sStart, i);
        if (expr[i] === '"') i += 1;
      } else {
        const aStart = i;
        while (i < expr.length && !/\s/.test(expr[i]!)) i += 1;
        arg = expr.slice(aStart, i);
      }
      tokens.push({ kind: 'command', name, arg });
      continue;
    }

    const wStart = i;
    while (i < expr.length && !/\s/.test(expr[i]!)) i += 1;
    tokens.push({ kind: 'word', text: expr.slice(wStart, i) });
  }

  return tokens;
}

function accGlyphForCode(code: string): SmuflGlyphName | null {
  switch (code) {
    case '#':
      return 'accidentalSharp';
    case '##':
    case 'x':
      return 'accidentalDoubleSharp';
    case 'b':
      return 'accidentalFlat';
    case 'bb':
      return 'accidentalDoubleFlat';
    case 'n':
      return 'accidentalNatural';
    default:
      return null;
  }
}

function metNoteGlyphForDen(den: string): SmuflGlyphName {
  switch (den) {
    case '1':
      return 'metNoteWhole';
    case '2':
      return 'metNoteHalfUp';
    case '4':
      return 'metNoteQuarterUp';
    case '8':
      return 'metNote8thUp';
    case '16':
      return 'metNote16thUp';
    case '32':
      return 'metNote32ndUp';
    default:
      return 'metNoteQuarterUp';
  }
}

function restGlyphForDen(den: string): SmuflGlyphName {
  switch (den) {
    case '1':
      return 'restWhole';
    case '2':
      return 'restHalf';
    case '4':
      return 'restQuarter';
    case '8':
      return 'rest8th';
    case '16':
      return 'rest16th';
    case '32':
      return 'rest32nd';
    default:
      return 'restQuarter';
  }
}

function figbassGlyph(ch: string): SmuflGlyphName | null {
  if (ch >= '0' && ch <= '9') return `figbass${ch}` as SmuflGlyphName;
  if (ch === '#') return 'figbassSharp';
  if (ch === 'b') return 'figbassFlat';
  if (ch === 'n') return 'figbassNatural';
  return null;
}

function fmt(n: number): string {
  return Number(n.toFixed(3)).toString();
}

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function compileMicro(expr: string, options: MicroRenderOptions = {}): MicroLayoutResult {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const targetBudgetH = Math.max(1.2, Math.min(1.6, options.heightEm ?? 1.45));
  const color = options.color ?? '#18181b';

  const tokens = tokenizeMicro(expr);
  const items: LayoutItem[] = [];
  let cursorX = 0;
  const itemGap = 0.75;

  const pushItem = (it: LayoutItem): void => {
    items.push(it);
  };

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const tok = tokens[tIdx]!;
    if (tIdx > 0) cursorX += itemGap;

    if (tok.kind === 'command') {
      if (tok.name === 'note') {
        const m = /^(1|2|4|8|16|32)(\.{0,2})$/.exec(tok.arg);
        const den = m?.[1] ?? '4';
        const dots = m?.[2]?.length ?? 0;
        const gName = metNoteGlyphForDen(den);
        const ng = makeGlyphBox(gName, cursorX, 0, 'microNote', metrics);
        pushItem(ng);
        cursorX = ng.bbox.maxX;

        if (dots > 0) {
          const dotW = metrics.glyphs.metAugmentationDot.width;
          let dx = cursorX + 0.3;
          for (let d = 0; d < dots; d++) {
            const dg = makeGlyphBox('metAugmentationDot', dx, 0.25, 'dot', metrics);
            pushItem(dg);
            dx += dotW + 0.22;
            cursorX = dg.bbox.maxX;
          }
        }
        continue;
      }

      if (tok.name === 'rest') {
        const m = /^(1|2|4|8|16|32)(\.{0,2})$/.exec(tok.arg);
        const den = m?.[1] ?? '4';
        const dots = m?.[2]?.length ?? 0;
        const gName = restGlyphForDen(den);
        const scale = 0.78;
        const gm = metrics.glyphs[gName];

        // Position rests cleanly relative to baseline y = 0
        let originY = 1.25;
        if (den === '1') originY = 1.55;
        else if (den === '2') originY = 0.95;

        const rg = makeGlyphBox(gName, cursorX - gm.bBoxSW[0] * scale, originY, 'microRest', metrics, scale);
        pushItem(rg);

        let rightEdge = rg.bbox.maxX;
        if (den === '1' || den === '2') {
          const lineW = 1.8;
          const lineX0 = (rg.bbox.minX + rg.bbox.maxX) / 2 - lineW / 2;
          const lineX1 = lineX0 + lineW;
          const refLine: LineShape = {
            kind: 'line',
            x1: lineX0,
            y1: originY,
            x2: lineX1,
            y2: originY,
            thickness: metrics.engravingDefaults.staffLineThickness,
            role: 'microLine',
          };
          pushItem(refLine);
          rightEdge = Math.max(rightEdge, lineX1);
        }

        cursorX = rightEdge;
        if (dots > 0) {
          const dotW = metrics.glyphs.metAugmentationDot.width;
          let dx = cursorX + 0.3;
          for (let d = 0; d < dots; d++) {
            const dg = makeGlyphBox('metAugmentationDot', dx, 1.25, 'dot', metrics);
            pushItem(dg);
            dx += dotW + 0.22;
            cursorX = dg.bbox.maxX;
          }
        }
        continue;
      }

      if (tok.name === 'rn') {
        const built = buildRomanNumeralItems(tok.arg, 2.75, metrics, undefined, undefined, 'microText');
        for (const it of built.items) {
          pushItem(shiftItemX(it, cursorX));
        }
        cursorX += built.width;
        continue;
      }

      if (tok.name === 'fig') {
        const rows = tok.arg.split('/').filter((r) => r.length > 0);
        const scale = rows.length <= 2 ? 1.45 : 1.1;
        const rowStep = 1.15 * scale;
        const topY = Math.max(0.95, (rows.length - 1) * rowStep * 0.72);
        let maxW = 0;

        for (let r = 0; r < rows.length; r++) {
          const row = rows[r]!;
          const rowY = topY - r * rowStep;
          let rx = cursorX;
          for (const ch of row) {
            const gName = figbassGlyph(ch);
            if (gName) {
              const gm = metrics.glyphs[gName];
              const gb = makeGlyphBox(gName, rx, rowY, 'figbass', metrics, scale);
              pushItem(gb);
              rx += gm.advanceWidth * scale;
            } else {
              const tb = makeTextBox(ch, rx, rowY, 1.5 * scale, 'start', 'microText');
              pushItem(tb);
              rx = tb.bbox.maxX;
            }
          }
          maxW = Math.max(maxW, rx - cursorX);
        }
        cursorX += maxW;
        continue;
      }

      // Unknown micro command fallback text
      const tb = makeTextBox(`\\${tok.name}`, cursorX, 0, 2.6, 'start', 'microText');
      pushItem(tb);
      cursorX = tb.bbox.maxX;
      continue;
    }

    // Word token: standalone accidental (#, ##, x, b, bb, n) or case-sensitive Pitch+Accidental (F#, Bb, Bn, C##)
    const standaloneAcc = accGlyphForCode(tok.text);
    if (standaloneAcc) {
      const gm = metrics.glyphs[standaloneAcc];
      const sc = 0.75;
      const g = makeGlyphBox(standaloneAcc, cursorX - gm.bBoxSW[0] * sc, 1.05, 'accidental', metrics, sc);
      pushItem(g);
      cursorX = g.bbox.maxX;
      continue;
    }

    const pitchMatch = /^([A-G])(##|x|#|bb|b|n)?$/.exec(tok.text);
    if (pitchMatch) {
      const letter = pitchMatch[1]!;
      const accCode = pitchMatch[2];
      const tb = makeTextBox(letter, cursorX, 0, 2.8, 'start', 'microText');
      pushItem(tb);
      cursorX = tb.bbox.maxX;
      if (accCode) {
        const gName = accGlyphForCode(accCode);
        if (gName) {
          const gm = metrics.glyphs[gName];
          const sc = 0.65;
          const ag = makeGlyphBox(
            gName,
            cursorX + 0.08 - gm.bBoxSW[0] * sc,
            1.45,
            'accidental',
            metrics,
            sc
          );
          pushItem(ag);
          cursorX = ag.bbox.maxX;
        }
      }
      continue;
    }

    // Arbitrary inline text / chord symbol
    const tb = makeTextBox(tok.text, cursorX, 0, 2.75, 'start', 'microText');
    pushItem(tb);
    cursorX = tb.bbox.maxX;
  }

  let minX = 0;
  let maxX = Math.max(1.0, cursorX);
  let minY = -0.35;
  let maxY = 2.2;

  for (const it of items) {
    if (it.kind === 'glyph' || it.kind === 'text') {
      minX = Math.min(minX, it.bbox.minX);
      maxX = Math.max(maxX, it.bbox.maxX);
      minY = Math.min(minY, it.bbox.minY);
      maxY = Math.max(maxY, it.bbox.maxY);
    } else if (it.kind === 'line') {
      const ht = it.thickness / 2;
      minX = Math.min(minX, it.x1, it.x2);
      maxX = Math.max(maxX, it.x1, it.x2);
      minY = Math.min(minY, it.y1 - ht, it.y2 - ht);
      maxY = Math.max(maxY, it.y1 + ht, it.y2 + ht);
    }
  }

  const padX = 0.25;
  const padY = 0.15;
  const viewMinX = minX - padX;
  const viewWidth = maxX - minX + padX * 2;
  const effMinY = minY - padY;
  const effMaxY = maxY + padY;

  // Baseline-anchored em budget (EMB-03) scaled cleanly within targetBudgetH (default 1.45em)
  const scaleFactor = targetBudgetH / 1.45;
  const ascentBudgetEm = 1.15 * scaleFactor;
  const descentBudgetEm = 0.3 * scaleFactor;
  const emPerSp = Math.min(
    ascentBudgetEm / Math.max(2.6, effMaxY),
    descentBudgetEm / Math.max(0.65, -effMinY)
  );

  const heightEm = (effMaxY - effMinY) * emPerSp;
  const widthEm = viewWidth * emPerSp;
  const verticalAlignEm = effMinY * emPerSp;

  const pxPerSp = 10;
  const svgW = viewWidth * pxPerSp;
  const svgH = (effMaxY - effMinY) * pxPerSp;
  const toSvgX = (xSp: number): number => (xSp - viewMinX) * pxPerSp;
  const toSvgY = (ySp: number): number => (effMaxY - ySp) * pxPerSp;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" class="notula-micro" width="${fmt(svgW)}" height="${fmt(svgH)}" viewBox="0 0 ${fmt(svgW)} ${fmt(svgH)}" style="display:inline-block;width:${fmt(widthEm)}em;height:${fmt(heightEm)}em;vertical-align:${fmt(verticalAlignEm)}em;">`
  );

  const standalone = options.standalone ?? false;
  const pathMap = options.glyphPaths ?? BRAVURA_GLYPH_PATHS;
  const textFontFamily = standalone
    ? "Georgia, 'Times New Roman', serif"
    : "Academico, 'Century Schoolbook', Georgia, serif";

  parts.push(`  <g class="notula-micro-items" fill="${escapeXml(color)}">`);
  for (const it of items) {
    if (it.kind === 'line') {
      const rx = Math.min(toSvgX(it.x1), toSvgX(it.x2));
      const rw = Math.abs(toSvgX(it.x2) - toSvgX(it.x1));
      const tPx = it.thickness * pxPerSp;
      const ry = toSvgY(it.y1) - tPx / 2;
      parts.push(
        `    <rect class="notula-${it.role}" x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(tPx)}" />`
      );
    } else if (it.kind === 'glyph') {
      const gx = toSvgX(it.x);
      const gy = toSvgY(it.y);
      if (standalone) {
        const d = pathMap.paths[it.glyphName];
        const s = (4 * it.scale * pxPerSp) / pathMap.unitsPerEm;
        parts.push(
          `    <path class="notula-glyph notula-${it.role}" data-glyph="${it.glyphName}" transform="translate(${fmt(gx)},${fmt(gy)}) scale(${fmt(s)})" d="${d}" />`
        );
      } else {
        const gm = metrics.glyphs[it.glyphName];
        const fs = 4 * it.scale * pxPerSp;
        parts.push(
          `    <text class="notula-glyph notula-${it.role}" data-glyph="${it.glyphName}" x="${fmt(gx)}" y="${fmt(gy)}" font-family="Bravura, serif" font-size="${fmt(fs)}">${gm.unicode}</text>`
        );
      }
    } else if (it.kind === 'text') {
      const fs = it.fontSizeSp * pxPerSp;
      parts.push(
        `    <text class="notula-text notula-${it.role}" x="${fmt(toSvgX(it.x))}" y="${fmt(toSvgY(it.y))}" font-family="${textFontFamily}" font-size="${fmt(fs)}">${escapeXml(it.text)}</text>`
      );
    }
  }
  parts.push('  </g>');
  parts.push('</svg>');

  const tree: LayoutTree = {
    width: viewWidth,
    minY: effMinY,
    maxY: effMaxY,
    overflowed: false,
    mode: 'micro',
    items,
    debug: { anchors: [], columns: [] },
  };

  return {
    tree,
    widthEm,
    heightEm,
    verticalAlignEm,
    svg: parts.join('\n'),
  };
}

export function renderMicroToString(expr: string, options: MicroRenderOptions = {}): string {
  return compileMicro(expr, options).svg;
}
