import type {
  ArticulationIR,
  ArticulationKind,
  DynamicIR,
  DynamicKind,
  MarkPlacement,
  OrnamentIR,
  OrnamentKind,
} from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';
import { getItemBBox, resolveHighlightColor } from './annotations.js';
import {
  makeGlyphBox,
  type BBox,
  type BezierCurveShape,
  type ColumnLayout,
  type DynamicLocalSpec,
  type GlyphBox,
  type LayoutItem,
  type LineShape,
  type Point,
  type PolygonShape,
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
  sfz: 'dynamicSforzato',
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

export function buildDynamicLocalSpec(
  dynamic: DynamicIR,
  eventId: string,
  color: string | undefined,
  highlightTag: string | undefined,
  metrics: SmuflMetrics
): DynamicLocalSpec {
  const glyphName = DYNAMIC_GLYPH_MAP[dynamic.kind];
  const gm = metrics.glyphs[glyphName];
  const anchorX = gm.anchors?.opticalCenter?.[0] ?? (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
  const placement: 'above' | 'below' = dynamic.placement === 'above' ? 'above' : 'below';
  return {
    glyphName,
    placement,
    leftInkRel: gm.bBoxSW[0] - anchorX,
    rightInkRel: gm.bBoxNE[0] - anchorX,
    minYRel: gm.bBoxSW[1],
    maxYRel: gm.bBoxNE[1],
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

function articulationGlyphName(
  kind: ArticulationKind,
  side: 'above' | 'below'
): SmuflGlyphName {
  switch (kind) {
    case 'staccato':
      return side === 'above' ? 'articStaccatoAbove' : 'articStaccatoBelow';
    case 'tenuto':
      return side === 'above' ? 'articTenutoAbove' : 'articTenutoBelow';
    case 'accent':
      return side === 'above' ? 'articAccentAbove' : 'articAccentBelow';
    case 'marcato':
      return side === 'above' ? 'articMarcatoAbove' : 'articMarcatoBelow';
    case 'fermata':
      return side === 'above' ? 'fermataAbove' : 'fermataBelow';
  }
}

function evalCubic(pts: readonly [Point, Point, Point, Point], t: number): Point {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: u2 * u * pts[0].x + 3 * u2 * t * pts[1].x + 3 * u * t2 * pts[2].x + t2 * t * pts[3].x,
    y: u2 * u * pts[0].y + 3 * u2 * t * pts[1].y + 3 * u * t2 * pts[2].y + t2 * t * pts[3].y,
  };
}

function bezierSegmentBoxes(curve: BezierCurveShape, steps = 32): BBox[] {
  const boxes: BBox[] = [];
  for (const pts of [curve.outer, curve.inner]) {
    let prev = pts[0];
    for (let s = 1; s <= steps; s++) {
      const cur = evalCubic(pts, s / steps);
      boxes.push({
        minX: Math.min(prev.x, cur.x),
        maxX: Math.max(prev.x, cur.x),
        minY: Math.min(prev.y, cur.y),
        maxY: Math.max(prev.y, cur.y),
      });
      prev = cur;
    }
  }
  return boxes;
}

function itemToObstacleBoxes(items: readonly LayoutItem[]): BBox[] {
  const boxes: BBox[] = [];
  for (const item of items) {
    if (item.kind === 'line' && item.role === 'staffLine') continue;
    if (item.kind === 'bezierPath') boxes.push(...bezierSegmentBoxes(item));
    else boxes.push(getItemBBox(item));
  }
  return boxes;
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

function overlapsHorizontally(obs: BBox, minX: number, maxX: number, pad = 0): boolean {
  return obs.maxX > minX - pad && obs.minX < maxX + pad;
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

    for (const obs of obstacles) {
      if (side === 'above') {
        if (boundY < obs.maxY + gap && boundY + glyphHeight > obs.minY - gap) {
          boundY = obs.maxY + gap;
          changed = true;
        }
      } else {
        if (boundY > obs.minY - gap && boundY - glyphHeight < obs.maxY + gap) {
          boundY = obs.minY - gap;
          changed = true;
        }
      }
    }

    if (avoidStaffLines) {
      for (const L of STAFF_LINE_CENTERS) {
        const lMin = L - linePad;
        const lMax = L + linePad;
        if (side === 'above') {
          if (boundY < lMax && boundY + glyphHeight > lMin) {
            boundY = lMax;
            changed = true;
          }
        } else {
          if (boundY > lMin && boundY - glyphHeight < lMax) {
            boundY = lMin;
            changed = true;
          }
        }
      }
    }

    if (!changed) break;
  }

  return boundY;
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
  const baseObstacles = itemToObstacleBoxes(preInnerItems);
  const sharedHeadsByX = buildSharedHeadsMap(staffCols);

  for (const { col, x: colX } of staffCols) {
    const rawArts = col.event.articulations;
    if (!rawArts || rawArts.length === 0) continue;

    const innerArts = rawArts
      .filter((a) => INNER_KINDS.has(a.kind))
      .sort((a, b) => OUTER_ORDER[a.kind] - OUTER_ORDER[b.kind]);
    if (innerArts.length === 0) continue;

    const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
    const color = resolveHighlightColor(evHl, palette);
    const placedOnColSide: Record<'above' | 'below', BBox | null> = {
      above: null,
      below: null,
    };
    const colNewBoxes: BBox[] = [];

    for (const art of innerArts) {
      const side = resolveInnerSide(art.placement, col);
      const gName = articulationGlyphName(art.kind, side);
      const gm = metrics.glyphs[gName];
      const { anchorX, headBoundY } = findColumnAnchor(col, colX, side, sharedHeadsByX, metrics);
      const gx = anchorX - (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
      const gMinX = gx + gm.bBoxSW[0];
      const gMaxX = gx + gm.bBoxNE[0];
      const gH = gm.bBoxNE[1] - gm.bBoxSW[1];

      const ownStemEnv = getOwnSameSideStemEnvelope(col, colX, side, preInnerItems);
      let startBoundY = headBoundY;
      if (ownStemEnv) {
        startBoundY =
          side === 'above'
            ? Math.max(startBoundY, ownStemEnv.maxY)
            : Math.min(startBoundY, ownStemEnv.minY);
      }

      const xObstacles = baseObstacles.filter((obs) => overlapsHorizontally(obs, gMinX, gMaxX));
      if (ownStemEnv) {
        xObstacles.push({ minX: gMinX, maxX: gMaxX, minY: ownStemEnv.minY, maxY: ownStemEnv.maxY });
      }

      const priorOnSide = placedOnColSide[side];
      const gap =
        art.kind === 'staccato'
          ? ARTICULATION_CONSTANTS.staccatoGap
          : ARTICULATION_CONSTANTS.tenutoGap;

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

          // Must clear all staff lines (L ± halfStaff + 0.06)
          let hitsLine = false;
          for (const L of STAFF_LINE_CENTERS) {
            if (candMaxY > L - halfStaff - 0.06 && candMinY < L + halfStaff + 0.06) {
              hitsLine = true;
              break;
            }
          }
          if (hitsLine) continue;

          // Must clear all horizontally overlapping ink (heads, ledgers, dots, stems, flags, beams, ties)
          let hitsInk = false;
          for (const obs of xObstacles) {
            if (candMaxY > obs.minY - 0.12 && candMinY < obs.maxY + 0.12) {
              hitsInk = true;
              break;
            }
          }
          if (hitsInk) continue;

          chosenGy = candGy;
          break;
        }
      }

      if (chosenGy === null) {
        if (side === 'above') {
          let targetMinY = Math.max(
            2.0 + halfStaff + ARTICULATION_CONSTANTS.staffLineClearance,
            startBoundY + gap
          );
          if (priorOnSide) {
            targetMinY = Math.max(targetMinY, priorOnSide.maxY + ARTICULATION_CONSTANTS.stackGap);
          }
          targetMinY = clearObstaclesOutward(
            'above',
            targetMinY,
            gH,
            gap,
            xObstacles,
            true,
            ARTICULATION_CONSTANTS.staffLineClearance,
            halfStaff
          );
          chosenGy = targetMinY - gm.bBoxSW[1];
        } else {
          let targetMaxY = Math.min(
            -2.0 - halfStaff - ARTICULATION_CONSTANTS.staffLineClearance,
            startBoundY - gap
          );
          if (priorOnSide) {
            targetMaxY = Math.min(targetMaxY, priorOnSide.minY - ARTICULATION_CONSTANTS.stackGap);
          }
          targetMaxY = clearObstaclesOutward(
            'below',
            targetMaxY,
            gH,
            gap,
            xObstacles,
            true,
            ARTICULATION_CONSTANTS.staffLineClearance,
            halfStaff
          );
          chosenGy = targetMaxY - gm.bBoxNE[1];
        }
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
  const allObstacles = itemToObstacleBoxes(postSlurItems);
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
    const gm = metrics.glyphs[gName];
    const { anchorX, headBoundY } = findColumnAnchor(col, colX, side, sharedHeadsByX, metrics);
    const gx = anchorX - (gm.bBoxSW[0] + gm.bBoxNE[0]) / 2;
    const gMinX = gx + gm.bBoxSW[0];
    const gMaxX = gx + gm.bBoxNE[0];
    const gH = gm.bBoxNE[1] - gm.bBoxSW[1];

    const evHl = col.event.kind === 'notes' ? col.event.highlight : undefined;
    const color = resolveHighlightColor(evHl, palette);

    const ownStemEnv = getOwnSameSideStemEnvelope(col, colX, side, postSlurItems);
    let startBoundY = headBoundY;
    if (ownStemEnv) {
      startBoundY =
        side === 'above'
          ? Math.max(startBoundY, ownStemEnv.maxY)
          : Math.min(startBoundY, ownStemEnv.minY);
    }

    const xObstacles = allObstacles.filter((obs) => overlapsHorizontally(obs, gMinX, gMaxX));
    if (ownStemEnv) {
      xObstacles.push({ minX: gMinX, maxX: gMaxX, minY: ownStemEnv.minY, maxY: ownStemEnv.maxY });
    }

    const gap = isOrnament
      ? ARTICULATION_CONSTANTS.ornamentGap
      : spec.art.kind === 'accent'
        ? ARTICULATION_CONSTANTS.accentGap
        : spec.art.kind === 'marcato'
          ? ARTICULATION_CONSTANTS.marcatoGap
          : ARTICULATION_CONSTANTS.fermataGap;

    let gy: number;
    if (!isOrnament && spec.art.kind === 'accent') {
      if (side === 'above') {
        const targetMinY = clearObstaclesOutward(
          'above',
          startBoundY + gap,
          gH,
          gap,
          xObstacles,
          true,
          ARTICULATION_CONSTANTS.staffLineClearance,
          halfStaff
        );
        gy = targetMinY - gm.bBoxSW[1];
      } else {
        const targetMaxY = clearObstaclesOutward(
          'below',
          startBoundY - gap,
          gH,
          gap,
          xObstacles,
          true,
          ARTICULATION_CONSTANTS.staffLineClearance,
          halfStaff
        );
        gy = targetMaxY - gm.bBoxNE[1];
      }
    } else {
      // marcato, ornament, & fermata: strictly outside staff lines and overlapping ink
      if (side === 'above') {
        const floorMinY = 2.0 + halfStaff + gap;
        const targetMinY = clearObstaclesOutward(
          'above',
          Math.max(floorMinY, startBoundY + gap),
          gH,
          gap,
          xObstacles,
          false,
          ARTICULATION_CONSTANTS.staffLineClearance,
          halfStaff
        );
        gy = targetMinY - gm.bBoxSW[1];
      } else {
        const ceilMaxY = -2.0 - halfStaff - gap;
        const targetMaxY = clearObstaclesOutward(
          'below',
          Math.min(ceilMaxY, startBoundY - gap),
          gH,
          gap,
          xObstacles,
          false,
          ARTICULATION_CONSTANTS.staffLineClearance,
          halfStaff
        );
        gy = targetMaxY - gm.bBoxNE[1];
      }
    }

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
  metrics: SmuflMetrics
): { dynamicItems: GlyphBox[]; hairpinItems: LineShape[] } {
  if (dynamicAnchors.length === 0 && hairpinFragments.length === 0) {
    return { dynamicItems: [], hairpinItems: [] };
  }
  const obstacles = itemToObstacleBoxes(existingItems);
  const dynamicItems: GlyphBox[] = [];
  const hairpinItems: LineShape[] = [];
  const thickness = metrics.engravingDefaults.hairpinThickness;
  const capR = thickness / 2;
  const opticalCenterOffset = computeHairpinOpticalCenterOffset(metrics);

  for (const side of ['below', 'above'] as const) {
    const dynGroup = dynamicAnchors.filter((d) => d.spec.placement === side);
    const hpGroup = hairpinFragments.filter((h) => h.placement === side);
    if (dynGroup.length === 0 && hpGroup.length === 0) continue;

    let baselineY = side === 'below' ? Infinity : -Infinity;

    for (const d of dynGroup) {
      const xMin = d.anchorX + d.spec.leftInkRel;
      const xMax = d.anchorX + d.spec.rightInkRel;

      if (side === 'below') {
        let localWorstMinY = -2.2;
        for (const obs of obstacles) {
          if (overlapsHorizontally(obs, xMin, xMax, 0.1)) {
            localWorstMinY = Math.min(localWorstMinY, obs.minY);
          }
        }
        const reqBaseline = localWorstMinY - ARTICULATION_CONSTANTS.dynamicGap - d.spec.maxYRel;
        baselineY = Math.min(baselineY, reqBaseline);
      } else {
        let localWorstMaxY = 2.2;
        for (const obs of obstacles) {
          if (overlapsHorizontally(obs, xMin, xMax, 0.1)) {
            localWorstMaxY = Math.max(localWorstMaxY, obs.maxY);
          }
        }
        const reqBaseline = localWorstMaxY + ARTICULATION_CONSTANTS.dynamicGap - d.spec.minYRel;
        baselineY = Math.max(baselineY, reqBaseline);
      }
    }

    for (const frag of hpGroup) {
      if (frag.x1 - frag.x0 < HAIRPIN_CONSTANTS.minFragSpan - 1e-9) continue;
      const xMin = frag.x0 - capR;
      const xMax = frag.x1 + capR;
      const leftHalf = HAIRPIN_CONSTANTS.halfAperture * frag.leftFraction;
      const rightHalf = HAIRPIN_CONSTANTS.halfAperture * frag.rightFraction;
      const maxHalfWithCap = Math.max(leftHalf, rightHalf) + capR;

      if (side === 'below') {
        let localWorstMinY = -2.2;
        for (const obs of obstacles) {
          if (overlapsHorizontally(obs, xMin, xMax, 0.1)) {
            localWorstMinY = Math.min(localWorstMinY, obs.minY);
          }
        }
        const reqBaseline =
          localWorstMinY -
          ARTICULATION_CONSTANTS.dynamicGap -
          maxHalfWithCap -
          opticalCenterOffset;
        baselineY = Math.min(baselineY, reqBaseline);
      } else {
        let localWorstMaxY = 2.2;
        for (const obs of obstacles) {
          if (overlapsHorizontally(obs, xMin, xMax, 0.1)) {
            localWorstMaxY = Math.max(localWorstMaxY, obs.maxY);
          }
        }
        const reqBaseline =
          localWorstMaxY +
          ARTICULATION_CONSTANTS.dynamicGap +
          maxHalfWithCap -
          opticalCenterOffset;
        baselineY = Math.max(baselineY, reqBaseline);
      }
    }

    if (!Number.isFinite(baselineY)) continue;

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
      dynamicItems.push(gb);
      sideDynBoxes.push(gb.bbox);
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

        hairpinItems.push(
          {
            kind: 'line',
            x1: seg.x0,
            y1: yCenter + leftHalf,
            x2: seg.x1,
            y2: yCenter + rightHalf,
            thickness,
            role: 'hairpin',
            color,
            highlightTag: frag.highlightTag,
          },
          {
            kind: 'line',
            x1: seg.x0,
            y1: yCenter - leftHalf,
            x2: seg.x1,
            y2: yCenter - rightHalf,
            thickness,
            role: 'hairpin',
            color,
            highlightTag: frag.highlightTag,
          }
        );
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
