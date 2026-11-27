import type { ClefName } from '../dsl/ast.js';
import type { KeySignatureIR, TimeSignatureIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { makeGlyphBox, type GlyphBox, type LineShape, type PositionedHead } from './types.js';

export type BaseClefName = 'treble' | 'bass' | 'alto' | 'tenor';

interface ClefSpec {
  readonly glyphName: SmuflGlyphName;
  readonly baseClef: BaseClefName;
  readonly refStaffStep: number;
  readonly refDiatonicPitch: number;
}

export const CLEF_SPECS: Readonly<Record<ClefName, ClefSpec>> = {
  treble: { glyphName: 'gClef', baseClef: 'treble', refStaffStep: -2, refDiatonicPitch: 32 },       // G4 on line 2
  treble_8: { glyphName: 'gClef8vb', baseClef: 'treble', refStaffStep: -2, refDiatonicPitch: 25 },  // G3 on line 2
  'treble^8': { glyphName: 'gClef8va', baseClef: 'treble', refStaffStep: -2, refDiatonicPitch: 39 }, // G5 on line 2
  bass: { glyphName: 'fClef', baseClef: 'bass', refStaffStep: 2, refDiatonicPitch: 24 },           // F3 on line 4
  bass_8: { glyphName: 'fClef8vb', baseClef: 'bass', refStaffStep: 2, refDiatonicPitch: 17 },      // F2 on line 4
  'bass^8': { glyphName: 'fClef8va', baseClef: 'bass', refStaffStep: 2, refDiatonicPitch: 31 },    // F4 on line 4
  alto: { glyphName: 'cClef', baseClef: 'alto', refStaffStep: 0, refDiatonicPitch: 28 },           // C4 on line 3
  tenor: { glyphName: 'cClef', baseClef: 'tenor', refStaffStep: 2, refDiatonicPitch: 28 },         // C4 on line 4
};

// STAFF-03: 7 sharps & 7 flats staffStep templates for all 4 base clefs
export const KEY_SHARP_STEPS: Readonly<Record<BaseClefName, readonly number[]>> = {
  treble: [4, 1, 5, 2, -1, 3, 0],
  bass: [2, -1, 3, 0, -3, 1, -2],
  alto: [3, 0, 4, 1, -2, 2, -1],
  tenor: [-2, 2, -1, 3, 0, 4, 1],
};

export const KEY_FLAT_STEPS: Readonly<Record<BaseClefName, readonly number[]>> = {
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
  keyCancelGroupGap: 0.35,
  timeDigitGap: 0.08,
  preambleToFirstNoteGap: 1.25,
  compactPreambleToFirstNoteGap: 0.7,
  inlineBarToChangeGap: 0.6,
  inlineChangeToNoteGap: 1.0,
} as const;

export interface KeyGlyphSlot {
  readonly glyphName: SmuflGlyphName;
  readonly staffStep: number;
  readonly gapBefore: number;
}

function appendKeyAccidentalGroup(
  out: KeyGlyphSlot[],
  glyphName: SmuflGlyphName,
  steps: readonly number[],
  fromIdx: number,
  toIdx: number,
  firstGap: number
): void {
  for (let i = fromIdx; i < toIdx; i++) {
    out.push({
      glyphName,
      staffStep: steps[i]!,
      gapBefore: i === fromIdx ? firstGap : PREAMBLE_CONSTANTS.keyAccidentalGap,
    });
  }
}

/**
 * STAFF-07: Build the ordered key signature glyph sequence for initial display
 * or key-signature transitions (including cancellation naturals).
 */
export function buildKeySignatureGlyphSequence(
  clef: ClefName,
  key: KeySignatureIR,
  previousKey?: KeySignatureIR,
  metrics?: SmuflMetrics
): KeyGlyphSlot[] {
  void metrics;
  const baseClef = CLEF_SPECS[clef].baseClef;
  const newF = Math.max(-7, Math.min(7, Math.trunc(key.fifths)));
  const oldF = previousKey ? Math.max(-7, Math.min(7, Math.trunc(previousKey.fifths))) : newF;
  const slots: KeyGlyphSlot[] = [];

  if (!previousKey || oldF === newF || oldF === 0) {
    if (newF === 0) return slots;
    const isSharp = newF > 0;
    const steps = isSharp ? KEY_SHARP_STEPS[baseClef] : KEY_FLAT_STEPS[baseClef];
    const gName: SmuflGlyphName = isSharp ? 'accidentalSharp' : 'accidentalFlat';
    appendKeyAccidentalGroup(slots, gName, steps, 0, Math.abs(newF), 0);
    return slots;
  }

  const oldIsSharp = oldF > 0;
  const oldSteps = oldIsSharp ? KEY_SHARP_STEPS[baseClef] : KEY_FLAT_STEPS[baseClef];
  const oldAbs = Math.abs(oldF);

  if (newF === 0) {
    appendKeyAccidentalGroup(slots, 'accidentalNatural', oldSteps, 0, oldAbs, 0);
    return slots;
  }

  const newIsSharp = newF > 0;
  const newSteps = newIsSharp ? KEY_SHARP_STEPS[baseClef] : KEY_FLAT_STEPS[baseClef];
  const newGlyph: SmuflGlyphName = newIsSharp ? 'accidentalSharp' : 'accidentalFlat';
  const newAbs = Math.abs(newF);

  if (oldF * newF < 0) {
    // Cross-family transition: cancel all old accidentals, then place new key accidentals
    appendKeyAccidentalGroup(slots, 'accidentalNatural', oldSteps, 0, oldAbs, 0);
    appendKeyAccidentalGroup(
      slots,
      newGlyph,
      newSteps,
      0,
      newAbs,
      PREAMBLE_CONSTANTS.keyCancelGroupGap
    );
    return slots;
  }

  if (newAbs < oldAbs) {
    // Same-family reduction: retained accidentals first, then cancel removed positions
    appendKeyAccidentalGroup(slots, newGlyph, newSteps, 0, newAbs, 0);
    appendKeyAccidentalGroup(
      slots,
      'accidentalNatural',
      oldSteps,
      newAbs,
      oldAbs,
      PREAMBLE_CONSTANTS.keyCancelGroupGap
    );
    return slots;
  }

  // Same-family expansion: new accidentals only
  appendKeyAccidentalGroup(slots, newGlyph, newSteps, 0, newAbs, 0);
  return slots;
}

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

interface TimeSigRow {
  readonly glyphs: GlyphBox[];
  readonly inkMinX: number;
  readonly inkMaxX: number;
}

function layoutTimeSignature(
  time: TimeSignatureIR,
  metrics: SmuflMetrics
): { rows: TimeSigRow[]; slotW: number } {
  if (time.symbol === 'common' || time.symbol === 'cut') {
    const gName: SmuflGlyphName =
      time.symbol === 'common' ? 'timeSigCommon' : 'timeSigCutCommon';
    const gm = metrics.glyphs[gName];
    const g = makeGlyphBox(gName, -gm.bBoxSW[0], 0, 'timeSig', metrics);
    return {
      rows: [{ glyphs: [g], inkMinX: g.bbox.minX, inkMaxX: g.bbox.maxX }],
      slotW: gm.width,
    };
  }
  const top = layoutTimeNumber(time.numerator, 1.0, metrics);
  const bot = layoutTimeNumber(time.denominator, -1.0, metrics);
  const topW = top.inkMaxX - top.inkMinX;
  const botW = bot.inkMaxX - bot.inkMinX;
  return { rows: [top, bot], slotW: Math.max(topW, botW) };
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
  compact = false,
  previousKey?: KeySignatureIR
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

  const keySeq = showKey
    ? buildKeySignatureGlyphSequence(clef, key, previousKey, metrics)
    : [];
  if (keySeq.length > 0) {
    if (hasPlacedAny) {
      cursorX += PREAMBLE_CONSTANTS.clefToKeyGap;
    }
    let kx = cursorX;
    for (let i = 0; i < keySeq.length; i++) {
      const slot = keySeq[i]!;
      if (i > 0) kx += slot.gapBefore;
      const m = metrics.glyphs[slot.glyphName];
      const originX = kx - m.bBoxSW[0];
      const g = makeGlyphBox(slot.glyphName, originX, slot.staffStep * 0.5, 'keyAccidental', metrics);
      items.push(g);
      rightEdgeX = g.bbox.maxX;
      kx = rightEdgeX;
    }
    cursorX = rightEdgeX;
    hasPlacedAny = true;
  }

  if (showTime) {
    if (hasPlacedAny) {
      cursorX += PREAMBLE_CONSTANTS.toTimeSigGap;
    }
    const ts = layoutTimeSignature(time, metrics);
    const slotCenter = cursorX + ts.slotW / 2;

    for (const row of ts.rows) {
      const shift = slotCenter - (row.inkMinX + row.inkMaxX) / 2;
      for (const g of row.glyphs) {
        const placed = makeGlyphBox(g.glyphName, g.x + shift, g.y, 'timeSig', metrics);
        items.push(placed);
        rightEdgeX = Math.max(rightEdgeX, placed.bbox.maxX);
      }
    }
  }

  return { items, rightEdgeX };
}

export interface SyncPreambleInput {
  readonly clef: ClefName;
  readonly key: KeySignatureIR;
  readonly previousKey?: KeySignatureIR;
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
  const keySeqs = inputs.map((s) =>
    s.showKey ? buildKeySignatureGlyphSequence(s.clef, s.key, s.previousKey, metrics) : []
  );
  const anyShowClef = inputs.some((s) => s.showClef);
  const anyShowKey = keySeqs.some((seq) => seq.length > 0);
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
      const seq = keySeqs[s]!;
      if (seq.length === 0) continue;
      let kx = cursorX;
      for (let i = 0; i < seq.length; i++) {
        const slot = seq[i]!;
        if (i > 0) kx += slot.gapBefore;
        const m = metrics.glyphs[slot.glyphName];
        const originX = kx - m.bBoxSW[0];
        const g = makeGlyphBox(slot.glyphName, originX, slot.staffStep * 0.5, 'keyAccidental', metrics);
        perStaffItems[s]!.push(g);
        maxKeyRight = Math.max(maxKeyRight, g.bbox.maxX);
        kx = g.bbox.maxX;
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
    const perStaffTime = inputs.map((inp) =>
      inp.showTime ? layoutTimeSignature(inp.time, metrics) : null
    );

    const maxSlotW = Math.max(...perStaffTime.map((t) => t?.slotW ?? 0));
    const slotCenter = cursorX + maxSlotW / 2;

    for (let s = 0; s < n; s++) {
      const t = perStaffTime[s];
      if (!t) continue;
      for (const row of t.rows) {
        const shift = slotCenter - (row.inkMinX + row.inkMaxX) / 2;
        for (const g of row.glyphs) {
          const placed = makeGlyphBox(g.glyphName, g.x + shift, g.y, 'timeSig', metrics);
          perStaffItems[s]!.push(placed);
          rightEdgeX = Math.max(rightEdgeX, placed.bbox.maxX);
        }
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
  highlightTag?: string,
  sourceId?: string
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
          sourceId,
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
          sourceId,
        });
      }
    }
  }

  return lines;
}
