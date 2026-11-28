// SPDX-License-Identifier: MIT
import { expect, expectTypeOf, it, vi } from 'vitest';
import type { MarkdownPostProcessorContext, MarkdownRenderChild, Plugin } from 'obsidian';
import NotulaObsidianAdapter from '../examples/obsidian-plugin/main.js';
import {
  BRAVURA_GLYPH_PATHS, buildPlaybackTimeline, compile, createRehypeNotulaPlugin,
  emitSvg, renderNotulaInElement, type HastNode, type LayoutTree,
} from '../src/index.js';
import {
  createNotulaObsidianPluginClass, type ObsidianChildLike, type ObsidianMarkdownContextLike,
  type ObsidianPluginLike,
} from '../src/integrations/obsidian.js';
import { ACCIDENTAL_CONSTANTS } from '../src/layout/accidentals.js';
import { TUPLET_CONSTANTS } from '../src/layout/tuplets.js';
import type { GlyphBox, GlyphRole, PolygonShape } from '../src/layout/types.js';
import { checkScoreInvariants } from './helpers/invariants.js';
import { MockMarkdownRenderChild, mockMarkdownContext } from './helpers/obsidian.js';

const raw = String.raw;

it('accepts the official Obsidian plugin and render child types under strict TypeScript', () => {
  expectTypeOf<MarkdownRenderChild>().toExtend<ObsidianChildLike>();
  expectTypeOf<MarkdownPostProcessorContext>().toExtend<ObsidianMarkdownContextLike>();

  function wirePlugins(BasePlugin: typeof Plugin, RenderChild: typeof MarkdownRenderChild) {
    class ExamplePlugin extends BasePlugin {
      private readonly adapter = new NotulaObsidianAdapter();

      override onload(): void {
        this.adapter.onload(this, RenderChild);
      }
    }

    return {
      example: ExamplePlugin,
      bundled: createNotulaObsidianPluginClass(BasePlugin, { MarkdownRenderChild: RenderChild }),
    };
  }

  expectTypeOf(wirePlugins).returns.toExtend<{ example: typeof Plugin; bundled: typeof Plugin }>();
});

function glyphs(tree: LayoutTree, role: GlyphRole) {
  return tree.items.filter((item): item is GlyphBox => item.kind === 'glyph' && item.role === role);
}

it.each([
  ["g'8 g'8 g'8", 1],
  ["c''8 d''8 e''8", -1],
] as const)('clears beam and stem ink with the tuplet numeral in %s', (notes, dir) => {
  const { layout, diagnostics } = compile(raw`\time 2/4 \tuplet 3/2 { ${notes} } r4 |.`);
  expect(diagnostics).toEqual([]);
  const digits = glyphs(layout, 'tupletDigit');
  const beams = layout.items.filter((item): item is PolygonShape => item.kind === 'polygon' && item.role === 'beam');
  expect(digits).toHaveLength(1);
  expect(beams).toHaveLength(1);
  expect(layout.items.some(item => item.role === 'tupletBracket')).toBe(false);
  const { bbox } = digits[0]!;
  const digitEdge = dir === 1 ? bbox.minY : -bbox.maxY;
  const beamEdge = Math.max(...beams[0]!.points.map(point => dir * point.y));
  const stemTips = layout.items.flatMap(item => item.kind === 'line' && item.role === 'stem' ? [dir * item.y2] : []);
  expect(stemTips).toHaveLength(3);
  expect(digitEdge - Math.max(beamEdge, ...stemTips))
    .toBeGreaterThanOrEqual(TUPLET_CONSTANTS.numToBeamGap - 1e-6);
});

it('places a coincident second-voice dot below both occupied chord-dot rows', () => {
  const { ir, layout, diagnostics } = compile(raw`\time 2/4 << { <c' e'>4. r8 } \\ { e'4. r8 } >>`);
  expect(diagnostics).toEqual([]);
  const [upper, lower] = ir.measures[0]!.voices;
  const dots = glyphs(layout, 'dot');
  const upperDots = dots.filter(dot => dot.sourceId === upper!.events[0]!.id);
  const lowerDots = dots.filter(dot => dot.sourceId === lower!.events[0]!.id);
  expect(upperDots.map(dot => dot.y)).toEqual([-1.5, -2.5]);
  expect(lowerDots.map(dot => dot.y)).toEqual([-3.5]);
  expect(Math.min(...upperDots.map(dot => dot.bbox.minY))).toBeGreaterThan(lowerDots[0]!.bbox.maxY);
});

