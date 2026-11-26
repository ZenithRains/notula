import {
  BRAVURA_GLYPH_PATHS,
  type GlyphPathMap,
} from '../metrics/bravura-glyph-paths.js';
import { BRAVURA_METRICS, type SmuflMetrics } from '../metrics/bravura-metrics.js';
import type { LayoutTree, Point } from '../layout/types.js';

export interface SvgEmitOptions {
  readonly pxPerSp?: number;
  readonly sizeUnit?: 'px' | 'em';
  readonly emPerSp?: number;
  readonly paddingX?: number; // in sp
  readonly paddingY?: number; // in sp
  readonly debug?: boolean;
  readonly inline?: boolean;
  readonly standalone?: boolean; // zero-font vector <path> output
  readonly glyphPaths?: GlyphPathMap;
  readonly color?: string;
  readonly metrics?: SmuflMetrics;
}

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const v = Number(n.toFixed(3));
  return (v === 0 ? 0 : v).toString();
}

function sanitizeFinite(val: number | undefined, fallback: number, min: number, max: number): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function escapeXml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function emitSvg(tree: LayoutTree, options: SvgEmitOptions = {}): string {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const isCompact = tree.mode === 'compact';
  const pxPerSp = sanitizeFinite(options.pxPerSp, 10, 1, 200);
  const padX = sanitizeFinite(options.paddingX, isCompact ? 0.45 : 1.2, 0, 50);
  const padY = sanitizeFinite(options.paddingY, isCompact ? 0.55 : 1.5, 0, 50);
  const color = options.color ?? '#18181b';

  const totalSpW = tree.width + padX * 2;
  const contentSpH = Math.max(4, tree.maxY - tree.minY);
  const totalSpH = contentSpH + padY * 2;

  const originY = padY + tree.maxY;
  const svgW = totalSpW * pxPerSp;
  const svgH = totalSpH * pxPerSp;

  const toSvgX = (xSp: number): number => (xSp + padX) * pxPerSp;
  const toSvgY = (ySp: number): number => (originY - ySp) * pxPerSp;
  const ptStr = (pt: Point): string => `${fmt(toSvgX(pt.x))},${fmt(toSvgY(pt.y))}`;

  const useEm = options.sizeUnit === 'em';
  const emPerSp = sanitizeFinite(options.emPerSp, 0.22, 0.05, 2);
  const stylePieces: string[] = [];
  if (useEm) {
    stylePieces.push(`width:${fmt(totalSpW * emPerSp)}em`, `height:${fmt(totalSpH * emPerSp)}em`);
  }
  if (options.inline || isCompact || useEm) {
    stylePieces.push('display:inline-block', 'vertical-align:middle');
  }
  const styleAttr = stylePieces.length > 0 ? ` style="${stylePieces.join(';')};"` : '';
  const widthAttr = useEm ? `${fmt(totalSpW * emPerSp)}em` : fmt(svgW);
  const heightAttr = useEm ? `${fmt(totalSpH * emPerSp)}em` : fmt(svgH);

  const hlAttrs = (c?: string, tag?: string, fillMode = true): string => {
    let out = '';
    if (c) out += fillMode ? ` fill="${escapeXml(c)}"` : ` stroke="${escapeXml(c)}"`;
    if (tag) out += ` data-hl="${escapeXml(tag)}"`;
    return out;
  };

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" class="notula-score${isCompact ? ' notula-compact' : ''}" width="${widthAttr}" height="${heightAttr}" viewBox="0 0 ${fmt(svgW)} ${fmt(svgH)}"${styleAttr}>`
  );

  // Layer 1: Lines
  parts.push(`  <g class="notula-lines" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'line') continue;
    const x1 = toSvgX(item.x1);
    const y1 = toSvgY(item.y1);
    const x2 = toSvgX(item.x2);
    const y2 = toSvgY(item.y2);
    const tPx = item.thickness * pxPerSp;

    if (Math.abs(y1 - y2) < 1e-6) {
      const rx = Math.min(x1, x2);
      const rw = Math.abs(x2 - x1);
      const ry = y1 - tPx / 2;
      parts.push(
        `    <rect class="notula-${item.role}" x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(tPx)}"${hlAttrs(item.color, item.highlightTag, true)} />`
      );
    } else if (Math.abs(x1 - x2) < 1e-6) {
      const rx = x1 - tPx / 2;
      const ry = Math.min(y1, y2);
      const rh = Math.abs(y2 - y1);
      parts.push(
        `    <rect class="notula-${item.role}" x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(tPx)}" height="${fmt(rh)}"${hlAttrs(item.color, item.highlightTag, true)} />`
      );
    } else {
      parts.push(
        `    <line class="notula-${item.role}" x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${escapeXml(item.color ?? color)}" stroke-width="${fmt(tPx)}" stroke-linecap="butt"${item.highlightTag ? ` data-hl="${escapeXml(item.highlightTag)}"` : ''} />`
      );
    }
  }
  parts.push('  </g>');

  // Layer 2: Beams
  parts.push(`  <g class="notula-beams" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'polygon') continue;
    const pts = item.points.map(ptStr).join(' ');
    parts.push(
      `    <polygon class="notula-${item.role}" points="${pts}"${hlAttrs(item.color, item.highlightTag, true)} />`
    );
  }
  parts.push('  </g>');

  // Layer 3: Variable-width Ties & Slurs
  parts.push(`  <g class="notula-curves" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'bezierPath') continue;
    const [o0, o1, o2, o3] = item.outer;
    const [i0, i1, i2, i3] = item.inner;
    const d = `M ${ptStr(o0)} C ${ptStr(o1)} ${ptStr(o2)} ${ptStr(o3)} L ${ptStr(i3)} C ${ptStr(i2)} ${ptStr(i1)} ${ptStr(i0)} Z`;
    parts.push(
      `    <path class="notula-${item.role}" d="${d}"${hlAttrs(item.color, item.highlightTag, true)} />`
    );
  }
  parts.push('  </g>');

  // Layer 3b: Grand Staff Braces
  parts.push(`  <g class="notula-braces" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'brace') continue;
    const [to0, to1, to2, to3] = item.topOuter;
    const [, bo1, bo2, bo3] = item.botOuter;
    const [, bi1, bi2, bi3] = item.botInner;
    const [, ti1, ti2, ti3] = item.topInner;
    const d = [
      `M ${ptStr(to0)}`,
      `C ${ptStr(to1)} ${ptStr(to2)} ${ptStr(to3)}`,
      `C ${ptStr(bo1)} ${ptStr(bo2)} ${ptStr(bo3)}`,
      `C ${ptStr(bi1)} ${ptStr(bi2)} ${ptStr(bi3)}`,
      `C ${ptStr(ti1)} ${ptStr(ti2)} ${ptStr(ti3)} Z`,
    ].join(' ');
    parts.push(
      `    <path class="notula-brace" d="${d}"${item.color ? ` fill="${escapeXml(item.color)}"` : ''} />`
    );
  }
  parts.push('  </g>');

  // Layer 4: SMuFL Glyphs (font <text> or zero-font standalone <path>)
  const standalone = options.standalone ?? false;
  const pathMap = options.glyphPaths ?? BRAVURA_GLYPH_PATHS;
  const textFontFamily = standalone
    ? "Georgia, 'Times New Roman', serif"
    : "Academico, 'Century Schoolbook', Georgia, serif";

  parts.push(`  <g class="notula-glyphs" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'glyph') continue;
    const gx = toSvgX(item.x);
    const gy = toSvgY(item.y);
    if (standalone) {
      const dRaw = Object.hasOwn(pathMap.paths, item.glyphName) ? pathMap.paths[item.glyphName] : '';
      const d = escapeXml(typeof dRaw === 'string' ? dRaw : '');
      const s = (4 * item.scale * pxPerSp) / pathMap.unitsPerEm;
      parts.push(
        `    <path class="notula-glyph notula-${item.role}" data-glyph="${escapeXml(item.glyphName)}" transform="translate(${fmt(gx)},${fmt(gy)}) scale(${fmt(s)})" d="${d}"${hlAttrs(item.color, item.highlightTag, true)} />`
      );
    } else {
      const gm = metrics.glyphs[item.glyphName];
      const fontSize = 4 * item.scale * pxPerSp;
      parts.push(
        `    <text class="notula-glyph notula-${item.role}" data-glyph="${escapeXml(item.glyphName)}" x="${fmt(gx)}" y="${fmt(gy)}" font-family="Bravura, serif" font-size="${fmt(fontSize)}"${hlAttrs(item.color, item.highlightTag, true)}>${escapeXml(gm.unicode)}</text>`
      );
    }
  }
  parts.push('  </g>');

  // Layer 5: Analytical & Harmonic Text Boxes
  parts.push(`  <g class="notula-annotations" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'text') continue;
    const tx = toSvgX(item.x);
    const ty = toSvgY(item.y);
    const fs = item.fontSizeSp * pxPerSp;
    const anchor = item.align === 'center' ? 'middle' : item.align === 'end' ? 'end' : 'start';
    const fontStyle = item.italic ? ' font-style="italic"' : '';
    const fontWeight = item.bold ? ' font-weight="700"' : '';
    parts.push(
      `    <text class="notula-text notula-${item.role}" x="${fmt(tx)}" y="${fmt(ty)}" text-anchor="${anchor}" font-family="${textFontFamily}" font-size="${fmt(fs)}"${fontStyle}${fontWeight}${hlAttrs(item.color, item.highlightTag, true)}>${escapeXml(item.text)}</text>`
    );
  }
  parts.push('  </g>');

  // Optional Debug Overlay
  if (options.debug) {
    parts.push('  <g class="notula-debug-overlay" fill="none">');

    const minGridY = Math.floor(tree.minY - 0.5);
    const maxGridY = Math.ceil(tree.maxY + 0.5);
    for (let gy = minGridY; gy <= maxGridY; gy++) {
      const sy = toSvgY(gy);
      const isZero = gy === 0;
      parts.push(
        `    <line x1="0" y1="${fmt(sy)}" x2="${fmt(svgW)}" y2="${fmt(sy)}" stroke="${isZero ? 'rgba(59,130,246,0.45)' : 'rgba(148,163,184,0.22)'}" stroke-width="${isZero ? '1.2' : '0.7'}" stroke-dasharray="3 3" />`
      );
    }
    const maxGridX = Math.ceil(tree.width);
    for (let gx = 0; gx <= maxGridX; gx += 2) {
      const sx = toSvgX(gx);
      parts.push(
        `    <line x1="${fmt(sx)}" y1="0" x2="${fmt(sx)}" y2="${fmt(svgH)}" stroke="rgba(148,163,184,0.18)" stroke-width="0.7" />`
      );
    }

    for (const item of tree.items) {
      if (item.kind === 'glyph' || item.kind === 'text' || item.kind === 'brace') {
        const bx = toSvgX(item.bbox.minX);
        const by = toSvgY(item.bbox.maxY);
        const bw = (item.bbox.maxX - item.bbox.minX) * pxPerSp;
        const bh = (item.bbox.maxY - item.bbox.minY) * pxPerSp;
        const strokeCol =
          item.kind === 'text' ? 'rgba(236,72,153,0.75)' : 'rgba(16,185,129,0.75)';
        parts.push(
          `    <rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(bw)}" height="${fmt(bh)}" stroke="${strokeCol}" stroke-width="0.9" stroke-dasharray="2 2" />`
        );
      } else if (item.kind === 'bezierPath') {
        for (const pt of [item.outer[1], item.outer[2]]) {
          parts.push(
            `    <circle cx="${fmt(toSvgX(pt.x))}" cy="${fmt(toSvgY(pt.y))}" r="2.0" fill="#a855f7" />`
          );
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
      parts.push(
        `    <line x1="${fmt(cx)}" y1="${fmt(ryTop)}" x2="${fmt(cx)}" y2="${fmt(ryBot)}" stroke="rgba(99,102,241,0.45)" stroke-width="0.8" />`
      );
      parts.push(
        `    <rect x="${fmt(rl)}" y="${fmt(ryTop)}" width="${fmt(rr - rl)}" height="${fmt(ryBot - ryTop)}" stroke="rgba(245,158,11,0.45)" stroke-width="0.7" />`
      );
    }

    for (const a of tree.debug.anchors) {
      parts.push(
        `    <circle cx="${fmt(toSvgX(a.x))}" cy="${fmt(toSvgY(a.y))}" r="2.2" fill="#ef4444" />`
      );
    }

    parts.push('  </g>');
  }

  parts.push('</svg>');
  return parts.join('\n');
}
