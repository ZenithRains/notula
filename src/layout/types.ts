import type { Rational } from '../core/rational.js';
import type { NoteOrChordEventIR, RestEventIR, VoiceStemRole } from '../ir/types.js';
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
  | 'noteheadParenthesis'
  | 'flag'
  | 'rest'
  | 'accidental'
  | 'dot'
  | 'tupletDigit'
  | 'repeatDot'
  | 'articulation'
  | 'ornament'
  | 'dynamic'
  | 'fingering'
  | 'figbass'
  | 'tempoGlyph'
  | 'ottava'
  | 'pedal'
  | 'arpeggio'
  | 'breathMark'
  | 'tremolo'
  | 'microNote'
  | 'microRest';

export interface GlyphBox {
  readonly kind: 'glyph';
  readonly glyphName: SmuflGlyphName;
  readonly x: number;     // sp, glyph origin X
  readonly y: number;     // sp, glyph origin Y (Y-up)
  readonly scale: number; // default 1.0
  readonly rotateDeg?: -90 | 90;
  readonly bbox: BBox;    // absolute sp bbox in LayoutTree
  readonly role: GlyphRole;
  readonly color?: string;
  readonly highlightTag?: string;
  readonly sourceId?: string;
  readonly sourceIds?: readonly string[];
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
    | 'microLine'
    | 'hairpin'
    | 'voltaBracket'
    | 'ottavaBracket'
    | 'analysisBracket';
  readonly dashArray?: readonly [number, number]; // sp
  readonly color?: string;
  readonly highlightTag?: string;
  readonly sourceId?: string;
  readonly sourceIds?: readonly string[];
}

