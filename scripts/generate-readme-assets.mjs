import { mkdir, writeFile } from 'node:fs/promises';
import { compile, emitSvg } from '../dist-lib/index.js';
import { furElise, prelude20 } from '../playground/classical-presets.ts';

const output = new URL('../docs/assets/', import.meta.url);
const themes = { light: '#1c1917', dark: '#e7e5e4' };
const width = 840;
const paddingX = 1.8;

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
for (const [name, source] of Object.entries({ hero: furElise, pedagogy: prelude20 })) {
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
    if (/<(?:text|tspan|image|foreignObject)\b|font-family=/.test(svg) || !viewBox?.startsWith(`0 0 ${width} `)) {
      throw new Error(`${path}: expected a font-independent ${width}px SVG`);
    }
    await writeFile(new URL(path, output), `${svg}\n`);
    console.log(`${path}  viewBox=${viewBox}  diagnostics=${diagnostics.length}`);
  }
}
