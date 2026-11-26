import type { Rational } from '../core/rational.js';
import type { MeasureEventIR } from '../ir/types.js';
import type { SmuflGlyphName, SmuflMetrics } from '../metrics/bravura-metrics.js';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface BBox {
  readonly minX: number; // sp
  readonly minY: number; // sp (Y-up)
  readonly maxX: number; // sp
  readonly maxY: number; // sp (Y-up)
}

export type GlyphRole =
  | 'clef'
  | 'keyAccidental'
  | 'timeSig'
  | 'notehead'
  | 'flag'
  | 'rest'
  | 'accidental'
  | 'dot'
  | 'tupletDigit'
  | 'repeatDot'
  | 'fingering'
  | 'figbass'
  | 'microNote'
  | 'microRest';

export interface GlyphBox {
  readonly kind: 'glyph';
  readonly glyphName: SmuflGlyphName;
  readonly x: number;     // sp, glyph origin X
  readonly y: number;     // sp, glyph origin Y (Y-up)
  readonly scale: number; // default 1.0
  readonly bbox: BBox;    // absolute sp bbox in LayoutTree
  readonly role: GlyphRole;
  readonly color?: string;
  readonly highlightTag?: string;
  readonly sourceId?: string;
}

export interface LineShape {
  readonly kind: 'line';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly thickness: number; // sp
  readonly role:
    | 'staffLine'
    | 'stem'
    | 'ledgerLine'
    | 'barline'
    | 'tupletBracket'
    | 'graceSlash'
    | 'microLine';
  readonly color?: string;
  readonly highlightTag?: string;
}

export interface PolygonShape {
  readonly kind: 'polygon';
  readonly points: readonly Point[];
  readonly role: 'beam';
  readonly color?: string;
  readonly highlightTag?: string;
}

export interface BezierCurveShape {
  readonly kind: 'bezierPath';
  readonly role: 'tie' | 'slur';
  readonly outer: readonly [Point, Point, Point, Point];
  readonly inner: readonly [Point, Point, Point, Point];
  readonly color?: string;
  readonly highlightTag?: string;
}

export interface TextBox {
  readonly kind: 'text';
  readonly text: string;
  readonly x: number; // sp (anchor X according to align)
  readonly y: number; // sp (Y-up baseline Y)
  readonly fontSizeSp: number;
  readonly align: 'start' | 'center' | 'end';
  readonly role: 'analysisAbove' | 'analysisBelow' | 'romanRoot' | 'romanFigure' | 'microText';
  readonly italic?: boolean;
  readonly bold?: boolean;
  readonly color?: string;
  readonly highlightTag?: string;
  readonly bbox: BBox;
}

export type LayoutItem = GlyphBox | LineShape | PolygonShape | BezierCurveShape | TextBox;

export interface DebugColumnInfo {
  readonly eventId: string;
  readonly time: Rational;
  readonly x: number;
  readonly rodLeft: number;
  readonly rodRight: number;
  readonly springWidth: number;
}

export interface LayoutTree {
  readonly width: number;
  readonly minY: number;
  readonly maxY: number;
  readonly overflowed: boolean;
  readonly mode?: 'display' | 'compact' | 'micro';
  readonly staffId?: string;
  readonly items: readonly LayoutItem[];
  readonly debug: {
    readonly anchors: readonly { readonly x: number; readonly y: number; readonly label: string }[];
    readonly columns: readonly DebugColumnInfo[];
  };
}

export type EmbedMode = 'display' | 'compact' | 'micro';

export interface LayoutOptions {
  readonly metrics?: SmuflMetrics;
  readonly targetWidth?: number; // block justified width in sp
  readonly hideTimeSig?: boolean;
  readonly mode?: EmbedMode;
  readonly palette?: Readonly<Record<string, string>>;
  readonly suppressFinalImplicitBarline?: boolean;
}

export interface PositionedHead {
  readonly staffStep: number;
  readonly dx: number;
  readonly y: number;
  readonly glyph: GlyphBox;
}