it('keeps both dots on each voice’s resolved row', () => {
  const { ir, layout, diagnostics } = compile(raw`\time 2/4 << { <c' e'>4.. r16 } \\ { e'4.. r16 } >>`);
  expect(diagnostics).toEqual([]);
  const [upper, lower] = ir.measures[0]!.voices;
  const dots = glyphs(layout, 'dot');
  const upperDots = dots.filter(dot => dot.sourceId === upper!.events[0]!.id);
  const lowerDots = dots.filter(dot => dot.sourceId === lower!.events[0]!.id);
  expect(upperDots.map(dot => dot.y)).toEqual([-1.5, -1.5, -2.5, -2.5]);
  expect(lowerDots.map(dot => dot.y)).toEqual([-3.5, -3.5]);
  expect(lowerDots[1]!.bbox.minX).toBeGreaterThan(lowerDots[0]!.bbox.maxX);
});

it('places a cross-voice sharp clear of a stem-down 32nd flag', () => {
  const { layout, diagnostics } = compile(raw`\time 1/4 << { cis''4 } \\ { <a'' c'''>32 s32 s16 s8 } >>`);
  expect(diagnostics).toEqual([]);
  const [sharp] = glyphs(layout, 'accidental');
  const [flag] = glyphs(layout, 'flag');
  expect(flag?.glyphName).toBe('flag32ndDown');
  expect(sharp?.glyphName).toBe('accidentalSharp');
  expect(sharp!.bbox.minY).toBeLessThan(flag!.bbox.maxY);
  expect(sharp!.bbox.maxY).toBeGreaterThan(flag!.bbox.minY);
  expect(flag!.bbox.minX - sharp!.bbox.maxX).toBeGreaterThanOrEqual(ACCIDENTAL_CONSTANTS.toNoteGap - 1e-6);
});

it.each([
  [8, 'r8 r4'],
  [16, 'r16 r8 r4'],
] as const)('clears the up flag when shifting an unmerged 1/%i unison', (den, rest) => {
  const { ir, layout, diagnostics } = compile(raw`\time 2/4 << { c'${den}@primary ${rest} } \\ { c'${den} ${rest} } >>`);
  expect(diagnostics).toEqual([]);
  const [upper, lower] = ir.measures[0]!.voices;
  const heads = glyphs(layout, 'notehead');
  const upperFlag = glyphs(layout, 'flag').find(flag => flag.sourceId === upper!.events[0]!.id);
  expect(upperFlag).toBeDefined();
  expect(heads).toHaveLength(2);
  const lowerHead = heads.find(head => head.sourceId === lower!.events[0]!.id)!;
  expect(upperFlag!.bbox.minY).toBeLessThan(lowerHead.bbox.maxY);
  expect(lowerHead.bbox.minX - upperFlag!.bbox.maxX).toBeCloseTo(0.1, 6);
});

it.each([
  ['', '|', '|:', [0, 1, 1]],
  ['|:', ':|', ':|:', [0, 0, 1, 1]],
] as const)('synchronizes a cross-staff break with repeat boundary %s %s %s', (opening, closing, joined, order) => {
  const { ir, diagnostics } = compile(raw`\grandStaff {
    \staff { ${opening} c'1 ${closing} \break |: d'1 :| }
    \staff { \clef bass ${opening} c1 ${joined} d1 :| }
  }`);
  expect(diagnostics).toEqual([]);
  expect(ir.hasInvalidRepeats).toBeFalsy();
  for (const staff of ir.staves) {
    expect(staff.measures[0]).toMatchObject({ barline: closing, explicitBarline: true, breakAfter: true });
    expect(staff.measures[1]).toMatchObject({ openingBarline: '|:', barline: ':|' });
  }
  const topStaff = ir.staves[0]!;
  const played = buildPlaybackTimeline(ir, { bpm: 120 }).events.filter(event => event.staffId === topStaff.id);
  expect(played.map(event => event.eventId)).toEqual(order.map(index => topStaff.measures[index]!.events[0]!.id));
});

