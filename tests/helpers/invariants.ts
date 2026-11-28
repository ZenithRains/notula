// SPDX-License-Identifier: MIT
import {
  BRAVURA_GLYPH_PATHS, BRAVURA_METRICS, compile, compileMicro, emitSvg as renderToSvg, emitSvgHast,
  renderMicroToString, renderToString,
  type BBox, type CompileResult, type GlyphBox, type LayoutItem, type LayoutTree, type LineShape,
  type GraceEventIR, type MeasureEventIR, type MicroRenderOptions, type Point,
  type PolygonShape, type RenderOptions, type SystemBounds,
} from '../../src/index.js';
import { buildPlaybackTimeline } from '../../src/audio/timeline.js';
import { cmp } from '../../src/core/rational.js';
import { buildAccidentalCutoutRects } from '../../src/layout/accidentals.js';
import {
  buildTempoMarkLocalItems, CHORD_SYMBOL_CONSTANTS, collectObstacleBoxes, getItemBBox,
} from '../../src/layout/annotations.js';
import { BEAM_CONSTANTS, buildBeamSegmentsFromCounts } from '../../src/layout/beaming.js';
import { GRACE_CONSTANTS } from '../../src/layout/grace.js';
import { PREAMBLE_CONSTANTS, buildSynchronizedPreamble } from '../../src/layout/staff.js';
import { buildBarlineShapes } from '../../src/layout/spacing.js';
import { OTTAVA_CONSTANTS } from '../../src/layout/systems.js';
import { sanitizeFinite } from '../../src/svg/emitter.js';
import { CROSS_SYSTEM_CONSTANTS, TIE_SLUR_CONSTANTS, cubicPoint } from '../../src/layout/ties-slurs.js';

export interface InvariantViolation {
  level: 'P0' | 'P1';
  code: string;
  message: string;
  systemIndex?: number;
  coordinates?: readonly { role: string; box: BBox }[];
}

type Report = (code: string, message: string, systemIndex?: number,
  coordinates?: InvariantViolation['coordinates']) => void;
type ItemBox = { item: LayoutItem; box: BBox };
type Unit = { kind: string; pieces: ItemBox[]; box: BBox };

const envelopeTol = 1e-4;
const collisionTol = 1e-3;
const nonFiniteToken = /\b(NaN|Infinity|-Infinity)\b/;

function reporters() {
  const p0: InvariantViolation[] = [];
  const p1: InvariantViolation[] = [];
  const report = (level: InvariantViolation['level'], list: InvariantViolation[]): Report =>
    (code, message, systemIndex, coordinates) => list.push({
      level, code, message, ...(systemIndex === undefined ? {} : { systemIndex }),
      ...(coordinates === undefined ? {} : { coordinates }),
    });
  return { p0, p1, critical: report('P0', p0), major: report('P1', p1) };
}

function attempt<T>(name: string, action: () => T, report: Report): T | undefined {
  try {
    return action();
  } catch (error) {
    report('THREW', `${name}: ${String(error)}`);
    return undefined;
  }
}

function checkNumbers(value: unknown, path: string, report: Report): void {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    report('NONFINITE', `${path} = ${value}`);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      checkNumbers(child, `${path}.${key}`, report);
    }
  }
}

function checkSvg(svg: string | undefined, name: string, report: Report, expectInk = true): void {
  if (svg === undefined) return;
  if (!/^<svg[\s>]/.test(svg) || (expectInk && !/<(?:rect|line|path|polygon|text|use)\b/.test(svg))) {
    report('SVG_EMPTY', `${name} has no SVG drawing elements`);
  }
  // Check serialized numbers while allowing literal labels such as "Infinity".
  const numericAttributes = /(?:^|\s)(?:viewBox|[xy][12]?|c[xy]|r|width|height|d|points|transform|font-size|stroke-width|stroke-dasharray|opacity)="[^"]*"/g;
  const tags = svg.match(/<[^>]+>/g) ?? [];
  for (const tag of tags) {
    if (Array.from(tag.matchAll(numericAttributes)).some(([attr]) => nonFiniteToken.test(attr)) ||
        /(?:width|height|vertical-align):(?:NaN|Infinity|-Infinity)em\b/.test(tag)) {
      report('SVG_NONFINITE', `${name} contains nonfinite geometry`);
      return;
    }
  }
}

function validBox(box: BBox): boolean {
  return Object.values(box).every(Number.isFinite) &&
    box.minX <= box.maxX && box.minY <= box.maxY;
}

function inVerticalBounds(box: BBox, bounds: Pick<BBox, 'minY' | 'maxY'>): boolean {
  return box.minY >= bounds.minY - envelopeTol && box.maxY <= bounds.maxY + envelopeTol;
}

function intersects(a: BBox, b: BBox): boolean {
  return a.minX < b.maxX - collisionTol && a.maxX > b.minX + collisionTol &&
    a.minY < b.maxY - collisionTol && a.maxY > b.minY + collisionTol;
}

function describe({ item, box }: ItemBox): string {
  const detail = item.kind === 'text' ? ` ${JSON.stringify(item.text)}` :
    item.kind === 'glyph' ? ` ${item.glyphName}` : '';
  return `${item.role}${detail} @ (${box.minX.toFixed(3)}, ${box.minY.toFixed(3)})`;
}

function coordinates(...pieces: ItemBox[]): NonNullable<InvariantViolation['coordinates']> {
  return pieces.map(({ item, box }) => ({ role: item.role, box }));
}

function checkTimeline(timeline: ReturnType<typeof buildPlaybackTimeline>, report: Report): void {
  checkNumbers(timeline, 'timeline', report);
  if (timeline.totalDurationSec < 0) {
    report('AUDIO_TOTAL_DURATION', `Total duration is ${timeline.totalDurationSec}`);
  }
  for (const note of timeline.events) {
    if (note.startSec < 0 || note.durationSec <= 0 || note.frequencyHz <= 0 ||
        !Number.isInteger(note.midi) || note.midi < 0 || note.midi > 127) {
      report('AUDIO_NOTE', `${note.eventId}: MIDI ${note.midi}, ${note.frequencyHz} Hz, start ${note.startSec}s, duration ${note.durationSec}s`);
    }
  }
  // Pedal hold is folded into note durations. Visual spans are separate from sounded events.
  for (const span of timeline.visualSpans) {
    if (span.startSec < 0 || span.endSec < span.startSec) {
      report('AUDIO_VISUAL_SPAN', `${span.eventId}: ${span.startSec}s to ${span.endSec}s`);
    }
  }
}

function checkAccidentals(items: ItemBox[], index: number, metrics: typeof BRAVURA_METRICS, report: Report): void {
  const accidentals = items.flatMap(({ item, box }, position) => {
    if (item.kind !== 'glyph' || item.role !== 'accidental') return [];
    const rects = buildAccidentalCutoutRects(item.glyphName, item.y, metrics, item.scale, false)
      .map(rect => ({ ...rect, minX: rect.minX + box.maxX, maxX: rect.maxX + box.maxX }));
    return [{ item, box, position, rects }];
  });
  // Cautionary signs are emitted as contiguous left/sign/right glyphs with one source.
  const ownPairs = new Map<number, number>();
  for (let i = 1; i + 1 < accidentals.length; i++) {
    const left = accidentals[i - 1]!;
    const sign = accidentals[i]!;
    const right = accidentals[i + 1]!;
    if (left.item.glyphName === 'accidentalParensLeft' &&
        right.item.glyphName === 'accidentalParensRight' &&
        left.position + 1 === sign.position && sign.position + 1 === right.position &&
        left.item.sourceId === sign.item.sourceId && right.item.sourceId === sign.item.sourceId &&
        left.item.y === sign.item.y && right.item.y === sign.item.y) {
      ownPairs.set(i - 1, i);
      ownPairs.set(i + 1, i);
    }
  }
  for (let i = 0; i < accidentals.length; i++) {
    const a = accidentals[i]!;
    for (let j = i + 1; j < accidentals.length; j++) {
      const b = accidentals[j]!;
      if (ownPairs.get(i) === j || ownPairs.get(j) === i || !intersects(a.box, b.box)) continue;
      if (a.rects.some(rect => b.rects.some(other => intersects(rect, other)))) {
        report('ACCIDENTAL_OVERLAP', `${describe(a)} overlaps ${describe(b)}`, index, coordinates(a, b));
      }
    }
  }
}

