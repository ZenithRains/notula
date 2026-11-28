import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { compile, emitSvg } from '../dist-lib/index.js';
import { cadenzaShowcase, furElise, prelude20 } from '../playground/classical-presets.ts';

const output = new URL('../docs/assets/', import.meta.url);
const themes = { light: '#1c1917', dark: '#e7e5e4' };
const width = 840;
const paddingX = 1.8;

function monogram(color) {
  // Both stems are 2.2 units wide. The 1.18:1 notehead is drawn at -22°,
  // with a vertical tangent where its right edge meets the stem at (25.35, 49.09).
  return `  <path fill="${color}" d="M23.15 6 H24.5
    C28.33 26.46 47.09 22.56 54.85 51.26 V6 H57.05 V56.5 H55.28
    C52.41 34.19 30.33 33.71 25.35 12.7 V49.09
    C25.35 53.45 21.34 57.39 16.4 57.89
    C11.46 58.4 7.45 55.27 7.45 50.91
    C7.45 46.55 11.46 42.61 16.4 42.11
    C18.99 41.84 21.45 42.58 23.15 44.13 Z"/>
  <circle fill="#dc2626" cx="30.05" cy="48.35" r="2.1"/>`;
}

function logo(color) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <g transform="translate(-0.25 0.03)">
${monogram(color).replace(/^/gm, '  ')}
  </g>
</svg>`;
}

function wordmark(color) {
  // The original o, t, u, l and a share the right stem's baseline at y=56.5.
  // The x-height starts at y=24.5 and the l ascender sits 1.4 units below the cap.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 207.5 64" width="207.5" height="64">
${monogram(color)}
  <path fill="${color}" fill-rule="evenodd" transform="translate(63 0)" d="M15.8 24.5
    C24.7 24.5 30.4 30.9 30.4 39.67 C30.4 49.55 23.8 56.5 14.48 56.5
    C5.88 56.5 0 50.34 0 41.34 C0 31.64 6.61 24.5 15.8 24.5 Z
    M14.67 26.55 C8.68 26.55 6.11 32.9 6.11 40.12
    C6.11 47.72 9.44 54.42 15.75 54.42 C21.72 54.42 24.28 48.23 24.28 40.87
    C24.28 33.11 20.9 26.55 14.67 26.55 Z"/>
  <path fill="${color}" transform="translate(96.3 0)" d="M5 20.8 L9.93 16.37 H10.61 V25.2
    H18.39 L17.69 27.97 H10.61 V46.54 C10.61 50.78 11.55 53.08 14.28 53.08
    C15.64 53.08 16.87 52.55 18.07 51.7 L19 53.14
    C16.65 55.31 14.47 56.5 11.51 56.5 C6.89 56.5 5 53.35 5 48.69 V27.97
    H0 V26.78 L2.22 25.2 H4.15 Q5 25.2 5 24.35 Z"/>
  <path fill="${color}" transform="translate(117.9 0)" d="M0 26.23 L10.08 24.55 H10.62 V44.71
    C10.62 49.83 12.37 52.63 16.54 52.63 C19.07 52.63 21.02 51.42 22.46 49.82
    V31.76 C22.46 28.55 21.85 28.18 17.71 27.69 V26.23 L27.68 24.55 H28.23 V50.71
    C28.23 53.95 29.05 54.48 32.1 54.91 V56.5 H22.46 V52.13
    C19.73 54.65 16.6 56.5 13.06 56.5 C7.52 56.5 4.85 52.53 4.85 46.55 V31.76
    C4.85 28.55 4.24 28.18 0 27.69 Z"/>
  <path fill="${color}" transform="translate(153.6 0)" d="M0 9.72 L10.17 7.4 H10.72 V50.71
    C10.72 53.95 11.52 54.48 15.32 54.91 V56.5 H0 V54.91
    C4.03 54.45 4.91 53.95 4.91 50.71 V15.37 C4.91 12.21 4.22 11.68 0 11.3 Z"/>
  <path fill="${color}" fill-rule="evenodd" transform="translate(172.1 0)" d="M14.13 24.5
    C21.2 24.5 24.2 28.8 24.2 35.1 V48.1 C24.2 51.48 24.88 53.18 26.53 53.18
    C27.17 53.18 27.97 52.84 28.57 52.31 L29.4 53.76
    C27.81 55.19 26.05 56.5 23.78 56.5 C21.13 56.5 19.45 54.73 18.88 52.15
    C16.14 54.68 12.88 56.5 9.22 56.5 C3.8 56.5 0 52.99 0 48.44
    C0 43.48 2.93 41.21 9.1 39.36 L18.56 36.46 V34.66
    C18.56 29.77 16.9 26.66 12.97 26.66 C9.81 26.66 7.61 28.27 6.84 31.1
    C6.33 33.02 5.36 34.5 3.49 34.5 C1.83 34.5 0.83 33.45 0.83 32.05
    C0.83 28.47 8.59 24.5 14.13 24.5 Z
    M18.56 38.64 L11.6 41.01 C7.64 42.36 6.02 44.26 6.02 47.35
    C6.02 50.72 8.1 52.86 11.19 52.86 C13.71 52.86 16.17 51.66 18.56 49.87 Z"/>
</svg>`;
}