it('closes volta 2 at a double repeat split by a second-staff break', () => {
  const { ir, diagnostics } = compile(raw`\grandStaff {
    \staff { |: c'1 | \volta 1 d'1 :| \volta 2 e'1 :|: f'1 :| }
    \staff { \clef bass |: c1 | d1 :| e1 :| \break |: f1 :| }
  }`);
  expect(diagnostics).toEqual([]);
  expect(ir.hasInvalidRepeats).toBeFalsy();
  expect(ir.voltas).toEqual([expect.objectContaining({ ending2End: 2, ending2Closed: true })]);
  for (const staff of ir.staves) {
    expect(staff.measures[2]).toMatchObject({ barline: ':|', breakAfter: true });
    expect(staff.measures[3]).toMatchObject({ openingBarline: '|:' });
  }
  const played = buildPlaybackTimeline(ir, { bpm: 120 }).events.filter(event => event.staffId === ir.staves[0]!.id);
  expect(played.map(event => event.midi)).toEqual([60, 62, 60, 64, 65, 65]);
});

it.each([
  ['p', 0.552, 0.46, 1.2],
  ['sfz', 1, 0.72, 1],
] as const)('samples delayed arpeggio attacks through a %s hairpin', (dynamic, first, base, boost) => {
  const { ir, diagnostics } = compile(`<c' e' g'>2->\\arpeggio\\${dynamic}\\< d'2\\f |.`);
  expect(diagnostics).toEqual([]);
  const { events } = buildPlaybackTimeline(ir, { bpm: 120 });
  const rolled = events.filter(event => event.eventId === ir.measures[0]!.events[0]!.id);
  expect(rolled.map(event => event.midi)).toEqual([60, 64, 67]);
  expect(rolled[0]!.startSec).toBe(0);
  expect(rolled[0]!.velocity).toBeCloseTo(first, 6);
  expect(rolled[0]!.sustainVelocity).toBe(dynamic === 'sfz' ? base : undefined);
  for (const [index, event] of rolled.slice(1).entries()) {
    expect(event.startSec).toBeCloseTo((index + 1) * 0.045, 6);
    expect(event.velocity).toBeCloseTo((base + (0.84 - base) * event.startSec) * boost, 6);
    expect(event.sustainVelocity).toBeUndefined();
  }
});

it('samples a cross-voice dynamic change during a roll without hairpins', () => {
  const { ir, diagnostics } = compile(raw`\time 2/4 << { <c' e' g'>2\arpeggio\fp } \\ { s32 s32\fff s8. s4 } >>`);
  expect(diagnostics).toEqual([]);
  expect(ir.staves[0]?.hairpins ?? []).toEqual([]);
  const { events } = buildPlaybackTimeline(ir, { bpm: 120 });
  expect(events.map(event => event.midi)).toEqual([60, 64, 67]);
  expect(events.map(event => event.startSec)).toEqual([0, 0.045, 0.09]);
  expect(events.map(event => event.velocity)).toEqual([0.88, 0.46, 1]);
  expect(events.map(event => event.sustainVelocity)).toEqual([0.46, undefined, undefined]);
});

it('preserves literal HAST fences and still renders inline and labeled Notula code', () => {
  const code = (value: string, className: string[] = []) => ({
    type: 'element', tagName: 'code', properties: { className },
    children: [{ type: 'text', value }],
  });
  const pre = (child: HastNode) => ({ type: 'element', tagName: 'pre', children: [child] });
  const nested = { type: 'element', tagName: 'span', children: [code('notula:F#')] };
  const literal = [pre(code('notula:F#\n', ['language-text'])), pre(code("notula-compact:c'4\n")), pre(nested)];
  const result = createRehypeNotulaPlugin()()({
    type: 'root',
    children: [...literal, code('notula:F#'), pre(code("c'1 |.", ['language-notula']))],
  });

  expect(result.children?.slice(0, literal.length)).toEqual(literal);
  expect(result.children?.slice(literal.length).map(node => [node.tagName, node.children?.[0]?.tagName]))
    .toEqual([['span', 'svg'], ['div', 'svg']]);
});