function annotationUnits(items: ItemBox[], tempos: readonly (readonly LayoutItem[])[]): Unit[] {
  const units: Unit[] = [];
  const roleAt = (i: number) => items[i]?.item.role;
  const chordRoot = (item: LayoutItem | undefined) => item?.kind === 'text' &&
    item.role === 'chordSymbol' &&
    item.fontSizeSp === CHORD_SYMBOL_CONSTANTS.rootFontSizeSp * CHORD_SYMBOL_CONSTANTS.displayScale;
  const degreeEnd = (i: number) => {
    const glyph = items[i]?.item;
    if (glyph?.kind !== 'glyph' || glyph.role !== 'figbass') return i;
    if (roleAt(i + 1) === 'degreeCaret') return i + 2;
    const digit = items[i + 1]?.item;
    if (digit?.kind === 'glyph' && digit.role === 'figbass' &&
        /^(figbassSharp|figbassFlat|figbassNatural)$/.test(glyph.glyphName) &&
        glyph.y === digit.y && roleAt(i + 2) === 'degreeCaret') return i + 3;
    return i;
  };
  let tempoIndex = 0;
  for (let i = 0; i < items.length;) {
    const item = items[i]!.item;
    let end = i + 1;
    let kind: string = item.role;
    if (item.role === 'chordSymbol') {
      while ((roleAt(end) === 'chordSymbol' && !chordRoot(items[end]?.item)) ||
        roleAt(end) === 'accidental') end++;
    } else if (degreeEnd(i) > i) {
      kind = 'degree';
      end = degreeEnd(i);
    } else if (item.role === 'romanRoot') {
      const figure = () => roleAt(end) === 'romanFigure' ||
        (roleAt(end) === 'figbass' && degreeEnd(end) === end);
      while (figure()) end++;
      const secondary = items[end]?.item;
      if (secondary?.kind === 'text' && secondary.role === 'romanRoot' && secondary.text.startsWith('/')) end++;
    } else if (item.role === 'analysisBracket' || item.role === 'voltaBracket') {
      while (roleAt(end) === item.role) {
        const hook = items[end]!.item;
        if (hook.kind !== 'line' || hook.x1 !== hook.x2) break;
        end++;
      }
      const labelRole = item.role === 'analysisBracket' ? 'analysisBracketLabel' : 'voltaLabel';
      if (roleAt(end) === labelRole) end++;
    } else if (item.role === 'tempoText' || item.role === 'tempoGlyph') {
      kind = 'tempo';
      const expected = tempos[tempoIndex];
      if (expected?.every((part, j) => {
        const actual = items[i + j]?.item;
        return part.kind === 'text' && actual?.kind === 'text' && part.text === actual.text ||
          part.kind === 'glyph' && actual?.kind === 'glyph' && part.glyphName === actual.glyphName;
      })) {
        end = i + expected.length;
        tempoIndex++;
      }
    } else if (item.role === 'hairpin' && item.kind === 'line') {
      const other = items[end]?.item;
      // Opposite arms share a span and are emitted together, including their common tip.
      if (other?.kind === 'line' && other.role === 'hairpin' && item.x1 === other.x1 &&
          item.x2 === other.x2 && near(item.y1 + other.y1, item.y2 + other.y2) &&
          item.y1 >= other.y1 && item.y2 >= other.y2) end++;
    } else if (item.role === 'ottava') {
      while (roleAt(end) === 'ottava') {
        const next = items[end]!.item;
        if (next.kind !== 'glyph' || next.glyphName === 'octaveParensLeft' ||
            (item.glyphName !== 'octaveParensLeft' && next.glyphName !== 'octaveParensRight')) break;
        end++;
        if (next.glyphName === 'octaveParensRight') break;
      }
      while (roleAt(end) === 'ottavaBracket') end++;
    } else if (!['analysisBelow', 'analysisAbove', 'degreeCaret', 'romanFigure', 'pedal',
      'analysisBracketLabel', 'voltaLabel', 'ottavaBracket', 'hairpin', 'tie', 'slur',
      'tupletBracket', 'dynamic'].includes(item.role)) {
      i++;
      continue;
    }
    const pieces = items.slice(i, end);
    const box = pieces.reduce<BBox>((a, { box: b }) => ({
      minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX),
      minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY),
    }), pieces[0]!.box);
    units.push({ kind, pieces, box });
    i = end;
  }
  return units;
}

const collisionKinds = new Set([
  'chordSymbol', 'degree', 'romanRoot', 'analysisBracket', 'voltaBracket', 'tempo', 'pedal', 'ottava',
]);
const pedalObstacles = new Set([
  'notehead', 'ledgerLine', 'stem', 'clef', 'dynamic', 'romanRoot', 'romanFigure',
  'analysisBelow', 'analysisBracket', 'analysisBracketLabel', 'pedal',
]);

function checkAnnotations(units: Unit[], items: ItemBox[], tree: LayoutTree, padX: number,
  index: number, report: Report): void {
  const curveBoxes = new Map(items.filter(({ item }) => item.kind === 'bezierPath')
    .map(({ item }) => [item, collectObstacleBoxes([item])]));
  const romanPieces = new Set(units.filter(unit => unit.kind === 'romanRoot')
    .flatMap(unit => unit.pieces));
  for (let i = 0; i < units.length; i++) {
    const a = units[i]!;
    if (a.box.minX < (tree.minX ?? 0) - padX - envelopeTol || a.box.maxX > tree.width + padX + envelopeTol ||
        !inVerticalBounds(a.box, tree)) {
      report('ANNOTATION_VIEWPORT', `${describe(a.pieces[0]!)} is outside the viewport`, index);
    }
    if (!collisionKinds.has(a.kind)) continue;
    for (const b of units.slice(i + 1)) {
      if (collisionKinds.has(b.kind) && intersects(a.box, b.box)) {
        report('ANNOTATION_OVERLAP', `${describe(a.pieces[0]!)} overlaps ${describe(b.pieces[0]!)}`, index, coordinates(a.pieces[0]!, b.pieces[0]!));
      }
    }
    if (a.kind === 'analysisBracket' || a.kind === 'pedal') {
      for (const piece of a.pieces) {
        for (const obstacle of items) {
          const role = obstacle.item.role;
          const eligible = a.kind === 'analysisBracket'
            ? role !== 'analysisBracket' && role !== 'analysisBracketLabel' && role !== 'staffLine'
            : obstacle !== piece && (pedalObstacles.has(role) || romanPieces.has(obstacle));
          if (eligible && (curveBoxes.get(obstacle.item) ?? [obstacle.box]).some(box => intersects(piece.box, box))) {
            report(a.kind === 'pedal' ? 'PEDAL_OVERLAP' : 'BRACKET_OVERLAP',
              `${describe(piece)} overlaps ${describe(obstacle)}`, index, coordinates(piece, obstacle));
          }
        }
      }
    }
  }
}

type SystemItems = { bounds: SystemBounds; items: ItemBox[]; units: Unit[] };

