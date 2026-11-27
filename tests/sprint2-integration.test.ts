import { describe, expect, it } from 'vitest';
import {
  compile,
  emitSvgHast,
  renderToString,
  type HastElementNode,
  type LineShape,
  type TextBox,
} from '../src/index.js';
import { BRACKET_CONSTANTS, getItemBBox } from '../src/layout/annotations.js';

const PRESET_31_FIXTURE = `
\\grandStaff {
  \\staff {
    \\clef treble_8 \\key c \\major \\time 2/4
    \\tempo "Moderato" 4 = 108
    |: c'4\\ch "C"(\\bracket "Phrase A" \\parenthesize d'4) |
    \\volta 1 e'4\\ch "Em" f'4 :|
    \\volta 2 g'4\\bracketEnd\\ch "G" r4 |.
  }
  \\staff {
    \\clef bass \\key c \\major \\time 2/4
    |: c2\\sustainOn_\\bracket "Pedal"_"I" |
    g,2\\sustainOff_"V" :|
    <g, d>4\\sustainOff\\bracketEnd_"V" r4 |.
  }
}
`;

function collectHastElements(node: HastElementNode): HastElementNode[] {
  const out: HastElementNode[] = [node];
  for (const child of node.children) {
    if (child.type === 'element') out.push(...collectHastElements(child));
  }
  return out;
}

const isVert = (l: LineShape): boolean => Math.abs(l.x1 - l.x2) < 1e-6;
const isHoriz = (l: LineShape): boolean => Math.abs(l.y1 - l.y2) < 1e-6;