it.each(['DOM', 'Obsidian'])('preserves literal fences in %s rendering', async integration => {
  const makeCode = (parentTag: string, textContent: string, grandparentTag?: string) => ({
    closest(selector: string) {
      return /(\bpre\b)/.test(selector) && [parentTag, grandparentTag].includes('PRE') ? {} : null;
    },
    textContent, replaceWith: vi.fn(),
  });
  const literal = [makeCode('PRE', 'notula:F#\n'), makeCode('PRE', "notula-compact:c'4\n"), makeCode('SPAN', 'notula:F#', 'PRE')];
  const inline = makeCode('P', 'notula:F#');
  const root = {
    querySelectorAll: (selector: string) => selector === 'code' ? [...literal, inline] : [],
  } as unknown as HTMLElement;
  vi.stubGlobal('document', { createElement: (tagName: string) => ({ tagName, innerHTML: '' }) });
  try {
    if (integration === 'DOM') {
      renderNotulaInElement(root).destroy();
    } else {
      class Plugin implements ObsidianPluginLike {
        postProcess?: Parameters<ObsidianPluginLike['registerMarkdownPostProcessor']>[0];
        registerMarkdownCodeBlockProcessor() {}
        registerMarkdownPostProcessor(handler: NonNullable<Plugin['postProcess']>) {
          this.postProcess = handler;
        }
        register() {}
        onload() {}
        onunload() {}
      }
      const ObsidianPlugin = createNotulaObsidianPluginClass(Plugin, { MarkdownRenderChild: MockMarkdownRenderChild });
      const plugin = new ObsidianPlugin();
      const children: ObsidianChildLike[] = [];
      await plugin.onload();
      await plugin.postProcess!(root, mockMarkdownContext(root, children));
      expect(children).toHaveLength(1);
      expect(children[0]).toBeInstanceOf(MockMarkdownRenderChild);
      plugin.onunload();
      expect(children[0]).toMatchObject({ unloadCount: 1 });
    }
    for (const code of literal) expect(code.replaceWith).not.toHaveBeenCalled();
    expect(inline.replaceWith).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ tagName: 'span', innerHTML: expect.stringContaining('<svg') }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([1000, 32_768, 7_800_000, 80_000_000])('preserves standalone glyph scale at %i units per em', unitsPerEm => {
  const { layout } = compile(raw`\grace { cis'16 } <c' e' g'>1\arpeggioUp |.`);
  const svg = emitSvg(layout, {
    standalone: true, pxPerSp: 1, glyphPaths: { ...BRAVURA_GLYPH_PATHS, unitsPerEm },
  });
  const sharp = glyphs(layout, 'accidental').find(glyph => glyph.glyphName === 'accidentalSharp')!;
  const rotated = glyphs(layout, 'arpeggio').find(glyph => glyph.rotateDeg !== undefined)!;
  for (const glyph of [sharp, rotated]) {
    const path = new RegExp(`<path [^>]*data-glyph="${glyph.glyphName}"[^>]*scale\\(([^)]+)\\)`);
    const scale = Number(svg.match(path)?.[1]);
    const expected = 4 * glyph.scale / unitsPerEm;
    expect(scale).toBeGreaterThan(0);
    expect(Math.abs(scale / expected - 1)).toBeLessThan(1e-5);
  }
});

it('checks a tuplet numeral against the beam where their X ranges overlap', () => {
  const { p0, p1 } = checkScoreInvariants(raw`\cadenzaOn \tuplet 3/2 { c'''4 c'''8 a'8 } |.`);
  expect(p0).toEqual([]);
  expect(p1).toEqual([]);
});