export interface PolygonShape {
  readonly kind: 'polygon';
  readonly points: readonly Point[];
  readonly role: 'beam' | 'degreeCaret';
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

export interface BraceShape {
  readonly kind: 'brace';
  readonly role: 'brace';
  readonly topOuter: readonly [Point, Point, Point, Point];
  readonly topInner: readonly [Point, Point, Point, Point];
  readonly botOuter: readonly [Point, Point, Point, Point];
  readonly botInner: readonly [Point, Point, Point, Point];
  readonly bbox: BBox;
  readonly color?: string;
}

export interface TextBox {
  readonly kind: 'text';
  readonly text: string;
  readonly x: number; // sp (anchor X according to align)
  readonly y: number; // sp (Y-up baseline Y)
  readonly fontSizeSp: number;
  readonly align: 'start' | 'center' | 'end';
  readonly role:
    | 'analysisAbove'
    | 'analysisBelow'
    | 'romanRoot'
    | 'romanFigure'
    | 'tempoText'
    | 'microText'
    | 'voltaLabel'
    | 'chordSymbol'
    | 'analysisBracketLabel';
  readonly italic?: boolean;
  readonly bold?: boolean;
  readonly color?: string;
  readonly highlightTag?: string;
  readonly bbox: BBox;
}

export type LayoutItem =
  | GlyphBox
  | LineShape
  | PolygonShape
  | BezierCurveShape
  | BraceShape
  | TextBox;

export interface DebugColumnInfo {
  readonly eventId: string;
  readonly time: Rational;
  readonly x: number;
  readonly staffCenterY?: number;
  readonly rodLeft: number;
  readonly rodRight: number;
  readonly springWidth: number;
}

export interface SystemBounds {
  readonly index: number;
  readonly measureIndices: readonly number[];
  readonly width: number;
  readonly minY: number;
  readonly maxY: number;
  readonly staffCenterYs: readonly number[];
}

export interface LayoutTree {
  readonly width: number;
  readonly minY: number;
  readonly maxY: number;
  readonly overflowed: boolean;
  readonly mode?: 'display' | 'compact' | 'micro';
  readonly staffId?: string;
  readonly systems?: readonly SystemBounds[];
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
  readonly maxWidth?: number; // responsive single-page system break width in sp
  readonly systemGap?: number; // vertical clearance between consecutive systems in sp (default 3.5)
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
  readonly parentheses?: readonly [GlyphBox, GlyphBox];
}

export interface BelowLabelSpec {
  readonly items: readonly LayoutItem[];
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface ChordSymbolLocalSpec {
  readonly items: readonly LayoutItem[];
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface DynamicLocalSpec {
  readonly glyphName: SmuflGlyphName;
  readonly placement: 'above' | 'below';
  readonly leftInkRel: number;
  readonly rightInkRel: number;
  readonly minYRel: number;
  readonly maxYRel: number;
  readonly anchorOffsetX: number;
  readonly eventId: string;
  readonly color?: string;
  readonly highlightTag?: string;
}

export interface ColumnLayout {
  readonly event: NoteOrChordEventIR | RestEventIR;
  readonly measureIndex: number;
  readonly voiceIndex?: number;
  readonly stemRole?: VoiceStemRole;
  readonly isBeamed: boolean;
  readonly stemDir: 'up' | 'down' | null;
  readonly stemCenterXRel: number | null;
  readonly heads: readonly PositionedHead[];
  readonly ledgerLines: readonly LineShape[];
  readonly accidentals: readonly GlyphBox[];
  readonly arpeggios: readonly GlyphBox[];
  readonly dots: readonly GlyphBox[];
  readonly restGlyph: GlyphBox | null;
  readonly breathGlyph: GlyphBox | null;
  readonly tremoloGlyph: GlyphBox | null;
  readonly unisonMergedIntoV1?: boolean;
  readonly unBeamedStem: LineShape | null;
  readonly unBeamedFlag: GlyphBox | null;
  readonly graceItems: readonly LayoutItem[];
  readonly acciaccaturaSlurSource?: {
    readonly x: number;
    readonly minY: number;
    readonly maxY: number;
    readonly parenMinY?: number;
    readonly color?: string;
    readonly highlightTag?: string;
  };
  readonly belowLabelLocal?: BelowLabelSpec | null;
  readonly chordSymbolLocal?: ChordSymbolLocalSpec | null;
  readonly dynamicLocal?: DynamicLocalSpec | null;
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
  highlightTag?: string,
  rotateDeg?: -90 | 90
): GlyphBox {
  const m = metrics.glyphs[glyphName];
  const [swX, swY] = m.bBoxSW;
  const [neX, neY] = m.bBoxNE;
  let bbox: BBox;
  if (rotateDeg === -90) {
    bbox = {
      minX: x - neY * scale,
      minY: y + swX * scale,
      maxX: x - swY * scale,
      maxY: y + neX * scale,
    };
  } else if (rotateDeg === 90) {
    bbox = {
      minX: x + swY * scale,
      minY: y - neX * scale,
      maxX: x + neY * scale,
      maxY: y - swX * scale,
    };
  } else {
    bbox = {
      minX: x + swX * scale,
      minY: y + swY * scale,
      maxX: x + neX * scale,
      maxY: y + neY * scale,
    };
  }
  return {
    kind: 'glyph',
    glyphName,
    x,
    y,
    scale,
    ...(rotateDeg !== undefined ? { rotateDeg } : {}),
    bbox,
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
  if (item.kind === 'brace') {
    const shift4 = (pts: readonly [Point, Point, Point, Point]): readonly [Point, Point, Point, Point] => [
      { x: pts[0].x + dx, y: pts[0].y },
      { x: pts[1].x + dx, y: pts[1].y },
      { x: pts[2].x + dx, y: pts[2].y },
      { x: pts[3].x + dx, y: pts[3].y },
    ];
    return {
      ...item,
      topOuter: shift4(item.topOuter),
      topInner: shift4(item.topInner),
      botOuter: shift4(item.botOuter),
      botInner: shift4(item.botInner),
      bbox: {
        minX: item.bbox.minX + dx,
        minY: item.bbox.minY,
        maxX: item.bbox.maxX + dx,
        maxY: item.bbox.maxY,
      },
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
  if (item.kind === 'brace') {
    const shift4 = (pts: readonly [Point, Point, Point, Point]): readonly [Point, Point, Point, Point] => [
      { x: pts[0].x, y: pts[0].y + dy },
      { x: pts[1].x, y: pts[1].y + dy },
      { x: pts[2].x, y: pts[2].y + dy },
      { x: pts[3].x, y: pts[3].y + dy },
    ];
    return {
      ...item,
      topOuter: shift4(item.topOuter),
      topInner: shift4(item.topInner),
      botOuter: shift4(item.botOuter),
      botInner: shift4(item.botInner),
      bbox: {
        minX: item.bbox.minX,
        minY: item.bbox.minY + dy,
        maxX: item.bbox.maxX,
        maxY: item.bbox.maxY + dy,
      },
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
