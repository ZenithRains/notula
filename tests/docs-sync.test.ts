import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import releaseManifest from '../.release-please-manifest.json';
import obsidianManifest from '../examples/obsidian-plugin/manifest.json';
import pkg from '../package.json';
import { BRAVURA_GLYPH_PATHS } from '../src/metrics/bravura-glyph-paths.js';

function readText(file: string): string {
  return readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
}

it('keeps the package and Obsidian release versions in sync', () => {
  expect(obsidianManifest.version).toBe(pkg.version);
  expect(releaseManifest['.']).toBe(pkg.version);
  expect(readText('docs/OBSIDIAN_RELEASE_CHECKLIST.md'))
    .toContain(`\`${pkg.version}\`. <!-- x-release-please-version -->`);
});

it.each(['llms.txt', 'docs/INTEGRATIONS.md'])('lists every package entry point in %s', (file) => {
  const doc = readText(file);
  for (const subpath of Object.keys(pkg.exports)) {
    const entryPoint = subpath === '.' ? pkg.name : pkg.name + subpath.slice(1);
    expect(doc).toContain(`\`${entryPoint}\``);
  }
});

it.each(['llms.txt', 'docs/SYNTAX.md'])('lists the supported base durations and dynamics in %s', (file) => {
  // Read the private parser sets and the AST union from source.
  const parser = readText('src/dsl/parser.ts');
  const ast = readText('src/dsl/ast.ts');
  const parserSets = Object.fromEntries(Array.from(parser.matchAll(
    /\bconst (VALID_BASE_DENS|STEADY_DYNAMICS|ALL_DYNAMICS)\s*=\s*new Set(?:<[^>]+>)?\(\[([^\]]+)\]/g,
  ), ([, name, values]) => [name, values]));
  const durations = parserSets.VALID_BASE_DENS?.match(/\d+/g) ?? [];
  const dynamicUnion = ast.match(/\btype DynamicKind\s*=\s*([^;]+);/)?.[1] ?? '';
  const dynamicList = parserSets.ALL_DYNAMICS?.replace('...STEADY_DYNAMICS', parserSets.STEADY_DYNAMICS ?? '') ?? '';
  const dynamics = Array.from(dynamicList.matchAll(/'([a-z]+)'/g), ([, name]) => name);
  const astDynamics = Array.from(dynamicUnion.matchAll(/'([a-z]+)'/g), ([, name]) => name);
  expect(durations, 'VALID_BASE_DENS').not.toHaveLength(0);
  expect(dynamics, 'ALL_DYNAMICS').not.toHaveLength(0);
  expect(new Set(dynamics)).toEqual(new Set(astDynamics));

  const doc = readText(file);
  const documentedDurations = doc.match(/\bBase durations are `([^`]+)`/)?.[1]?.trim().split(/\s+/);
  const documentedDynamics = doc.match(/\bDynamics are `([^`]+)`/)?.[1]?.trim().split(/\s+/);
  expect(documentedDurations).toEqual(durations);
  expect(documentedDynamics).toEqual(dynamics.map(name => `\\${name}`));
});

it('credits the current number of Bravura glyph paths', () => {
  expect(readText('THIRD_PARTY_NOTICES.md'))
    .toContain(`${BRAVURA_GLYPH_PATHS.glyphCount} Bravura SMuFL glyphs`);
});

it.each([
  'README.md',
  'README.zh-CN.md',
  'docs/INTEGRATIONS.md',
  'docs/SYNTAX.md',
  'llms.txt',
  'examples/obsidian-plugin/README.md',
])('keeps versioned Notula tarball filenames out of %s', (file) => {
  expect(readText(file)).not.toMatch(/\bnotula-\d+\.\d+\.\d+\.tgz\b/);
});
