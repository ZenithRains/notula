// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import { BRAVURA_METRICS, compile, renderToString, type RenderOptions } from '../src/index.js';
import { buildPlaybackTimeline } from '../src/audio/index.js';
import { getItemBBox } from '../src/layout/annotations.js';
import { stackCrossStaffBeamGroups } from '../src/layout/beaming.js';
import { diatonicToStaffStep } from '../src/layout/staff.js';
import { TIE_SLUR_CONSTANTS } from '../src/layout/ties-slurs.js';
import type { LineShape, PolygonShape } from '../src/layout/types.js';
import { checkScoreInvariants } from './helpers/invariants.js';

const grand = (upper: string, lower: string) => String.raw`\grandStaff {
  \staff { \clef treble ${upper} }
  \staff { \clef bass ${lower} }
}`;

function checked(score: string, options?: RenderOptions, allowDiagnostics = false) {
  const result = compile(score, options);
  const { p0, p1 } = checkScoreInvariants(score, options);
  expect(p0).toEqual([]);
  expect(p1).toEqual([]);
  if (!allowDiagnostics) expect(result.diagnostics).toEqual([]);
  return result;
}

const metrics = BRAVURA_METRICS.engravingDefaults;
const stride = metrics.beamThickness + metrics.beamSpacing;
const tol = 0.001;
const close = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

function beamCenterAt(beam: PolygonShape, x: number): number {
  const [a, b, , d] = beam.points;
  return (a!.y + d!.y) / 2 + (b!.y - a!.y) * (x - a!.x) / (b!.x - a!.x);
}

function checkBeam(result: ReturnType<typeof checked>, memberIds: readonly string[]) {
  const { layout } = result;
  const stems = memberIds.map((id) => layout.items.find(
    (item): item is LineShape => item.kind === 'line' && item.role === 'stem' && item.sourceId === id
  )!);
  const [first, last] = [stems[0]!, stems.at(-1)!];
  const system = layout.systems!.find(({ minY, maxY }) => first.y1 >= minY && first.y1 <= maxY)!;
  const staffYs = layout.items.flatMap((item) => item.kind === 'line' && item.role === 'staffLine'
    && item.y1 >= system.minY && item.y1 <= system.maxY ? [item.y1] : []).sort((a, b) => b - a);
  expect(staffYs).toHaveLength(10);
  const beams = layout.items.filter((item): item is PolygonShape => item.kind === 'polygon'
    && item.role === 'beam' && item.points[0]!.y < staffYs[4]! && item.points[0]!.y > staffYs[5]!
    && item.points[0]!.x >= first.x1 - tol && item.points[1]!.x <= last.x1 + tol);
  const primary = beams[0]!;
  expect(primary).toBeDefined();
  close(primary.points[0]!.x, first.x1);
  close(primary.points[1]!.x, last.x1);
  const delta = primary.points[1]!.y - primary.points[0]!.y;
  const slope = delta / (last.x1 - first.x1);
  expect(Math.abs(slope)).toBeLessThanOrEqual(0.15 + tol);
  expect(Math.abs(delta)).toBeLessThanOrEqual(0.5 + tol);

  let U = Infinity;
  let B = -Infinity;
  for (const stem of stems) {
    const ev = result.ir.staves.flatMap((staff) => staff.measures.flatMap((m) => m.events))
      .find((e) => e.id === stem.sourceId)!;
    expect(ev.kind).toBe('notes');
    if (ev.kind !== 'notes') throw new Error('Expected pitched beam member');
    const upper = ev.visualStaffIndex === 0 || (ev.visualStaffIndex === undefined && ev.staffId === 's1');
    const dir = upper ? -1 : 1;
    expect(dir * (stem.y2 - stem.y1)).toBeGreaterThan(0);
    const attached = beams.filter(({ points: [a, b] }) => stem.x1 >= a!.x - tol && stem.x1 <= b!.x + tol);
    const farEdge = dir * (Math.max(...attached.map((beam) => dir * beamCenterAt(beam, stem.x1))) +
      metrics.beamThickness / 2);
    const trim = Math.abs(slope) > 1e-6 ? 0.06 * Math.abs(slope) + 0.02 : 0;
    close(stem.y2, farEdge - dir * trim);
    const ys = layout.items.flatMap((item) => item.kind === 'glyph' && item.role === 'notehead' &&
      (item.sourceId === ev.id || item.sourceIds?.includes(ev.id)) ? [item.y] : []);
    const anchors = BRAVURA_METRICS.glyphs.noteheadBlack.anchors!;
    const startHead = upper ? Math.max(...ys) : Math.min(...ys);
    close(stem.y1, startHead + (upper ? anchors.stemDownNW![1] : anchors.stemUpSE![1]));
    const gapHead = upper ? Math.min(...ys) : Math.max(...ys);
    const minLength = [0, 2.5, 3, 3.75][ev.beamCount]!;
    expect(dir * (stem.y2 - gapHead)).toBeGreaterThanOrEqual(minLength - tol);
    if (upper) U = Math.min(U, gapHead);
    else B = Math.max(B, gapHead);
  }
  close(beamCenterAt(primary, (first.x1 + last.x1) / 2), (U + B) / 2);

  for (const beam of beams) {
    const bbox = getItemBBox(beam);
    expect(bbox.maxY).toBeLessThan(staffYs[4]! - metrics.staffLineThickness / 2);
    expect(bbox.minY).toBeGreaterThan(staffYs[5]! + metrics.staffLineThickness / 2);
  }
  return { beams, stems, staffYs, primary };
}

