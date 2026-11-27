import type { BaseDurationDen } from '../dsl/ast.js';
import type { ScaleDegreeIR } from '../ir/types.js';
import {
  buildFiguredBassStack,
  buildRomanNumeralItems,
  buildScaleDegreeLocalItems,
  getItemBBox,
  makeTextBox,
  tempoNoteGlyphForUnit,
} from '../layout/annotations.js';
import { DYNAMIC_GLYPH_MAP, ORNAMENT_GLYPH_MAP } from '../layout/articulations.js';
import {
  makeGlyphBox,
  shiftItemX,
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

export const MAX_MICRO_LENGTH = 4096;
export const MAX_MICRO_TOKENS = 64;
const MAX_MICRO_FIG_ROWS = 8;
const MAX_MICRO_FIG_CHARS = 16;

type MicroToken =
  | { readonly kind: 'command'; readonly name: string; readonly arg: string }
  | { readonly kind: 'word'; readonly text: string };

const ARG_COMMANDS = new Set(['note', 'rest', 'rn', 'fig', 'clef', 'time', 'deg']);

const CLEF_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  treble: 'gClef',
  bass: 'fClef',
  alto: 'cClef',
  tenor: 'cClef',
};

const BREATH_GLYPH_MAP: Readonly<Record<string, { readonly glyph: SmuflGlyphName; readonly scale: number; readonly y: number }>> = {
  breathe: { glyph: 'breathMarkComma', scale: 1.35, y: 0.55 },
  caesura: { glyph: 'caesura', scale: 0.92, y: 0.15 },
};

const CHORD_ROOT_RE = /^([A-G])(##|x|#|bb|b|n)?((?:maj|min|dim|aug|sus|add|m|M|°|ø|\+|-)?(?:\d+(?:(?:##|x|#|bb|b)\d+)*)?(?:(?:sus[24]?|add\d+|(?:##|x|#|bb|b)(?:5|9|11|13)))*)?$/;
const SLASH_BASS_RE = /^([A-G])(##|x|#|bb|b|n)?$/;

function tokenizeMicro(expr: string): MicroToken[] {
  const bounded = expr.length > MAX_MICRO_LENGTH ? expr.slice(0, MAX_MICRO_LENGTH) : expr;
  const tokens: MicroToken[] = [];
  let i = 0;

  const skipWs = (): void => {
    while (i < bounded.length && /\s/.test(bounded[i]!)) i += 1;
  };

  while (i < bounded.length && tokens.length < MAX_MICRO_TOKENS) {
    skipWs();
    if (i >= bounded.length) break;

    if (bounded[i] === '\\') {
      i += 1;
      const cmdStart = i;
      while (i < bounded.length && /[a-zA-Z]/.test(bounded[i]!)) i += 1;
      const name = bounded.slice(cmdStart, i);
      let arg = '';
      if (ARG_COMMANDS.has(name)) {
        skipWs();
        const ch = bounded[i];
        if (ch === '"' || ch === '{') {
          const close = ch === '"' ? '"' : '}';
          i += 1;
          const sStart = i;
          while (i < bounded.length && bounded[i] !== close) i += 1;
          if (bounded[i] === close) {
            arg = bounded.slice(sStart, i);
            i += 1;
          } else {
            tokens.push({ kind: 'word', text: `\\${name}${ch}${bounded.slice(sStart)}` });
            continue;
          }
        } else {
          const aStart = i;
          while (i < bounded.length && !/\s/.test(bounded[i]!)) i += 1;
          arg = bounded.slice(aStart, i);
        }
      }
      tokens.push({ kind: 'command', name, arg });
      continue;
    }

    const wStart = i;
    while (i < bounded.length && !/\s/.test(bounded[i]!)) i += 1;
    tokens.push({ kind: 'word', text: bounded.slice(wStart, i) });
  }

  return tokens;
}

const ACC_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  '#': 'accidentalSharp',
  '##': 'accidentalDoubleSharp',
  x: 'accidentalDoubleSharp',
  b: 'accidentalFlat',
  bb: 'accidentalDoubleFlat',
  n: 'accidentalNatural',
};
const REST_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  '1': 'restWhole',
  '2': 'restHalf',
  '4': 'restQuarter',
  '8': 'rest8th',
  '16': 'rest16th',
  '32': 'rest32nd',
};
const mapLookup = <T extends string>(map: Readonly<Record<string, T>>, k: string): T | null =>
  Object.hasOwn(map, k) ? map[k]! : null;