function checkNotationCollisions(systems: SystemItems[], res: CompileResult, report: Report): void {
  const onsets = new Map<string, { key: string; voice: number }>();
  for (const staff of res.ir.staves) {
    for (const measure of staff.measures) {
      if (measure.voices.length !== 2) continue;
      for (const voice of measure.voices) {
        for (const { id, beatStart } of voice.events) {
          onsets.set(id, { key: `${staff.id}:${measure.index}:${beatStart.num}/${beatStart.den}`, voice: voice.voiceIndex });
        }
      }
    }
  }
  const crossVoice = (a: GlyphBox, b: GlyphBox): boolean => {
    if (!a.sourceId || !b.sourceId || a.sourceIds?.includes(b.sourceId) || b.sourceIds?.includes(a.sourceId)) return false;
    const aa = onsets.get(a.sourceId);
    const bb = onsets.get(b.sourceId);
    return aa !== undefined && bb !== undefined && aa.key === bb.key && aa.voice !== bb.voice;
  };

  const crossStemIds = new Set(res.ir.staves.flatMap((staff) => staff.measures.flatMap((measure) =>
    measure.beamGroups.flatMap((group) => group.crossStaff ? group.eventIds : []))));
  for (const { bounds, items, units } of systems) {
    const dots = items.filter(({ item }) => item.role === 'dot');
    const heads = items.filter(({ item }) => item.role === 'notehead');
    const tupletObstacles = items.filter(({ item }) => item.role === 'beam' || item.role === 'tupletBracket');
    const checkOverlap = (a: ItemBox, b: ItemBox, code: string): void => {
      if (!intersects(a.box, b.box)) return;
      const width = b.box.maxX - b.box.minX;
      if (b.item.kind === 'polygon' && b.item.role === 'beam' && b.item.points.length === 4 && width > 0) {
        const [p0, p1, p2, p3] = b.item.points;
        const x0 = Math.max(a.box.minX, b.box.minX);
        const x1 = Math.min(a.box.maxX, b.box.maxX);
        const at = (left: number, right: number, x: number) =>
          left + (right - left) * (x - b.box.minX) / width;
        const heights = [
          at(p0!.y, p1!.y, x0), at(p0!.y, p1!.y, x1),
          at(p3!.y, p2!.y, x0), at(p3!.y, p2!.y, x1),
        ];
        if (!intersects(a.box, { ...b.box, minY: Math.min(...heights), maxY: Math.max(...heights) })) return;
      }
      report(code, `${describe(a)} overlaps ${describe(b)}`, bounds.index, coordinates(a, b));
    };
    for (const [i, dot] of dots.entries()) {
      for (const other of dots.slice(i + 1)) {
        if (dot.item.kind !== 'glyph' || other.item.kind !== 'glyph') continue;
        // Rest dots lack event provenance. A coincident ink overlap still indicates a collision.
        if (!dot.item.sourceId || !other.item.sourceId || crossVoice(dot.item, other.item)) {
          checkOverlap(dot, other, 'DOT_OVERLAP');
        }
      }
    }
    for (const a of items) {
      if (a.item.kind === 'glyph' && a.item.role === 'flag') {
        for (const head of heads) {
          if (head.item.kind === 'glyph' && crossVoice(a.item, head.item)) {
            checkOverlap(a, head, 'FLAG_HEAD_OVERLAP');
          }
        }
      } else if (a.item.role === 'tupletDigit') {
        for (const obstacle of tupletObstacles) checkOverlap(a, obstacle, 'TUPLET_DIGIT_OVERLAP');
      }
    }
    // Cross-staff beam polygons precede the local staff items in each system.
    const gapBeams = items.slice(0, items.findIndex(({ item }) => item.role !== 'beam'));
    if (crossStemIds.size === 0 || gapBeams.length === 0) continue;
    const gapStems = items.flatMap(({ item }) => {
      if (item.kind !== 'line' || item.role !== 'stem' || !crossStemIds.has(item.sourceId!)) return [];
      const half = item.thickness / 2;
      return [{ item, box: {
        minX: item.x1 - half, maxX: item.x1 + half,
        minY: Math.min(item.y1, item.y2), maxY: Math.max(item.y1, item.y2),
      } }];
    });
    const dynamics = items.filter(({ item }) => item.role === 'dynamic');
    dynamics.forEach((dynamic, i) => {
      for (const other of dynamics.slice(i + 1)) checkOverlap(dynamic, other, 'CROSS_STAFF_DYNAMIC_OVERLAP');
    });
    const gapInk = [...gapStems, ...gapBeams];
    for (const { kind, pieces } of units) {
      if (['analysisAbove', 'analysisBelow', 'chordSymbol', 'degree', 'romanRoot'].includes(kind)) {
        for (const piece of pieces) {
          for (const obstacle of gapInk) {
            checkOverlap(piece, obstacle, 'CROSS_STAFF_ANNOTATION_OVERLAP');
          }
        }
      }
    }
    for (const tie of items) {
      if (tie.item.kind !== 'bezierPath' || tie.item.role !== 'tie') continue;
      const { outer, inner } = tie.item;
      for (let i = 0; i < 64; i++) {
        const points = [cubicPoint(...outer, i / 64), cubicPoint(...inner, i / 64),
          cubicPoint(...outer, (i + 1) / 64), cubicPoint(...inner, (i + 1) / 64)];
        const box = {
          minX: Math.min(...points.map((p) => p.x)), maxX: Math.max(...points.map((p) => p.x)),
          minY: Math.min(...points.map((p) => p.y)), maxY: Math.max(...points.map((p) => p.y)),
        };
        const [outerStart, innerStart, outerEnd, innerEnd] = points;
        const triangles = [[outerStart!, innerStart!, innerEnd!], [outerStart!, innerEnd!, outerEnd!]];
        for (const beam of gapBeams) {
          const polygon = beam.item;
          if (polygon.kind !== 'polygon' || !intersects(box, beam.box) ||
              !triangles.some(triangle => convexOverlap(triangle, polygon.points))) continue;
          checkOverlap({ item: tie.item, box }, beam, 'CROSS_STAFF_TIE_BEAM_OVERLAP');
        }
      }
    }
  }
}

type Beam = ItemBox & { item: PolygonShape };
type BeamMember = Pick<MeasureEventIR | GraceEventIR, 'id' | 'beamCount'>;
type Stem = LineShape & { sourceId: string };
type Ink = readonly (readonly Point[])[];

const near = (a: number, b: number) => Math.abs(a - b) <= envelopeTol;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function rectangle(box: BBox): Point[] {
  return [
    { x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY },
  ];
}

// Separating axes distinguish stroke crossings from overlapping diagonal bounding boxes.
function convexOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  for (const polygon of [a, b]) {
    for (const [i, p] of polygon.entries()) {
      const q = polygon[(i + 1) % polygon.length]!;
      const length = Math.hypot(q.x - p.x, q.y - p.y);
      if (length < envelopeTol) continue;
      const x = (q.y - p.y) / length;
      const y = (p.x - q.x) / length;
      const measure = (poly: readonly Point[]) => {
        let low = Infinity;
        let high = -Infinity;
        for (const point of poly) {
          const n = x * point.x + y * point.y;
          low = Math.min(low, n);
          high = Math.max(high, n);
        }
        return [low, high] as const;
      };
      const [a0, a1] = measure(a);
      const [b0, b1] = measure(b);
      if (Math.min(a1, b1) - Math.max(a0, b0) <= collisionTol) return false;
    }
  }
  return true;
}

function lineInk(line: LineShape): Ink {
  const { x1, y1, x2, y2, thickness, dashArray } = line;
  const length = Math.hypot(x2 - x1, y2 - y1);
  if (length <= envelopeTol || thickness <= 0) return [];
  const dx = (x2 - x1) / length;
  const dy = (y2 - y1) / length;
  const r = thickness / 2;
  const at = (t: number, normal: number): Point =>
    ({ x: x1 + dx * t - dy * normal, y: y1 + dy * t + dx * normal });
  const stroke = (start: number, end: number) =>
    [at(start, r), at(end, r), at(end, -r), at(start, -r)];
  if (dashArray && dashArray[0] > 0 && dashArray[1] > 0) {
    const dashes: Point[][] = [];
    for (let start = 0; start < length; start += dashArray[0] + dashArray[1]) {
      dashes.push(stroke(start, Math.min(length, start + dashArray[0])));
    }
    return dashes;
  }
  if (line.role !== 'hairpin') return [stroke(0, length)];
  // The SVG emitter uses round caps on hairpins and butt caps on the other lines.
  return [[0, length].flatMap((t, end) => Array.from({ length: 9 }, (_, i) => {
    const angle = (end === 0 ? Math.PI : 0) + Math.PI * (i / 8 - 0.5);
    return at(t + r * Math.cos(angle), r * Math.sin(angle));
  }))];
}

const headOutlines = new Map<string, Point[]>();

