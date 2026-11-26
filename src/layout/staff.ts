import type { ClefName } from '../dsl/ast.js';
import type { KeySignatureIR, TimeSignatureIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { makeGlyphBox, type GlyphBox, type LineShape, type PositionedHead } from './types.js';

interface ClefSpec {
  readonly glyphName: SmuflGlyphName;
  readonly refStaffStep: number;
  readonly refDiatonicPitch: number;
}

export const CLEF_SPECS: Readonly<Record<ClefName, ClefSpec>> = {
  treble: { glyphName: 'gClef', refStaffStep: -2, refDiatonicPitch: 32 }, // G4 on line 2
  bass: { glyphName: 'fClef', refStaffStep: 2, refDiatonicPitch: 24 },    // F3 on line 4
  alto: { glyphName: 'cClef', refStaffStep: 0, refDiatonicPitch: 28 },    // C4 on line 3
  tenor: { glyphName: 'cClef', refStaffStep: 2, refDiatonicPitch: 28 },   // C4 on line 4
};

// STAFF-03: 7 sharps & 7 flats staffStep templates for all 4 clefs
export const KEY_SHARP_STEPS: Readonly<Record<ClefName, readonly number[]>> = {
  treble: [4, 1, 5, 2, -1, 3, 0],
  bass: [2, -1, 3, 0, -3, 1, -2],
  alto: [3, 0, 4, 1, -2, 2, -1],
  tenor: [-2, 2, -1, 3, 0, 4, 1],
};

export const KEY_FLAT_STEPS: Readonly<Record<ClefName, readonly number[]>> = {
  treble: [0, 3, -1, 2, -2, 1, -3],
  bass: [-2, 1, -3, 0, -4, -1, -5],
  alto: [-1, 2, -2, 1, -3, 0, -4],
  tenor: [1, 4, 0, 3, -1, 2, -2],
};

export const PREAMBLE_CONSTANTS = {
  clefLeftPad: 0.75,
  compactClefLeftPad: 0.4,
  clefToKeyGap: 0.75,
  toTimeSigGap: 0.85,
  keyAccidentalGap: 0.25,
  timeDigitGap: 0.08,
  preambleToFirstNoteGap: 1.25,
  compactPreambleToFirstNoteGap: 0.7,
  inlineBarToChangeGap: 0.6,
  inlineChangeToNoteGap: 1.0,
} as const;

export function diatonicToStaffStep(diatonicPitch: number, clef: ClefName): number {
  const spec = CLEF_SPECS[clef];
  return spec.refStaffStep + (diatonicPitch - spec.refDiatonicPitch);
}

function digitGlyphName(ch: string): SmuflGlyphName {
  return `timeSig${ch}` as SmuflGlyphName;
}

function layoutTimeNumber(
  num: number,
  y: number,
  metrics: SmuflMetrics
): { glyphs: GlyphBox[]; inkMinX: number; inkMaxX: number } {
  const digits = String(num).split('');
  const glyphs: GlyphBox[] = [];
  let cursorX = 0;
  let inkMinX = Infinity;
  let inkMaxX = -Infinity;

  for (let i = 0; i < digits.length; i++) {
    const gName = digitGlyphName(digits[i]!);
    const g = makeGlyphBox(gName, cursorX, y, 'timeSig', metrics);
    // Align left ink to cursorX by offsetting -bBoxSW[0]
    const shifted = makeGlyphBox(gName, cursorX - metrics.glyphs[gName].bBoxSW[0], y, 'timeSig', metrics);
    glyphs.push(shifted);
    inkMinX = Math.min(inkMinX, shifted.bbox.minX);
    inkMaxX = Math.max(inkMaxX, shifted.bbox.maxX);
    cursorX = shifted.bbox.maxX + PREAMBLE_CONSTANTS.timeDigitGap;
    void g;
  }

  return { glyphs, inkMinX, inkMaxX };
}

export function buildPreamble(
  clef: ClefName,
  key: KeySignatureIR,
  time: TimeSignatureIR,
  showClef: boolean,
  showKey: boolean,
  showTime: boolean,
  startX: number,
  isInitial: boolean,
  metrics: SmuflMetrics,
  compact = false
): { items: GlyphBox[]; rightEdgeX: number } {
  const items: GlyphBox[] = [];
  const leftPad = compact ? PREAMBLE_CONSTANTS.compactClefLeftPad : PREAMBLE_CONSTANTS.clefLeftPad;
  let cursorX = startX + (isInitial ? leftPad : PREAMBLE_CONSTANTS.inlineBarToChangeGap);
  let hasPlacedAny = false;
  let rightEdgeX = startX;

  if (showClef) {
    const spec = CLEF_SPECS[clef];
    const m = metrics.glyphs[spec.glyphName];
    const originX = cursorX - m.bBoxSW[0];
    const g = makeGlyphBox(spec.glyphName, originX, spec.refStaffStep * 0.5, 'clef', metrics);
    items.push(g);
    rightEdgeX = g.bbox.maxX;
    cursorX = rightEdgeX;
    hasPlacedAny = true;
  }

  if (showKey && key.fifths !== 0) {
    if (hasPlacedAny) {
      cursorX += PREAMBLE_CONSTANTS.clefToKeyGap;
    }
    const isSharp = key.fifths > 0;
    const count = Math.min(7, Math.abs(key.fifths));
    const steps = isSharp ? KEY_SHARP_STEPS[clef] : KEY_FLAT_STEPS[clef];
    const gName: SmuflGlyphName = isSharp ? 'accidentalSharp' : 'accidentalFlat';
    const m = metrics.glyphs[gName];

    for (let i = 0; i < count; i++) {
      const originX = cursorX - m.bBoxSW[0];
      const g = makeGlyphBox(gName, originX, steps[i]! * 0.5, 'keyAccidental', metrics);
      items.push(g);
      rightEdgeX = g.bbox.maxX;
      cursorX = rightEdgeX + PREAMBLE_CONSTANTS.keyAccidentalGap;
    }
    cursorX = rightEdgeX;
    hasPlacedAny = true;
  }

  if (showTime) {
    if (hasPlacedAny) {
      cursorX += PREAMBLE_CONSTANTS.toTimeSigGap;
    }
    const top = layoutTimeNumber(time.numerator, 1.0, metrics);
    const bot = layoutTimeNumber(time.denominator, -1.0, metrics);
    const topW = top.inkMaxX - top.inkMinX;
    const botW = bot.inkMaxX - bot.inkMinX;
    const slotW = Math.max(topW, botW);
    const slotCenter = cursorX + slotW / 2;

    const topShift = slotCenter - (top.inkMinX + top.inkMaxX) / 2;
    const botShift = slotCenter - (bot.inkMinX + bot.inkMaxX) / 2;

    for (const g of top.glyphs) {
      const placed = makeGlyphBox(g.glyphName, g.x + topShift, g.y, 'timeSig', metrics);
      items.push(placed);
      rightEdgeX = Math.max(rightEdgeX, placed.bbox.maxX);
    }
    for (const g of bot.glyphs) {
      const placed = makeGlyphBox(g.glyphName, g.x + botShift, g.y, 'timeSig', metrics);
      items.push(placed);
      rightEdgeX = Math.max(rightEdgeX, placed.bbox.maxX);
    }
  }

  return { items, rightEdgeX };
}

export interface SyncPreambleInput {
  readonly clef: ClefName;
  readonly key: KeySignatureIR;
  readonly time: TimeSignatureIR;
  readonly showClef: boolean;
  readonly showKey: boolean;
  readonly showTime: boolean;
}

/**
 * GRAND-01: Synchronized multi-staff preamble column alignment.
 */
export function buildSynchronizedPreamble(
  inputs: readonly SyncPreambleInput[],
  startX: number,
  useSystemStartPad: boolean,
  metrics: SmuflMetrics,
  compact = false
): { perStaffItems: GlyphBox[][]; rightEdgeX: number } {
  const n = inputs.length;
  const perStaffItems: GlyphBox[][] = Array.from({ length: n }, () => []);
  const anyShowClef = inputs.some((s) => s.showClef);
  const anyShowKey = inputs.some((s) => s.showKey && s.key.fifths !== 0);
  const anyShowTime = inputs.some((s) => s.showTime);

  if (!anyShowClef && !anyShowKey && !anyShowTime) {
    return { perStaffItems, rightEdgeX: startX };
  }

  const leftPad = compact ? PREAMBLE_CONSTANTS.compactClefLeftPad : PREAMBLE_CONSTANTS.clefLeftPad;
  let cursorX = startX + (useSystemStartPad ? leftPad : PREAMBLE_CONSTANTS.inlineBarToChangeGap);
  let hasPlacedAny = false;
  let rightEdgeX = startX;

  if (anyShowClef) {
    let maxClefRight = cursorX;
    for (let s = 0; s < n; s++) {
      const inp = inputs[s]!;
      if (!inp.showClef) continue;
      const spec = CLEF_SPECS[inp.clef];
      const m = metrics.glyphs[spec.glyphName];
      const originX = cursorX - m.bBoxSW[0];
      const g = makeGlyphBox(spec.glyphName, originX, spec.refStaffStep * 0.5, 'clef', metrics);
      perStaffItems[s]!.push(g);
      maxClefRight = Math.max(maxClefRight, g.bbox.maxX);
    }
    rightEdgeX = Math.max(rightEdgeX, maxClefRight);
    cursorX = maxClefRight;
    hasPlacedAny = true;
  }

  if (anyShowKey) {
    if (hasPlacedAny) {
      cursorX += PREAMBLE_CONSTANTS.clefToKeyGap;
    }
    let maxKeyRight = cursorX;
    for (let s = 0; s < n; s++) {
      const inp = inputs[s]!;
      if (!inp.showKey || inp.key.fifths === 0) continue;
      const isSharp = inp.key.fifths > 0;
      const count = Math.min(7, Math.abs(inp.key.fifths));
      const steps = isSharp ? KEY_SHARP_STEPS[inp.clef] : KEY_FLAT_STEPS[inp.clef];
      const gName: SmuflGlyphName = isSharp ? 'accidentalSharp' : 'accidentalFlat';
      const m = metrics.glyphs[gName];
      let kx = cursorX;
      for (let i = 0; i < count; i++) {
        const originX = kx - m.bBoxSW[0];
        const g = makeGlyphBox(gName, originX, steps[i]! * 0.5, 'keyAccidental', metrics);
        perStaffItems[s]!.push(g);
        maxKeyRight = Math.max(maxKeyRight, g.bbox.maxX);
        kx = g.bbox.maxX + PREAMBLE_CONSTANTS.keyAccidentalGap;
      }
    }
    rightEdgeX = Math.max(rightEdgeX, maxKeyRight);
    cursorX = maxKeyRight;
    hasPlacedAny = true;
  }

  if (anyShowTime) {
    if (hasPlacedAny) {
      cursorX += PREAMBLE_CONSTANTS.toTimeSigGap;
    }
    const perStaffTime = inputs.map((inp) => {
      if (!inp.showTime) return null;
      const top = layoutTimeNumber(inp.time.numerator, 1.0, metrics);
      const bot = layoutTimeNumber(inp.time.denominator, -1.0, metrics);
      const topW = top.inkMaxX - top.inkMinX;
      const botW = bot.inkMaxX - bot.inkMinX;
      return { top, bot, slotW: Math.max(topW, botW) };
    });

    const maxSlotW = Math.max(...perStaffTime.map((t) => t?.slotW ?? 0));
    const slotCenter = cursorX + maxSlotW / 2;

    for (let s = 0; s < n; s++) {
      const t = perStaffTime[s];
      if (!t) continue;
      const topShift = slotCenter - (t.top.inkMinX + t.top.inkMaxX) / 2;
      const botShift = slotCenter - (t.bot.inkMinX + t.bot.inkMaxX) / 2;
      for (const g of t.top.glyphs) {
        const placed = makeGlyphBox(g.glyphName, g.x + topShift, g.y, 'timeSig', metrics);
        perStaffItems[s]!.push(placed);
        rightEdgeX = Math.max(rightEdgeX, placed.bbox.maxX);
      }
      for (const g of t.bot.glyphs) {
        const placed = makeGlyphBox(g.glyphName, g.x + botShift, g.y, 'timeSig', metrics);
        perStaffItems[s]!.push(placed);
        rightEdgeX = Math.max(rightEdgeX, placed.bbox.maxX);
      }
    }
  }

  return { perStaffItems, rightEdgeX };
}

const MAX_LEDGER_STEPS = 36; // 16 ledger lines per side

export function buildLedgerLines(
  heads: readonly PositionedHead[],
  metrics: SmuflMetrics,
  color?: string,
  highlightTag?: string
): LineShape[] {
  if (heads.length === 0) return [];
  const ext = metrics.engravingDefaults.legerLineExtension;
  const thickness = metrics.engravingDefaults.legerLineThickness;
  const lines: LineShape[] = [];

  let minStep = Infinity;
  let maxStep = -Infinity;
  for (const h of heads) {
    if (h.staffStep < minStep) minStep = h.staffStep;
    if (h.staffStep > maxStep) maxStep = h.staffStep;
  }

  if (maxStep >= 6) {
    const cappedMax = Math.min(MAX_LEDGER_STEPS, maxStep);
    const topEven = cappedMax % 2 === 0 ? cappedMax : cappedMax - 1;
    for (let s = 6; s <= topEven; s += 2) {
      let headMinX = Infinity;
      let headMaxX = -Infinity;
      for (const h of heads) {
        if (h.staffStep >= s) {
          headMinX = Math.min(headMinX, h.glyph.bbox.minX);
          headMaxX = Math.max(headMaxX, h.glyph.bbox.maxX);
        }
      }
      if (Number.isFinite(headMinX) && Number.isFinite(headMaxX)) {
        lines.push({
          kind: 'line',
          x1: headMinX - ext,
          y1: s * 0.5,
          x2: headMaxX + ext,
          y2: s * 0.5,
          thickness,
          role: 'ledgerLine',
          color,
          highlightTag,
        });
      }
    }
  }

  if (minStep <= -6) {
    const cappedMin = Math.max(-MAX_LEDGER_STEPS, minStep);
    const botEven = cappedMin % 2 === 0 ? cappedMin : cappedMin + 1;
    for (let s = -6; s >= botEven; s -= 2) {
      let headMinX = Infinity;
      let headMaxX = -Infinity;
      for (const h of heads) {
        if (h.staffStep <= s) {
          headMinX = Math.min(headMinX, h.glyph.bbox.minX);
          headMaxX = Math.max(headMaxX, h.glyph.bbox.maxX);
        }
      }
      if (Number.isFinite(headMinX) && Number.isFinite(headMaxX)) {
        lines.push({
          kind: 'line',
          x1: headMinX - ext,
          y1: s * 0.5,
          x2: headMaxX + ext,
          y2: s * 0.5,
          thickness,
          role: 'ledgerLine',
          color,
          highlightTag,
        });
      }
    }
  }

  return lines;
}
