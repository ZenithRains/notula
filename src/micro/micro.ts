import { clamp } from '../core/number.js';
import { hasOwn, parseLeadSheetChordText, type BaseDurationDen, type ClefName, type ParsedLeadSheetChord } from '../dsl/ast.js';
import { isSafeCssColor } from '../core/color.js';
import type { ScaleDegreeIR } from '../ir/types.js';
import {
  ACC_GLYPH_MAP,
  buildFiguredBassStack,
  buildLeadSheetChordLocalItems,
  buildRomanNumeralItems,
  buildScaleDegreeLocalItems,
  getItemBBox,
  makeTextBox,
  tempoNoteGlyphForUnit,
} from '../layout/annotations.js';
import { buildSffffGlyph, DYNAMIC_GLYPH_MAP, ORNAMENT_GLYPH_MAP } from '../layout/articulations.js';
import { CLEF_SPECS } from '../layout/staff.js';
import { restGlyphForBaseDen } from '../layout/stems-chords.js';
import {
  shiftItem,
  makeGlyphBox,
  makeLeftAlignedGlyphBox,
  makeLine,
  type GlyphBox,
  type LayoutItem,
  type LayoutTree,
} from '../layout/types.js';
import {
  BRAVURA_GLYPH_PATHS,
  type GlyphPathMap,
} from '../metrics/bravura-glyph-paths.js';
import { BRAVURA_METRICS, type SmuflGlyphName, type SmuflMetrics } from '../metrics/bravura-metrics.js';
import {
  buildSvgGlyphNode,
  buildSvgPolygonNode,
  buildSvgRectLineNode,
  buildSvgTextNode,
  fmtSvgNumber,
  getTextFontFamily,
  serializeSvgNode,
  svgNodeToHast,
  type HastElementNode,
  type SvgElementNode,
} from '../svg/emitter.js';

