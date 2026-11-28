export function clampFinite(value: number | undefined, min: number, max: number): number | undefined {
  return value !== undefined && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : undefined;
}