describe('BEAM-07 cross-staff kneed beams', () => {
  it('reaches the far secondary edge on a cross-staff pair of sixteenths', () => {
    const result = checked(grand('s4', String.raw`g16[ \staffUp e'16] s8`));
    const group = result.ir.staves[1]!.measures[0]!.beamGroups[0]!;
    const { beams, primary, stems: [, upper] } = checkBeam(result, group.eventIds);
    expect(beams).toHaveLength(2);
    expect(upper!.y2).toBeLessThan(beamCenterAt(primary, upper!.x1) - metrics.beamThickness / 2);
  });

  it('keeps a steep slur attached and within the system at zero padding', () => {
    const result = checked(grand('s4', String.raw`g,16[ \staffUp g,16( \staffDown g,16) \staffUp g,16]`),
      { paddingX: 0, paddingY: 0 });
    const [link] = result.ir.staves[1]!.slurs;
    const { items, systems } = result.layout;
    const slur = items.find((item) => item.kind === 'bezierPath' && item.role === 'slur')!;
    if (slur.kind !== 'bezierPath') throw new Error('Expected a slur ribbon');
    const head = items.find((item) => item.kind === 'glyph' && item.sourceId === link!.fromEventId);
    const stem = items.find((item) => item.kind === 'line' && item.sourceId === link!.toEventId);
    if (head?.kind !== 'glyph' || stem?.kind !== 'line') throw new Error('Expected the slur anchors');
    const mid = (i: 0 | 3, axis: 'x' | 'y') => (slur.inner[i][axis] + slur.outer[i][axis]) / 2;
    close(mid(0, 'x'), (head.bbox.minX + head.bbox.maxX) / 2);
    close(mid(0, 'y'), head.y + TIE_SLUR_CONSTANTS.slurHeadClearance);
    close(mid(3, 'x'), stem.x1);
    close(mid(3, 'y'), stem.y2 + TIE_SLUR_CONSTANTS.slurStemClearance);
    const box = getItemBBox(slur);
    const bounds = systems![0]!;
    expect(box.minX).toBeGreaterThanOrEqual(bounds.minX ?? 0);
    expect(box.maxX).toBeLessThanOrEqual(bounds.width);
    expect(box.minX).toBeGreaterThan(mid(0, 'x') - 0.25);
    expect(box.maxX).toBeLessThan(mid(3, 'x') + 0.25);
  });

  it.each([
    ['pedal', String.raw`e'16\sustainOn g'16 e'16 g'16`],
    ['ottava', String.raw`\ottava -1 e'16 g'16 e'16 g'16 \ottava 0`],
  ])('places %s clear of the final cross-staff stem and beam ink', (role, upper) => {
    const result = checked(grand(String.raw`\time 1/4 ${upper}`,
      String.raw`\time 1/4 g16[ \staffUp e'16 \staffDown g16 \staffUp g'16]`));
    const { items, systems } = result.layout;
    const markings = items.filter((item) => item.role === role || item.role === `${role}Bracket`);
    expect(markings).toHaveLength(role === 'pedal' ? 1 : 3);
    const lowerStaffBottom = systems![0]!.staffCenterYs[1]! - 2;
    expect(markings.every((item) => getItemBBox(item).maxY < lowerStaffBottom)).toBe(true);
  });

  it.each([8, 32])('stacks independent overlapping %s-note beam bands with stem clearance', (den) => {
    const result = checked(grand(
      String.raw`\time 3/${den} e'${den}[ \staffDown g${den} \staffUp e'${den}]`,
      String.raw`\time 3/${den} g${den}[ \staffUp e'${den} \staffDown g${den}]`
    ));
    const { items, systems } = result.layout;
    const bands = items.filter((item) => item.role === 'beam').map(getItemBBox);
    const levels = den === 8 ? 1 : 3;
    expect(bands).toHaveLength(2 * levels);
    expect(Math.max(...bands.slice(0, levels).map((b) => b.minX)))
      .toBeLessThan(Math.min(...bands.slice(levels).map((b) => b.maxX)));
    expect(Math.min(...bands.slice(levels).map((b) => b.minY)) -
      Math.max(...bands.slice(0, levels).map((b) => b.maxY))).toBeGreaterThanOrEqual(0.45 - tol);
    const lowerCenter = systems![0]!.staffCenterYs[1]!;
    for (const band of bands) {
      expect(band.minY).toBeGreaterThan(lowerCenter + 2 + metrics.staffLineThickness / 2);
      expect(band.maxY).toBeLessThan(-2 - metrics.staffLineThickness / 2);
    }
    for (const staff of result.ir.staves) {
      const group = staff.measures[0]!.beamGroups[0]!;
      expect(group.crossStaff).toBe(true);
      const stems = items.filter((item): item is LineShape => item.kind === 'line' &&
        item.role === 'stem' && group.eventIds.includes(item.sourceId!));
      expect(stems).toHaveLength(3);
      for (const stem of stems) {
        const head = items.find((item) => item.kind === 'glyph' && item.role === 'notehead' &&
          item.sourceId === stem.sourceId);
        expect(head?.kind).toBe('glyph');
        if (head?.kind !== 'glyph') throw new Error('Missing beam member notehead');
        expect(Math.abs(stem.y2 - head.y)).toBeGreaterThanOrEqual((den === 8 ? 2.5 : 3.75) - tol);
      }
    }
    if (den === 32) expect(-lowerCenter).toBeGreaterThan(10);
  });

  it.each([[0.29, 0.45], [0.30, 0.45], [0.31, -metrics.beamThickness]])(
    'applies the GRAND-02 lane clearance at a horizontal gap of %s sp', (gap, expected) => {
      const half = metrics.beamThickness / 2;
      const plan = (start: number) => ({
        upperLimit: -3, lowerLimit: 3, bandAbove: half, bandBelow: half,
        entries: [], xs: [start, start + 2], midX: start + 1, localCenter: 0,
        segments: [], slope: 0, half, stemThickness: metrics.stemThickness,
      });
      const { plans: [first, second] } = stackCrossStaffBeamGroups([plan(0), plan(2 + gap)]);
      close(second!.localCenter - second!.bandBelow - first!.localCenter - first!.bandAbove, expected);
    }
  );

  it('routes a tie joining opposite sides of its own beam around the beam end', () => {
    const result = checked(grand('s4', String.raw`g8[~ \staffUp g8]`));
    expect(result.layout.items.filter((item) => item.role === 'tie')).toHaveLength(1);
    expect(result.layout.items.filter((item) => item.role === 'beam')).toHaveLength(1);
  });

  it('stacks a relocated dynamic clear of the existing outboard dynamic', () => {
    const result = checked(grand(String.raw`s16\fff s16^\fff`, String.raw`g16[ \staffUp e'16]`));
    const dynamics = result.layout.items.filter((item) => item.role === 'dynamic').map(getItemBBox);
    expect(dynamics).toHaveLength(2);
    const [inner, outer] = dynamics.sort((a, b) => a.minY - b.minY);
    expect(inner!.minY).toBeGreaterThan(2);
    expect(inner!.maxY).toBeLessThan(outer!.minY);
  });

  it('clears cross-staff stem ink with both pieces of a chord symbol', () => {
    const result = checked(grand('s4', String.raw`g32[\ch "F#" \staffUp e'32]`));
    const { items, systems } = result.layout;
    const chord = items.filter((item) => item.role === 'chordSymbol' || item.role === 'accidental');
    expect(chord.map((item) => item.role)).toEqual(['chordSymbol', 'accidental']);
    expect(items.filter((item) => item.role === 'stem')).toHaveLength(2);
    for (const box of chord.map(getItemBBox)) {
      expect(box.maxY).toBeLessThan(systems![0]!.staffCenterYs[0]! - 2);
      expect(box.minY).toBeGreaterThan(systems![0]!.staffCenterYs[1]! + 2);
    }
  });

  it('uses a continuous secondary beam on the first side for a mixed [2,2] tie', () => {
    const result = checked(grand('s2.', String.raw`\hl leading { g16[ \staffUp f'16] } s2 s8`));
    const [group] = result.ir.staves[1]!.measures[0]!.beamGroups;
    expect(group!.crossStaff).toBe(true);
    const { beams, primary, stems } = checkBeam(result, group!.eventIds);
    expect(beams).toHaveLength(2);
    close(beamCenterAt(beams[1]!, stems[0]!.x1) - beamCenterAt(primary, stems[0]!.x1), -stride);
    close(beams[1]!.points[1]!.x, stems[1]!.x1);
    expect(primary.highlightTag).toBe('leading');
  });

  it('stacks continuous 32nd-note runs on the majority side', () => {
    const result = checked(grand('s8', String.raw`g32[ \staffUp e'32 g'32] a'32`));
    const group = result.ir.staves[1]!.measures[0]!.beamGroups[0]!;
    const { beams, primary, stems } = checkBeam(result, group.eventIds);
    expect(beams).toHaveLength(3);
    for (const level of [1, 2]) {
      close(beamCenterAt(beams[level]!, stems[1]!.x1) - beamCenterAt(primary, stems[1]!.x1), level * stride);
      close(beams[level]!.points[0]!.x, stems[0]!.x1);
      close(beams[level]!.points[1]!.x, stems[2]!.x1);
    }
  });

  it('retains all opposite-facing [2,1,3] beamlets and their stem-side offsets', () => {
    const result = checked(grand('s4', String.raw`g16[ a8 \staffUp e'32] f'32`));
    const group = result.ir.staves[1]!.measures[0]!.beamGroups[0]!;
    const { beams, primary, stems } = checkBeam(result, group.eventIds);
    expect(beams).toHaveLength(4);
    for (const [i, level, sign] of [[0, 1, -1], [2, 1, 1], [2, 2, 1]]) {
      const x = stems[i!]!.x1;
      const beamlet = beams.find((b) => b !== primary &&
        Math.abs(beamCenterAt(b, x) - beamCenterAt(primary, x) - sign! * level! * stride) <= tol)!;
      expect(beamlet).toBeDefined();
      close(beamlet.points[i === 0 ? 0 : 1]!.x, x);
      expect(beamlet.points[1]!.x - beamlet.points[0]!.x).toBeGreaterThanOrEqual(0.4 - tol);
    }
  });

  it('keeps relative pitch and audio provenance while applying the visual clef and key', () => {
    const switched = String.raw`\relative c { fis8[ \staffUp fis] f?4 \staffDown fis4 f!4 }`;
    const score = grand(String.raw`\key g \major s1`, switched);
    const result = checked(score);
    const events = result.ir.staves[1]!.measures[0]!.events.flatMap((e) => e.kind === 'notes' ? [e] : []);
    expect(events.map((e) => e.notes[0]!.displayedAccidental)).toEqual([1, null, 0, null, 0]);
    expect(events[2]!.notes[0]!.cautionary).toBe(true);
    expect(events[3]!.visualStaffIndex).toBe(1);
    const [group] = result.ir.staves[1]!.measures[0]!.beamGroups;
    const { staffYs } = checkBeam(result, group!.eventIds);
    const head = result.layout.items.find((item) => item.role === 'notehead' && item.sourceId === events[2]!.id);
    expect(head?.kind).toBe('glyph');
    if (head?.kind !== 'glyph') throw new Error('Missing switched unbeamed notehead');
    close(head.y - staffYs[2]!, diatonicToStaffStep(events[2]!.notes[0]!.diatonicPitch, 'treble') * 0.5);

    const unswitched = switched.replace(/\\staff(?:Up|Down) /g, '');
    const single = checked(String.raw`\staff "s2" { \clef bass ${unswitched} }`);
    const real = buildPlaybackTimeline(result.ir, { bpm: 96 });
    const reference = buildPlaybackTimeline(single.ir, { bpm: 96 });
    const ids = new Map(single.ir.measures[0]!.events.map((ev, i) => [ev.id, events[i]!.id]));
    expect(real).toEqual({
      ...reference,
      events: reference.events.map((ev) => ({ ...ev, eventId: ids.get(ev.eventId) })),
      visualSpans: reference.visualSpans.map((ev) => ({ ...ev, eventId: ids.get(ev.eventId) })),
    });
  });

  it('shares visual accidental state across three simultaneous columns', () => {
    const score = grand(
      String.raw`\time 2/4 << { f'4 f'4 } \\ { fis'4 s4 } >>`,
      String.raw`\time 2/4 \staffUp fis'4@leading \staffDown s4`
    );
    const result = checked(score);
    const notes = result.ir.staves.flatMap((staff) => staff.measures[0]!.events)
      .flatMap((event) => event.kind === 'notes' ? [event] : []);
    for (const note of notes) expect(note.notes[0]!.displayedAccidental).toBe(note.notes[0]!.alter);
    const onsets = new Set(notes.filter((note) => note.beatStart.num === 0).map((note) => note.id));
    const heads = result.layout.items.filter((item) =>
      item.kind === 'glyph' && item.role === 'notehead' && onsets.has(item.sourceId!));
    expect(heads).toHaveLength(3);
    const boxes = heads.map(getItemBBox).sort((a, b) => a.minX - b.minX);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.minX).toBeGreaterThanOrEqual(boxes[i - 1]!.maxX - tol);
  });

  it('keeps a cross-staff tie silent at its continuation and carries a cautionary accidental', () => {
    const result = checked(grand(String.raw`\time 3/4 s2.`,
      String.raw`\time 3/4 fis4~ \staffUp fis4 f4`));
    const events = result.ir.staves[1]!.measures[0]!.events;
    expect(events.map((ev) => ev.kind === 'notes' && ev.notes[0]?.displayedAccidental)).toEqual([1, null, 0]);
    expect(events[2]!.kind === 'notes' && events[2]!.notes[0]?.cautionary).toBe(true);
    const [tie] = result.ir.staves[1]!.ties;
    expect(tie).toMatchObject({ fromEventId: events[0]!.id, toEventId: events[1]!.id });
    expect(result.layout.items.filter((item) => item.role === 'tie')).toHaveLength(1);
    expect(buildPlaybackTimeline(result.ir).events).toHaveLength(2);
  });

  it('uses the receiving preamble for split ties and slurs at a system seam', () => {
    const upper = String.raw`\key g \major \time 2/4 s2 | s2 |.`;
    const lower = String.raw`\time 2/4 g4 fis4(~ | \break \staffUp fis4 a'4) |.`;
    const result = checked(grand(upper, lower), { maxWidth: 44 });
    expect(result.layout.systems!.length).toBe(2);
    expect(result.layout.items.filter((item) => item.role === 'tie')).toHaveLength(2);
    expect(result.layout.items.filter((item) => item.role === 'slur')).toHaveLength(2);
  });

  it('keeps visual selection per polyphony branch and through tuplets and following bars', () => {
    const score = grand(
      String.raw`\time 1/4 s4 | s4 | s4`,
      String.raw`\time 1/4
        << { \tuplet 3/2 { g16[ \staffUp e' f'] } s8 | } \\ { \staffDown c4 | } >>
        << { g'8[ a'] | } \\ { d4 | } >>
        b'4 |.`
    );
    const result = checked(score);
    const [first, second, third] = result.ir.staves[1]!.measures;
    const targets = (events: NonNullable<typeof first>['events']) => events.flatMap((event) =>
      event.kind === 'notes' ? [event.visualStaffIndex] : []);
    expect(targets(first!.voices[0]!.events)).toEqual([undefined, 0, 0]);
    expect(targets(first!.voices[1]!.events)).toEqual([1]);
    expect(targets(second!.voices[0]!.events)).toEqual([0, 0]);
    expect(targets(second!.voices[1]!.events)).toEqual([1]);
    expect(targets(third!.events)).toEqual([0]);
    checkBeam(result, first!.beamGroups[0]!.eventIds);
    expect(second!.beamGroups[0]!.crossStaff).toBeUndefined();
    expect(result.layout.items.filter((item) => item.role === 'tupletDigit')).toHaveLength(1);
    expect(result.layout.items.filter((item) => item.role === 'tupletBracket')).toHaveLength(0);
  });

  it('widens GRAND-02 for extreme ledgers and 32nd-note stems', () => {
    const result = checked(grand('s4', String.raw`g''32[ \staffUp c,32] s8.`));
    const group = result.ir.staves[1]!.measures[0]!.beamGroups[0]!;
    const { staffYs } = checkBeam(result, group.eventIds);
    expect(staffYs[2]! - staffYs[7]!).toBeGreaterThan(20);
  });

  it.each([undefined, 44, 52])('keeps final beams, tremolos, slurs and hairpins through reflow at %s sp', (maxWidth) => {
    const upper = String.raw`\time 2/4 s4\p\< s4 | s2\! | s2 |.`;
    const bar = String.raw`g16[(\tremolo 32 \staffUp e'16 g'8 \staffDown a16 g16]) s8`;
    const result = checked(grand(upper, String.raw`\time 2/4 ${bar} | ${bar} | ${bar} |.`), { maxWidth });
    expect(result.layout.systems!.length).toBe(maxWidth === undefined ? 1 : 2);
    expect(result.layout.systems!.every((system) => system.width <= (maxWidth ?? Infinity) + tol)).toBe(true);
    for (const m of result.ir.staves[1]!.measures) {
      const { beams } = checkBeam(result, m.beamGroups[0]!.eventIds);
      const trem = result.layout.items.find((item) =>
        item.role === 'tremolo' && item.sourceId === m.beamGroups[0]!.eventIds[0])!;
      expect(trem).toBeDefined();
      expect(getItemBBox(trem).maxY).toBeLessThan(getItemBBox(beams[1]!).minY);
    }
    expect(result.layout.items.filter((item) => item.role === 'slur')).toHaveLength(3);
    const hairpins = result.layout.items.filter((item) => item.role === 'hairpin');
    expect(hairpins.length).toBeGreaterThanOrEqual(2);
    const firstStaffTop = result.layout.systems![0]!.staffCenterYs[0]! + 2;
    expect(hairpins.some((item) => getItemBBox(item).minY > firstStaffTop)).toBe(true);
  });

  it('preserves event selectors and highlight tags across standalone and font SVG', () => {
    const score = grand('s4', String.raw`\hl leading { g8[ \staffUp e'8] }`);
    const result = checked(score, { standalone: false });
    const standalone = renderToString(score, { standalone: true });
    const ids = (svg: string) => [...svg.matchAll(/data-event-id="([^"]+)"/g)].map((m) => m[1]).sort();
    expect(result.svg).toContain('<text class="notula-glyph');
    expect(standalone).toContain('<path class="notula-glyph');
    expect(standalone).toContain('data-hl="leading"');
    expect(ids(standalone)).toEqual(ids(result.svg));
    expect(ids(standalone)).toContain(result.ir.staves[1]!.measures[0]!.beamGroups[0]!.eventIds[1]);
  });

  it('ignores switches outside a two-staff Grand Staff and rejects them inside grace and acciaccatura', () => {
    const outside = checked(String.raw`c'4 \staffDown d'4`, undefined, true);
    expect(outside.diagnostics.map((d) => d.code)).toEqual(['IR_CROSS_STAFF_OUTSIDE_GRAND_STAFF']);
    expect(outside.ir.measures[0]!.events[1]).not.toHaveProperty('visualStaffIndex');
    for (const cmd of ['grace', 'acciaccatura']) {
      const score = grand('s4', '\\' + cmd + String.raw` { \staffUp a16 } g4`);
      const result = checked(score, undefined, true);
      expect(result.diagnostics.map((d) => d.code)).toContain('PARSE_STAFF_SWITCH_IN_GRACE');
      expect(result.ir.staves[1]!.measures[0]!.events[0]).not.toHaveProperty('visualStaffIndex');
    }
  });
});