async function writeSvg(filename, svg) {
  if (/<\/?(?:[\w.-]+:)?(?:text|tspan|image|foreignObject)|\bfont-family\s*[:=]/i.test(svg)) {
    throw new Error(`${filename}: expected a font-independent SVG without embedded images`);
  }

  const file = new URL(filename, output);
  const content = `${svg}\n`;
  const existing = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (content !== existing) await writeFile(file, content);
}

// Small original serif outlines for the Roman analysis alphabet, in em units.
const roman = {
  I: [0.33, 'M.035-.68H.295v.032h-.085v.616h.085V0H.035v-.032H.12v-.616H.035Z'],
  V: [0.65, 'M.01-.68H.273v.032H.187L.388-.132.571-.648H.484v-.032H.645v.032H.61L.37.015H.326L.083-.648H.01Z'],
  i: [0.27, 'M.035-.444l.139-.023v.435h.067V0H.025v-.032h.066v-.38H.035Z M.08-.592a.053.053 0 1 0 .106 0 .053.053 0 1 0-.106 0Z'],
  v: [0.49, 'M.008-.457H.21v.029H.151l.128.328.126-.328H.348v-.029h.136v.029H.438L.263.01H.226L.062-.428H.008Z'],
  '/': [0.33, 'M.037.09.259-.694H.3L.077.09Z'],
};

function outlineRomanNumerals(svg) {
  return svg.replace(/<text\b([^>]*)>([^<]+)<\/text>/g, (_, attributes, label) => {
    const x = attributes.match(/\bx="([^"]+)"/)?.[1];
    const y = attributes.match(/\by="([^"]+)"/)?.[1];
    const size = attributes.match(/\bfont-size="([^"]+)"/)?.[1];
    if (!attributes.includes('notula-romanRoot') || !attributes.includes('text-anchor="start"')
        || x === undefined || y === undefined || size === undefined) {
      throw new Error(`Unexpected text in README asset: ${label}`);
    }
    let advance = 0;
    const paths = Array.from(label, letter => {
      const glyph = roman[letter];
      if (!glyph) throw new Error(`Missing vector outline: ${letter}`);
      const path = `<path transform="translate(${advance.toFixed(3)} 0)" d="${glyph[1]}"/>`;
      advance += glyph[0];
      return path;
    });
    return `<g class="notula-romanRoot" aria-label="${label}" transform="translate(${x} ${y}) scale(${size})">${paths.join('')}</g>`;
  });
}

await mkdir(output, { recursive: true });
for (const [theme, color] of Object.entries(themes)) {
  await writeSvg(`logo-${theme}.svg`, logo(color));
  await writeSvg(`wordmark-${theme}.svg`, wordmark(color));
}
for (const [name, source] of Object.entries({ hero: furElise, pedagogy: prelude20, cadenza: cadenzaShowcase })) {
  const { diagnostics, layout } = compile(source, { standalone: true });
  if (diagnostics.length || layout.systems?.length !== 1) {
    throw new Error(`${name}: expected one system and zero diagnostics. ${JSON.stringify(diagnostics)}`);
  }

  const pxPerSp = width / (layout.width - (layout.minX ?? 0) + 2 * paddingX);
  for (const [theme, color] of Object.entries(themes)) {
    const path = `${name}-${theme}.svg`;
    const svg = outlineRomanNumerals(emitSvg(layout, {
      standalone: true, color, paddingX, pxPerSp,
    }));
    const viewBox = svg.match(/viewBox="([^"]+)"/)?.[1];
    if (!viewBox?.startsWith(`0 0 ${width} `)) {
      throw new Error(`${path}: expected a ${width}px SVG`);
    }
    await writeSvg(path, svg);
    console.log(`${path}  viewBox=${viewBox}  diagnostics=${diagnostics.length}`);
  }
}