export interface MicroRenderOptions {
  readonly heightEm?: number; // default 1.45 (range 1.2 .. 1.6)
  readonly color?: string;
  /** Emit music glyphs as font-independent SVG paths. Defaults to true. */
  readonly standalone?: boolean;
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

export const MAX_MICRO_LENGTH = 4096;
export const MAX_MICRO_TOKENS = 64;
const MAX_MICRO_FIG_ROWS = 8;
const MAX_MICRO_FIG_CHARS = 16;

type MicroToken =
  | { readonly kind: 'command'; readonly name: string; readonly arg: string }
  | { readonly kind: 'word'; readonly text: string };

const ARG_COMMANDS = new Set(['note', 'rest', 'rn', 'fig', 'clef', 'time', 'deg', 'pitch']);
const PITCH_ACCIDENTALS = { is: '#', es: 'b', isis: '##', eses: 'bb' } as const;

const BREATH_GLYPH_MAP: Readonly<Record<string, { readonly glyph: SmuflGlyphName; readonly scale: number; readonly y: number }>> = {
  breathe: { glyph: 'breathMarkComma', scale: 1.35, y: 0.55 },
  caesura: { glyph: 'caesura', scale: 0.92, y: 0.15 },
};

function tokenizeMicro(expr: string): MicroToken[] {
  if (expr.length > MAX_MICRO_LENGTH) return [];
  const tokens: MicroToken[] = [];
  let i = 0;

  const skipWs = (): void => {
    while (i < expr.length && /\s/.test(expr[i]!)) i += 1;
  };

  while (i < expr.length) {
    skipWs();
    if (i >= expr.length) break;
    if (tokens.length >= MAX_MICRO_TOKENS) return [];

    if (expr[i] === '\\') {
      i += 1;
      const cmdStart = i;
      while (i < expr.length && /[a-zA-Z]/.test(expr[i]!)) i += 1;
      const name = expr.slice(cmdStart, i);
      let arg = '';
      if (ARG_COMMANDS.has(name)) {
        skipWs();
        const ch = expr[i];
        if (ch === '"' || ch === '{') {
          const close = ch === '"' ? '"' : '}';
          i += 1;
          const sStart = i;
          while (i < expr.length && expr[i] !== close) i += 1;
          if (i === expr.length) return [];
          arg = expr.slice(sStart, i).trim();
          i += 1;
        } else {
          const aStart = i;
          while (i < expr.length && !/[\s\\]/.test(expr[i]!)) i += 1;
          arg = expr.slice(aStart, i);
        }
        if (!arg) return [];
      }
      if (i < expr.length && !/[\s\\]/.test(expr[i]!)) return [];
      tokens.push({ kind: 'command', name, arg });
      continue;
    }

    const wStart = i;
    while (i < expr.length && !/[\s\\]/.test(expr[i]!)) i += 1;
    tokens.push({ kind: 'word', text: expr.slice(wStart, i) });
  }

  return tokens;
}

const mapLookup = <T extends string>(map: Readonly<Record<string, T>>, k: string): T | null =>
  hasOwn(map, k) ? map[k]! : null;

export function compileMicroCore(
  expr: string,
  options: MicroRenderOptions = {}
): {
  tree: LayoutTree;
  widthEm: number;
  heightEm: number;
  verticalAlignEm: number;
  svgNode: SvgElementNode;
} {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const rawHeightEm = options.heightEm;
  const targetBudgetH =
    rawHeightEm !== undefined && Number.isFinite(rawHeightEm) && rawHeightEm > 0
      ? clamp(rawHeightEm, 1.2, 1.6)
      : 1.45;
  const color = isSafeCssColor(options.color) ? options.color : '#18181b';

  const tokens = tokenizeMicro(expr);
  const items: LayoutItem[] = [];
  let cursorX = 0;
  let hasFig = false;
  const itemGap = 0.75;

  const pushItem = (it: LayoutItem): void => {
    items.push(it);
  };
  const pushText = (text: string, fontSize: number, gapX = 0): void => {
    const tb = makeTextBox(text, cursorX + gapX, 0, fontSize, 'start', 'microText');
    pushItem(tb);
    cursorX = tb.bbox.maxX;
  };
  const pushScaledGlyph = (
    glyphName: SmuflGlyphName,
    gapX: number,
    y: number,
    scale: number,
    role: GlyphBox['role']
  ): void => {
    const g = makeLeftAlignedGlyphBox(glyphName, cursorX + gapX, y, role, metrics, scale);
    pushItem(g);
    cursorX = g.bbox.maxX;
  };
  const pushDots = (dots: number, y: number): void => {
    const dotW = metrics.glyphs.metAugmentationDot.width;
    let dx = cursorX + 0.3;
    for (let d = 0; d < dots; d++) {
      const dg = makeGlyphBox('metAugmentationDot', dx, y, 'dot', metrics);
      pushItem(dg);
      dx += dotW + 0.22;
      cursorX = dg.bbox.maxX;
    }
  };

  const pushShiftedBuilt = (
    built: { readonly items: readonly LayoutItem[]; readonly width: number },
    dy = 0
  ): void => {
    for (const it of built.items) {
      const shifted = shiftItem(it, 'x', cursorX);
      pushItem(dy ? shiftItem(shifted, 'y', dy) : shifted);
    }
    cursorX += built.width;
  };
  const pushChord = (chord: ParsedLeadSheetChord): void => {
    pushShiftedBuilt(buildLeadSheetChordLocalItems(chord, metrics, { textRole: 'microText' }));
  };

  let tIdx = 0;
  for (; tIdx < tokens.length; tIdx++) {
    const tok = tokens[tIdx]!;
    if (tIdx > 0) cursorX += itemGap;

    if (tok.kind === 'command') {
      if (tok.name === 'note' || tok.name === 'rest') {
        const m = /^(1|2|4|8|16|32)(\.{0,2})$/.exec(tok.arg);
        if (!m) break;
        const den = m[1]!;
        const dots = m[2]!.length;
        if (tok.name === 'note') {
          const ng = makeGlyphBox(
            tempoNoteGlyphForUnit(Number(den) as BaseDurationDen),
            cursorX,
            0,
            'microNote',
            metrics
          );
          pushItem(ng);
          cursorX = ng.bbox.maxX;
          pushDots(dots, 0.25);
        } else {
          const gName = restGlyphForBaseDen(Number(den) as BaseDurationDen);
          const scale = 0.78;
          const originY = den === '1' ? 1.55 : den === '2' ? 0.95 : 1.25;
          const rg = makeLeftAlignedGlyphBox(gName, cursorX, originY, 'microRest', metrics, scale);
          pushItem(rg);
          let rightEdge = rg.bbox.maxX;
          if (den === '1' || den === '2') {
            const lineX0 = (rg.bbox.minX + rg.bbox.maxX) / 2 - 0.9;
            const lineX1 = lineX0 + 1.8;
            pushItem(makeLine(lineX0, originY, lineX1, originY, metrics.engravingDefaults.staffLineThickness, 'microLine'));
            rightEdge = Math.max(rightEdge, lineX1);
          }
          cursorX = rightEdge;
          pushDots(dots, 1.25);
        }
        continue;
      }

      if (tok.name === 'rn') {
        pushShiftedBuilt(buildRomanNumeralItems(tok.arg, 2.75, metrics, undefined, undefined, 'microText'));
        continue;
      }

      if (tok.name === 'fig') {
        const rows = tok.arg.split('/');
        if (rows.length > MAX_MICRO_FIG_ROWS ||
            rows.some(row => row.length > MAX_MICRO_FIG_CHARS || !/^[0-9#bn+\-]+$/.test(row))) break;
        const stack = buildFiguredBassStack(rows, 2.25, metrics, 1.55, undefined, undefined, 'microText');
        const bottom = rows.length === 1 ? stack.minY : -0.2 * (stack.maxY - stack.minY);
        pushShiftedBuilt(stack, bottom - stack.minY);
        hasFig = true;
        continue;
      }

      if (tok.name === 'pitch') {
        const name = tok.arg.replace(/^([ae])s(es)?$/, '$1es$2');
        const pitch = /^([a-g])(isis|eses|is|es)?$/.exec(name);
        if (!pitch) break;
        const suffix = pitch[2] as keyof typeof PITCH_ACCIDENTALS | undefined;
        pushChord({
          root: pitch[1]!.toUpperCase(),
          rootAccidental: suffix && PITCH_ACCIDENTALS[suffix],
          quality: '',
        });
        continue;
      }

      if (tok.name === 'deg') {
        const dm = /^([#bn])?([1-7])$/.exec(tok.arg.trim());
        if (!dm) break;
        const degIR: ScaleDegreeIR = {
          degree: Number(dm[2]) as 1 | 2 | 3 | 4 | 5 | 6 | 7,
          accidental: dm[1] as ScaleDegreeIR['accidental'],
          placement: 'above',
        };
        pushShiftedBuilt(buildScaleDegreeLocalItems(degIR, 1.05, metrics, undefined, undefined, 0.23));
        continue;
      }

      if (tok.name === 'clef') {
        const gName = hasOwn(CLEF_SPECS, tok.arg)
          ? CLEF_SPECS[tok.arg as ClefName].glyphName
          : null;
        if (!gName) break;
        const gm = metrics.glyphs[gName];
        const isTreble = gName.startsWith('gClef');
        const sc = (isTreble ? 2.85 : 2.35) / Math.max(0.1, gm.height);
        pushScaledGlyph(gName, 0, (isTreble ? -0.35 : -0.20) - gm.bBoxSW[1] * sc, sc, 'clef');
        continue;
      }

      if (tok.name === 'time') {
        if (tok.arg === 'C' || tok.arg === 'C|') {
          const gName: SmuflGlyphName = tok.arg === 'C' ? 'timeSigCommon' : 'timeSigCutCommon';
          const sc = tok.arg === 'C' ? 0.85 : 0.72;
          const gm = metrics.glyphs[gName];
          const originY = 0.95 - ((gm.bBoxSW[1] + gm.bBoxNE[1]) / 2) * sc;
          pushScaledGlyph(gName, 0, originY, sc, 'timeSig');
        } else {
          const tm = /^(\d{1,2})\/(\d{1,2})$/.exec(tok.arg);
          if (!tm || Number(tm[1]) === 0 || Number(tm[2]) === 0) break;
          const sc = 0.55;
          const digitGap = 0.08 * sc;
          const rowWidth = (digits: string): number => {
            let w = 0;
            for (let d = 0; d < digits.length; d++) {
              w += metrics.glyphs[`timeSig${digits[d]!}` as SmuflGlyphName].width * sc + (d > 0 ? digitGap : 0);
            }
            return w;
          };
          const numW = rowWidth(tm[1]!);
          const denW = rowWidth(tm[2]!);
          const maxWidth = Math.max(numW, denW);
          const emitRow = (digits: string, w: number, y: number): void => {
            let rx = cursorX + (maxWidth - w) / 2;
            for (const ch of digits) {
              const gName = `timeSig${ch}` as SmuflGlyphName;
              const dg = makeLeftAlignedGlyphBox(gName, rx, y, 'timeSig', metrics, sc);
              pushItem(dg);
              rx = dg.bbox.maxX + digitGap;
            }
          };
          emitRow(tm[1]!, numW, 1.66);
          emitRow(tm[2]!, denW, 0.34);
          cursorX += maxWidth;
        }
        continue;
      }

      const dynG = mapLookup(DYNAMIC_GLYPH_MAP, tok.name);
      if (dynG) {
        const gm = metrics.glyphs[dynG];
        const scale = Math.min(0.85, 2.2 / Math.max(0.1, gm.height));
        if (tok.name === 'sffff') {
          const dynamic = buildSffffGlyph(cursorX, 0.45, scale, metrics);
          pushItem(dynamic);
          cursorX = dynamic.bbox.maxX;
        } else {
          pushScaledGlyph(dynG, 0, 0.45, scale, 'dynamic');
        }
        continue;
      }

      if (tok.name === 'fermata') {
        pushScaledGlyph('fermataAbove', 0, 0.35, 1.1, 'articulation');
        continue;
      }

      const ornG = mapLookup(ORNAMENT_GLYPH_MAP, tok.name);
      if (ornG) {
        pushScaledGlyph(ornG, 0, 0.45, 1.0, 'ornament');
        continue;
      }

      if (hasOwn(BREATH_GLYPH_MAP, tok.name)) {
        const spec = BREATH_GLYPH_MAP[tok.name]!;
        pushScaledGlyph(spec.glyph, 0, spec.y, spec.scale, 'breathMark');
        continue;
      }

      break;
    }

    // Word token: standalone accidental (#, ##, x, b, bb, n), Pitch+Accidental, or Lead-Sheet/Slash Chord
    const standaloneAcc = mapLookup(ACC_GLYPH_MAP, tok.text);
    if (standaloneAcc) {
      pushScaledGlyph(standaloneAcc, 0, 1.05, 0.75, 'accidental');
      continue;
    }

    const parsedChord = parseLeadSheetChordText(tok.text);
    if (parsedChord) {
      pushChord(parsedChord);
      continue;
    }

    pushText(tok.text, 2.75);
  }

  if (tIdx < tokens.length) {
    items.length = 0;
    cursorX = 0;
  }
  let minX = 0;
  let maxX = Math.max(1.0, cursorX);
  let minY = -0.35;
  let maxY = 2.2;

  for (const it of items) {
    const b = getItemBBox(it);
    minX = Math.min(minX, b.minX);
    maxX = Math.max(maxX, b.maxX);
    minY = Math.min(minY, b.minY);
    maxY = Math.max(maxY, b.maxY);
  }

  const padX = 0.25;
  const padY = 0.15;
  const viewMinX = minX - padX;
  const viewWidth = maxX - minX + padX * 2;
  const effMinY = minY - padY;
  const effMaxY = maxY + padY;

  const scaleFactor = targetBudgetH / 1.45;
  let emPerSp: number;
  if (items.some(item => item.kind === 'text' && item.y === 0)) {
    // Keep the text size fixed as ink above the baseline grows.
    emPerSp = 0.39 * scaleFactor;
  } else if (hasFig && items.length) {
    emPerSp = targetBudgetH / (effMaxY - effMinY);
  } else {
    emPerSp = scaleFactor * Math.min(1.15 / Math.max(2.6, effMaxY), 0.3 / Math.max(0.65, -effMinY));
  }

  const heightEm = (effMaxY - effMinY) * emPerSp;
  const widthEm = viewWidth * emPerSp;
  const verticalAlignEm = effMinY * emPerSp;

  const pxPerSp = 10;
  const svgW = viewWidth * pxPerSp;
  const svgH = (effMaxY - effMinY) * pxPerSp;
  const toSvgX = (xSp: number): number => (xSp - viewMinX) * pxPerSp;
  const toSvgY = (ySp: number): number => (effMaxY - ySp) * pxPerSp;

  const standalone = options.standalone ?? true;
  const pathMap = options.glyphPaths ?? BRAVURA_GLYPH_PATHS;
  const textFontFamily = getTextFontFamily(standalone);

  const itemNodes: SvgElementNode[] = [];
  for (const it of items) {
    if (it.kind === 'line') {
      const tPx = it.thickness * pxPerSp;
      itemNodes.push(
        buildSvgRectLineNode(
          it,
          Math.min(toSvgX(it.x1), toSvgX(it.x2)),
          toSvgY(it.y1) - tPx / 2,
          Math.abs(toSvgX(it.x2) - toSvgX(it.x1)),
          tPx
        )
      );
    } else if (it.kind === 'glyph') {
      itemNodes.push(
        buildSvgGlyphNode(it, toSvgX(it.x), toSvgY(it.y), pxPerSp, standalone, metrics, pathMap)
      );
    } else if (it.kind === 'polygon') {
      itemNodes.push(buildSvgPolygonNode(it, toSvgX, toSvgY));
    } else if (it.kind === 'text') {
      itemNodes.push(
        buildSvgTextNode(it, toSvgX(it.x), toSvgY(it.y), pxPerSp, textFontFamily, false)
      );
    }
  }

  const svgNode: SvgElementNode = {
    tagName: 'svg',
    attrs: {
      xmlns: 'http://www.w3.org/2000/svg',
      class: 'notula-micro',
      width: fmtSvgNumber(svgW),
      height: fmtSvgNumber(svgH),
      viewBox: `0 0 ${fmtSvgNumber(svgW)} ${fmtSvgNumber(svgH)}`,
      style: `display:inline-block;width:${fmtSvgNumber(widthEm)}em;height:${fmtSvgNumber(heightEm)}em;vertical-align:${fmtSvgNumber(verticalAlignEm)}em;`,
    },
    children: [
      {
        tagName: 'g',
        attrs: { class: 'notula-micro-items', fill: color },
        children: itemNodes,
      },
    ],
  };

  const tree: LayoutTree = {
    width: viewWidth,
    minY: effMinY,
    maxY: effMaxY,
    overflowed: false,
    mode: 'micro',
    items,
    debug: { anchors: [], columns: [] },
  };

  return { tree, widthEm, heightEm, verticalAlignEm, svgNode };
}

export function compileMicro(expr: string, options: MicroRenderOptions = {}): MicroLayoutResult {
  const { tree, widthEm, heightEm, verticalAlignEm, svgNode } = compileMicroCore(expr, options);
  return {
    tree,
    widthEm,
    heightEm,
    verticalAlignEm,
    svg: serializeSvgNode(svgNode),
  };
}

export function compileMicroHast(expr: string, options: MicroRenderOptions = {}): HastElementNode {
  return svgNodeToHast(compileMicroSvgTree(expr, options));
}

export function compileMicroSvgTree(expr: string, options: MicroRenderOptions = {}): SvgElementNode {
  return compileMicroCore(expr, options).svgNode;
}

export function renderMicroToString(expr: string, options: MicroRenderOptions = {}): string {
  return serializeSvgNode(compileMicroSvgTree(expr, options));
}
