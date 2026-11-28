import { describe, expect, it } from 'vitest';
import {
  BRAVURA_GLYPH_PATHS,
  BRAVURA_METRICS,
  compile,
  compileMicro,
  renderMicroToString,
  renderToString,
} from '../src/index.js';

describe('Phase 4: Zero-Font Standalone SVG Path Emission', () => {
  it('defaults both score and micro music glyphs to font-independent paths', () => {
    const dsl = "\\clef treble c'4 |.";
    const expr = 'F#';
    for (const svg of [renderToString(dsl), compileMicro(expr).svg]) {
      expect(svg).toContain('<path class="notula-glyph');
      expect(svg).not.toContain('<text class="notula-glyph');
      expect(svg).not.toContain('font-family="Bravura');
    }
  });

  it('contains valid extracted SVG paths and reconstructed metrics for all 130 Bravura SMuFL glyphs', async () => {
    const names = Object.keys(BRAVURA_METRICS.glyphs);
    expect(names).toHaveLength(130);
    expect(BRAVURA_GLYPH_PATHS.unitsPerEm).toBe(1000);
    expect(BRAVURA_GLYPH_PATHS.glyphCount).toBe(130);

    const fs = (await import('node:fs' as string)) as { readFileSync(p: string, enc: 'utf8'): string };
    const path = (await import('node:path' as string)) as { resolve(...parts: string[]): string; dirname(p: string): string };
    const url = (await import('node:url' as string)) as { fileURLToPath(u: string): string };
    const rootDir = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
    const specMetrics = JSON.parse(
      fs.readFileSync(path.resolve(rootDir, 'spec/smufl-mvp-metrics.json'), 'utf8')
    ) as Record<string, unknown>;
    const { $schemaNote: _note, sources: _sources, ...expectedMetrics } = specMetrics;
    expect(BRAVURA_METRICS).toEqual(expectedMetrics);
    expect(JSON.stringify(BRAVURA_METRICS)).toBe(JSON.stringify(expectedMetrics));

    expect(Object.keys(BRAVURA_GLYPH_PATHS)).toEqual([
      'fontName', 'fontVersion', 'unitsPerEm', 'glyphCount', 'paths',
    ]);
    expect(Object.keys(BRAVURA_GLYPH_PATHS.paths)).toEqual(names);
    // Digest of the decoded official glyph paths in metrics order.
    const { createHash } = (await import('node:crypto' as string)) as {
      createHash(algorithm: string): { update(data: string): { digest(encoding: string): string } };
    };
    expect(createHash('sha256').update(JSON.stringify(BRAVURA_GLYPH_PATHS)).digest('hex'))
      .toBe('828e989f62bef83a4bf40bcf3c34f96337a22887b24dc951b52ad9e55459ef60');

    for (const name of names) {
      const d = BRAVURA_GLYPH_PATHS.paths[name as keyof typeof BRAVURA_GLYPH_PATHS.paths];
      expect(typeof d).toBe('string');
      expect(d.length).toBeGreaterThan(5);
      expect(/^[Mm]/.test(d)).toBe(true);
    }
  });

  it('renders Display Block and Grand Staff standalone SVGs without Bravura font references or DOM ids', () => {
    const dsl = `
      \\grandStaff {
        \\staff { \\clef treble \\key g \\major \\time 3/4 d''4 \\hl leading { fis''8 } g''8 | e''2. |. }
        \\staff { \\clef bass \\key g \\major \\time 3/4 g2 b4_"I" | c2. |. }
      }
    `;
    const svg = renderToString(dsl, { standalone: true, pxPerSp: 12 });
    expect(svg).not.toContain('font-family="Bravura');
    expect(svg).not.toContain('<text class="notula-glyph');
    expect(svg).not.toContain('<defs');
    expect(svg).toContain('<path class="notula-glyph');
    expect(svg).toContain('transform="translate(');
    expect(svg).toContain('fill="#dc2626"');
    expect(svg).toContain('data-hl="leading"');
    expect(renderToString(dsl, { standalone: true, pxPerSp: 12 })).toBe(svg);
  });

  it('engraves both extended flags and rests using the official glyphs', () => {
    const { diagnostics, layout } = compile(String.raw`c64 r64 g''128 r128`, { standalone: true });
    expect(diagnostics).toEqual([]);
    expect(layout.items.flatMap(item =>
      item.kind === 'glyph' && (item.role === 'flag' || item.role === 'rest') ? [item.glyphName] : []
    )).toEqual(['flag64thUp', 'rest64th', 'flag128thDown', 'rest128th']);
  });

  it('renders Compact-Inline and Micro-Inline standalone SVGs using zero-font vector paths', () => {
    const compact = renderToString('\\clef treble <c\' e\' g\'>4', {
      mode: 'compact',
      sizeUnit: 'em',
      standalone: true,
    });
    expect(compact).not.toContain('font-family="Bravura');
    expect(compact).toContain('<path class="notula-glyph');

    for (const expr of ['F#', '\\note 4.', '\\rn "V^6_5/V"', '\\fig "#6/4/3"']) {
      const micro = renderMicroToString(expr, { standalone: true });
      expect(micro).not.toContain('font-family="Bravura');
      expect(micro).toContain('<path class="notula-glyph');
      expect(micro).toContain('vertical-align:');
    }
  });
});
