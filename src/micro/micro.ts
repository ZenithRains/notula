import {
  buildFiguredBassStack,
  buildRomanNumeralItems,
  makeTextBox,
} from '../layout/annotations.js';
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
  fmtSvgNumber,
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

const ARG_COMMANDS = new Set(['note', 'rest', 'rn', 'fig', 'clef', 'time']);

const CLEF_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  treble: 'gClef',
  bass: 'fClef',
  alto: 'cClef',
  tenor: 'cClef',
};

const DYNAMIC_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  ppp: 'dynamicPPP',
  pp: 'dynamicPP',
  p: 'dynamicPiano',
  mp: 'dynamicMP',
  mf: 'dynamicMF',
  f: 'dynamicForte',
  ff: 'dynamicFF',
  fff: 'dynamicFFF',
  sfz: 'dynamicSforzato',
  fp: 'dynamicFortePiano',
};

const ORNAMENT_GLYPH_MAP: Readonly<Record<string, SmuflGlyphName>> = {
  trill: 'ornamentTrill',
  prall: 'ornamentShortTrill',
  mordent: 'ornamentMordent',
  turn: 'ornamentTurn',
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
        if (i < bounded.length && bounded[i] === '"') {
          i += 1;
          const sStart = i;
          while (i < bounded.length && bounded[i] !== '"') i += 1;
          arg = bounded.slice(sStart, i);
          if (bounded[i] === '"') i += 1;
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
      if (tok.name === 'note' || tok.name === 'rest') {
        const m = /^(1|2|4|8|16|32)(\.{0,2})$/.exec(tok.arg);
        const den = m?.[1] ?? '4';
        const dots = m?.[2]?.length ?? 0;
        if (tok.name === 'note') {
          const ng = makeGlyphBox(metNoteGlyphForDen(den), cursorX, 0, 'microNote', metrics);
          pushItem(ng);
          cursorX = ng.bbox.maxX;
          pushDots(dots, 0.25);
        } else {
          const gName = restGlyphForDen(den);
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

      if (tok.name === 'rn') {
        const built = buildRomanNumeralItems(tok.arg, 2.75, metrics, undefined, undefined, 'microText');
        for (const it of built.items) pushItem(shiftItemX(it, cursorX));
        cursorX += built.width;
        continue;
      }

      if (tok.name === 'fig') {
        const rows = tok.arg
          .split('/')
          .filter((r) => r.length > 0)
          .slice(0, MAX_MICRO_FIG_ROWS)
          .map((r) => r.slice(0, MAX_MICRO_FIG_CHARS));
        const scale = rows.length <= 2 ? 1.45 : 1.1;
        const stack = buildFiguredBassStack(rows, 1.5 * scale, metrics, scale, undefined, undefined, 'microText');
        for (const it of stack.items) pushItem(shiftItemX(it, cursorX));
        cursorX += stack.width;
        continue;
      }

      if (tok.name === 'clef') {
        if (Object.hasOwn(CLEF_GLYPH_MAP, tok.arg)) {
          const gName = CLEF_GLYPH_MAP[tok.arg]!;
          const gm = metrics.glyphs[gName];
          const sc = 2.35 / Math.max(0.1, gm.height);
          pushScaledGlyph(gName, 0, -0.20 - gm.bBoxSW[1] * sc, sc, 'clef');
        } else {
          pushText(tok.arg ? `\\clef ${tok.arg}` : '\\clef', 2.6);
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
            const measureRow = (digits: string): { glyphs: SmuflGlyphName[]; width: number } => {
              const glyphs: SmuflGlyphName[] = [];
              let width = 0;
              for (let d = 0; d < digits.length; d++) {
                const gName = `timeSig${digits[d]!}` as SmuflGlyphName;
                glyphs.push(gName);
                width += metrics.glyphs[gName].width * sc + (d > 0 ? digitGap : 0);
              }
              return { glyphs, width };
            };
            const numRow = measureRow(tm[1]!);
            const denRow = measureRow(tm[2]!);
            const maxWidth = Math.max(numRow.width, denRow.width);
            const emitRow = (row: { glyphs: SmuflGlyphName[]; width: number }, y: number): void => {
              let rx = cursorX + (maxWidth - row.width) / 2;
              for (const gName of row.glyphs) {
                const gm = metrics.glyphs[gName];
                const dg = makeGlyphBox(gName, rx - gm.bBoxSW[0] * sc, y, 'timeSig', metrics, sc);
                pushItem(dg);
                rx = dg.bbox.maxX + digitGap;
              }
            };
            emitRow(numRow, 1.66);
            emitRow(denRow, 0.34);
            cursorX += maxWidth;
          } else {
            pushText(tok.arg ? `\\time ${tok.arg}` : '\\time', 2.6);
          }
        }
        continue;
      }

      if (Object.hasOwn(DYNAMIC_GLYPH_MAP, tok.name)) {
        const gName = DYNAMIC_GLYPH_MAP[tok.name]!;
        const gm = metrics.glyphs[gName];
        pushScaledGlyph(gName, 0, 0.45, Math.min(0.85, 2.2 / Math.max(0.1, gm.height)), 'dynamic');
        continue;
      }

      if (tok.name === 'fermata') {
        pushScaledGlyph('fermataAbove', 0, 0.35, 1.1, 'articulation');
        continue;
      }

      if (Object.hasOwn(ORNAMENT_GLYPH_MAP, tok.name)) {
        pushScaledGlyph(ORNAMENT_GLYPH_MAP[tok.name]!, 0, 0.45, 1.0, 'ornament');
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
    const standaloneAcc = accGlyphForCode(tok.text);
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
      const rootGName = rootAcc ? accGlyphForCode(rootAcc) : null;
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
          const qGName = accGlyphForCode(am[1]!);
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
        const bassGName = bassMatch[2] ? accGlyphForCode(bassMatch[2]) : null;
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

  const standalone = options.standalone ?? false;
  const pathMap = options.glyphPaths ?? BRAVURA_GLYPH_PATHS;
  const textFontFamily = standalone
    ? "Georgia, 'Times New Roman', serif"
    : "Academico, 'Century Schoolbook', Georgia, serif";

  const itemNodes: SvgElementNode[] = [];
  for (const it of items) {
    if (it.kind === 'line') {
      const rx = Math.min(toSvgX(it.x1), toSvgX(it.x2));
      const rw = Math.abs(toSvgX(it.x2) - toSvgX(it.x1));
      const tPx = it.thickness * pxPerSp;
      const ry = toSvgY(it.y1) - tPx / 2;
      itemNodes.push({
        tagName: 'rect',
        attrs: {
          class: `notula-${it.role}`,
          x: fmtSvgNumber(rx),
          y: fmtSvgNumber(ry),
          width: fmtSvgNumber(rw),
          height: fmtSvgNumber(tPx),
        },
        children: [],
      });
    } else if (it.kind === 'glyph') {
      const gx = toSvgX(it.x);
      const gy = toSvgY(it.y);
      const roleClass = it.role === 'breathMark' ? 'notula-breath-mark' : `notula-${it.role}`;
      if (standalone) {
        const dRaw = Object.hasOwn(pathMap.paths, it.glyphName) ? pathMap.paths[it.glyphName] : '';
        const d = typeof dRaw === 'string' ? dRaw : '';
        const s = (4 * it.scale * pxPerSp) / pathMap.unitsPerEm;
        itemNodes.push({
          tagName: 'path',
          attrs: {
            class: `notula-glyph ${roleClass}`,
            'data-glyph': it.glyphName,
            transform: `translate(${fmtSvgNumber(gx)},${fmtSvgNumber(gy)}) scale(${fmtSvgNumber(s)})`,
            d,
          },
          children: [],
        });
      } else {
        const gm = metrics.glyphs[it.glyphName];
        const fs = 4 * it.scale * pxPerSp;
        itemNodes.push({
          tagName: 'text',
          attrs: {
            class: `notula-glyph ${roleClass}`,
            'data-glyph': it.glyphName,
            x: fmtSvgNumber(gx),
            y: fmtSvgNumber(gy),
            'font-family': 'Bravura, serif',
            'font-size': fmtSvgNumber(fs),
          },
          children: [gm.unicode],
        });
      }
    } else if (it.kind === 'text') {
      const fs = it.fontSizeSp * pxPerSp;
      itemNodes.push({
        tagName: 'text',
        attrs: {
          class: `notula-text notula-${it.role}`,
          x: fmtSvgNumber(toSvgX(it.x)),
          y: fmtSvgNumber(toSvgY(it.y)),
          'font-family': textFontFamily,
          'font-size': fmtSvgNumber(fs),
        },
        children: [it.text],
      });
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
