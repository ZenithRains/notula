import type { ScoreIR } from '../ir/types.js';
import { BRAVURA_METRICS } from '../metrics/bravura-metrics.js';
import { chooseGroupStemDirection, layoutBeamGroup } from './beaming.js';
import {
  buildBarlineShapes,
  computeIdealSpace,
  computeSMin,
  computeSpringStep,
  resolveScoreDMin,
  SPACING_CONSTANTS,
} from './spacing.js';
import { buildPreamble, diatonicToStaffStep, PREAMBLE_CONSTANTS } from './staff.js';
import { layoutNoteColumn, layoutRestColumn } from './stems-chords.js';
import {
  shiftItemX,
  type ColumnLayout,
  type DebugColumnInfo,
  type LayoutItem,
  type LayoutOptions,
  type LayoutTree,
} from './types.js';

export function layoutScore(ir: ScoreIR, options: LayoutOptions = {}): LayoutTree {
  const metrics = options.metrics ?? BRAVURA_METRICS;
  const dMin = resolveScoreDMin(ir.minEventDuration);
  const sMin = computeSMin(dMin);

  // Map eventId -> group stem direction for beamed notes
  const beamedStemDir = new Map<string, 'up' | 'down'>();
  const beamedIds = new Set<string>();
  for (const m of ir.measures) {
    const evMap = new Map(m.events.map((e) => [e.id, e] as const));
    for (const bg of m.beamGroups) {
      const noteEvs = bg.eventIds
        .map((id) => evMap.get(id))
        .filter((e): e is Extract<typeof e, { kind: 'notes' }> => e !== undefined && e.kind === 'notes');
      if (noteEvs.length >= 2) {
        const dir = chooseGroupStemDirection(noteEvs, (dp) => diatonicToStaffStep(dp, m.clef));
        for (const ev of noteEvs) {
          beamedIds.add(ev.id);
          beamedStemDir.set(ev.id, dir);
        }
      }
    }
  }

  // Build local ColumnLayout for every event
  const measureColumns: ColumnLayout[][] = ir.measures.map((m) =>
    m.events.map((ev) => {
      if (ev.kind === 'rest') {
        return layoutRestColumn(ev, m.index, metrics);
      }
      return layoutNoteColumn(
        ev,
        m.index,
        m.clef,
        metrics,
        beamedIds.has(ev.id),
        beamedStemDir.get(ev.id)
      );
    })
  );

  // Build horizontal segments (springs & fixed offsets)
  interface SpringSlot {
    readonly index: number; // index into columnPositions
    readonly weight: number;
  }

  const preambleItems: LayoutItem[] = [];
  const columnPositions: Array<{ col: ColumnLayout; x: number; springWidth: number }> = [];
  const springSlots: SpringSlot[] = [];
  const barlinePlacements: Array<{ measureIdx: number; leftX: number; kind: typeof ir.measures[number]['barline'] }> = [];

  let cursorX = 0;

  for (let mIdx = 0; mIdx < ir.measures.length; mIdx++) {
    const m = ir.measures[mIdx]!;
    const cols = measureColumns[mIdx]!;
    const isInitial = mIdx === 0;

    if (m.showClef || m.showKey || m.showTime) {
      const pre = buildPreamble(
        m.clef,
        m.key,
        m.time,
        m.showClef,
        m.showKey,
        m.showTime,
        cursorX,
        isInitial,
        metrics
      );
      preambleItems.push(...pre.items);
      const gap = isInitial
        ? PREAMBLE_CONSTANTS.preambleToFirstNoteGap
        : PREAMBLE_CONSTANTS.inlineChangeToNoteGap;
      cursorX = pre.rightEdgeX + gap;
    } else if (!isInitial) {
      cursorX += SPACING_CONSTANTS.postBarlineGap;
    }

    if (cols.length === 0) {
      cursorX += SPACING_CONSTANTS.emptyMeasureMinWidth;
    } else {
      for (let cIdx = 0; cIdx < cols.length; cIdx++) {
        const col = cols[cIdx]!;
        if (cIdx === 0) {
          const x = cursorX - col.leftExtent;
          const idealW = computeIdealSpace(col.event.duration, dMin, sMin);
          columnPositions.push({ col, x, springWidth: idealW });
        } else {
          const prev = cols[cIdx - 1]!;
          const prevX = columnPositions[columnPositions.length - 1]!.x;
          const step = computeSpringStep(prev, col, dMin, sMin);
          const x = prevX + step.deltaX;
          const slotIdx = columnPositions.length;
          columnPositions.push({ col, x, springWidth: step.springWidth });
          springSlots.push({ index: slotIdx, weight: step.springWidth });
        }
      }

      const lastCol = cols[cols.length - 1]!;
      const lastX = columnPositions[columnPositions.length - 1]!.x;
      const lastDurIdeal = computeIdealSpace(lastCol.event.duration, dMin, sMin);
      const minEndAfterLast = lastX + lastCol.rightExtent + SPACING_CONSTANTS.preBarlineGap;
      // Also reserve trailing space proportional to last note's duration before barline
      cursorX = Math.max(minEndAfterLast, lastX + lastDurIdeal);
    }

    const barInfo = buildBarlineShapes(m.barline, cursorX, metrics);
    barlinePlacements.push({ measureIdx: mIdx, leftX: cursorX, kind: m.barline });
    cursorX = barInfo.rightEdgeX;
  }

  // SPC-05: Block justification stretching (guarded against empty springs & invalid targetWidth)
  let overflowed = false;
  const naturalWidth = cursorX;
  const targetW = options.targetWidth;
  if (targetW !== undefined && Number.isFinite(targetW) && targetW > 0) {
    if (naturalWidth > targetW) {
      overflowed = true;
    } else if (targetW > naturalWidth && springSlots.length > 0) {
      const sumW = springSlots.reduce((acc, s) => acc + s.weight, 0);
      const extra = targetW - naturalWidth;
      if (sumW > 0 && extra > 0) {
        // Track cumulative shift per column index and per measure barline
        const colExtraShift = new Array<number>(columnPositions.length).fill(0);
        let running = 0;
        const slotMap = new Map<number, number>();
        for (const s of springSlots) {
          slotMap.set(s.index, (extra * s.weight) / sumW);
        }

        // Also allocate trailing measure-end spring slightly? Spec says distribute over springs
        for (let i = 0; i < columnPositions.length; i++) {
          running += slotMap.get(i) ?? 0;
          colExtraShift[i] = running;
        }

        // Re-apply shifts to columns and barlines cleanly
        for (let i = 0; i < columnPositions.length; i++) {
          columnPositions[i] = {
            ...columnPositions[i]!,
            x: columnPositions[i]!.x + colExtraShift[i]!,
          };
        }
        // Shift barlines according to last column shift in/before each measure
        for (let bIdx = 0; bIdx < barlinePlacements.length; bIdx++) {
          const mIdx = barlinePlacements[bIdx]!.measureIdx;
          let lastColIdx = -1;
          for (let i = 0; i < columnPositions.length; i++) {
            if (columnPositions[i]!.col.measureIndex <= mIdx) lastColIdx = i;
          }
          const shift = lastColIdx >= 0 ? colExtraShift[lastColIdx]! : 0;
          barlinePlacements[bIdx] = {
            ...barlinePlacements[bIdx]!,
            leftX: barlinePlacements[bIdx]!.leftX + shift,
          };
        }
        // Make final barline outer edge match targetWidth if last measure had columns
        if (barlinePlacements.length > 0 && columnPositions.length > 0) {
          const lastBar = barlinePlacements[barlinePlacements.length - 1]!;
          const built = buildBarlineShapes(lastBar.kind, lastBar.leftX, metrics);
          const rem = targetW - built.rightEdgeX;
          if (rem > 0) {
            barlinePlacements[barlinePlacements.length - 1] = {
              ...lastBar,
              leftX: lastBar.leftX + rem,
            };
          }
        }
      }
    }
  }

  // Compute final totalWidth from last barline's outer right edge
  let totalWidth = cursorX;
  const barlineShapes: LayoutItem[] = [];
  for (const bp of barlinePlacements) {
    const built = buildBarlineShapes(bp.kind, bp.leftX, metrics);
    barlineShapes.push(...built.shapes);
    totalWidth = Math.max(totalWidth, built.rightEdgeX);
  }

  // Staff lines spanning [0, totalWidth]
  const staffThickness = metrics.engravingDefaults.staffLineThickness;
  const staffLines: LayoutItem[] = [-2, -1, 0, 1, 2].map((y) => ({
    kind: 'line',
    x1: 0,
    y1: y,
    x2: totalWidth,
    y2: y,
    thickness: staffThickness,
    role: 'staffLine',
  }));

  // Emit all column items shifted to global X
  const columnsById = new Map<string, { col: ColumnLayout; x: number }>();
  const colItems: LayoutItem[] = [];
  const debugAnchors: Array<{ x: number; y: number; label: string }> = [];
  const debugColumns: DebugColumnInfo[] = [];

  for (const entry of columnPositions) {
    const { col, x, springWidth } = entry;
    columnsById.set(col.event.id, { col, x });

    for (const ll of col.ledgerLines) colItems.push(shiftItemX(ll, x));
    for (const h of col.heads) colItems.push(shiftItemX(h.glyph, x));
    for (const acc of col.accidentals) colItems.push(shiftItemX(acc, x));
    for (const d of col.dots) colItems.push(shiftItemX(d, x));
    if (col.restGlyph) colItems.push(shiftItemX(col.restGlyph, x));
    if (col.unBeamedStem) colItems.push(shiftItemX(col.unBeamedStem, x));
    if (col.unBeamedFlag) colItems.push(shiftItemX(col.unBeamedFlag, x));

    for (const a of col.anchors) {
      debugAnchors.push({ x: a.x + x, y: a.y, label: a.label });
    }
    debugColumns.push({
      eventId: col.event.id,
      time: col.event.beatStart,
      x,
      rodLeft: x + col.leftExtent,
      rodRight: x + col.rightExtent,
      springWidth,
    });
  }

  // Emit beam polygons & beamed stems
  const beamItems: LayoutItem[] = [];
  for (const m of ir.measures) {
    for (const bg of m.beamGroups) {
      const res = layoutBeamGroup(bg, columnsById, metrics);
      beamItems.push(...res.stems, ...res.polygons);
    }
  }

  const allItems: LayoutItem[] = [
    ...staffLines,
    ...barlineShapes,
    ...preambleItems,
    ...colItems,
    ...beamItems,
  ];

  let minY = -2.0 - staffThickness / 2;
  let maxY = 2.0 + staffThickness / 2;
  for (const item of allItems) {
    if (item.kind === 'glyph') {
      minY = Math.min(minY, item.bbox.minY);
      maxY = Math.max(maxY, item.bbox.maxY);
    } else if (item.kind === 'line') {
      const ht = item.thickness / 2;
      minY = Math.min(minY, item.y1 - ht, item.y2 - ht);
      maxY = Math.max(maxY, item.y1 + ht, item.y2 + ht);
    } else {
      for (const pt of item.points) {
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
    }
  }

  return {
    width: totalWidth,
    minY,
    maxY,
    overflowed,
    staffId: 's1',
    items: allItems,
    debug: {
      anchors: debugAnchors,
      columns: debugColumns,
    },
  };
}
