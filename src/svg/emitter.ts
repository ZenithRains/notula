import { hasOwn } from '../dsl/ast.js';
import { isSafeCssColor } from '../core/color.js';
import { clampFinite } from '../core/number.js';
import { sanitizeXmlChars } from '../core/text.js';
import {
  BRAVURA_GLYPH_PATHS,
  type GlyphPathMap,
} from '../metrics/bravura-glyph-paths.js';
import { BRAVURA_METRICS, type SmuflMetrics } from '../metrics/bravura-metrics.js';
import type { GlyphBox, LayoutTree, LineShape, Point, PolygonShape, TextBox } from '../layout/types.js';

export interface SvgEmitOptions {
  readonly pxPerSp?: number;
  readonly sizeUnit?: 'px' | 'em';
  readonly emPerSp?: number;
  readonly paddingX?: number; // in sp
  readonly paddingY?: number; // in sp
  readonly debug?: boolean;
  readonly inline?: boolean;
  /** Emit music glyphs as font-independent SVG paths. Defaults to true. */
  readonly standalone?: boolean;
  readonly glyphPaths?: GlyphPathMap;
  readonly color?: string;
  readonly metrics?: SmuflMetrics;
}

export type HastPropertyValue = string | number | boolean | (string | number)[] | null | undefined;

export interface HastTextNode {
  readonly type: 'text';
  readonly value: string;
}

export interface HastElementNode {
  readonly type: 'element';
  readonly tagName: string;
  readonly properties: Record<string, HastPropertyValue>;
  readonly children: (HastElementNode | HastTextNode)[];
}

export interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  data?: Record<string, unknown>;
}

export interface SvgElementNode {
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  readonly children: readonly (SvgElementNode | string)[];
}

const SVG_ATTR_TO_HAST: Readonly<Record<string, string>> = {
  'font-family': 'fontFamily',
  'font-size': 'fontSize',
  'font-style': 'fontStyle',
  'font-weight': 'fontWeight',
  'text-anchor': 'textAnchor',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLineCap',
  'stroke-dasharray': 'strokeDashArray',
  'data-glyph': 'dataGlyph',
  'data-hl': 'dataHl',
  'data-event-id': 'dataEventId',
};

export function fmtSvgNumber(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const v = Number(n.toFixed(3));
  return (v === 0 ? 0 : v).toString();
}

function fmtSvgScale(n: number): string {
  return Number.isFinite(n) && n !== 0 ? String(Number(n.toPrecision(6))) : '0';
}

export function sanitizeFinite(val: number | undefined, fallback: number, min: number, max: number): number {
  return clampFinite(val, min, max) ?? fallback;
}

export { sanitizeXmlChars };

