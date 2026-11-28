// SPDX-License-Identifier: MIT
import {
  BRAVURA_METRICS, cmp, compile, compileMicro, emitSvgHast,
  renderMicroToString, renderToString,
  type BBox, type CompileResult, type GlyphBox, type LayoutItem, type LayoutTree, type LineShape,
  type MicroRenderOptions, type RenderOptions, type SystemBounds,
} from '../../src/index.js';
import { buildPlaybackTimeline } from '../../src/audio/timeline.js';
import { buildAccidentalCutoutRects } from '../../src/layout/accidentals.js';
import {
  buildTempoMarkLocalItems, CHORD_SYMBOL_CONSTANTS, collectObstacleBoxes, getItemBBox,
} from '../../src/layout/annotations.js';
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
}

type Report = (code: string, message: string, systemIndex?: number) => void;
type ItemBox = { item: LayoutItem; box: BBox };
type Unit = { kind: string; pieces: ItemBox[]; box: BBox };

const envelopeTol = 1e-4;
const collisionTol = 1e-3;
const nonFiniteToken = /\b(NaN|Infinity|-Infinity)\b/;

function reporters() {
  const p0: InvariantViolation[] = [];
  const p1: InvariantViolation[] = [];
  const report = (level: InvariantViolation['level'], list: InvariantViolation[]): Report =>
    (code, message, systemIndex) => list.push({
      level, code, message, ...(systemIndex === undefined ? {} : { systemIndex }),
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

function checkSvg(svg: string | undefined, name: string, report: Report): void {
  if (svg === undefined) return;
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
        report('ACCIDENTAL_OVERLAP', `${describe(a)} overlaps ${describe(b)}`, index);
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
      'tupletBracket'].includes(item.role)) {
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
    if (a.box.minX < -padX - envelopeTol || a.box.maxX > tree.width + padX + envelopeTol ||
        !inVerticalBounds(a.box, tree)) {
      report('ANNOTATION_VIEWPORT', `${describe(a.pieces[0]!)} is outside the viewport`, index);
    }
    if (!collisionKinds.has(a.kind)) continue;
    for (const b of units.slice(i + 1)) {
      if (collisionKinds.has(b.kind) && intersects(a.box, b.box)) {
        report('ANNOTATION_OVERLAP', `${describe(a.pieces[0]!)} overlaps ${describe(b.pieces[0]!)}`, index);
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
              `${describe(piece)} overlaps ${describe(obstacle)}`, index);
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
      report(code, `${describe(a)} overlaps ${describe(b)}`, bounds.index);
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
        for (const beam of gapBeams) checkOverlap({ item: tie.item, box }, beam, 'CROSS_STAFF_TIE_BEAM_OVERLAP');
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

export function checkScoreInvariants(dsl: string, options?: RenderOptions,
  opts?: { label?: string; skipCrossSystemClosure?: boolean }):
  { p0: InvariantViolation[]; p1: InvariantViolation[]; compileMs: number; warningsCount: number } {
  const { p0, p1, critical, major } = reporters();
  const label = (report: Report): Report => (code, message, systemIndex) =>
    report(code, opts?.label === undefined ? message : `${opts.label}: ${message}`, systemIndex);
  const p0Report = label(critical);
  const p1Report = label(major);

  const start = performance.now();
  const res = attempt('compile', () => compile(dsl, options), p0Report);
  const compileMs = performance.now() - start;
  if (compileMs >= 250) p0Report('COMPILE_LATENCY', `${compileMs.toFixed(1)}ms exceeds the 250ms budget`);
  for (const standalone of [false, true]) {
    const name = `renderToString(${standalone ? 'standalone' : 'font'})`;
    checkSvg(attempt(name, () => renderToString(dsl, { ...options, standalone }), p0Report), name, p0Report);
  }
  const warningsCount = res?.diagnostics.filter(diagnostic => diagnostic.severity === 'warning').length ?? 0;
  if (!res) return { p0, p1, compileMs, warningsCount };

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
        box.minX < -padX - envelopeTol) {
      p0Report('GLOBAL_ENVELOPE', `${describe({ item, box })} has X [${box.minX.toFixed(3)}, ${box.maxX.toFixed(3)}] and Y [${box.minY.toFixed(3)}, ${box.maxY.toFixed(3)}], outside width ${tree.width.toFixed(3)} or height bounds`, system?.bounds.index);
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
  checkNotationCollisions(systems, res, p1Report);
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
    checkSvg(res.svg, 'compileMicro', critical);
    if (!Number.isFinite(res.widthEm) || res.widthEm <= 0 ||
        !Number.isFinite(res.heightEm) || res.heightEm < 1 || res.heightEm > 1.8 ||
        !Number.isFinite(res.verticalAlignEm)) {
      critical('MICRO_DIMENSIONS', `width ${res.widthEm}em, height ${res.heightEm}em, vertical alignment ${res.verticalAlignEm}em`);
    }
  }
  for (const standalone of [false, true]) {
    const name = `renderMicroToString(${standalone ? 'standalone' : 'font'})`;
    checkSvg(attempt(name, () => renderMicroToString(expr, { ...options, standalone }), critical), name, critical);
  }
  return { p0, p1 };
}
