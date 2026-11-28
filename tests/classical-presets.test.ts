import { describe, expect, it } from 'vitest';
import { cadenzaShowcase, furElise, moonlight, prelude20, raindrop } from '../playground/classical-presets.js';
import { compile } from '../src/index.js';
import { checkScoreInvariants } from './helpers/invariants.js';

describe('classical playground presets', () => {
  it.each([
    ['33 Für Elise', furElise],
    ['34 Prelude in C minor', prelude20],
    ['35 Moonlight Sonata', moonlight],
    ['36 Raindrop Prelude', raindrop],
    ['37 Expressive Cadenza Showcase', cadenzaShowcase],
  ])('%s compiles and passes score invariants', (label, source) => {
    expect(compile(source).diagnostics).toEqual([]);
    const { p0, p1 } = checkScoreInvariants(source, { standalone: true }, { label });
    expect([...p0, ...p1]).toEqual([]);
  });
});
