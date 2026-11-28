export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function clampFinite(value: number | undefined, min: number, max: number): number | undefined {
  return value !== undefined && Number.isFinite(value) ? clamp(value, min, max) : undefined;
}