export function escapeXml(str: string): string {
  return sanitizeXmlChars(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function serializeSvgNode(node: SvgElementNode, indent = 0): string {
  const pad = '  '.repeat(indent);
  const attrStr = Object.entries(node.attrs)
    .map(([k, v]) => ` ${k}="${escapeXml(v)}"`)
    .join('');

  if (node.children.length === 0) {
    if (node.tagName === 'svg' || node.tagName === 'g') {
      return `${pad}<${node.tagName}${attrStr}>\n${pad}</${node.tagName}>`;
    }
    return `${pad}<${node.tagName}${attrStr} />`;
  }

  if (node.children.every((c): c is string => typeof c === 'string')) {
    const text = node.children.map(escapeXml).join('');
    return `${pad}<${node.tagName}${attrStr}>${text}</${node.tagName}>`;
  }

  const inner = node.children
    .map((child) =>
      typeof child === 'string'
        ? `${'  '.repeat(indent + 1)}${escapeXml(child)}`
        : serializeSvgNode(child, indent + 1)
    )
    .join('\n');
  return `${pad}<${node.tagName}${attrStr}>\n${inner}\n${pad}</${node.tagName}>`;
}

const SVG_SPACE_SEPARATED_PROPS = new Set(['stroke-dasharray']);

export function svgNodeToHast(node: SvgElementNode): HastElementNode {
  const properties: Record<string, HastPropertyValue> = {};
  for (const [k, rawV] of Object.entries(node.attrs)) {
    const v = sanitizeXmlChars(rawV);
    const propName = hasOwn(SVG_ATTR_TO_HAST, k) ? SVG_ATTR_TO_HAST[k]! : k;
    if (k === 'class') {
      properties.className = v.trim().split(/\s+/).filter(Boolean);
    } else if (SVG_SPACE_SEPARATED_PROPS.has(k)) {
      properties[propName] = v.trim().split(/[\s,]+/).filter(Boolean);
    } else {
      properties[propName] = v;
    }
  }
  const children: (HastElementNode | HastTextNode)[] = node.children.map((child) =>
    typeof child === 'string' ? { type: 'text', value: sanitizeXmlChars(child) } : svgNodeToHast(child)
  );
  return {
    type: 'element',
    tagName: node.tagName,
    properties,
    children,
  };
}

function applyHighlightAttrs(
  attrs: Record<string, string>,
  color?: string,
  highlightTag?: string
): void {
  if (isSafeCssColor(color)) {
    attrs.fill = color;
  }
  if (highlightTag) {
    attrs['data-hl'] = sanitizeXmlChars(highlightTag);
  }
}

function applyEventIdAttr(
  attrs: Record<string, string>,
  sourceId?: string,
  sourceIds?: readonly string[]
): void {
  const raw = sourceIds && sourceIds.length > 0 ? sourceIds : sourceId ? [sourceId] : [];
  if (raw.length === 0) return;
  const unique = raw.length > 1 ? Array.from(new Set(raw)) : raw;
  const joined = unique.filter(Boolean).join(' ');
  if (joined) {
    attrs['data-event-id'] = joined;
  }
}

export function buildSvgGlyphNode(
  item: GlyphBox,
  gx: number,
  gy: number,
  pxPerSp: number,
  standalone: boolean,
  metrics: SmuflMetrics,
  pathMap: GlyphPathMap,
  includeEventId = false
): SvgElementNode {
  if (item.forteSuffixX !== undefined) {
    const { forteSuffixX, ...lead } = item;
    const trailing: GlyphBox = { ...lead, glyphName: 'dynamicFFF' };
    return {
      tagName: 'g',
      attrs: { 'aria-label': 'sffff' },
      children: [
        buildSvgGlyphNode(lead, gx, gy, pxPerSp, standalone, metrics, pathMap, includeEventId),
        buildSvgGlyphNode(trailing, gx + forteSuffixX * pxPerSp, gy, pxPerSp, standalone, metrics, pathMap, includeEventId),
      ],
    };
  }
  const roleClass = item.role === 'breathMark' ? 'notula-breath-mark' : `notula-${item.role}`;
  const attrs: Record<string, string> = {
    class: `notula-glyph ${roleClass}`,
    'data-glyph': item.glyphName,
  };
  let children: readonly string[] = [];
  if (standalone) {
    const dRaw = hasOwn(pathMap.paths, item.glyphName) ? pathMap.paths[item.glyphName] : '';
    const s = (4 * item.scale * pxPerSp) / pathMap.unitsPerEm;
    attrs.transform =
      item.rotateDeg !== undefined
        ? `translate(${fmtSvgNumber(gx)},${fmtSvgNumber(gy)}) rotate(${item.rotateDeg}) scale(${fmtSvgScale(s)})`
        : `translate(${fmtSvgNumber(gx)},${fmtSvgNumber(gy)}) scale(${fmtSvgScale(s)})`;
    attrs.d = typeof dRaw === 'string' ? dRaw : '';
  } else {
    if (item.rotateDeg !== undefined) {
      attrs.x = '0';
      attrs.y = '0';
      attrs.transform = `translate(${fmtSvgNumber(gx)},${fmtSvgNumber(gy)}) rotate(${item.rotateDeg})`;
    } else {
      attrs.x = fmtSvgNumber(gx);
      attrs.y = fmtSvgNumber(gy);
    }
    attrs['font-family'] = 'Bravura, serif';
    attrs['font-size'] = fmtSvgNumber(4 * item.scale * pxPerSp);
    const glyphMetric = hasOwn(metrics.glyphs, item.glyphName)
      ? metrics.glyphs[item.glyphName]
      : BRAVURA_METRICS.glyphs[item.glyphName];
    children = [glyphMetric.unicode];
  }
  applyHighlightAttrs(attrs, item.color, item.highlightTag);
  if (includeEventId) applyEventIdAttr(attrs, item.sourceId, item.sourceIds);
  return { tagName: standalone ? 'path' : 'text', attrs, children };
}

export function buildSvgPolygonNode(
  item: PolygonShape,
  toSvgX: (x: number) => number,
  toSvgY: (y: number) => number
): SvgElementNode {
  const attrs: Record<string, string> = {
    class: `notula-${item.role}`,
    points: item.points
      .map((pt) => `${fmtSvgNumber(toSvgX(pt.x))},${fmtSvgNumber(toSvgY(pt.y))}`)
      .join(' '),
  };
  applyHighlightAttrs(attrs, item.color, item.highlightTag);
  return { tagName: 'polygon', attrs, children: [] };
}

export function buildSvgRectLineNode(
  item: LineShape,
  x: number,
  y: number,
  width: number,
  height: number,
  includeEventId = false
): SvgElementNode {
  const attrs: Record<string, string> = {
    class: `notula-${item.role}`,
    x: fmtSvgNumber(x),
    y: fmtSvgNumber(y),
    width: fmtSvgNumber(width),
    height: fmtSvgNumber(height),
  };
  applyHighlightAttrs(attrs, item.color, item.highlightTag);
  if (includeEventId) applyEventIdAttr(attrs, item.sourceId, item.sourceIds);
  return { tagName: 'rect', attrs, children: [] };
}

export function getTextFontFamily(standalone: boolean): string {
  return standalone
    ? "Georgia, 'Times New Roman', serif"
    : "Academico, 'Century Schoolbook', Georgia, serif";
}

export function buildSvgTextNode(
  item: TextBox,
  x: number,
  y: number,
  pxPerSp: number,
  textFontFamily: string,
  includeAlignment = true
): SvgElementNode {
  const attrs: Record<string, string> = {
    class: `notula-text notula-${item.role}`,
    x: fmtSvgNumber(x),
    y: fmtSvgNumber(y),
    ...(includeAlignment
      ? { 'text-anchor': item.align === 'center' ? 'middle' : item.align === 'end' ? 'end' : 'start' }
      : {}),
    'font-family': item.role === 'chordSymbol' ? "'Helvetica Neue', Arial, sans-serif" : textFontFamily,
    'font-size': fmtSvgNumber(item.fontSizeSp * pxPerSp),
  };
  if (item.italic) attrs['font-style'] = 'italic';
  if (item.bold) attrs['font-weight'] = '700';
  applyHighlightAttrs(attrs, item.color, item.highlightTag);
  return { tagName: 'text', attrs, children: [sanitizeXmlChars(item.text)] };
}

export function emitSvgTree(tree: LayoutTree, options: SvgEmitOptions = {}): SvgElementNode {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const isCompact = tree.mode === 'compact';
  const pxPerSp = sanitizeFinite(options.pxPerSp, 10, 1, 200);
  const padX = sanitizeFinite(options.paddingX, isCompact ? 0.45 : 1.2, 0, 50);
  const padY = sanitizeFinite(options.paddingY, isCompact ? 0.55 : 1.5, 0, 50);
  const color = isSafeCssColor(options.color) ? options.color : '#18181b';
  const useEm = options.sizeUnit === 'em';
  const fitCompact = isCompact && useEm && options.emPerSp === undefined;

  const minX = tree.minX ?? 0;
  const totalSpW = tree.width - minX + padX * 2;
  const contentSpH = fitCompact
    ? 2 * Math.max(2, tree.maxY, -tree.minY)
    : Math.max(4, tree.maxY - tree.minY);
  const totalSpH = contentSpH + padY * 2;

  const originY = padY + (fitCompact ? contentSpH / 2 : tree.maxY);
  const svgW = totalSpW * pxPerSp;
  const svgH = totalSpH * pxPerSp;

  const toSvgX = (xSp: number): number => (xSp - minX + padX) * pxPerSp;
  const toSvgY = (ySp: number): number => (originY - ySp) * pxPerSp;
  const ptStr = (pt: Point): string => `${fmtSvgNumber(toSvgX(pt.x))},${fmtSvgNumber(toSvgY(pt.y))}`;
  const cubic = (a: Point, b: Point, c: Point): string => `C ${ptStr(a)} ${ptStr(b)} ${ptStr(c)}`;

  const emPerSp = fitCompact ? 1.875 / totalSpH : sanitizeFinite(options.emPerSp, 0.22, 0.05, 2);
  const stylePieces: string[] = [];
  if (useEm) {
    stylePieces.push(`width:${fmtSvgNumber(totalSpW * emPerSp)}em`, `height:${fmtSvgNumber(totalSpH * emPerSp)}em`);
  }
  if (options.inline || isCompact || useEm) {
    const shift = originY - totalSpH;
    const align = isCompact
      ? `${fmtSvgNumber(shift * (useEm ? emPerSp : pxPerSp))}${useEm ? 'em' : 'px'}`
      : 'middle';
    stylePieces.push('display:inline-block', `vertical-align:${align}`);
  }

  const rootAttrs: Record<string, string> = {
    xmlns: 'http://www.w3.org/2000/svg',
    class: `notula-score${isCompact ? ' notula-compact' : ''}`,
    width: useEm ? `${fmtSvgNumber(totalSpW * emPerSp)}em` : fmtSvgNumber(svgW),
    height: useEm ? `${fmtSvgNumber(totalSpH * emPerSp)}em` : fmtSvgNumber(svgH),
    viewBox: `0 0 ${fmtSvgNumber(svgW)} ${fmtSvgNumber(svgH)}`,
  };
  if (stylePieces.length > 0) {
    rootAttrs.style = `${stylePieces.join(';')};`;
  }

  const PLAYBACK_OWNED_GLYPH_ROLES = new Set([
    'notehead',
    'noteheadParenthesis',
    'flag',
    'dot',
    'accidental',
    'tremolo',
  ]);
  const standalone = options.standalone ?? true;
  const pathMap = options.glyphPaths ?? BRAVURA_GLYPH_PATHS;
  const textFontFamily = getTextFontFamily(standalone);

  const lineNodes: SvgElementNode[] = [];
  const beamNodes: SvgElementNode[] = [];
  const curveNodes: SvgElementNode[] = [];
  const braceNodes: SvgElementNode[] = [];
  const glyphNodes: SvgElementNode[] = [];
  const textNodes: SvgElementNode[] = [];

  for (const item of tree.items) {
    if (item.kind === 'line') {
      const x1 = toSvgX(item.x1);
      const y1 = toSvgY(item.y1);
      const x2 = toSvgX(item.x2);
      const y2 = toSvgY(item.y2);
      const tPx = item.thickness * pxPerSp * (isCompact && item.role === 'staffLine' ? 1.2 : 1);
      const hasDash = item.dashArray !== undefined;
      const isHoriz = !hasDash && item.role !== 'hairpin' && Math.abs(y1 - y2) < 1e-6;
      const isVert = !hasDash && !isHoriz && item.role !== 'hairpin' && Math.abs(x1 - x2) < 1e-6;
      if (isHoriz || isVert) {
        lineNodes.push(
          buildSvgRectLineNode(
            item,
            isHoriz ? Math.min(x1, x2) : x1 - tPx / 2,
            isHoriz ? y1 - tPx / 2 : Math.min(y1, y2),
            isHoriz ? Math.abs(x2 - x1) : tPx,
            isHoriz ? tPx : Math.abs(y2 - y1),
            true
          )
        );
      } else {
        const attrs: Record<string, string> = {
          class: `notula-${item.role}`,
          x1: fmtSvgNumber(x1),
          y1: fmtSvgNumber(y1),
          x2: fmtSvgNumber(x2),
          y2: fmtSvgNumber(y2),
          stroke: isSafeCssColor(item.color) ? item.color : color,
          'stroke-width': fmtSvgNumber(tPx),
          'stroke-linecap': item.role === 'hairpin' ? 'round' : 'butt',
        };
        if (item.dashArray) {
          attrs['stroke-dasharray'] = `${fmtSvgNumber(item.dashArray[0] * pxPerSp)} ${fmtSvgNumber(item.dashArray[1] * pxPerSp)}`;
        }
        if (item.highlightTag) attrs['data-hl'] = sanitizeXmlChars(item.highlightTag);
        if (item.role !== 'hairpin') applyEventIdAttr(attrs, item.sourceId, item.sourceIds);
        lineNodes.push({ tagName: 'line', attrs, children: [] });
      }
    } else if (item.kind === 'polygon') {
      beamNodes.push(buildSvgPolygonNode(item, toSvgX, toSvgY));
    } else if (item.kind === 'bezierPath') {
      const [o0, o1, o2, o3] = item.outer;
      const [i0, i1, i2, i3] = item.inner;
      const attrs: Record<string, string> = {
        class: `notula-${item.role}`,
        d: `M ${ptStr(o0)} ${cubic(o1, o2, o3)} L ${ptStr(i3)} ${cubic(i2, i1, i0)} Z`,
      };
      applyHighlightAttrs(attrs, item.color, item.highlightTag);
      curveNodes.push({ tagName: 'path', attrs, children: [] });
    } else if (item.kind === 'brace') {
      const [to0, to1, to2, to3] = item.topOuter;
      const [, bo1, bo2, bo3] = item.botOuter;
      const [, bi1, bi2, bi3] = item.botInner;
      const [, ti1, ti2, ti3] = item.topInner;
      const attrs: Record<string, string> = {
        class: 'notula-brace',
        d: `M ${ptStr(to0)} ${cubic(to1, to2, to3)} ${cubic(bo1, bo2, bo3)} ${cubic(bi1, bi2, bi3)} ${cubic(ti1, ti2, ti3)} Z`,
      };
      if (isSafeCssColor(item.color)) attrs.fill = item.color;
      braceNodes.push({ tagName: 'path', attrs, children: [] });
    } else if (item.kind === 'glyph') {
      glyphNodes.push(
        buildSvgGlyphNode(
          item,
          toSvgX(item.x),
          toSvgY(item.y),
          pxPerSp,
          standalone,
          metrics,
          pathMap,
          PLAYBACK_OWNED_GLYPH_ROLES.has(item.role)
        )
      );
    } else if (item.kind === 'text') {
      textNodes.push(
        buildSvgTextNode(item, toSvgX(item.x), toSvgY(item.y), pxPerSp, textFontFamily, true)
      );
    }
  }

  const rootChildren: SvgElementNode[] = (
    [
      ['notula-lines', lineNodes],
      ['notula-beams', beamNodes],
      ['notula-curves', curveNodes],
      ['notula-braces', braceNodes],
      ['notula-glyphs', glyphNodes],
      ['notula-annotations', textNodes],
    ] as const
  ).map(([cls, children]) => ({ tagName: 'g', attrs: { class: cls, fill: color }, children }));

  // Optional Debug Overlay
  if (options.debug) {
    const debugChildren: SvgElementNode[] = [];
    const pushDbg = (tagName: string, attrs: Record<string, string>): void => {
      debugChildren.push({ tagName, attrs, children: [] });
    };
    const pushDbgLine = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      stroke: string,
      sw: string,
      dash?: string
    ): void =>
      pushDbg('line', {
        x1: fmtSvgNumber(x1),
        y1: fmtSvgNumber(y1),
        x2: fmtSvgNumber(x2),
        y2: fmtSvgNumber(y2),
        stroke,
        'stroke-width': sw,
        ...(dash ? { 'stroke-dasharray': dash } : {}),
      });
    const pushDbgRect = (
      x: number,
      y: number,
      w: number,
      h: number,
      stroke: string,
      sw: string,
      dash?: string
    ): void =>
      pushDbg('rect', {
        x: fmtSvgNumber(x),
        y: fmtSvgNumber(y),
        width: fmtSvgNumber(w),
        height: fmtSvgNumber(h),
        stroke,
        'stroke-width': sw,
        ...(dash ? { 'stroke-dasharray': dash } : {}),
      });
    const pushDbgCircle = (cx: number, cy: number, r: string, fill: string): void =>
      pushDbg('circle', { cx: fmtSvgNumber(cx), cy: fmtSvgNumber(cy), r, fill });

    const minGridY = Math.floor(tree.minY - 0.5);
    const maxGridY = Math.ceil(tree.maxY + 0.5);
    for (let gy = minGridY; gy <= maxGridY; gy++) {
      const sy = toSvgY(gy);
      const isZero = gy === 0;
      pushDbgLine(
        0,
        sy,
        svgW,
        sy,
        isZero ? 'rgba(59,130,246,0.45)' : 'rgba(148,163,184,0.22)',
        isZero ? '1.2' : '0.7',
        '3 3'
      );
    }
    const maxGridX = Math.ceil(tree.width);
    for (let gx = 0; gx <= maxGridX; gx += 2) {
      const sx = toSvgX(gx);
      pushDbgLine(sx, 0, sx, svgH, 'rgba(148,163,184,0.18)', '0.7');
    }

    for (const item of tree.items) {
      if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
        pushDbgRect(
          toSvgX(item.bbox.minX),
          toSvgY(item.bbox.maxY),
          (item.bbox.maxX - item.bbox.minX) * pxPerSp,
          (item.bbox.maxY - item.bbox.minY) * pxPerSp,
          item.kind === 'text' ? 'rgba(236,72,153,0.75)' : 'rgba(16,185,129,0.75)',
          '0.9',
          '2 2'
        );
      } else if (item.kind === 'bezierPath') {
        for (const pt of [item.outer[1], item.outer[2]]) {
          pushDbgCircle(toSvgX(pt.x), toSvgY(pt.y), '2.0', '#a855f7');
        }
      }
    }

    for (const col of tree.debug.columns) {
      const cx = toSvgX(col.x);
      const rl = toSvgX(col.rodLeft);
      const rr = toSvgX(col.rodRight);
      const scy = col.staffCenterY ?? 0;
      const ryTop = toSvgY(scy + 3.2);
      const ryBot = toSvgY(scy - 3.2);
      pushDbgLine(cx, ryTop, cx, ryBot, 'rgba(99,102,241,0.45)', '0.8');
      pushDbgRect(rl, ryTop, rr - rl, ryBot - ryTop, 'rgba(245,158,11,0.45)', '0.7');
    }

    for (const a of tree.debug.anchors) {
      pushDbgCircle(toSvgX(a.x), toSvgY(a.y), '2.2', '#ef4444');
    }

    rootChildren.push({
      tagName: 'g',
      attrs: { class: 'notula-debug-overlay', fill: 'none' },
      children: debugChildren,
    });
  }

  return { tagName: 'svg', attrs: rootAttrs, children: rootChildren };
}

export function emitSvg(tree: LayoutTree, options: SvgEmitOptions = {}): string {
  return serializeSvgNode(emitSvgTree(tree, options));
}

export function emitSvgHast(tree: LayoutTree, options: SvgEmitOptions = {}): HastElementNode {
  return svgNodeToHast(emitSvgTree(tree, options));
}
