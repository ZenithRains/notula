export interface Rational {
  readonly num: number;
  readonly den: number;
}

function gcdBig(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function fromBig(num: bigint, den: bigint): Rational {
  if (den === 0n) {
    throw new RangeError('Rational denominator cannot be zero');
  }
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (n === 0n) {
    return { num: 0, den: 1 };
  }
  const g = gcdBig(n, d);
  n /= g;
  d /= g;
  const numOut = Number(n);
  const denOut = Number(d);
  if (!Number.isSafeInteger(numOut) || !Number.isSafeInteger(denOut)) {
    throw new RangeError('Rational value exceeds safe integer precision');
  }
  return { num: numOut, den: denOut };
}

export function rational(num: number, den = 1): Rational {
  if (!Number.isSafeInteger(num) || !Number.isSafeInteger(den)) {
    throw new RangeError(`Rational expects safe integers, got ${num}/${den}`);
  }
  if (den === 0) {
    throw new RangeError('Rational denominator cannot be zero');
  }
  return fromBig(BigInt(num), BigInt(den));
}

export const ZERO: Rational = { num: 0, den: 1 };
export const ONE: Rational = { num: 1, den: 1 };

export function add(a: Rational, b: Rational): Rational {
  return fromBig(BigInt(a.num) * BigInt(b.den) + BigInt(b.num) * BigInt(a.den), BigInt(a.den) * BigInt(b.den));
}

export function sub(a: Rational, b: Rational): Rational {
  return fromBig(BigInt(a.num) * BigInt(b.den) - BigInt(b.num) * BigInt(a.den), BigInt(a.den) * BigInt(b.den));
}

export function mul(a: Rational, b: Rational): Rational {
  return fromBig(BigInt(a.num) * BigInt(b.num), BigInt(a.den) * BigInt(b.den));
}

export function div(a: Rational, b: Rational): Rational {
  if (b.num === 0) {
    throw new RangeError('Division by zero Rational');
  }
  return fromBig(BigInt(a.num) * BigInt(b.den), BigInt(a.den) * BigInt(b.num));
}

export function cmp(a: Rational, b: Rational): -1 | 0 | 1 {
  const lhs = BigInt(a.num) * BigInt(b.den);
  const rhs = BigInt(b.num) * BigInt(a.den);
  if (lhs < rhs) return -1;
  if (lhs > rhs) return 1;
  return 0;
}

export function eq(a: Rational, b: Rational): boolean {
  return a.num === b.num && a.den === b.den;
}

export function minR(a: Rational, b: Rational): Rational {
  return cmp(a, b) <= 0 ? a : b;
}

export function maxR(a: Rational, b: Rational): Rational {
  return cmp(a, b) >= 0 ? a : b;
}

export function toNumber(r: Rational): number {
  return r.num / r.den;
}
