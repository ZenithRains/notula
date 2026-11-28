import { cmp, type Rational } from '../core/rational.js';
import type {
  ArticulationIR,
  ArticulationKind,
  DynamicIR,
  DynamicKind,
  MarkPlacement,
  OrnamentIR,
  OrnamentKind,
  PedalMarkIR,
} from '../ir/types.js';
import type { GlyphMetric, SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import {
  collectObstacleBoxes,
  getItemBBox,
  overlapYRangeAtX,
  resolveHighlightColor,
} from './annotations.js';
import {
  makeGlyphBox,
  type BBox,
  type ColumnLayout,
  type DynamicLocalSpec,
  type GlyphBox,
  type LayoutItem,
  type LineShape,
} from './types.js';

export const ARTICULATION_CONSTANTS = {
  staccatoGap: 0.40,
  tenutoGap: 0.40,
  stackGap: 0.30,
  staffLineClearance: 0.12,
  accentGap: 0.45,
  marcatoGap: 0.50,
  ornamentGap: 0.50,
  fermataGap: 0.55,
  dynamicGap: 0.65,
  dynamicHorizontalGap: 0.45,
} as const;

export const HAIRPIN_CONSTANTS = {
  aperture: 1.0,
  halfAperture: 0.5,
  dynGap: 0.45,
  minSpan: 1.5,
  minFragSpan: 0.6,
  sharedOnsetGap: 0.4,
} as const;

export function computeHairpinOpticalCenterOffset(metrics: SmuflMetrics): number {
  const p = metrics.glyphs.dynamicPiano;
  const f = metrics.glyphs.dynamicForte;
  if (!p && !f) return 0;
  const pMid = p ? (p.bBoxSW[1] + p.bBoxNE[1]) / 2 : 0;
  const fMid = f ? (f.bBoxSW[1] + f.bBoxNE[1]) / 2 : 0;
  if (p && f) return (pMid + fMid) / 2;
  return p ? pMid : fMid;
}

export interface HairpinFragmentInput {
  readonly id: string;
  readonly kind: 'cresc' | 'dim';
  readonly placement: 'above' | 'below';
  readonly x0: number;
  readonly x1: number;
  readonly leftFraction: number;
  readonly rightFraction: number;
  readonly hasIncomingSeam?: boolean;
  readonly hasOutgoingSeam?: boolean;
  readonly color?: string;
  readonly highlightTag?: string;
}

export const DYNAMIC_GLYPH_MAP: Readonly<Record<DynamicKind, SmuflGlyphName>> = {
  ppp: 'dynamicPPP',
  pp: 'dynamicPP',
  p: 'dynamicPiano',
  mp: 'dynamicMP',
  mf: 'dynamicMF',
  f: 'dynamicForte',
  ff: 'dynamicFF',
  fff: 'dynamicFFF',
  sf: 'dynamicSforzando1',
  sfz: 'dynamicSforzato',
  sffff: 'dynamicSforzando1',
  fp: 'dynamicFortePiano',
};

export const ORNAMENT_GLYPH_MAP: Readonly<Record<OrnamentKind, SmuflGlyphName>> = {
  trill: 'ornamentTrill',
  prall: 'ornamentShortTrill',
  mordent: 'ornamentMordent',
  turn: 'ornamentTurn',
};

const STAFF_LINE_CENTERS = [-2, -1, 0, 1, 2] as const;
const STAFF_SPACE_CENTERS_ASC = [-1.5, -0.5, 0.5, 1.5] as const;
const STAFF_SPACE_CENTERS_DESC = [1.5, 0.5, -0.5, -1.5] as const;
const INNER_KINDS = new Set<ArticulationKind>(['staccato', 'tenuto']);
const OUTER_ORDER: Readonly<Record<ArticulationKind | 'ornament', number>> = {
  staccato: 0,
  tenuto: 1,
  accent: 2,
  marcato: 3,
  ornament: 3.5,
  fermata: 4,
};
const MARK_GAPS: Readonly<Record<ArticulationKind | 'ornament', number>> = {
  staccato: ARTICULATION_CONSTANTS.staccatoGap,
  tenuto: ARTICULATION_CONSTANTS.tenutoGap,
  accent: ARTICULATION_CONSTANTS.accentGap,
  marcato: ARTICULATION_CONSTANTS.marcatoGap,
  ornament: ARTICULATION_CONSTANTS.ornamentGap,
  fermata: ARTICULATION_CONSTANTS.fermataGap,
};

export interface InnerArticulationBox {
  readonly bbox: BBox;
  readonly eventId: string;
  readonly side: 'above' | 'below';
}

export interface InnerArticulationsResult {
  readonly items: readonly GlyphBox[];
  readonly boxes: readonly InnerArticulationBox[];
}

export interface OuterArticulationsResult {
  readonly items: readonly GlyphBox[];
}

export interface DynamicAnchorInput {
  readonly spec: DynamicLocalSpec;
  readonly anchorX: number;
}

export function dynamicGlyphForKind(kind: DynamicKind): SmuflGlyphName {
  return DYNAMIC_GLYPH_MAP[kind];
}

// Continue the repeated f at Bravura's own spacing for the ff ligature.
function forteSuffixOffset(metrics: SmuflMetrics): number {
  const { dynamicSforzando1, dynamicForte, dynamicFF } = metrics.glyphs;
  return dynamicSforzando1.advanceWidth + dynamicFF.advanceWidth - 2 * dynamicForte.advanceWidth;
}

function appendForteSuffix(glyph: GlyphBox, offsetX: number, metrics: SmuflMetrics): GlyphBox {
  const { bBoxSW, bBoxNE } = metrics.glyphs.dynamicFFF;
  return {
    ...glyph,
    forteSuffixX: offsetX,
    bbox: {
      minX: Math.min(glyph.bbox.minX, glyph.x + offsetX + bBoxSW[0] * glyph.scale),
      minY: Math.min(glyph.bbox.minY, glyph.y + bBoxSW[1] * glyph.scale),
      maxX: Math.max(glyph.bbox.maxX, glyph.x + offsetX + bBoxNE[0] * glyph.scale),
      maxY: Math.max(glyph.bbox.maxY, glyph.y + bBoxNE[1] * glyph.scale),
    },
  };
}

export function buildSffffGlyph(x: number, y: number, scale: number, metrics: SmuflMetrics): GlyphBox {
  const glyph = makeGlyphBox('dynamicSforzando1', x, y, 'dynamic', metrics, scale);
  return appendForteSuffix(glyph, forteSuffixOffset(metrics) * scale, metrics);
}

export function buildDynamicLocalSpec(
  dynamic: DynamicIR,
  eventId: string,
  color: string | undefined,
  highlightTag: string | undefined,
  metrics: SmuflMetrics
): DynamicLocalSpec {
  const glyphName = DYNAMIC_GLYPH_MAP[dynamic.kind];
  const gm = metrics.glyphs[glyphName];
  const forteSuffixX = dynamic.kind === 'sffff' ? forteSuffixOffset(metrics) : undefined;
  const composite = forteSuffixX === undefined ? undefined : buildSffffGlyph(0, 0, 1, metrics).bbox;
  const leftInk = composite?.minX ?? gm.bBoxSW[0];
  const rightInk = composite?.maxX ?? gm.bBoxNE[0];
  const anchorX = (composite ? undefined : gm.anchors?.opticalCenter?.[0]) ?? (leftInk + rightInk) / 2;
  const placement: 'above' | 'below' = dynamic.placement === 'above' ? 'above' : 'below';
  return {
    glyphName,
    placement,
    forteSuffixX,
    leftInkRel: leftInk - anchorX,
    rightInkRel: rightInk - anchorX,
    minYRel: composite?.minY ?? gm.bBoxSW[1],
    maxYRel: composite?.maxY ?? gm.bBoxNE[1],
    anchorOffsetX: anchorX,
    eventId,
    color,
    highlightTag,
  };
}

function resolveInnerSide(placement: MarkPlacement, col: ColumnLayout): 'above' | 'below' {
  if (placement === 'above' || placement === 'below') return placement;
  if (col.stemRole === 'up') return 'above';
  if (col.stemRole === 'down' || col.voiceIndex === 1) return 'below';
  if (col.stemDir === 'up') return 'below';
  if (col.stemDir === 'down') return 'above';
  return 'above';
}

function resolveOuterSide(
  kind: 'accent' | 'marcato' | 'fermata' | 'ornament',
  placement: MarkPlacement,
  col: ColumnLayout
): 'above' | 'below' {
  if (placement === 'above' || placement === 'below') return placement;
  if (kind === 'accent') {
    return resolveInnerSide(placement, col);
  }
  if (kind === 'ornament') {
    return col.voiceIndex === 1 ? 'below' : 'above';
  }
  if (col.stemRole === 'down' || col.voiceIndex === 1) return 'below';
  return 'above';
}

const ARTICULATION_GLYPHS: Readonly<
  Record<ArticulationKind, readonly [SmuflGlyphName, SmuflGlyphName]>
> = {
  staccato: ['articStaccatoAbove', 'articStaccatoBelow'],
  tenuto: ['articTenutoAbove', 'articTenutoBelow'],
  accent: ['articAccentAbove', 'articAccentBelow'],
  marcato: ['articMarcatoAbove', 'articMarcatoBelow'],
  fermata: ['fermataAbove', 'fermataBelow'],
};

function articulationGlyphName(kind: ArticulationKind, side: 'above' | 'below'): SmuflGlyphName {
  return ARTICULATION_GLYPHS[kind][side === 'above' ? 0 : 1];
}

function prepareArticulationColumn(
  col: ColumnLayout,
  colX: number,
  side: 'above' | 'below',
  gName: SmuflGlyphName,
  sharedHeadsByX: ReadonlyMap<number, ColumnLayout['heads']>,
  obstacles: readonly BBox[],
  items: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): {
  gm: GlyphMetric;
  gx: number;
  startBoundY: number;
  xObstacles: BBox[];
  color: string | undefined;
  evHl: string | undefined;
} {
  const gm = metrics.glyphs[gName];
  const { anchorX, headBoundY } = findColumnAnchor(col, colX, side, sharedHeadsByX, metrics);
  const gx = anchorX - (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
  const gMinX = gx + gm.bBoxSW[0];
  const gMaxX = gx + gm.bBoxNE[0];
  const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
  const color = resolveHighlightColor(evHl, palette);
  const ownStemEnv = getOwnSameSideStemEnvelope(col, colX, side, items);
  let startBoundY = headBoundY;
  if (ownStemEnv) {
    startBoundY =
      side === 'above'
        ? Math.max(startBoundY, ownStemEnv.maxY)
        : Math.min(startBoundY, ownStemEnv.minY);
  }
  const xObstacles = obstacles.filter((obs) => obs.maxX > gMinX && obs.minX < gMaxX);
  if (ownStemEnv) {
    xObstacles.push({ minX: gMinX, maxX: gMaxX, minY: ownStemEnv.minY, maxY: ownStemEnv.maxY });
  }
  return { gm, gx, startBoundY, xObstacles, color, evHl };
}

function findColumnAnchor(
  col: ColumnLayout,
  colX: number,
  side: 'above' | 'below',
  sharedHeadsByX: ReadonlyMap<number, ColumnLayout['heads']>,
  metrics: SmuflMetrics
): { anchorX: number; headBoundY: number } {
  const heads = col.heads.length > 0 ? col.heads : (sharedHeadsByX.get(colX) ?? []);
  if (heads.length > 0) {
    const h = side === 'above' ? heads[heads.length - 1]! : heads[0]!;
    return {
      anchorX: colX + (h.glyph.bbox.minX + h.glyph.bbox.maxX) / 2,
      headBoundY: side === 'above' ? h.glyph.bbox.maxY : h.glyph.bbox.minY,
    };
  }
  if (col.restGlyph) {
    return {
      anchorX: colX + (col.restGlyph.bbox.minX + col.restGlyph.bbox.maxX) / 2,
      headBoundY: side === 'above' ? col.restGlyph.bbox.maxY : col.restGlyph.bbox.minY,
    };
  }
  return {
    anchorX: colX + metrics.glyphs.noteheadBlack.width / 2,
    headBoundY: 0,
  };
}

function buildSharedHeadsMap(
  staffCols: ReadonlyArray<{ col: ColumnLayout; x: number }>
): Map<number, ColumnLayout['heads']> {
  const map = new Map<number, ColumnLayout['heads']>();
  for (const { col, x } of staffCols) {
    if (col.heads.length > 0 && !map.has(x)) {
      map.set(x, col.heads);
    }
  }
  return map;
}

function getOwnSameSideStemEnvelope(
  col: ColumnLayout,
  colX: number,
  side: 'above' | 'below',
  items: readonly LayoutItem[]
): { minY: number; maxY: number } | null {
  const sameSide =
    (side === 'above' && col.stemDir === 'up') ||
    (side === 'below' && col.stemDir === 'down');
  if (!sameSide) return null;

  let minY = Infinity;
  let maxY = -Infinity;
  const includeY = (a: number, b: number): void => {
    minY = Math.min(minY, a, b);
    maxY = Math.max(maxY, a, b);
  };

  if (col.unBeamedStem) {
    includeY(col.unBeamedStem.y1, col.unBeamedStem.y2);
  }
  if (col.unBeamedFlag) {
    includeY(col.unBeamedFlag.bbox.minY, col.unBeamedFlag.bbox.maxY);
  }
  if (col.stemCenterXRel !== null) {
    const stemX = colX + col.stemCenterXRel;
    for (const it of items) {
      if (it.kind === 'line' && it.role === 'stem') {
        if (it.sourceId === col.event.id || Math.abs(it.x1 - stemX) < 0.05) {
          includeY(it.y1, it.y2);
        }
      } else if (it.kind === 'polygon' && it.role === 'beam') {
        const pb = getItemBBox(it);
        if (stemX >= pb.minX - 0.1 && stemX <= pb.maxX + 0.1) {
          // Include only beams on this stem's vertical side
          if ((side === 'above' && pb.maxY >= 0) || (side === 'below' && pb.minY <= 0) || Number.isFinite(minY)) {
            if (col.heads.length === 0 || (side === 'above' ? pb.maxY > col.heads[0]!.y : pb.minY < col.heads[col.heads.length - 1]!.y)) {
              includeY(pb.minY, pb.maxY);
            }
          }
        }
      }
    }
  }

  return Number.isFinite(minY) ? { minY, maxY } : null;
}

function clearObstaclesOutward(
  side: 'above' | 'below',
  initialBoundY: number,
  glyphHeight: number,
  gap: number,
  obstacles: readonly BBox[],
  avoidStaffLines: boolean,
  staffLineClearance: number,
  halfStaff: number
): number {
  const linePad = halfStaff + staffLineClearance;
  let boundY = initialBoundY;

  for (let iter = 0; iter < 20; iter++) {
    let changed = false;
    const pushOut = (minY: number, maxY: number): void => {
      if (side === 'above') {
        if (boundY < maxY && boundY + glyphHeight > minY) {
          boundY = maxY;
          changed = true;
        }
      } else if (boundY > minY && boundY - glyphHeight < maxY) {
        boundY = minY;
        changed = true;
      }
    };

    for (const obs of obstacles) pushOut(obs.minY - gap, obs.maxY + gap);
    if (avoidStaffLines) {
      for (const L of STAFF_LINE_CENTERS) pushOut(L - linePad, L + linePad);
    }

    if (!changed) break;
  }

  return boundY;
}

function placeGlyphOutward(
  side: 'above' | 'below',
  initialBound: number,
  gm: GlyphMetric,
  gap: number,
  xObstacles: readonly BBox[],
  avoidStaffLines: boolean,
  staffLineClearance: number,
  halfStaff: number
): number {
  const target = clearObstaclesOutward(
    side,
    initialBound,
    gm.bBoxNE[1] - gm.bBoxSW[1],
    gap,
    xObstacles,
    avoidStaffLines,
    staffLineClearance,
    halfStaff
  );
  return side === 'above' ? target - gm.bBoxSW[1] : target - gm.bBoxNE[1];
}

export function layoutInnerArticulations(
  staffCols: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  preInnerItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): InnerArticulationsResult {
  const items: GlyphBox[] = [];
  const boxes: InnerArticulationBox[] = [];
  const halfStaff = metrics.engravingDefaults.staffLineThickness / 2;
  const baseObstacles = collectObstacleBoxes(preInnerItems, false);
  const sharedHeadsByX = buildSharedHeadsMap(staffCols);

  for (const { col, x: colX } of staffCols) {
    const rawArts = col.event.articulations;
    if (!rawArts || rawArts.length === 0) continue;

    const innerArts = rawArts
      .filter((a) => INNER_KINDS.has(a.kind))
      .sort((a, b) => OUTER_ORDER[a.kind] - OUTER_ORDER[b.kind]);
    if (innerArts.length === 0) continue;

    const placedOnColSide: Record<'above' | 'below', BBox | null> = {
      above: null,
      below: null,
    };
    const colNewBoxes: BBox[] = [];

    for (const art of innerArts) {
      const side = resolveInnerSide(art.placement, col);
      const gName = articulationGlyphName(art.kind, side);
      const { gm, gx, startBoundY, xObstacles, color, evHl } = prepareArticulationColumn(
        col,
        colX,
        side,
        gName,
        sharedHeadsByX,
        baseObstacles,
        preInnerItems,
        palette,
        metrics
      );

      const priorOnSide = placedOnColSide[side];
      const gap = MARK_GAPS[art.kind];

      let chosenGy: number | null = null;
      const canTryInside =
        side === 'above' ? startBoundY < 1.5 - 1e-4 : startBoundY > -1.5 + 1e-4;

      if (canTryInside) {
        const candidates =
          side === 'above' ? STAFF_SPACE_CENTERS_ASC : STAFF_SPACE_CENTERS_DESC;
        for (const S of candidates) {
          const candGy = S - (gm.bBoxSW[1] + gm.bBoxNE[1]) / 2;
          const candMinY = candGy + gm.bBoxSW[1];
          const candMaxY = candGy + gm.bBoxNE[1];

          // Must lie strictly outward from startBoundY
          if (side === 'above' && candMinY < startBoundY + 0.12 - 1e-6) continue;
          if (side === 'below' && candMaxY > startBoundY - 0.12 + 1e-6) continue;

          // Must respect stackGap from prior inner mark on same side
          if (priorOnSide) {
            if (side === 'above' && candMinY < priorOnSide.maxY + ARTICULATION_CONSTANTS.stackGap - 1e-6) {
              continue;
            }
            if (side === 'below' && candMaxY > priorOnSide.minY - ARTICULATION_CONSTANTS.stackGap + 1e-6) {
              continue;
            }
          }

          if (
            STAFF_LINE_CENTERS.some(
              (L) => candMaxY > L - halfStaff - 0.06 && candMinY < L + halfStaff + 0.06
            ) ||
            xObstacles.some((obs) => candMaxY > obs.minY - 0.12 && candMinY < obs.maxY + 0.12)
          ) {
            continue;
          }

          chosenGy = candGy;
          break;
        }
      }

      if (chosenGy === null) {
        const isAbove = side === 'above';
        const floor = (isAbove ? 1 : -1) * (2.0 + halfStaff + ARTICULATION_CONSTANTS.staffLineClearance);
        let initialBound = isAbove ? Math.max(floor, startBoundY + gap) : Math.min(floor, startBoundY - gap);
        if (priorOnSide) {
          initialBound = isAbove
            ? Math.max(initialBound, priorOnSide.maxY + ARTICULATION_CONSTANTS.stackGap)
            : Math.min(initialBound, priorOnSide.minY - ARTICULATION_CONSTANTS.stackGap);
        }
        chosenGy = placeGlyphOutward(
          side,
          initialBound,
          gm,
          gap,
          xObstacles,
          true,
          ARTICULATION_CONSTANTS.staffLineClearance,
          halfStaff
        );
      }

      const gb = makeGlyphBox(
        gName,
        gx,
        chosenGy,
        'articulation',
        metrics,
        1,
        col.event.id,
        color,
        evHl
      );
      items.push(gb);
      boxes.push({ bbox: gb.bbox, eventId: col.event.id, side });
      placedOnColSide[side] = gb.bbox;
      colNewBoxes.push(gb.bbox);
    }
    baseObstacles.push(...colNewBoxes);
  }

  return { items, boxes };
}

export function layoutOuterArticulations(
  staffCols: ReadonlyArray<{ col: ColumnLayout; x: number }>,
  postSlurItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): OuterArticulationsResult {
  const items: GlyphBox[] = [];
  const halfStaff = metrics.engravingDefaults.staffLineThickness / 2;
  const allObstacles = collectObstacleBoxes(postSlurItems, false);
  const sharedHeadsByX = buildSharedHeadsMap(staffCols);

  type OuterSpec =
    | {
        readonly kind: 'articulation';
        readonly order: number;
        readonly col: ColumnLayout;
        readonly colX: number;
        readonly art: ArticulationIR & { kind: 'accent' | 'marcato' | 'fermata' };
      }
    | {
        readonly kind: 'ornament';
        readonly order: number;
        readonly col: ColumnLayout;
        readonly colX: number;
        readonly ornament: OrnamentIR;
      };

  const outerSpecs: OuterSpec[] = [];

  for (const { col, x } of staffCols) {
    for (const art of col.event.articulations ?? []) {
      if (art.kind === 'accent' || art.kind === 'marcato' || art.kind === 'fermata') {
        outerSpecs.push({
          kind: 'articulation',
          order: OUTER_ORDER[art.kind],
          col,
          colX: x,
          art: art as ArticulationIR & { kind: 'accent' | 'marcato' | 'fermata' },
        });
      }
    }
    if (col.event.kind === 'notes' && col.event.ornament) {
      outerSpecs.push({
        kind: 'ornament',
        order: OUTER_ORDER.ornament,
        col,
        colX: x,
        ornament: col.event.ornament,
      });
    }
  }

  // Place accent -> marcato -> ornament -> fermata so outer marks stack monotonically outward
  outerSpecs.sort((a, b) => a.order - b.order);

  for (const spec of outerSpecs) {
    const { col, colX } = spec;
    const isOrnament = spec.kind === 'ornament';
    const side = isOrnament
      ? resolveOuterSide('ornament', spec.ornament.placement, col)
      : resolveOuterSide(spec.art.kind, spec.art.placement, col);
    const gName = isOrnament
      ? ORNAMENT_GLYPH_MAP[spec.ornament.kind]
      : articulationGlyphName(spec.art.kind, side);
    const role = isOrnament ? 'ornament' : 'articulation';
    const { gm, gx, startBoundY, xObstacles, color, evHl } = prepareArticulationColumn(
      col,
      colX,
      side,
      gName,
      sharedHeadsByX,
      allObstacles,
      postSlurItems,
      palette,
      metrics
    );

    const gap = MARK_GAPS[isOrnament ? 'ornament' : spec.art.kind];

    const isAccent = !isOrnament && spec.art.kind === 'accent';
    const baseBound = side === 'above' ? startBoundY + gap : startBoundY - gap;
    // marcato, ornament, & fermata: strictly outside staff lines and overlapping ink
    const initialBound = isAccent
      ? baseBound
      : side === 'above'
        ? Math.max(2.0 + halfStaff + gap, baseBound)
        : Math.min(-2.0 - halfStaff - gap, baseBound);
    const gy = placeGlyphOutward(
      side,
      initialBound,
      gm,
      gap,
      xObstacles,
      isAccent,
      ARTICULATION_CONSTANTS.staffLineClearance,
      halfStaff
    );

    const gb = makeGlyphBox(
      gName,
      gx,
      gy,
      role,
      metrics,
      1,
      col.event.id,
      color,
      evHl
    );
    items.push(gb);
    allObstacles.push(gb.bbox);
  }

  return { items };
}

export function layoutDynamicsAndHairpins(
  dynamicAnchors: readonly DynamicAnchorInput[],
  hairpinFragments: readonly HairpinFragmentInput[],
  existingItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics,
  gap?: {
    readonly side: 'above' | 'below';
    readonly oppositeEdge: (minX: number, maxX: number) => number;
  }
): { dynamicItems: GlyphBox[]; hairpinItems: LineShape[] } {
  if (dynamicAnchors.length === 0 && hairpinFragments.length === 0) {
    return { dynamicItems: [], hairpinItems: [] };
  }
  const obstacles = collectObstacleBoxes(existingItems, false);
  const dynamicItems: GlyphBox[] = [];
  const hairpinItems: LineShape[] = [];
  const thickness = metrics.engravingDefaults.hairpinThickness;
  const capR = thickness / 2;
  const opticalCenterOffset = computeHairpinOpticalCenterOffset(metrics);

  for (const side of ['below', 'above'] as const) {
    const dynGroup = dynamicAnchors.filter((d) => d.spec.placement === side);
    const hpGroup = hairpinFragments.filter((h) => h.placement === side);
    if (dynGroup.length === 0 && hpGroup.length === 0) continue;

    const isBelow = side === 'below';
    let baselineY = isBelow ? Infinity : -Infinity;
    const updateBaseline = (req: number): void => {
      baselineY = isBelow ? Math.min(baselineY, req) : Math.max(baselineY, req);
    };

    for (const d of dynGroup) {
      const env = overlapYRangeAtX(
        obstacles,
        d.anchorX + d.spec.leftInkRel,
        d.anchorX + d.spec.rightInkRel,
        -2.2,
        2.2
      );
      updateBaseline(
        isBelow
          ? env.minY - ARTICULATION_CONSTANTS.dynamicGap - d.spec.maxYRel
          : env.maxY + ARTICULATION_CONSTANTS.dynamicGap - d.spec.minYRel
      );
    }

    for (const frag of hpGroup) {
      if (frag.x1 - frag.x0 < HAIRPIN_CONSTANTS.minFragSpan - 1e-9) continue;
      const env = overlapYRangeAtX(obstacles, frag.x0 - capR, frag.x1 + capR, -2.2, 2.2);
      const maxHalfWithCap =
        Math.max(
          HAIRPIN_CONSTANTS.halfAperture * frag.leftFraction,
          HAIRPIN_CONSTANTS.halfAperture * frag.rightFraction
        ) + capR;
      updateBaseline(
        (isBelow
          ? env.minY - ARTICULATION_CONSTANTS.dynamicGap - maxHalfWithCap
          : env.maxY + ARTICULATION_CONSTANTS.dynamicGap + maxHalfWithCap) - opticalCenterOffset
      );
    }

    if (!Number.isFinite(baselineY)) continue;

    if (gap?.side === side) {
      const blocked = (x0: number, x1: number, minY: number, maxY: number) => {
        const edge = gap.oppositeEdge(x0, x1);
        return isBelow ? baselineY + minY < edge + ARTICULATION_CONSTANTS.dynamicGap
          : baselineY + maxY > edge - ARTICULATION_CONSTANTS.dynamicGap;
      };
      if (
        dynGroup.some(({ anchorX, spec }) =>
          blocked(anchorX + spec.leftInkRel, anchorX + spec.rightInkRel, spec.minYRel, spec.maxYRel)) ||
        hpGroup.some((h) => {
          const radius = HAIRPIN_CONSTANTS.halfAperture * Math.max(h.leftFraction, h.rightFraction) + capR;
          return blocked(h.x0 - capR, h.x1 + capR, opticalCenterOffset - radius, opticalCenterOffset + radius);
        })
      ) {
        const outboard = isBelow ? 'above' : 'below';
        const placed = layoutDynamicsAndHairpins(
          dynamicAnchors.filter((d) => d.spec.placement === outboard),
          hairpinFragments.filter((h) => h.placement === outboard),
          existingItems, palette, metrics
        );
        const moved = layoutDynamicsAndHairpins(
          dynGroup.map((d) => ({ ...d, spec: { ...d.spec, placement: outboard } })),
          hpGroup.map((h) => ({ ...h, placement: outboard })),
          [...existingItems, ...placed.dynamicItems, ...placed.hairpinItems], palette, metrics
        );
        placed.dynamicItems.push(...moved.dynamicItems);
        placed.hairpinItems.push(...moved.hairpinItems);
        return placed;
      }
    }

    const sideDynBoxes: BBox[] = [];
    for (const d of dynGroup) {
      const color = d.spec.color ?? resolveHighlightColor(d.spec.highlightTag, palette);
      const gx = d.anchorX - d.spec.anchorOffsetX;
      const gb = makeGlyphBox(
        d.spec.glyphName,
        gx,
        baselineY,
        'dynamic',
        metrics,
        1,
        d.spec.eventId,
        color,
        d.spec.highlightTag
      );
      const glyph = d.spec.forteSuffixX === undefined ? gb : appendForteSuffix(gb, d.spec.forteSuffixX, metrics);
      dynamicItems.push(glyph);
      sideDynBoxes.push(glyph.bbox);
    }

    const yCenter = baselineY + opticalCenterOffset;
    for (const frag of hpGroup) {
      const totalSpan = frag.x1 - frag.x0;
      if (totalSpan < HAIRPIN_CONSTANTS.minFragSpan - 1e-9) continue;

      let segments: Array<{ x0: number; x1: number }> = [{ x0: frag.x0, x1: frag.x1 }];
      for (const db of sideDynBoxes) {
        const fMin = db.minX - HAIRPIN_CONSTANTS.dynGap - capR;
        const fMax = db.maxX + HAIRPIN_CONSTANTS.dynGap + capR;
        if (fMax <= frag.x0 + 1e-9 || fMin >= frag.x1 - 1e-9) continue;
        const nextSegs: Array<{ x0: number; x1: number }> = [];
        for (const seg of segments) {
          if (fMax <= seg.x0 || fMin >= seg.x1) {
            nextSegs.push(seg);
          } else {
            if (fMin > seg.x0) {
              nextSegs.push({ x0: seg.x0, x1: Math.min(seg.x1, fMin) });
            }
            if (fMax < seg.x1) {
              nextSegs.push({ x0: Math.max(seg.x0, fMax), x1: seg.x1 });
            }
          }
        }
        segments = nextSegs;
        if (segments.length === 0) break;
      }

      const drawable = segments.filter((seg) => seg.x1 - seg.x0 >= HAIRPIN_CONSTANTS.minFragSpan - 1e-9);
      const effStart =
        frag.hasIncomingSeam && drawable.length > 0 && drawable[0]!.x0 > frag.x0 + 1e-9
          ? drawable[0]!.x0
          : frag.x0;
      const effEnd =
        frag.hasOutgoingSeam &&
        drawable.length > 0 &&
        drawable[drawable.length - 1]!.x1 < frag.x1 - 1e-9
          ? drawable[drawable.length - 1]!.x1
          : frag.x1;
      const effSpan = effEnd - effStart;
      if (effSpan < HAIRPIN_CONSTANTS.minFragSpan - 1e-9) continue;

      const color = frag.color ?? resolveHighlightColor(frag.highlightTag, palette);
      for (const seg of drawable) {
        const t0 = (seg.x0 - effStart) / effSpan;
        const t1 = (seg.x1 - effStart) / effSpan;
        const cLeftFrac = frag.leftFraction + (frag.rightFraction - frag.leftFraction) * t0;
        const cRightFrac = frag.leftFraction + (frag.rightFraction - frag.leftFraction) * t1;
        const leftHalf = HAIRPIN_CONSTANTS.halfAperture * cLeftFrac;
        const rightHalf = HAIRPIN_CONSTANTS.halfAperture * cRightFrac;

        for (const sgn of [1, -1] as const) {
          hairpinItems.push({
            kind: 'line',
            x1: seg.x0,
            y1: yCenter + sgn * leftHalf,
            x2: seg.x1,
            y2: yCenter + sgn * rightHalf,
            thickness,
            role: 'hairpin',
            color,
            highlightTag: frag.highlightTag,
          });
        }
      }
    }
  }

  return { dynamicItems, hairpinItems };
}

export function layoutDynamics(
  dynamicAnchors: readonly DynamicAnchorInput[],
  existingItems: readonly LayoutItem[],
  palette: Readonly<Record<string, string>> | undefined,
  metrics: SmuflMetrics
): GlyphBox[] {
  return layoutDynamicsAndHairpins(dynamicAnchors, [], existingItems, palette, metrics).dynamicItems;
}

export const PEDAL_CONSTANTS = {
  glyphScale: 0.80,
  verticalGap: 0.65,
  floorMaxY: -2.6,
  sameOnsetGap: 0.30,
  minHorizontalGap: 0.35,
} as const;

interface PedalGlyphCandidate {
  readonly glyphName: 'keyboardPedalPed' | 'keyboardPedalUp';
  x: number;
  minX: number;
  maxX: number;
  readonly topRel: number;
}

/**
 * Places sustain pedal glyphs (`Ped.` and `*`) on a single unified baseline
 * per `(staff, system)` below all overlapping staff content and below `floorMaxY`.
 */
export function layoutSystemPedals(
  pedals: readonly PedalMarkIR[],
  measureRange: { readonly startM: number; readonly endM: number },
  anchorXByEventId: ReadonlyMap<string, number>,
  existingStaffItems: readonly LayoutItem[],
  staffStartX: number,
  metrics: SmuflMetrics,
  measureSlicesX?: ReadonlyMap<number, ReadonlyArray<{ readonly time: Rational; readonly x: number }>>
): GlyphBox[] {
  if (pedals.length === 0) return [];

  const scale = PEDAL_CONSTANTS.glyphScale;
  const gmPed = metrics.glyphs.keyboardPedalPed;
  const gmUp = metrics.glyphs.keyboardPedalUp;
  const fallbackAnchorRelX = metrics.glyphs.noteheadBlack.width / 2;

  const groupsMap = new Map<
    string,
    {
      readonly measureIndex: number;
      readonly beatStart: Rational;
      off?: { readonly mark: PedalMarkIR; readonly anchorX: number };
      on?: { readonly mark: PedalMarkIR; readonly anchorX: number };
    }
  >();

  for (const p of pedals) {
    if (p.measureIndex < measureRange.startM || p.measureIndex > measureRange.endM) continue;
    let anchorX = anchorXByEventId.get(`${p.eventId}:below`) ?? anchorXByEventId.get(p.eventId);
    if (anchorX === undefined && measureSlicesX) {
      const mSlices = measureSlicesX.get(p.measureIndex);
      if (mSlices && mSlices.length > 0) {
        const match =
          mSlices.find((sl) => cmp(sl.time, p.beatStart) >= 0) ?? mSlices[mSlices.length - 1]!;
        anchorX = match.x + fallbackAnchorRelX;
      }
    }
    if (anchorX === undefined || !Number.isFinite(anchorX)) continue;

    const key = `${p.measureIndex}:${p.beatStart.num}/${p.beatStart.den}`;
    let grp = groupsMap.get(key);
    if (!grp) {
      grp = { measureIndex: p.measureIndex, beatStart: p.beatStart };
      groupsMap.set(key, grp);
    }
    if (p.kind === 'off') {
      grp.off = { mark: p, anchorX };
    } else {
      grp.on = { mark: p, anchorX };
    }
  }

  if (groupsMap.size === 0) return [];

  const sortedGroups = Array.from(groupsMap.values()).sort(
    (a, b) => a.measureIndex - b.measureIndex || cmp(a.beatStart, b.beatStart)
  );

  const candidates: PedalGlyphCandidate[] = [];
  let prevGlyphMaxX = -Infinity;
  const mkCand = (
    glyphName: 'keyboardPedalPed' | 'keyboardPedalUp',
    gx: number
  ): PedalGlyphCandidate => {
    const gm = glyphName === 'keyboardPedalPed' ? gmPed : gmUp;
    return {
      glyphName,
      x: gx,
      minX: gx + gm.bBoxSW[0] * scale,
      maxX: gx + gm.bBoxNE[0] * scale,
      topRel: gm.bBoxNE[1] * scale,
    };
  };

  for (const grp of sortedGroups) {
    const groupGlyphs: PedalGlyphCandidate[] = [];

    if (grp.off && grp.on) {
      const onLeftInk = grp.on.anchorX - 0.35 * (gmPed.width * scale);
      groupGlyphs.push(
        mkCand('keyboardPedalUp', onLeftInk - PEDAL_CONSTANTS.sameOnsetGap - gmUp.bBoxNE[0] * scale),
        mkCand('keyboardPedalPed', onLeftInk - gmPed.bBoxSW[0] * scale)
      );
    } else if (grp.on || grp.off) {
      const glyphName = grp.on ? 'keyboardPedalPed' : 'keyboardPedalUp';
      const gm = grp.on ? gmPed : gmUp;
      groupGlyphs.push(
        mkCand(glyphName, (grp.on ?? grp.off)!.anchorX - ((gm.bBoxSW[0] + gm.bBoxNE[0]) / 2) * scale)
      );
    }

    if (groupGlyphs.length === 0) continue;

    const minAllowedX = Number.isFinite(prevGlyphMaxX)
      ? Math.max(staffStartX, prevGlyphMaxX + PEDAL_CONSTANTS.minHorizontalGap)
      : staffStartX;
    const shift = minAllowedX - groupGlyphs[0]!.minX;
    if (shift > 0) {
      for (const g of groupGlyphs) {
        g.x += shift;
        g.minX += shift;
        g.maxX += shift;
      }
    }

    prevGlyphMaxX = groupGlyphs[groupGlyphs.length - 1]!.maxX;
    candidates.push(...groupGlyphs);
  }

  if (candidates.length === 0) return [];

  const obstacles = collectObstacleBoxes(existingStaffItems, false);
  let maxGlyphTopRel = 0;
  for (const c of candidates) {
    if (c.topRel > maxGlyphTopRel) maxGlyphTopRel = c.topRel;
  }

  let baselineY = PEDAL_CONSTANTS.floorMaxY - maxGlyphTopRel;
  for (const c of candidates) {
    const localWorstMinY = overlapYRangeAtX(obstacles, c.minX, c.maxX).minY;
    if (Number.isFinite(localWorstMinY)) {
      baselineY = Math.min(
        baselineY,
        localWorstMinY - PEDAL_CONSTANTS.verticalGap - c.topRel
      );
    }
  }

  return candidates.map((c) =>
    makeGlyphBox(c.glyphName, c.x, baselineY, 'pedal', metrics, scale)
  );
}
