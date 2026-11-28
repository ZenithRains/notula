export function isSafeCssColor(value: unknown): value is string {
  return typeof value === 'string' &&
    /^(?:[a-z]{3,20}|#[\da-f]{3}(?:[\da-f]|[\da-f]{3}|[\da-f]{5})?|(?:rgb|hsl)a?\([\d., %/]+\)|var\(--[\w-]+\))$/i.test(value);
}
