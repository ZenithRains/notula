export function sanitizeXmlChars(str: string): string {
  // Unicode mode preserves valid surrogate pairs while removing lone surrogates.
  return str.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Bidi_Control}\ud800-\udfff\ufffe-\uffff]/gu, '');
}