describe('Sprint 2 Capstone Integration (Preset 31 Grand Staff)', () => {
  it('compiles with 0 diagnostics, 3 systems without overflow, [2, 0, 2] bracket hooks, >= 0.40 sp clearance, and standalone SVG/HAST parity', () => {
    const res = compile(PRESET_31_FIXTURE, { maxWidth: 24 });
    expect(res.diagnostics).toHaveLength(0);
    expect(res.layout.overflowed).toBe(false);

    const systems = res.layout.systems ?? [];
    expect(systems).toHaveLength(3);

    const bracketLabels = res.layout.items.filter(
      (i): i is TextBox => i.kind === 'text' && i.role === 'analysisBracketLabel'
    );
    expect(bracketLabels.map((l) => l.text)).toEqual(['Phrase A', 'Pedal']);

    const bracketLines = res.layout.items.filter(
      (i): i is LineShape => i.kind === 'line' && i.role === 'analysisBracket'
    );
    const bracketHooks = bracketLines.filter(isVert);
    const bracketRails = bracketLines.filter(isHoriz);
    expect(bracketRails).toHaveLength(6); // 2 brackets across 3 systems

    const hookCountsPerSystem = systems.map(
      (sb) =>
        bracketHooks.filter((h) => {
          const b = getItemBBox(h);
          return b.minY >= sb.minY - 1e-4 && b.maxY <= sb.maxY + 1e-4;
        }).length
    );
    expect(hookCountsPerSystem).toEqual([2, 0, 2]);

    // Every bracket rail/hook and label clears overlapping non-bracket obstacles in the same system without intersection
    const boxesOverlap = (
      a: { minX: number; maxX: number; minY: number; maxY: number },
      b: { minX: number; maxX: number; minY: number; maxY: number }
    ): boolean => a.minX < b.maxX - 1e-6 && a.maxX > b.minX + 1e-6 && a.minY < b.maxY - 1e-6 && a.maxY > b.minY + 1e-6;

    const nonBracketObstacles = res.layout.items.filter(
      (i) =>
        !(i.kind === 'line' && (i.role === 'staffLine' || i.role === 'analysisBracket')) &&
        !(i.kind === 'text' && i.role === 'analysisBracketLabel')
    );

    for (const sb of systems) {
      const sysRails = bracketRails.filter((r) => r.y1 >= sb.minY - 1e-4 && r.y1 <= sb.maxY + 1e-4);
      const sysObs = nonBracketObstacles.filter((it) => {
        const b = getItemBBox(it);
        return b.minY >= sb.minY - 1e-4 && b.maxY <= sb.maxY + 1e-4;
      });
      const sysBracketPieces = [
        ...bracketLines.filter((l) => {
          const b = getItemBBox(l);
          return b.minY >= sb.minY - 1e-4 && b.maxY <= sb.maxY + 1e-4;
        }),
        ...bracketLabels.filter((lbl) => {
          const b = getItemBBox(lbl);
          return b.minY >= sb.minY - 1e-4 && b.maxY <= sb.maxY + 1e-4;
        }),
      ];
      for (const piece of sysBracketPieces) {
        const pb = getItemBBox(piece);
        for (const obs of sysObs) {
          expect(boxesOverlap(pb, getItemBBox(obs))).toBe(false);
        }
      }
      for (const rail of sysRails) {
        const isAbove = rail.y1 > (sb.staffCenterYs[0]! + sb.staffCenterYs[1]!) / 2;
        const sysHooksForRail = bracketHooks.filter((h) => {
          const hb = getItemBBox(h);
          return hb.minY >= sb.minY - 1e-4 && hb.maxY <= sb.maxY + 1e-4 && Math.abs(h.y1 - rail.y1) < 1e-4;
        });
        const railHooksMinY = Math.min(rail.y1 - rail.thickness / 2, ...sysHooksForRail.map((h) => Math.min(h.y1, h.y2)));
        const railHooksMaxY = Math.max(rail.y1 + rail.thickness / 2, ...sysHooksForRail.map((h) => Math.max(h.y1, h.y2)));
        const spanXMin = Math.min(rail.x1, rail.x2);
        const spanXMax = Math.max(rail.x1, rail.x2);

        for (const obs of sysObs) {
          const ob = getItemBBox(obs);
          if (ob.maxX < spanXMin - 1e-6 || ob.minX > spanXMax + 1e-6) continue;
          // Rail/hooks band must never intersect an X-overlapping obstacle
          expect(boxesOverlap({ minX: spanXMin, maxX: spanXMax, minY: railHooksMinY, maxY: railHooksMaxY }, ob)).toBe(false);
          if (isAbove && ob.maxY <= railHooksMinY + 1e-4) {
            expect(railHooksMinY - ob.maxY).toBeGreaterThanOrEqual(BRACKET_CONSTANTS.obstacleGapSp - 1e-6);
          } else if (!isAbove && ob.minY >= railHooksMaxY - 1e-4) {
            expect(ob.minY - railHooksMaxY).toBeGreaterThanOrEqual(BRACKET_CONSTANTS.obstacleGapSp - 1e-6);
          }
        }
      }
    }

    // Standalone SVG & HAST verification
    const standaloneSvg = renderToString(PRESET_31_FIXTURE, { maxWidth: 24, standalone: true });
    expect(standaloneSvg).not.toContain('<text class="notula-glyph');
    expect(standaloneSvg).not.toContain('font-family="Bravura');
    expect(standaloneSvg).toContain('class="notula-analysisBracket"');
    expect(standaloneSvg).toContain('class="notula-text notula-analysisBracketLabel"');
    expect(standaloneSvg).toContain('>Phrase A<');
    expect(standaloneSvg).toContain('>Pedal<');
    expect(standaloneSvg).toContain('data-glyph="gClef8vb"');
    expect(standaloneSvg).toContain('data-glyph="keyboardPedalPed"');
    expect(standaloneSvg).toContain('data-glyph="keyboardPedalUp"');

    const hast = emitSvgHast(res.layout, { standalone: true });
    const elems = collectHastElements(hast);
    const hastBrackets = elems.filter(
      (n) =>
        n.tagName === 'rect' &&
        Array.isArray(n.properties.className) &&
        n.properties.className.includes('notula-analysisBracket')
    );
    const hastBracketLabels = elems.filter(
      (n) =>
        n.tagName === 'text' &&
        Array.isArray(n.properties.className) &&
        n.properties.className.includes('notula-analysisBracketLabel')
    );
    expect(hastBrackets).toHaveLength(10); // 6 rails + 4 hooks
    expect(hastBracketLabels).toHaveLength(2);
  });
});