function headOutline(glyphName: GlyphBox['glyphName']): Point[] {
  const previous = headOutlines.get(glyphName);
  if (previous) return previous;
  // Bravura's standard noteheads start with a convex, closed cubic contour.
  // The hollow heads' interior contours follow it and are not part of their silhouette.
  const contour = /^M([^c]+)c([^a-zA-Z]+)/.exec(BRAVURA_GLYPH_PATHS.paths[glyphName]);
  const coords = (value: string) => (value.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const [x, y] = coords(contour?.[1] ?? '');
  const curves = coords(contour?.[2] ?? '');
  if (x === undefined || y === undefined || curves.length === 0 || curves.length % 6) return [];
  const outline = [{ x, y }];
  let start = outline[0]!;
  for (let i = 0; i < curves.length; i += 6) {
    const point = (j: number) => ({ x: start.x + curves[i + j]!, y: start.y + curves[i + j + 1]! });
    const a = point(0), b = point(2), end = point(4);
    for (let j = 1; j <= 12; j++) outline.push(cubicPoint(start, a, b, end, j / 12));
    start = end;
  }
  headOutlines.set(glyphName, outline);
  return outline;
}

function inkGeometry(piece: ItemBox, useBravuraHeads: boolean): Ink {
  const { item, box } = piece;
  if (item.kind === 'polygon') return [item.points];
  if (item.kind === 'line') return lineInk(item);
  if (item.kind === 'glyph' && item.role === 'notehead' && useBravuraHeads) {
    const outline = headOutline(item.glyphName);
    const scale = 4 * item.scale / BRAVURA_GLYPH_PATHS.unitsPerEm;
    if (outline.length > 0) return [outline.map(p => ({ x: item.x + p.x * scale, y: item.y - p.y * scale }))];
  }
  return [rectangle(box)];
}

function beamRangeAt(beam: Beam, x: number): [bottom: number, top: number] {
  const [p, q, r, s] = beam.item.points;
  const t = (x - p!.x) / (q!.x - p!.x);
  const a = lerp(p!.y, q!.y, t);
  const b = lerp(s!.y, r!.y, t);
  return [Math.min(a, b), Math.max(a, b)];
}

function ownsHead(head: LayoutItem, owners: ReadonlySet<string>): boolean {
  return head.kind === 'glyph' && (owners.has(head.sourceId ?? '') ||
    head.sourceIds?.some(id => owners.has(id)) === true);
}

function checkBeamGeometry(system: SystemItems, res: CompileResult,
  metrics: typeof BRAVURA_METRICS, collides: (a: ItemBox, b: ItemBox) => boolean, report: Report): void {
  const { bounds, items } = system;
  const beams = items.filter((piece): piece is Beam => {
    if (piece.item.kind !== 'polygon' || piece.item.role !== 'beam') return false;
    if (piece.item.points.length === 4 && piece.box.maxX - piece.box.minX > envelopeTol &&
        piece.box.maxY - piece.box.minY > envelopeTol) return true;
    report('BEAM_DEGENERATE', `Malformed ${describe(piece)}`, bounds.index, coordinates(piece));
    return false;
  });
  const firstNonBeam = items.findIndex(({ item }) => item.role !== 'beam');
  const crossBeams = new Set(items.slice(0, firstNonBeam < 0 ? undefined : firstNonBeam));
  const stemById = new Map(items.flatMap(({ item }) => item.kind === 'line' && item.role === 'stem' &&
    item.sourceId ? [[item.sourceId, item as Stem] as const] : []));
  const heads = items.filter(({ item }) => item.role === 'notehead');
  const ownersByBeam = new Map<Beam, ReadonlySet<string>>();
  const graceBeams = new Set<Beam>();
  const crossGroups: { id: string; left: number; right: number; bottom: Beam; top: Beam }[] = [];
  const beamedNoteStaves = new Map<string, number>();
  const { beamThickness, beamSpacing, staffLineThickness } = metrics.engravingDefaults;
  const matchesSpan = (beam: Beam, x0: number, x1: number) => near(beam.box.minX, x0) && near(beam.box.maxX, x1);
  const notes = new Map(res.ir.staves.flatMap(staff => bounds.measureIndices.flatMap(m =>
    (staff.measures[m]?.events ?? []).map(event => [event.id, event] as const))));

  const register = (members: readonly BeamMember[], cross: boolean, visualStaves: readonly number[], scale = 1) => {
    const ids = members.map(({ id }) => id);
    const stems = ids.map(id => stemById.get(id));
    const info = ids.join(', ');
    if (cross && stems.some(stem => stem === undefined)) {
      report('CROSS_BEAM_STEM_MISSING', `Missing stem in group ${info}`, bounds.index);
    }
    if (stems.length < 2 || stems.some(stem => !stem)) return;
    const groupStems = stems as Stem[];
    const xs = groupStems.map(stem => stem.x1);
    const [first, last] = [xs[0]!, xs.at(-1)!];
    const dirs = groupStems.map((stem, i) =>
      cross ? (visualStaves[i] === 0 ? -1 : 1) : Math.sign(stem.y2 - stem.y1));
    const stride = (beamThickness + beamSpacing) * scale;
    const segments = buildBeamSegmentsFromCounts(members.map(({ beamCount }) => beamCount), xs,
      BEAM_CONSTANTS.idealBeamletLength * scale).slice(1).map(segment => {
      const { startIndex, endIndex, level } = segment;
      const votes = visualStaves.slice(startIndex, endIndex + 1).reduce((sum, staff) => sum + (staff === 0 ? 1 : -1), 0);
      const side = cross ? Math.sign(votes) || -dirs[startIndex]! : -dirs[0]!;
      return { ...segment, shift: side * level * stride };
    });
    const candidates = beams.filter(beam => !ownersByBeam.has(beam) && crossBeams.has(beam) === cross);
    const primaryCandidates = candidates.filter(beam => matchesSpan(beam, first, last));
    const tipError = (beam: Beam) => groupStems.reduce((sum, stem, i) => {
      const range = beamRangeAt(beam, stem.x1);
      const dir = dirs[i]!;
      const extension = Math.max(0, ...segments.filter(seg => seg.startIndex <= i && i <= seg.endIndex)
        .map(seg => dir * seg.shift));
      return sum + Math.abs(range[dir > 0 ? 1 : 0] + dir * extension - stem.y2);
    }, 0);
    const primary = primaryCandidates.sort((a, b) => tipError(a) - tipError(b))[0];
    if (!primary) {
      if (cross) report('CROSS_BEAM_PRIMARY_MISSING', `No primary for ${info} at X [${first}, ${last}]`, bounds.index);
      return;
    }
    const owners = new Set(ids);
    ownersByBeam.set(primary, owners);
    const groupBeams = [primary];
    for (const { xStart, xEnd, startIndex, endIndex, level, shift } of segments) {
      const expected = beamRangeAt(primary, xStart)[0] + shift;
      const secondary = candidates.find(beam => !ownersByBeam.has(beam) && matchesSpan(beam, xStart, xEnd) &&
        near(beamRangeAt(beam, xStart)[0], expected));
      if (secondary) {
        ownersByBeam.set(secondary, new Set(ids.slice(startIndex, endIndex + 1)));
        groupBeams.push(secondary);
      } else if (cross) {
        report('CROSS_BEAM_SEGMENT_MISSING', `Group ${info}: level ${level} at X [${xStart}, ${xEnd}]`, bounds.index);
      }
    }
    if (scale !== 1) groupBeams.forEach(beam => graceBeams.add(beam));
    if (cross) {
      crossGroups.push({ id: info, left: first, right: last,
        bottom: groupBeams.reduce((a, b) => a.box.minY <= b.box.minY ? a : b),
        top: groupBeams.reduce((a, b) => a.box.maxY >= b.box.maxY ? a : b) });
    }
    const slope = (beamRangeAt(primary, last)[0] - beamRangeAt(primary, first)[0]) / (last - first);
    const trim = scale !== 1 ? beamThickness * scale / 2 :
      Math.abs(slope) > 1e-6 ? 0.06 * Math.abs(slope) + 0.02 : 0;
    const prefix = cross ? 'CROSS_BEAM' : 'BEAM';
    for (const [i, stem] of groupStems.entries()) {
      const id = ids[i]!;
      if (scale === 1) beamedNoteStaves.set(id, visualStaves[i]!);
      const dir = dirs[i]!;
      let outward = -Infinity;
      let farthest = primary;
      for (const beam of groupBeams) {
        if (!ownersByBeam.get(beam)?.has(id)) continue;
        const edge = dir * beamRangeAt(beam, stem.x1)[dir > 0 ? 1 : 0];
        if (edge > outward) {
          outward = edge;
          farthest = beam;
        }
      }
      const tip = outward - dir * stem.y2 - trim;
      if (dir * (stem.y2 - stem.y1) <= 0 || Math.abs(tip) > envelopeTol) {
        const sample = `${id} at X ${stem.x1.toFixed(3)}, tip Y ${stem.y2.toFixed(3)}, far edge Y ${(dir * outward).toFixed(3)}`;
        report(`${prefix}_STEM_${tip < -envelopeTol ? 'PROTRUSION' : 'GAP'}`, sample,
          bounds.index, coordinates({ item: stem, box: getItemBBox(stem) }, farthest));
      }
    }
  };

  for (const [staffIndex, staff] of res.ir.staves.entries()) {
    for (const i of bounds.measureIndices) {
      const measure = staff.measures[i];
      if (!measure) continue;
      for (const group of measure.beamGroups) {
        const members = group.eventIds.flatMap(id => notes.get(id) ?? []);
        register(members, group.crossStaff === true, members.map(event =>
          event.kind === 'notes' ? event.visualStaffIndex ?? staffIndex : staffIndex));
      }
      for (const event of measure.events) {
        if (event.kind !== 'notes' || !event.gracePrefix) continue;
        const graces = event.gracePrefix;
        const explicit = graces.some(grace => grace.graceBlockId !== undefined || grace.graceBeamGroup !== undefined);
        let run: GraceEventIR[] = [];
        for (const grace of graces) {
          if (grace.beamCount === 0 || (explicit && grace.graceBeamGroup === undefined) ||
              (run.length > 0 && run[0]!.graceBeamGroup !== grace.graceBeamGroup)) {
            if (run.length > 1) register(run, false, [], GRACE_CONSTANTS.scale);
            run = [];
          }
          if (grace.beamCount > 0 && (!explicit || grace.graceBeamGroup !== undefined)) run.push(grace);
        }
        if (run.length > 1) register(run, false, [], GRACE_CONSTANTS.scale);
      }
    }
  }

  const staffIndexById = new Map(res.ir.staves.map((staff, i) => [staff.id, i]));
  for (const rest of items) {
    if (rest.item.kind !== 'glyph' || rest.item.role !== 'rest') continue;
    const event = notes.get(rest.item.sourceId ?? '');
    if (event?.kind !== 'rest' || (event.stemRole !== 'up' && event.stemRole !== 'down')) continue;
    const otherRole = event.stemRole === 'up' ? 'down' : 'up';
    const staff = staffIndexById.get(event.staffId!);
    for (const [id, visualStaff] of beamedNoteStaves) {
      const other = notes.get(id);
      if (staff !== visualStaff || other?.kind !== 'notes' || other.stemRole !== otherRole) continue;
      const stem = stemById.get(id)!;
      const box = getItemBBox(stem);
      if (box.maxX <= rest.box.minX - 0.15 + envelopeTol || box.minX >= rest.box.maxX + 0.15 - envelopeTol ||
          box.maxY <= rest.box.minY - 0.30 + envelopeTol || box.minY >= rest.box.maxY + 0.30 - envelopeTol) continue;
      const obstacle = { item: stem, box };
      report('BEAM_STEM_REST_OVERLAP', `${describe(rest)} overlaps opposite-voice ${describe(obstacle)}`,
        bounds.index, coordinates(rest, obstacle));
    }
  }

  const upperEdge = bounds.staffCenterYs[0]! - 2 - staffLineThickness / 2;
  const lowerEdge = bounds.staffCenterYs[1]! + 2 + staffLineThickness / 2;
  for (const beam of beams) {
    const cross = crossBeams.has(beam);
    if (cross && (beam.box.maxY >= upperEdge - envelopeTol || beam.box.minY <= lowerEdge + envelopeTol)) {
      report('CROSS_BEAM_STAFF_BODY', `Beam Y [${beam.box.minY.toFixed(3)}, ${beam.box.maxY.toFixed(3)}] outside open gap (${lowerEdge.toFixed(3)}, ${upperEdge.toFixed(3)}) at X [${beam.box.minX.toFixed(3)}, ${beam.box.maxX.toFixed(3)}]`, bounds.index, coordinates(beam));
    }
    const owners = ownersByBeam.get(beam);
    for (const head of heads) {
      if ((!cross && owners && ownsHead(head.item, owners)) || !collides(beam, head)) continue;
      const code = cross && owners && ownsHead(head.item, owners) ? 'CROSS_BEAM_OWN_HEAD' : 'BEAM_FOREIGN_HEAD';
      report(code, `${cross ? 'Cross-staff' : graceBeams.has(beam) ? 'Grace' : 'Local'} ${describe(beam)} overlaps ${describe(head)}`, bounds.index, coordinates(beam, head));
    }
  }

  for (const [i, a] of crossGroups.entries()) {
    for (const b of crossGroups.slice(i + 1)) {
      if (Math.max(a.left, b.left) - Math.min(a.right, b.right) > 0.30 + envelopeTol) continue;
      const [below, above] = a.left <= b.left ? [a, b] : [b, a];
      const clearance = above.bottom.box.minY - below.top.box.maxY;
      if (clearance < 0.45 - envelopeTol) {
        report('CROSS_BEAM_LANE_CLEARANCE', `Groups ${below.id} and ${above.id}: ${clearance.toFixed(3)} sp`,
          bounds.index, coordinates(below.top, above.bottom));
      }
    }
  }
}

function checkLayers(systems: SystemItems[], res: CompileResult,
  metrics: typeof BRAVURA_METRICS, useBravuraHeads: boolean, report: Report): void {
  const kinds = new Set(['analysisAbove', 'analysisBelow', 'romanRoot', 'degree', 'chordSymbol',
    'romanFigure', 'degreeCaret', 'analysisBracket', 'analysisBracketLabel', 'pedal', 'ottava',
    'ottavaBracket', 'dynamic', 'hairpin']);
  for (const system of systems) {
    const geometry = new Map<LayoutItem, Ink>();
    const getInk = (piece: ItemBox) => {
      let ink = geometry.get(piece.item);
      if (!ink) {
        ink = inkGeometry(piece, useBravuraHeads);
        geometry.set(piece.item, ink);
      }
      return ink;
    };
    // The old envelope checks use getItemBBox. Stroke thickness on a vertical
    // stem or hook is along X, so the collision pass needs a separate broad phase.
    const collisionBoxes = new Map<LayoutItem, BBox>();
    const broad = (piece: ItemBox): BBox => {
      const { item, box } = piece;
      if (item.kind !== 'line') return box;
      let bounds = collisionBoxes.get(item);
      if (!bounds) {
        const radius = item.thickness / 2;
        bounds = { minX: Math.min(item.x1, item.x2) - radius, maxX: Math.max(item.x1, item.x2) + radius,
          minY: Math.min(item.y1, item.y2) - radius, maxY: Math.max(item.y1, item.y2) + radius };
        collisionBoxes.set(item, bounds);
      }
      return bounds;
    };
    const collides = (a: ItemBox, b: ItemBox) => intersects(broad(a), broad(b)) &&
      getInk(a).some(pa => getInk(b).some(pb => convexOverlap(pa, pb)));
    checkBeamGeometry(system, res, metrics, collides, report);

    const obstacles = ['notehead', 'stem', 'beam'].map(role => system.items.filter(({ item }) => item.role === role));
    const sample = (...pieces: ItemBox[]) => coordinates(...pieces.map(piece => ({ ...piece, box: broad(piece) })));
    const units = system.units.filter(({ kind }) => kinds.has(kind));
    for (const { kind, pieces } of units) {
      for (const piece of pieces) {
        for (const layer of obstacles) {
          const hit = layer.find(obstacle => collides(piece, obstacle));
          if (hit) report('LAYER_NOTATION_OVERLAP', `${kind} ${describe(piece)} overlaps ${describe(hit)}`, system.bounds.index, sample(piece, hit));
        }
      }
    }
    for (const [i, a] of units.entries()) {
      for (const b of units.slice(i + 1)) {
        const ap = a.pieces.find(piece => b.pieces.some(other => collides(piece, other)));
        if (!ap) continue;
        const bp = b.pieces.find(other => collides(ap, other))!;
        const [first, second] = a.kind <= b.kind ? [a.kind, b.kind] : [b.kind, a.kind];
        report('LAYER_LAYER_OVERLAP', `${first} vs ${second}: ${describe(ap)} overlaps ${describe(bp)}`, system.bounds.index, sample(ap, bp));
      }
    }
  }
}

function curveSeams(system: SystemItems, res: CompileResult, options: RenderOptions | undefined) {
  const { bounds, items } = system;
  const metrics = options?.metrics ?? BRAVURA_METRICS;
  const start = bounds.measureIndices[0]!;
  const end = bounds.measureIndices.at(-1)!;
  const staffLine = items.find(({ item }) => item.kind === 'line' && item.role === 'staffLine')?.item;
  const staffStartX = staffLine?.kind === 'line' ? staffLine.x1 : 0;
  const staffRightX = staffLine?.kind === 'line' ? staffLine.x2 : bounds.width;
  const compact = res.layout.mode === 'compact';
  const preamble = buildSynchronizedPreamble(res.ir.staves.map(staff => {
    const measure = staff.measures[start]!;
    return {
      clef: measure.clef, key: measure.key, previousKey: measure.previousKey,
      time: measure.time, showClef: true,
      showKey: measure.key.fifths !== 0 ||
        (measure.showKey && measure.previousKey !== undefined && measure.previousKey.fifths !== measure.key.fifths),
      showTime: measure.showTime && !(options?.hideTimeSig ?? compact),
    };
  }), staffStartX, true, metrics, compact);
  const ref = res.ir.staves[0]!.measures;
  const previousBar = ref[start - 1]?.barline;
  const opensRepeat = ref[start]?.openingBarline === '|:' || previousBar === ':|:' || previousBar === '|:';
  const openRight = opensRepeat ? buildBarlineShapes('|:', preamble.rightEdgeX + (compact
    ? PREAMBLE_CONSTANTS.compactPreambleToFirstNoteGap : PREAMBLE_CONSTANTS.preambleToFirstNoteGap), metrics).rightEdgeX
    : staffStartX;
  const incoming = preamble.perStaffItems.map(glyphs =>
    Math.max(openRight, ...glyphs.map(glyph => glyph.bbox.maxX)) + CROSS_SYSTEM_CONSTANTS.incomingEdgePad);

  const endKind = ref[end]!.barline;
  const kind = end < ref.length - 1 && endKind === ':|:' ? ':|' :
    end < ref.length - 1 && endKind === '|:' ? '|' : endKind;
  const template = buildBarlineShapes(kind, 0, metrics);
  const lastBarX = Math.max(...items.flatMap(({ item }) =>
    item.kind === 'line' && item.role === 'barline' ? [item.x1] : []));
  const templateLastX = Math.max(...template.shapes.map(line => line.x1));
  const leftInk = Math.min(...template.shapes.map(line => line.x1 - line.thickness / 2),
    ...template.dots.map(dot => dot.bbox.minX));
  const suppressBar = (options?.suppressFinalImplicitBarline ?? compact) && end === ref.length - 1 && kind === '|';
  const outgoing = (suppressBar || !Number.isFinite(lastBarX) ? staffRightX :
    lastBarX - templateLastX + leftInk) - CROSS_SYSTEM_CONSTANTS.outgoingBarlinePad;
  return { incoming, outgoing };
}

function checkClosure(res: CompileResult, systems: SystemItems[], options: RenderOptions | undefined,
  report: Report): void {
  const metrics = options?.metrics ?? BRAVURA_METRICS;
  const byMeasure = new Map<number, number>();
  systems.forEach(({ bounds }, i) => bounds.measureIndices.forEach(measure => byMeasure.set(measure, i)));
  const columns = new Map(res.layout.debug.columns.map(col => [col.eventId, col]));
  const eventSystems = new Map<string, number>();
  const visualStaves = new Map<string, number>();
  for (const staff of res.ir.staves) {
    for (const measure of staff.measures) {
      const i = byMeasure.get(measure.index);
      if (i === undefined) continue;
      for (const voice of measure.voices) {
        for (const event of voice.events) {
          eventSystems.set(event.id, i);
          if (event.kind === 'notes' && event.visualStaffIndex !== undefined) {
            visualStaves.set(event.id, event.visualStaffIndex);
          }
        }
      }
    }
  }

  systems.forEach((system, i) => {
    const { bounds, units, items } = system;
    let cachedSeams: ReturnType<typeof curveSeams> | undefined;
    const seams = () => cachedSeams ??= curveSeams(system, res, options);
    const expectedBrackets = res.ir.staves.flatMap(staff => staff.analysisBrackets ?? [])
      .flatMap(bracket => {
        const start = eventSystems.get(bracket.startEventId);
        const end = eventSystems.get(bracket.endEventId);
        return start !== undefined && end !== undefined && start <= i && i <= end
          ? [{ bracket, start, end }] : [];
      });
    if (expectedBrackets.some(({ start, end }) => start !== end)) {
      const brackets = units.filter(unit => unit.kind === 'analysisBracket');
      expectedBrackets.forEach(({ bracket, start, end }, j) => {
        if (start === end) return;
        const pieces = brackets[j]?.pieces ?? [];
        const rail = pieces[0]?.item;
        const hooks = pieces.map(piece => piece.item)
          .filter((item): item is LineShape => item.kind === 'line' && item.x1 === item.x2);
        const labels = pieces.flatMap(({ item }) => item.kind === 'text' ? [item.text] : []);
        const left = start === i;
        const right = end === i;
        if (rail?.kind !== 'line' || rail.y1 !== rail.y2 || rail.x2 <= rail.x1 ||
            hooks.length !== Number(left) + Number(right) ||
            hooks.some(hook => Math.abs(hook.x1 - (left
              ? rail.x1 + rail.thickness / 2 : rail.x2 - rail.thickness / 2)) > envelopeTol) ||
            labels.length !== Number(left) || (left && labels[0] !== bracket.label)) {
          report('BRACKET_CLOSURE', `${bracket.id} ${JSON.stringify(bracket.label)} has an incomplete fragment`, bounds.index);
        }
      });
    }

    const expectedOttavas = res.ir.staves.flatMap(staff => staff.ottavas ?? []).flatMap(span => {
      const start = eventSystems.get(span.startEventId);
      const end = eventSystems.get(span.endEventId);
      if (start === undefined || end === undefined || i < start || i > end) return [];
      const glyph = span.shift === 1 ? 'ottavaAlta' : 'ottavaBassaVb';
      return [{ span, end, glyphs: i === start ? [glyph] : ['octaveParensLeft', glyph, 'octaveParensRight'] }];
    });
    const ottavas = units.filter(unit => unit.kind === 'ottava');
    expectedOttavas.forEach(({ span, end, glyphs }, j) => {
      const pieces = ottavas[j]?.pieces ?? [];
      const labels = pieces.flatMap(({ item }) => item.kind === 'glyph' ? [item] : []);
      if (labels.length !== glyphs.length || glyphs.some((name, k) => labels[k]?.glyphName !== name)) {
        report('OTTAVA_CLOSURE', `${span.id} is missing its ${glyphs.join(' ')} fragment`, bounds.index);
        return;
      }
      if (span.startEventId === span.endEventId) return;
      const endColumn = columns.get(span.endEventId);
      const headRightXs = items.flatMap(({ item, box }) => item.role === 'notehead' && item.kind === 'glyph' &&
        (item.sourceId === span.endEventId || item.sourceIds?.includes(span.endEventId)) ? [box.maxX] : []);
      const endHeadRight = headRightXs.length > 0 ? Math.max(...headRightXs) :
        endColumn === undefined ? undefined : endColumn.x + metrics.glyphs.noteheadBlack.width;
      const endX = i < end ? seams().outgoing :
        endHeadRight === undefined ? undefined : endHeadRight + OTTAVA_CONSTANTS.endRightPad;
      const dashStartX = labels.at(-1)!.bbox.maxX + OTTAVA_CONSTANTS.labelToLineGap;
      // The engraver omits the dash and hook together on short fragments.
      if (endX === undefined || endX - dashStartX < OTTAVA_CONSTANTS.minDashSpan + envelopeTol) return;
      const lines = pieces.flatMap(({ item }) => item.kind === 'line' ? [item] : []);
      const rail = lines.find(line => line.y1 === line.y2 && line.dashArray &&
        Math.abs(line.x1 - dashStartX) <= envelopeTol && Math.abs(line.x2 - endX) <= envelopeTol);
      const hook = rail && lines.find(line => line.x1 === line.x2 && line.y1 === rail.y1 &&
        Math.abs(line.x1 - (endX - rail.thickness / 2)) <= envelopeTol &&
        Math.abs(line.y2 - (line.y1 - span.shift * OTTAVA_CONSTANTS.hookLength)) <= envelopeTol);
      if (!rail || (i === end && !hook)) {
        report('OTTAVA_CLOSURE', `${span.id} is missing its dashed rail or end hook`, bounds.index);
      }
    });

    const expectedPedals = res.ir.staves.flatMap(staff => {
      // The engraver coalesces equal kinds at a single onset and renders release before re-depression.
      const marks = new Map((staff.pedals ?? []).filter(mark => byMeasure.get(mark.measureIndex) === i)
        .map(mark => [`${mark.measureIndex}:${mark.beatStart.num}/${mark.beatStart.den}:${mark.kind}`, mark]));
      return [...marks.values()].sort((a, b) => a.measureIndex - b.measureIndex ||
        cmp(a.beatStart, b.beatStart) || Number(a.kind === 'on') - Number(b.kind === 'on'));
    });
    const pedals = items.flatMap(({ item }) => item.kind === 'glyph' && item.role === 'pedal' ? [item] : []);
    expectedPedals.forEach((mark, j) => {
      const name = mark.kind === 'on' ? 'keyboardPedalPed' : 'keyboardPedalUp';
      if (pedals[j]?.glyphName !== name) {
        report('PEDAL_CLOSURE', `${mark.id} in measure ${mark.measureIndex} is missing its ${name}`, bounds.index);
      }
    });

    const curves = items.flatMap(({ item }) => item.kind === 'bezierPath' ? [item] : []);
    const curveRequests = res.ir.staves.flatMap((staff, staffIndex) =>
      ([['tie', staff.ties], ['slur', staff.slurs]] as const).flatMap(([role, links]) =>
        links.flatMap(link => {
          const start = eventSystems.get(link.fromEventId);
          const end = eventSystems.get(link.toEventId);
          if (start === undefined || end === undefined || start === end || (i !== start && i !== end)) return [];
          const outgoing = i === start;
          return [{ role, link, staffIndex, outgoing, eventId: outgoing ? link.fromEventId : link.toEventId }];
        })));
    if (curveRequests.length === 0) return;
    const choices = curveRequests.map(({ role, staffIndex, outgoing, eventId }) => {
      const col = columns.get(eventId);
      if (!col) return [];
      const seam = outgoing ? seams().outgoing : seams().incoming[visualStaves.get(eventId) ?? staffIndex]!;
      const open = outgoing ? 3 : 0;
      const attached = outgoing ? 0 : 3;
      const halfThickness = metrics.engravingDefaults.slurEndpointThickness / 2;
      const anchorPad = role === 'tie' ? TIE_SLUR_CONSTANTS.tieHorizontalGap : 0;
      return curves.flatMap((curve, k) => {
        const openX = (curve.outer[open].x + curve.inner[open].x) / 2;
        const attachedX = (curve.outer[attached].x + curve.inner[attached].x) / 2;
        return curve.role === role && Math.abs(openX - seam) <= (role === 'slur' ? halfThickness : 0) + envelopeTol &&
          attachedX >= col.rodLeft - anchorPad - envelopeTol &&
          attachedX <= col.rodRight + anchorPad + envelopeTol ? [k] : [];
      });
    });
    // Match distinct halves even when several chord pitches share the same endpoint column.
    const owner = new Map<number, number>();
    const match = (request: number, seen: Set<number>): boolean => {
      for (const candidate of choices[request]!) {
        if (seen.has(candidate)) continue;
        seen.add(candidate);
        const previous = owner.get(candidate);
        if (previous !== undefined && !match(previous, seen)) continue;
        owner.set(candidate, request);
        return true;
      }
      return false;
    };
    curveRequests.forEach(({ role, link, outgoing }, j) => {
      if (!match(j, new Set())) {
        report('CURVE_CLOSURE', `${role} ${link.fromEventId} to ${link.toEventId} lacks its ${outgoing ? 'outgoing' : 'incoming'} half`, bounds.index);
      }
    });
  });
}

interface ScoreExpectation {
  measures: number;
  voices?: readonly (readonly number[])[];
  requireWrapped?: boolean;
}

function checkSystemStructure(res: CompileResult, systems: SystemItems[], options: RenderOptions | undefined,
  expected: ScoreExpectation | undefined, critical: Report, major: Report): void {
  const { layout: tree, ir } = res;
  if (tree.mode === 'micro') return;

  const measureIndices = systems.flatMap(({ bounds }) => bounds.measureIndices);
  if (measureIndices.length !== ir.measures.length || measureIndices.some((m, i) => m !== i)) {
    critical('SYSTEM_MEASURE_COVERAGE', `Rendered measure indices [${measureIndices}] for ${ir.measures.length} IR measures`);
  }
  if (expected && ir.measures.length !== expected.measures) {
    critical('IR_MEASURE_COUNT', `Expected ${expected.measures} measures, got ${ir.measures.length}`);
  }
  if (expected?.voices) {
    if (ir.staves.length !== expected.voices.length) {
      critical('IR_STAFF_COUNT', `Expected ${expected.voices.length} staves, got ${ir.staves.length}`);
    }
    for (const [s, counts] of expected.voices.entries()) {
      for (const [m, count] of counts.entries()) {
        const actual = ir.staves[s]?.measures[m]?.voices.length ?? 0;
        if (actual !== count) critical('IR_VOICE_COUNT', `Staff ${s + 1}, bar ${m + 1}: expected ${count} voices, got ${actual}`);
      }
    }
  }
  if (expected?.requireWrapped && systems.length < 2) {
    major('SYSTEM_NO_WRAP', `Expected at least two systems for ${expected.measures} bars at ${options?.maxWidth} sp`);
  }

  const configuredWidth = options?.maxWidth;
  const widthLimit = configuredWidth !== undefined && Number.isFinite(configuredWidth) && configuredWidth > 0
    ? Math.max(16, Math.min(600, configuredWidth)) : undefined;
  if (widthLimit !== undefined && ir.measures.length > 1 && !tree.overflowed && tree.width > widthLimit + envelopeTol) {
    major('SYSTEM_WIDTH_UNFLAGGED', `Score width ${tree.width.toFixed(3)} sp exceeds maxWidth ${widthLimit} sp`);
  }

  for (const [i, { bounds, items }] of systems.entries()) {
    const { index, minY, maxY, width, staffCenterYs } = bounds;
    const lines = items.filter(({ item }) => item.kind === 'line' && item.role === 'staffLine' &&
      item.x2 - item.x1 > envelopeTol);
    if (index !== i || bounds.measureIndices.length === 0 || width <= envelopeTol ||
        maxY - minY <= envelopeTol || staffCenterYs.length !== ir.staves.length ||
        lines.length !== staffCenterYs.length * 5) {
      critical('SYSTEM_DEGENERATE', `System ${index} has width ${width}, Y [${minY}, ${maxY}], ${bounds.measureIndices.length} bars, ${staffCenterYs.length} staff centers and ${lines.length} staff lines`, index);
    }
    const previous = systems[i - 1]?.bounds;
    if (previous && maxY > previous.minY + envelopeTol) {
      major('SYSTEM_VERTICAL_OVERLAP', `System top ${maxY.toFixed(3)} crosses previous bottom ${previous.minY.toFixed(3)}`, index);
    }
    const staffSpan = (staffCenterYs[0] ?? 0) - (staffCenterYs.at(-1) ?? 0);
    // Allow deep ledger lines and dense rehearsal/analysis layers around the staves.
    // Also cap staff-center separation so an accidentally huge inter-staff gap is visible.
    if (maxY - minY > 48 * Math.max(1, staffCenterYs.length) || maxY - minY - staffSpan > 48) {
      major('SYSTEM_HEIGHT', `System height ${(maxY - minY).toFixed(3)} sp at staff centers [${staffCenterYs.map(y => y.toFixed(3))}]`, index);
    }
    if (widthLimit !== undefined && width > widthLimit + envelopeTol && !tree.overflowed && ir.measures.length > 1) {
      major('SYSTEM_WIDTH_UNFLAGGED', `System width ${width.toFixed(3)} sp exceeds maxWidth ${widthLimit} sp`, index);
    }
  }
  if (systems.length === 0 && ir.measures.length > 0) {
    critical('SYSTEM_DEGENERATE', 'No systems for a score with measures');
  }

  const headIds = new Set(tree.items.flatMap(item => item.kind === 'glyph' && item.role === 'notehead'
    ? [item.sourceId, ...(item.sourceIds ?? [])] : []));
  for (const staff of ir.staves) {
    for (const measure of staff.measures) {
      for (const event of measure.events) {
        if (event.kind !== 'notes') continue;
        for (const note of [event, ...(event.gracePrefix ?? [])]) {
          if (!headIds.has(note.id)) {
            critical('LAYOUT_NOTE_MISSING', `Staff ${staff.index + 1}, bar ${measure.index + 1}: note event ${note.id} has no notehead`);
          }
        }
      }
    }
  }
}

export function checkScoreInvariants(dsl: string, options?: RenderOptions,
  opts?: { label?: string; skipCrossSystemClosure?: boolean; expected?: ScoreExpectation; checkDirectSvg?: boolean }):
  { p0: InvariantViolation[]; p1: InvariantViolation[]; compileMs: number; warningsCount: number } {
  const { p0, p1, critical, major } = reporters();
  const label = (report: Report): Report => (code, message, systemIndex, coordinates) =>
    report(code, opts?.label === undefined ? message : `${opts.label}: ${message}`, systemIndex, coordinates);
  const p0Report = label(critical);
  const p1Report = label(major);

  const start = performance.now();
  const res = attempt('compile', () => compile(dsl, options), p0Report);
  const compileMs = performance.now() - start;
  if (compileMs >= 250) p0Report('COMPILE_LATENCY', `${compileMs.toFixed(1)}ms exceeds the 250ms budget`);
  for (const standalone of [false, true]) {
    const name = `renderToString(${standalone ? 'standalone' : 'font'})`;
    const svg = attempt(name, () => renderToString(dsl, { ...options, standalone }), p0Report);
    checkSvg(svg, name, p0Report, options?.mode !== 'micro' || !!res?.layout.items.length);
  }
  const warningsCount = res?.diagnostics.filter(diagnostic => diagnostic.severity === 'warning').length ?? 0;
  if (!res) return { p0, p1, compileMs, warningsCount };

  if (opts?.expected) {
    for (const diagnostic of res.diagnostics) {
      p0Report(diagnostic.code, diagnostic.message);
    }
  }
  if (opts?.checkDirectSvg) {
    checkSvg(attempt('renderToSvg', () => renderToSvg(res.layout, options), p0Report),
      'renderToSvg', p0Report, res.layout.items.length > 0);
  }
  attempt('emitSvgHast', () => emitSvgHast(res.layout, { standalone: true }), p0Report);
  const timeline = attempt('buildPlaybackTimeline', () => buildPlaybackTimeline(res.ir), p0Report);
  if (timeline) checkTimeline(timeline, p0Report);

  const tree = res.layout;
  const metrics = options?.metrics ?? BRAVURA_METRICS;
  const padX = options?.mode === 'compact' ? 0.5 : 1.2;
  const viewportPadX = sanitizeFinite(options?.paddingX, tree.mode === 'compact' ? 0.45 : 1.2, 0, 50);
  checkNumbers(tree, 'layout', p0Report);
  if (tree.width < 0 || tree.minY > tree.maxY) p0Report('LAYOUT_BOUNDS', 'Global bounds are inverted');
  const systems: SystemItems[] = (tree.systems ?? []).map(bounds => ({ bounds, items: [], units: [] }));
  for (const { bounds } of systems) {
    if (bounds.width < 0 || bounds.minY > bounds.maxY) {
      p0Report('SYSTEM_BOUNDS', 'System bounds are inverted', bounds.index);
    }
  }
  tree.items.forEach((item, i) => {
    const box = getItemBBox(item);
    if (!validBox(box)) {
      p0Report('ITEM_BBOX', `items[${i}] (${item.role}) has invalid bounds`);
      return;
    }
    const system = systems.find(entry => inVerticalBounds(box, entry.bounds));
    system?.items.push({ item, box });
    if (item.role === 'staffLine') return;
    if (!system && tree.mode !== 'micro') p0Report('SYSTEM_ENVELOPE', `${describe({ item, box })} lies outside all systems`);
    if (!inVerticalBounds(box, tree) || box.maxX > tree.width + envelopeTol ||
        box.minX < (tree.minX ?? 0) - padX - envelopeTol) {
      p0Report('GLOBAL_ENVELOPE', `${describe({ item, box })} has X [${box.minX.toFixed(3)}, ${box.maxX.toFixed(3)}] and Y [${box.minY.toFixed(3)}, ${box.maxY.toFixed(3)}], outside width ${tree.width.toFixed(3)} or height bounds`, system?.bounds.index);
    }
    if (system && item.role === 'slur' &&
        (box.minX < (system.bounds.minX ?? 0) - envelopeTol || box.maxX > system.bounds.width + envelopeTol)) {
      p1Report('SLUR_SYSTEM_VIEWPORT', `${describe({ item, box })} has control points outside the system viewport`,
        system.bounds.index, coordinates({ item, box }));
    }
  });

  for (const system of systems) {
    const { bounds, items } = system;
    checkAccidentals(items, bounds.index, metrics, p0Report);
    const tempos = tree.mode === 'compact' ? [] : (res.ir.tempos ?? [])
      .filter(mark => bounds.measureIndices.includes(mark.measureIndex))
      .map(mark => buildTempoMarkLocalItems(mark, metrics).items).filter(pieces => pieces.length > 0);
    system.units = annotationUnits(items, tempos);
    checkAnnotations(system.units, items, tree, Math.min(padX, viewportPadX), bounds.index, p1Report);
  }
  checkSystemStructure(res, systems, options, opts?.expected, p0Report, p1Report);
  checkNotationCollisions(systems, res, p1Report);
  checkLayers(systems, res, metrics, !options?.glyphPaths && !options?.metrics, p1Report);
  const unclosed = res.diagnostics.some(({ code }) =>
    /UNCLOSED_(?:SLUR|BRACKET|BEAM)|HAIRPIN_UNCLOSED|UNMATCHED_(?:TIE|SLUR)|ORPHAN_BRACKET_END|VOLTA_(?:UNCLOSED|MISSING_ENDING)/.test(code));
  if (!opts?.skipCrossSystemClosure && !unclosed && systems.length >= 2) {
    checkClosure(res, systems, options, p1Report);
  }
  return { p0, p1, compileMs, warningsCount };
}

export function checkMicroInvariants(expr: string, options?: MicroRenderOptions):
  { p0: InvariantViolation[]; p1: InvariantViolation[] } {
  const { p0, p1, critical } = reporters();
  const res = attempt('compileMicro', () => compileMicro(expr, options), critical);
  if (res) {
    checkNumbers(res.tree, 'micro.tree', critical);
    checkSvg(res.svg, 'compileMicro', critical, res.tree.items.length > 0);
    if (!Number.isFinite(res.widthEm) || res.widthEm <= 0 ||
        !Number.isFinite(res.heightEm) || res.heightEm < 1 || res.heightEm > 1.8 ||
        !Number.isFinite(res.verticalAlignEm)) {
      critical('MICRO_DIMENSIONS', `width ${res.widthEm}em, height ${res.heightEm}em, vertical alignment ${res.verticalAlignEm}em`);
    }
  }
  for (const standalone of [false, true]) {
    const name = `renderMicroToString(${standalone ? 'standalone' : 'font'})`;
    checkSvg(attempt(name, () => renderMicroToString(expr, { ...options, standalone }), critical), name, critical, !!res?.tree.items.length);
  }
  return { p0, p1 };
}
