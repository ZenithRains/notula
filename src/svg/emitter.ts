import { BRAVURA_METRICS, type SmuflMetrics } from '../metrics/bravura-metrics.js';
import type { LayoutTree, Point } from '../layout/types.js';

export interface SvgEmitOptions {
  readonly pxPerSp?: number;
  readonly paddingX?: number; // in sp
  readonly paddingY?: number; // in sp
  readonly debug?: boolean;
  readonly inline?: boolean;
  readonly color?: string;
  readonly metrics?: SmuflMetrics;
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

export function emitSvg(tree: LayoutTree, options: SvgEmitOptions = {}): string {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const pxPerSp = options.pxPerSp ?? 10;
  const padX = options.paddingX ?? 1.2;
  const padY = options.paddingY ?? 1.5;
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

  const parts: string[] = [];
  const styleAttr = options.inline ? ' style="vertical-align: middle;"' : '';
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" class="notula-score" width="${fmt(svgW)}" height="${fmt(svgH)}" viewBox="0 0 ${fmt(svgW)} ${fmt(svgH)}"${styleAttr}>`
  );

  // Layer 1: Lines (staff lines, barlines, ledger lines, stems, tuplet brackets, grace slashes)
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
        `    <rect class="notula-${item.role}" x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(rw)}" height="${fmt(tPx)}" />`
      );
    } else if (Math.abs(x1 - x2) < 1e-6) {
      const rx = x1 - tPx / 2;
      const ry = Math.min(y1, y2);
      const rh = Math.abs(y2 - y1);
      parts.push(
        `    <rect class="notula-${item.role}" x="${fmt(rx)}" y="${fmt(ry)}" width="${fmt(tPx)}" height="${fmt(rh)}" />`
      );
    } else {
      parts.push(
        `    <line class="notula-${item.role}" x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${escapeXml(color)}" stroke-width="${fmt(tPx)}" stroke-linecap="butt" />`
      );
    }
  }
  parts.push('  </g>');

  // Layer 2: Beams (parallelogram polygons)
  parts.push(`  <g class="notula-beams" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'polygon') continue;
    const pts = item.points.map(ptStr).join(' ');
    parts.push(`    <polygon class="notula-${item.role}" points="${pts}" />`);
  }
  parts.push('  </g>');

  // Layer 3: Variable-width Ties & Slurs (closed dual cubic Bezier paths)
  parts.push(`  <g class="notula-curves" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'bezierPath') continue;
    const [o0, o1, o2, o3] = item.outer;
    const [i0, i1, i2, i3] = item.inner;
    const d = `M ${ptStr(o0)} C ${ptStr(o1)} ${ptStr(o2)} ${ptStr(o3)} L ${ptStr(i3)} C ${ptStr(i2)} ${ptStr(i1)} ${ptStr(i0)} Z`;
    parts.push(`    <path class="notula-${item.role}" d="${d}" />`);
  }
  parts.push('  </g>');

  // Layer 4: SMuFL Glyphs (Bravura WOFF2 text)
  parts.push(`  <g class="notula-glyphs" fill="${escapeXml(color)}">`);
  for (const item of tree.items) {
    if (item.kind !== 'glyph') continue;
    const gm = metrics.glyphs[item.glyphName];
    const gx = toSvgX(item.x);
    const gy = toSvgY(item.y);
    const fontSize = 4 * item.scale * pxPerSp;
    parts.push(
      `    <text class="notula-glyph notula-${item.role}" data-glyph="${item.glyphName}" x="${fmt(gx)}" y="${fmt(gy)}" font-family="Bravura, serif" font-size="${fmt(fontSize)}">${gm.unicode}</text>`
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
      if (item.kind === 'glyph') {
        const bx = toSvgX(item.bbox.minX);
        const by = toSvgY(item.bbox.maxY);
        const bw = (item.bbox.maxX - item.bbox.minX) * pxPerSp;
        const bh = (item.bbox.maxY - item.bbox.minY) * pxPerSp;
        parts.push(
          `    <rect x="${fmt(bx)}" y="${fmt(by)}" width="${fmt(bw)}" height="${fmt(bh)}" stroke="rgba(16,185,129,0.75)" stroke-width="0.9" stroke-dasharray="2 2" />`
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
      const ryTop = toSvgY(3.2);
      const ryBot = toSvgY(-3.2);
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
