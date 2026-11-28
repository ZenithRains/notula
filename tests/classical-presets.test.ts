import { describe, expect, it } from 'vitest';
import {
  cadenzaShowcase, furElise, liebestraumCadenza, moonlight, pathetiqueGrave, prelude20, rachmaninoffPrelude, raindrop,
} from '../playground/classical-presets.js';
import { compile } from '../src/index.js';
import { checkScoreInvariants } from './helpers/invariants.js';

describe('classical playground presets', () => {
  it.each([
    ['33 Für Elise', furElise],
    ['34 Prelude in C minor', prelude20],
    ['35 Moonlight Sonata', moonlight],
    ['36 Raindrop Prelude', raindrop],
    ['37 Expressive Cadenza Showcase', cadenzaShowcase],
    ['38 Pathétique, Grave', pathetiqueGrave],
    ['39 Liebestraum No. 3, first cadenza', liebestraumCadenza],
    ['40 Rachmaninoff Prelude, Tempo primo', rachmaninoffPrelude],
  ])('%s compiles and passes score invariants', (label, source) => {
    const { diagnostics, layout } = compile(source);
    expect(diagnostics).toEqual([]);
    expect([1, 2]).toContain(layout.systems?.length);
    const { p0, p1 } = checkScoreInvariants(source, { standalone: true }, { label });
    expect([...p0, ...p1]).toEqual([]);
  });
});

describe('showcase engravings at the README widths', () => {
  it.each([
    ['Pathétique', pathetiqueGrave, 140, [[0, 1], [2, 3]]],
    ['Liebestraum', liebestraumCadenza, 140, [[0, 1], [2]]],
    ['Rachmaninoff Prelude', rachmaninoffPrelude, 90, [[0, 1], [2, 3]]],
  ] as const)('%s fits the expected systems and passes score invariants', (label, source, maxWidth, measuresBySystem) => {
    const options = { standalone: true, maxWidth };
    const { diagnostics, layout } = compile(source, options);
    expect(diagnostics).toEqual([]);
    expect(layout.systems?.map(system => system.measureIndices)).toEqual(measuresBySystem);
    expect(layout.overflowed).toBe(false);
    const { p0, p1 } = checkScoreInvariants(source, options, { label });
    expect([...p0, ...p1]).toEqual([]);
  });
});
