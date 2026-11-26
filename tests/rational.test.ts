import { describe, expect, it } from 'vitest';
import { add, cmp, div, eq, mul, ONE, rational, sub, ZERO } from '../src/core/rational.js';

describe('Rational arithmetic (IR-01)', () => {
  it('reduces fractions and normalizes signs and zero', () => {
    expect(rational(2, 4)).toEqual({ num: 1, den: 2 });
    expect(rational(3, -6)).toEqual({ num: -1, den: 2 });
    expect(rational(0, -8)).toEqual(ZERO);
    expect(rational(-4, -4)).toEqual(ONE);
  });

  it('rejects zero denominator and non-integers', () => {
    expect(() => rational(1, 0)).toThrow(RangeError);
    expect(() => rational(1.5, 2)).toThrow(RangeError);
    expect(() => div(ONE, ZERO)).toThrow(RangeError);
  });

  it('performs exact dotted-duration arithmetic without floating-point drift', () => {
    const dottedQuarter = mul(rational(1, 4), rational(3, 2)); // 3/8
    const eighth = rational(1, 8);
    const half = rational(1, 2);
    const total = add(add(dottedQuarter, eighth), half);
    expect(eq(total, ONE)).toBe(true);
    expect(sub(total, rational(1, 4))).toEqual(rational(3, 4));
    expect(cmp(dottedQuarter, half)).toBe(-1);
  });
});