function compileMicroCore(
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
    rawHeightEm !== undefined && Number.isFinite(rawHeightEm)
      ? Math.max(1.2, Math.min(1.6, rawHeightEm))
      : 1.45;
  const color = options.color ?? '#18181b';

  const tokens = tokenizeMicro(expr);
  const items: LayoutItem[] = [];
  let cursorX = 0;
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
    const gm = metrics.glyphs[glyphName];
    const g = makeGlyphBox(glyphName, cursorX + gapX - gm.bBoxSW[0] * scale, y, role, metrics, scale);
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

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const tok = tokens[tIdx]!;
    if (tIdx > 0) cursorX += itemGap;

    if (tok.kind === 'command') {
      const pushCmdFallback = (): void =>
        pushText(tok.arg ? `\\${tok.name} ${tok.arg}` : `\\${tok.name}`, 2.6);

      if (tok.name === 'note' || tok.name === 'rest') {
        const m = /^(1|2|4|8|16|32)(\.{0,2})$/.exec(tok.arg);
        const den = m?.[1] ?? '4';
        const dots = m?.[2]?.length ?? 0;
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
          const gName = mapLookup(REST_GLYPH_MAP, den) ?? 'restQuarter';
          const scale = 0.78;
          const gm = metrics.glyphs[gName];
          const originY = den === '1' ? 1.55 : den === '2' ? 0.95 : 1.25;
          const rg = makeGlyphBox(gName, cursorX - gm.bBoxSW[0] * scale, originY, 'microRest', metrics, scale);
          pushItem(rg);
          let rightEdge = rg.bbox.maxX;
          if (den === '1' || den === '2') {
            const lineX0 = (rg.bbox.minX + rg.bbox.maxX) / 2 - 0.9;
            const lineX1 = lineX0 + 1.8;
            pushItem({
              kind: 'line',
              x1: lineX0,
              y1: originY,
              x2: lineX1,
              y2: originY,
              thickness: metrics.engravingDefaults.staffLineThickness,
              role: 'microLine',
            });
            rightEdge = Math.max(rightEdge, lineX1);
          }
          cursorX = rightEdge;
          pushDots(dots, 1.25);
        }
        continue;
      }

      const pushShiftedBuilt = (built: { readonly items: readonly LayoutItem[]; readonly width: number }): void => {
        for (const it of built.items) pushItem(shiftItemX(it, cursorX));
        cursorX += built.width;
      };

      if (tok.name === 'rn') {
        pushShiftedBuilt(buildRomanNumeralItems(tok.arg, 2.75, metrics, undefined, undefined, 'microText'));
        continue;
      }

      if (tok.name === 'fig') {
        const rows = tok.arg
          .split('/')
          .filter((r) => r.length > 0)
          .slice(0, MAX_MICRO_FIG_ROWS)
          .map((r) => r.slice(0, MAX_MICRO_FIG_CHARS));
        const scale = rows.length <= 2 ? 1.45 : 1.1;
        pushShiftedBuilt(buildFiguredBassStack(rows, 1.5 * scale, metrics, scale, undefined, undefined, 'microText'));
        continue;
      }

      if (tok.name === 'deg') {
        const dm = /^([#bn])?([1-7])$/.exec(tok.arg.trim());
        if (dm) {
          const degIR: ScaleDegreeIR = {
            degree: Number(dm[2]) as 1 | 2 | 3 | 4 | 5 | 6 | 7,
            ...(dm[1] ? { accidental: dm[1] as '#' | 'b' | 'n' } : {}),
            placement: 'above',
          };
          pushShiftedBuilt(buildScaleDegreeLocalItems(degIR, 1.05, metrics));
        } else {
          pushCmdFallback();
        }
        continue;
      }

      if (tok.name === 'clef') {
        const gName = mapLookup(CLEF_GLYPH_MAP, tok.arg);
        if (gName) {
          const gm = metrics.glyphs[gName];
          const sc = 2.35 / Math.max(0.1, gm.height);
          pushScaledGlyph(gName, 0, -0.20 - gm.bBoxSW[1] * sc, sc, 'clef');
        } else {
          pushCmdFallback();
        }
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
          if (tm) {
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
                const dg = makeGlyphBox(gName, rx - metrics.glyphs[gName].bBoxSW[0] * sc, y, 'timeSig', metrics, sc);
                pushItem(dg);
                rx = dg.bbox.maxX + digitGap;
              }
            };
            emitRow(tm[1]!, numW, 1.66);
            emitRow(tm[2]!, denW, 0.34);
            cursorX += maxWidth;
          } else {
            pushCmdFallback();
          }
        }
        continue;
      }

      const dynG = mapLookup(DYNAMIC_GLYPH_MAP, tok.name);
      if (dynG) {
        const gm = metrics.glyphs[dynG];
        pushScaledGlyph(dynG, 0, 0.45, Math.min(0.85, 2.2 / Math.max(0.1, gm.height)), 'dynamic');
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

      if (Object.hasOwn(BREATH_GLYPH_MAP, tok.name)) {
        const spec = BREATH_GLYPH_MAP[tok.name]!;
        pushScaledGlyph(spec.glyph, 0, spec.y, spec.scale, 'breathMark');
        continue;
      }

      pushText(`\\${tok.name}`, 2.6);
      continue;
    }

    // Word token: standalone accidental (#, ##, x, b, bb, n), Pitch+Accidental, or Lead-Sheet/Slash Chord
    const standaloneAcc = mapLookup(ACC_GLYPH_MAP, tok.text);
    if (standaloneAcc) {
      pushScaledGlyph(standaloneAcc, 0, 1.05, 0.75, 'accidental');
      continue;
    }

    const slashParts = tok.text.split('/');
    const rootMatch = slashParts.length <= 2 ? CHORD_ROOT_RE.exec(slashParts[0]!) : null;
    const bassMatch = slashParts.length === 2 ? SLASH_BASS_RE.exec(slashParts[1]!) : null;
    const validChord = rootMatch !== null && (slashParts.length === 1 || bassMatch !== null);
    if (validChord) {
      const rootLetter = rootMatch[1]!;
      const rootAcc = rootMatch[2];
      const qual = rootMatch[3] ?? '';
      pushText(rootLetter, 2.8);
      const rootGName = rootAcc ? mapLookup(ACC_GLYPH_MAP, rootAcc) : null;
      if (rootGName) {
        pushScaledGlyph(rootGName, 0.08, 1.45, 0.65, 'accidental');
      }
      if (qual.length > 0) {
        const altRe = /(##|x|#|bb|b)(?=\d)/g;
        let lastIdx = 0;
        let am: RegExpExecArray | null;
        while ((am = altRe.exec(qual)) !== null) {
          if (am.index > lastIdx) {
            pushText(qual.slice(lastIdx, am.index), 2.25, 0.04);
          }
          const qGName = mapLookup(ACC_GLYPH_MAP, am[1]!);
          if (qGName) {
            pushScaledGlyph(qGName, 0.05, 1.25, 0.52, 'accidental');
          }
          lastIdx = am.index + am[0].length;
        }
        if (lastIdx < qual.length) {
          pushText(qual.slice(lastIdx), 2.25, 0.04);
        }
      }
      if (bassMatch) {
        pushText('/', 2.4, 0.04);
        pushText(bassMatch[1]!, 2.65, 0.04);
        const bassGName = bassMatch[2] ? mapLookup(ACC_GLYPH_MAP, bassMatch[2]) : null;
        if (bassGName) {
          pushScaledGlyph(bassGName, 0.06, 1.35, 0.62, 'accidental');
        }
      }
      continue;
    }

    pushText(tok.text, 2.75);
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

  const standalone = options.standalone ?? false;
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
  return svgNodeToHast(compileMicroCore(expr, options).svgNode);
}

export function renderMicroToString(expr: string, options: MicroRenderOptions = {}): string {
  return compileMicro(expr, options).svg;
}