export interface BelowLabelSpec {
  readonly items: readonly LayoutItem[];
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface ColumnLayout {
  readonly event: MeasureEventIR;
  readonly measureIndex: number;
  readonly isBeamed: boolean;
  readonly stemDir: 'up' | 'down' | null;
  readonly stemCenterXRel: number | null;
  readonly heads: readonly PositionedHead[];
  readonly ledgerLines: readonly LineShape[];
  readonly accidentals: readonly GlyphBox[];
  readonly dots: readonly GlyphBox[];
  readonly restGlyph: GlyphBox | null;
  readonly unBeamedStem: LineShape | null;
  readonly unBeamedFlag: GlyphBox | null;
  readonly graceItems: readonly LayoutItem[];
  readonly belowLabelLocal?: BelowLabelSpec | null;
  readonly leftExtent: number;
  readonly rightExtent: number;
  readonly anchors: readonly { readonly x: number; readonly y: number; readonly label: string }[];
}

export function makeGlyphBox(
  glyphName: SmuflGlyphName,
  x: number,
  y: number,
  role: GlyphRole,
  metrics: SmuflMetrics,
  scale = 1,
  sourceId?: string,
  color?: string,
  highlightTag?: string
): GlyphBox {
  const m = metrics.glyphs[glyphName];
  return {
    kind: 'glyph',
    glyphName,
    x,
    y,
    scale,
    bbox: {
      minX: x + m.bBoxSW[0] * scale,
      minY: y + m.bBoxSW[1] * scale,
      maxX: x + m.bBoxNE[0] * scale,
      maxY: y + m.bBoxNE[1] * scale,
    },
    role,
    color,
    highlightTag,
    sourceId,
  };
}

export function shiftItemX<T extends LayoutItem>(item: T, dx: number): T {
  if (item.kind === 'glyph') {
    return {
      ...item,
      x: item.x + dx,
      bbox: {
        minX: item.bbox.minX + dx,
        minY: item.bbox.minY,
        maxX: item.bbox.maxX + dx,
        maxY: item.bbox.maxY,
      },
    };
  }
  if (item.kind === 'text') {
    return {
      ...item,
      x: item.x + dx,
      bbox: {
        minX: item.bbox.minX + dx,
        minY: item.bbox.minY,
        maxX: item.bbox.maxX + dx,
        maxY: item.bbox.maxY,
      },
    };
  }
  if (item.kind === 'line') {
    return {
      ...item,
      x1: item.x1 + dx,
      x2: item.x2 + dx,
    };
  }
  if (item.kind === 'polygon') {
    return {
      ...item,
      points: item.points.map((pt) => ({ x: pt.x + dx, y: pt.y })),
    };
  }
  return {
    ...item,
    outer: [
      { x: item.outer[0].x + dx, y: item.outer[0].y },
      { x: item.outer[1].x + dx, y: item.outer[1].y },
      { x: item.outer[2].x + dx, y: item.outer[2].y },
      { x: item.outer[3].x + dx, y: item.outer[3].y },
    ],
    inner: [
      { x: item.inner[0].x + dx, y: item.inner[0].y },
      { x: item.inner[1].x + dx, y: item.inner[1].y },
      { x: item.inner[2].x + dx, y: item.inner[2].y },
      { x: item.inner[3].x + dx, y: item.inner[3].y },
    ],
  };
}

export function shiftItemY<T extends LayoutItem>(item: T, dy: number): T {
  if (item.kind === 'glyph') {
    return {
      ...item,
      y: item.y + dy,
      bbox: {
        minX: item.bbox.minX,
        minY: item.bbox.minY + dy,
        maxX: item.bbox.maxX,
        maxY: item.bbox.maxY + dy,
      },
    };
  }
  if (item.kind === 'text') {
    return {
      ...item,
      y: item.y + dy,
      bbox: {
        minX: item.bbox.minX,
        minY: item.bbox.minY + dy,
        maxX: item.bbox.maxX,
        maxY: item.bbox.maxY + dy,
      },
    };
  }
  if (item.kind === 'line') {
    return {
      ...item,
      y1: item.y1 + dy,
      y2: item.y2 + dy,
    };
  }
  if (item.kind === 'polygon') {
    return {
      ...item,
      points: item.points.map((pt) => ({ x: pt.x, y: pt.y + dy })),
    };
  }
  return {
    ...item,
    outer: [
      { x: item.outer[0].x, y: item.outer[0].y + dy },
      { x: item.outer[1].x, y: item.outer[1].y + dy },
      { x: item.outer[2].x, y: item.outer[2].y + dy },
      { x: item.outer[3].x, y: item.outer[3].y + dy },
    ],
    inner: [
      { x: item.inner[0].x, y: item.inner[0].y + dy },
      { x: item.inner[1].x, y: item.inner[1].y + dy },
      { x: item.inner[2].x, y: item.inner[2].y + dy },
      { x: item.inner[3].x, y: item.inner[3].y + dy },
    ],
  };
}
