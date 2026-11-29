import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import MarkdownIt from 'markdown-it';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  analyze,
  buildPlaybackTimeline,
  compile,
  compileMicro,
  createRehypeNotulaPlugin,
  layoutScore,
  notulaMarkdownItPlugin,
  parse,
  renderNotulaInElement,
  type AudioVoiceBackend,
  type HastNode,
  type MarkdownNotulaOptions,
} from '../src/index.js';
import {
  createNotulaObsidianPluginClass,
  parseNotulaBlockHeader,
  type ObsidianChildLike,
} from '../src/integrations/obsidian.js';
import type { LoadSampledPiano } from '../src/integrations/obsidian-playback.js';
import { MockElement, mockDocument, mockResizeObserver } from './helpers/dom.js';
import { MockObsidianPlugin, mockMarkdownContext, mockObsidianAudio } from './helpers/obsidian.js';

const asHtml = (element: MockElement) => element as unknown as HTMLElement;
const makeRoot = (doc = mockDocument()) => Object.assign(new MockElement(), { ownerDocument: doc });

function appendFence(host: MockElement, source: string, language = 'notula'): MockElement {
  const pre = host.appendChild(new MockElement('pre'));
  pre.appendChild(new MockElement('code', 'language-' + language, source));
  return pre;
}

function hastCode(source: string, properties?: HastNode['properties']): HastNode {
  return { type: 'element', tagName: 'code', properties, children: [{ type: 'text', value: source }] };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shares one observer across 100 Markdown and Obsidian blocks and releases every target', async () => {
  vi.useFakeTimers();
  const { Observer: MockObserver, instances } = mockResizeObserver();
  const disconnect = vi.fn();
  class Observer extends MockObserver {
    disconnect(): void { disconnect(this); }
  }
  vi.stubGlobal('ResizeObserver', Observer);
  const doc = mockDocument();
  const root = makeRoot(doc);
  const markdown = makeRoot(doc);
  root.appendChild(markdown);
  const Plugin = createNotulaObsidianPluginClass(MockObsidianPlugin, { enableAudio: false });
  const plugin = new Plugin();
  const children: ObsidianChildLike[] = [];
  await plugin.onload();
  expect(instances).toHaveLength(0);

  const score = "c'4 d' e' f' | g' a' b' c'' | d'' c'' b' a' | g'1 |.";
  const targets: MockElement[] = [];
  const stages: MockElement[] = [];
  const start = performance.now();
  for (let i = 0; i < 50; i++) {
    const host = root.appendChild(makeRoot(doc));
    plugin.codeProcessors.get('notula')!(score, asHtml(host), mockMarkdownContext(host, children));
    const stage = host.querySelectorAll('.notula-obsidian-stage')[0]!;
    stages.push(stage);
    targets.push(stage);
    const markdownHost = markdown.appendChild(makeRoot(doc));
    appendFence(markdownHost, score);
    targets.push(markdownHost);
  }
  const handle = renderNotulaInElement(asHtml(markdown), { autoResize: true });
  stages.push(...markdown.querySelectorAll('.notula-block'));
  expect(stages).toHaveLength(100);
  expect(instances).toHaveLength(1);
  const observer = instances[0]!;
  expect(observer.observed).toEqual(new Set(targets));
  const mounts = stages.map(stage => vi.spyOn(stage, 'replaceChildren'));
  const svgNodes = () => stages.map(stage => stage.children[0]!);
  const initial = svgNodes();
  expect(initial.every(svg => svg.tagName === 'svg')).toBe(true);

  for (const width of [560, 470, 360]) {
    for (const target of targets) target.clientWidth = width;
    observer.notify(targets);
    if (width !== 360) vi.advanceTimersByTime(30);
  }
  vi.advanceTimersByTime(119);
  expect(mounts.every(mount => mount.mock.calls.length === 0)).toBe(true);
  vi.advanceTimersByTime(1);
  expect(mounts.every(mount => mount.mock.calls.length === 1)).toBe(true);
  expect(svgNodes().every((svg, i) => svg !== initial[i])).toBe(true);

  // Collapse after a callback is queued, then deliver stale positive measurements.
  for (const target of targets) target.clientWidth = 480;
  observer.notify(targets);
  for (const target of targets) target.clientWidth = 0;
  vi.advanceTimersByTime(120);
  for (let i = 0; i < 3; i++) observer.notify(targets, 480);
  observer.notify(targets);
  expect(vi.getTimerCount()).toBe(0);
  expect(mounts.every(mount => mount.mock.calls.length === 1)).toBe(true);

  // Schedule a resize, remove half through each integration's lifecycle, and
  // deliver queued observer entries after the observation has been removed.
  for (const target of targets) target.clientWidth = 600;
  observer.notify(targets);
  expect(vi.getTimerCount()).toBe(100);
  for (const child of children) child.unload();
  expect(observer.observed.size).toBe(50);
  expect(vi.getTimerCount()).toBe(50);
  expect(disconnect).not.toHaveBeenCalled();
  handle.destroy();
  expect(disconnect).toHaveBeenNthCalledWith(1, observer);
  handle.destroy();
  plugin.onunload();
  root.replaceChildren();
  expect(observer.observed.size).toBe(0);
  expect(observer.unobserved).toHaveLength(100);
  observer.notify(targets);
  vi.advanceTimersByTime(120);
  expect(vi.getTimerCount()).toBe(0);
  expect(mounts.every(mount => mount.mock.calls.length === 1)).toBe(true);
  expect(performance.now() - start).toBeLessThan(2_000);

  const sharedHost = makeRoot(doc);
  appendFence(sharedHost, score);
  const first = renderNotulaInElement(asHtml(sharedHost), { autoResize: true });
  const firstBlock = sharedHost.children[0]!;
  appendFence(sharedHost, score);
  const second = renderNotulaInElement(asHtml(sharedHost), { autoResize: true });
  const secondBlock = sharedHost.children[1]!;
  const initialFirst = firstBlock.children[0];
  const initialSecond = secondBlock.children[0];
  expect(instances).toHaveLength(2);
  const restarted = instances[1]!;
  expect(restarted.observed).toEqual(new Set([sharedHost]));
  sharedHost.clientWidth = 360;
  restarted.notify([sharedHost]);
  first.destroy();
  expect(restarted.observed.has(sharedHost)).toBe(true);
  vi.advanceTimersByTime(120);
  expect(firstBlock.children[0]).toBe(initialFirst);
  expect(secondBlock.children[0]).not.toBe(initialSecond);

  class ReplacementObserver extends Observer {}
  vi.stubGlobal('ResizeObserver', ReplacementObserver);
  const replacementHost = makeRoot(doc);
  replacementHost.clientWidth = 0;
  appendFence(replacementHost, score);
  const replacementHandle = renderNotulaInElement(asHtml(replacementHost), { autoResize: true });
  expect(instances).toHaveLength(3);
  const replacement = instances[2]!;
  expect(replacement).toBeInstanceOf(ReplacementObserver);
  expect(replacement.observed).toEqual(new Set([replacementHost]));
  expect(restarted.observed).toEqual(new Set([sharedHost]));
  second.destroy();
  expect(restarted.observed.size).toBe(0);
  expect(disconnect).toHaveBeenNthCalledWith(2, restarted);
  expect(disconnect).toHaveBeenCalledTimes(2);

  const replacementBlock = replacementHost.children[0]!;
  const initialReplacement = replacementBlock.children[0];
  restarted.notify([replacementHost], 360);
  replacement.notify([replacementHost]);
  expect(vi.getTimerCount()).toBe(0);
  replacement.notify([replacementHost], 360);
  vi.advanceTimersByTime(120);
  expect(replacementBlock.children[0]).not.toBe(initialReplacement);
  replacementHandle.destroy();
  expect(disconnect).toHaveBeenNthCalledWith(3, replacement);
  expect(disconnect).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

describe.each([
  { name: 'defaults', options: {}, blockLimit: 128, inlineLimit: 512 },
  { name: 'custom budgets', options: { maxBlocks: 2, maxInline: 3 }, blockLimit: 2, inlineLimit: 3 },
  { name: 'zero budgets', options: { maxBlocks: 0, maxInline: 0 }, blockLimit: 0, inlineLimit: 0 },
  { name: 'unlimited', options: { maxBlocks: Infinity, maxInline: Infinity }, blockLimit: 130, inlineLimit: 516 },
] satisfies { name: string; options: MarkdownNotulaOptions; blockLimit: number; inlineLimit: number }[])(
  '$name',
  ({ options, blockLimit, inlineLimit }) => {
    const fences = Array.from({ length: 130 }, (_, i) => `c'4^"block ${i} & <"`);
    const inlines = Array.from({ length: 516 }, (_, i) =>
      i % 2 === 0 ? 'notula:C' : `notula-compact:c'4^"inline ${i} & <"`);
    const plainCode = 'notula: this is fenced literal code';

    it('keeps excess markdown-it tokens in their original code markup per document', () => {
      const plain = new MarkdownIt();
      const md = new MarkdownIt().use(notulaMarkdownItPlugin, options);
      const markdown = [
        '~~~text\n' + plainCode + '\n~~~',
        ...fences.map(dsl => '~~~notula\n' + dsl + '\n~~~'),
        ...inlines.map(code => 'ordinary `code` and `' + code + '`'),
      ].join('\n\n');
      const env = {};
      const rendered = md.render(markdown, env);
      expect(rendered.match(/class="notula-block"/g) ?? []).toHaveLength(blockLimit);
      expect(rendered.match(/class="notula-inline /g) ?? []).toHaveLength(inlineLimit);
      const literalFences = rendered.match(/<pre><code class="language-notula">[^]*?<\/code><\/pre>\n/g) ?? [];
      expect(literalFences).toEqual(fences.slice(blockLimit).map(dsl => plain.render('~~~notula\n' + dsl + '\n~~~')));
      const literalInlines = rendered.match(/<code>notula(?:-compact)?:.*?<\/code>/g) ?? [];
      expect(literalInlines).toEqual(inlines.slice(inlineLimit).map(code => plain.renderInline('`' + code + '`')));
      expect(rendered).toContain(plain.render('~~~text\n' + plainCode + '\n~~~'));
      expect(md.render(markdown, env)).toBe(rendered);
      expect(md.renderInline('`notula:C`', env)).toMatch(inlineLimit ? /<svg\b/ : /^<code>notula:C<\/code>$/);
    });

    it('preserves original rehype subtrees when the budgets run out', () => {
      const codeFence = (dsl: string, language = 'notula'): HastNode => ({
        type: 'element', tagName: 'pre', children: [hastCode(dsl, { className: ['language-' + language] })],
      });
      const blocks = fences.map(dsl => codeFence(dsl));
      const codes = inlines.map(code => hastCode(code));
      const literal = codeFence(plainCode, 'text');
      const input: HastNode = {
        type: 'root',
        children: [literal, ...blocks, ...codes.map(code => ({
          type: 'element', tagName: 'p', children: [hastCode('ordinary'), code],
        }))],
      };
      const transform = createRehypeNotulaPlugin(options)();
      for (const output of [transform(input), transform(input)]) {
        const nodes = output.children!;
        expect(nodes[0]).toEqual(literal);
        blocks.forEach((block, i) => {
          const node = nodes[1 + i];
          if (i < blockLimit) expect(node?.children?.[0]?.tagName).toBe('svg');
          else expect(node).toBe(block);
        });
        codes.forEach((code, i) => {
          const node = nodes[1 + blocks.length + i]?.children?.[1];
          if (i < inlineLimit) expect(node?.children?.[0]?.tagName).toBe('svg');
          else expect(node).toBe(code);
        });
      }
    });

    it('leaves excess DOM code nodes mounted with their original contents and attributes', () => {
      const root = makeRoot();
      const literal = appendFence(root, plainCode, 'text');
      const blocks = fences.map(dsl => appendFence(root, dsl));
      const codes = inlines.map(text => {
        root.appendChild(new MockElement('code', '', 'ordinary'));
        const code = root.appendChild(new MockElement('code', '', text));
        code.setAttribute('data-original', 'kept');
        return code;
      });
      const handle = renderNotulaInElement(asHtml(root), options);
      expect(root.querySelectorAll('.notula-block')).toHaveLength(blockLimit);
      expect(root.querySelectorAll('.notula-inline')).toHaveLength(inlineLimit);
      expect(root.children[0]).toBe(literal);
      expect(root.querySelectorAll('pre > code.language-notula'))
        .toEqual(blocks.slice(blockLimit).map(pre => pre.children[0]));
      expect(root.querySelectorAll('code').filter(code => code.getAttribute('data-original') === 'kept'))
        .toEqual(codes.slice(inlineLimit));
      expect(codes.slice(inlineLimit).map(code => code.textContent)).toEqual(inlines.slice(inlineLimit));
      handle.destroy();
    });
  },
);

it('caps the whole playback timeline even when repeats expand dense tremolo chords', () => {
  const chord = String.raw`<c d e f g a b c' d' e' f' g' a' b' c'' d''>1\tremolo 32`;
  const ir = analyze(parse('|: ' + (chord + ' | ').repeat(4) + chord + ' :|'));
  expect(ir.diagnostics).toEqual([]);
  const once = buildPlaybackTimeline(ir, { expandRepeats: false });
  expect(once.events.length).toBeGreaterThan(2_048);
  expect(once.events.length).toBeLessThan(4_096);
  const start = performance.now();
  const expanded = buildPlaybackTimeline(ir);
  expect(performance.now() - start).toBeLessThan(500);
  expect(expanded.events).toHaveLength(4_096);
  expect(expanded.events.slice(0, once.events.length)).toEqual(once.events);
  expect(expanded.events.every(event => Number.isFinite(event.startSec) && event.durationSec > 0)).toBe(true);
  expect(expanded.totalDurationSec).toBe(Math.max(...expanded.events.map(event => event.startSec + event.durationSec)));

  const exact = buildPlaybackTimeline(analyze(parse((chord + ' | ').repeat(8) + 'r1 |.')), { bpm: 120 });
  expect(exact.events).toHaveLength(4_096);
  expect(exact.totalDurationSec).toBe(18);

  const denseScore = analyze(parse('|: ' + (chord + ' | ').repeat(127) + chord + ' :|'));
  const denseStart = performance.now();
  expect(buildPlaybackTimeline(denseScore).events).toHaveLength(4_096);
  expect(performance.now() - denseStart).toBeLessThan(500);
});

it('keeps the earliest 4,096 events across both staves of a dense nine-bar Grand Staff', () => {
  const treble = String.raw`<c' d' e' f' g' a' b' c'' d'' e'' f'' g'' a'' b'' c''' d'''>1\tremolo 32`;
  const bass = String.raw`<c, d, e, f, g, a, b, c d e f g a b c' d'>1\tremolo 32`;
  const score = (bars: number) => analyze(parse(String.raw`\grandStaff {
    \staff { \clef treble \time 4/4 ${(treble + ' | ').repeat(bars)} }
    \staff { \clef bass \time 4/4 ${(bass + ' | ').repeat(bars)} }
  }`));
  const ir = score(9);
  expect(ir.diagnostics).toEqual([]);
  expect(ir.staves.map(staff => staff.measures.length)).toEqual([9, 9]);

  const timeline = buildPlaybackTimeline(ir, { bpm: 120 });
  expect(new Set(timeline.events.filter(event => event.startSec === 0).map(event => event.staffId)))
    .toEqual(new Set(ir.staves.map(staff => staff.id)));
  expect(timeline.events).toHaveLength(4_096);
  // Global event IDs depend on how many notes precede each staff in the source.
  const playbackEvents = (events: typeof timeline.events) => events.map(({ eventId, ...playback }) => playback);
  expect(playbackEvents(timeline.events))
    .toEqual(playbackEvents(buildPlaybackTimeline(score(4), { bpm: 120 }).events));
  expect(timeline.totalDurationSec).toBe(Math.max(...timeline.events.map(event => event.startSec + event.durationSec)));
  expect(timeline.totalDurationSec).toBeLessThan(8);
});

it('caps live Obsidian fences, reuses freed slots and allows an unlimited opt-out', async () => {
  const source = "  c'4 % <img src=x onerror=alert(1)> &\n";
  const root = makeRoot();
  const Plugin = createNotulaObsidianPluginClass(MockObsidianPlugin, { enableAudio: false });
  const plugin = new Plugin();
  const children: ObsidianChildLike[] = [];
  await plugin.onload();
  const process = plugin.codeProcessors.get('notula')!;
  const mount = (host: MockElement, dsl = source) => process(dsl, asHtml(host), mockMarkdownContext(host, children));
  const hosts = Array.from({ length: 129 }, () => root.appendChild(makeRoot()));
  for (const host of hosts) mount(host);
  const overflow = hosts[128]!;
  const [pre] = overflow.children;
  const [code] = pre?.children ?? [];
  expect(overflow.children).toHaveLength(1);
  expect(pre?.tagName).toBe('pre');
  expect(pre?.children).toHaveLength(1);
  expect(code?.tagName).toBe('code');
  expect(code?.children).toHaveLength(0);
  expect(code?.textContent).toBe(source);
  await plugin.postProcessors[0]!(asHtml(root), mockMarkdownContext(root, children));
  expect(root.querySelectorAll('svg')).toHaveLength(128);
  expect(children).toHaveLength(128);

  const first = hosts[0]!;
  const edited = "d'4";
  mount(first, edited);
  expect(first.querySelectorAll('svg')).toHaveLength(1);
  expect(first.querySelectorAll('code')[0]?.textContent).toBe(edited);
  expect(children).toHaveLength(129);
  children[128]!.unload();
  first.replaceChildren();
  mount(overflow);
  expect(overflow.querySelectorAll('svg')).toHaveLength(1);
  expect(root.querySelectorAll('svg')).toHaveLength(128);
  expect(children).toHaveLength(130);
  plugin.onunload();

  const Unlimited = createNotulaObsidianPluginClass(MockObsidianPlugin, { enableAudio: false, maxBlocks: Infinity });
  const unlimited = new Unlimited();
  await unlimited.onload();
  const unlimitedRoot = makeRoot();
  const unlimitedChildren: ObsidianChildLike[] = [];
  for (let i = 0; i < 130; i++) {
    const host = unlimitedRoot.appendChild(makeRoot());
    unlimited.codeProcessors.get('notula')!(source, asHtml(host), mockMarkdownContext(host, unlimitedChildren));
  }
  expect(unlimitedRoot.querySelectorAll('svg')).toHaveLength(130);
  expect(unlimitedChildren).toHaveLength(130);
  unlimited.onunload();
});

it('discards stale sampled loads across rapid toggles, engine changes, source view and unmount', async () => {
  vi.useFakeTimers();
  const { contexts, synth } = mockObsidianAudio();
  const sampledBackend = () => ({ noteOn: vi.fn(), stopAll: vi.fn(), dispose: vi.fn() });
  const requests: { signal: AbortSignal; resolve(backend: AudioVoiceBackend): void }[] = [];
  const load: LoadSampledPiano = (_context, options) =>
    new Promise(resolve => requests.push({ signal: options!.signal!, resolve }));
  const Plugin = createNotulaObsidianPluginClass(MockObsidianPlugin, { loadSampledPiano: load });
  const plugin = new Plugin();
  const children: ObsidianChildLike[] = [];
  const mount = (source: string) => {
    const root = makeRoot();
    plugin.codeProcessors.get('notula')!(source, asHtml(root), mockMarkdownContext(root, children));
    const control = (name: string) => root.querySelectorAll('.notula-obsidian-' + name)[0]!;
    return { play: control('play-btn'), sound: control('sound-btn'), code: control('code-btn'), stage: control('stage') };
  };
  await plugin.onload();

  const interrupted = mount("c'4");
  interrupted.play.fire('click'); // Play
  interrupted.play.fire('click'); // Stop
  interrupted.play.fire('click'); // Play
  interrupted.play.fire('click'); // Stop
  expect(interrupted.play.textContent).toBe('▶');
  interrupted.play.fire('click'); // Play
  interrupted.code.fire('click');
  expect(interrupted.stage.hidden).toBe(true);
  expect(requests.map(request => request.signal.aborted)).toEqual([true, true, false]);
  children[0]!.unload();
  expect(requests.every(request => request.signal.aborted)).toBe(true);
  expect(interrupted.play.textContent).toBe('▶');
  expect(interrupted.play.listeners.click).toHaveLength(0);

  const late = requests.map(() => sampledBackend());
  for (const [i, request] of requests.entries()) request.resolve(late[i]!);
  await vi.advanceTimersByTimeAsync(0);
  for (const backend of late) {
    expect(backend.noteOn).not.toHaveBeenCalled();
    expect(backend.dispose).toHaveBeenCalledOnce();
  }
  expect(synth).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  expect(contexts).toHaveLength(1);

  const a = mount("d'4");
  const b = mount("% notula: sound=builtin\ne'4");
  a.play.fire('click');
  a.code.fire('click');
  const ready = sampledBackend();
  requests[3]!.resolve(ready);
  await vi.advanceTimersByTimeAsync(0);
  expect(a.stage.hidden).toBe(true);
  expect(a.play.textContent).toBe('■');
  expect(ready.noteOn).toHaveBeenCalledOnce();
  a.code.fire('click');
  expect(a.stage.hidden).toBe(false);
  expect(ready.noteOn).toHaveBeenCalledOnce();

  b.play.fire('click');
  expect(a.play.textContent).toBe('▶');
  expect(b.play.textContent).toBe('■');
  expect(ready.stopAll).toHaveBeenCalledOnce();
  expect(ready.dispose).toHaveBeenCalledOnce();
  expect(synth).toHaveBeenCalledTimes(3);
  plugin.onunload();
  expect(b.play.textContent).toBe('▶');
  expect(contexts).toHaveLength(2);
  for (const context of contexts) {
    expect(context.state).toBe('closed');
    expect(context.close).toHaveBeenCalledOnce();
  }
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects overlong highlight scopes and note tags without growing the SVG', () => {
  const tag = 'x'.repeat(2_000);
  const result = compile(String.raw`\hl ${tag} { c4@"${tag}" d4 }`);
  expect(result.diagnostics.map(diagnostic => diagnostic.code)).toEqual([
    'PARSE_HIGHLIGHT_TAG_TOO_LONG', 'PARSE_HIGHLIGHT_TAG_TOO_LONG',
  ]);
  expect(result.svg).toBe(compile('c4 d4').svg);

  const customRole = 'secondaryDominantResolutionTarget';
  expect(compile(`\\hl ${customRole} { c4 }`, { palette: { [customRole]: '#dc2626' } }).svg)
    .toContain(`data-hl="${customRole}"`);

  const boundary = '🎵'.repeat(32);
  expect(compile(`c4@"${boundary}"`).svg).toContain(`data-hl="${boundary}"`);
  expect(compile(`c4@"${boundary}x"`).svg).toBe(compile('c4').svg);
});

it('recovers from 4,000 tempo statements with lexer errors in under 500 ms', () => {
  const source = String.raw`\tempo "x" # c4 `.repeat(4_000);
  const start = performance.now();
  const { statements, diagnostics } = parse(source);
  expect(performance.now() - start).toBeLessThan(500);
  expect(statements).toHaveLength(4_000);
  expect(statements.every(statement => statement.kind === 'note')).toBe(true);
  expect(diagnostics.filter(diagnostic => diagnostic.code === 'PARSE_INVALID_TEMPO')).toHaveLength(4_000);

  // Verify inclusive command-end and exclusive next-token cursor boundaries.
  const inclusive = parse(String.raw`\tempo# "A" c4`);
  expect(inclusive.diagnostics.some(d => d.code === 'PARSE_INVALID_TEMPO')).toBe(true);
  const exclusive = parse(String.raw`\tempo "A" c',4`);
  expect(exclusive.statements.some(s => s.kind === 'tempo' && s.text === 'A')).toBe(true);
  expect(exclusive.diagnostics.some(d => d.code === 'PARSE_INVALID_TEMPO')).toBe(false);
});

it.each(['above', 'below', 'tempo'] as const)('clamps a 5,000-character %s label before layout', kind => {
  const makeScore = (label: string) => kind === 'tempo'
    ? `\\tempo "${label}" 4 = 90 c'4 |.`
    : `c'4${kind === 'above' ? '^' : '_'}"${label}" |.`;
  const label = 'W'.repeat(5_000);
  const result = compile(makeScore(label), { standalone: true });
  const expected = compile(makeScore(label.slice(0, 256)), { standalone: true });
  expect(result.ir.diagnostics.filter(diagnostic => diagnostic.severity === 'error')).toEqual([]);
  const firstNote = result.ir.measures[0]?.events[0];
  const text = kind === 'tempo' ? result.ir.tempos?.[0]?.text
    : firstNote?.kind === 'notes' ? firstNote.annotations?.[kind][0] : undefined;
  expect(text).toBe(label.slice(0, 256));
  expect(result.layout).toEqual(expected.layout);
  expect(result.svg).toEqual(expected.svg);
  const viewBox = result.svg.match(/viewBox="0 0 ([\d.]+) [\d.]+"/);
  expect(Number(viewBox?.[1])).toBeGreaterThan(0);
  expect(Number(viewBox?.[1])).toBeLessThan(4_000);
});

it('strips bidi and control characters from parsed labels, IR and SVG geometry', () => {
  const controls = '\u0000\u0008\u000b\u000c\u000e\u001f\u007f\u0080\u009f\u061c\u200e\u200f'
    + '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
  const score = (infix: string) => `\\tempo "A${infix}llegro" 4 = 92 c'4^"Top${infix}🎵"_"B${infix}elow" d'4 |.`;
  const input = score(controls);
  const clean = compile(score(''), { standalone: true });
  const actual = compile(input, { standalone: true });
  const unsafe = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;
  expect(parse(input).statements[0]).toMatchObject({ kind: 'tempo', text: 'Allegro' });
  expect(actual.ir.tempos?.[0]?.text).toBe('Allegro');
  expect(actual.ir.measures[0]?.events[0]).toMatchObject({
    annotations: { above: ['Top🎵'], below: ['Below'] },
  });
  expect(actual.layout).toEqual(clean.layout);
  expect(actual.svg).toEqual(clean.svg);
  expect(actual.svg).not.toMatch(unsafe);
  const boundary = compile(`c'4^"${'W'.repeat(255)}🎵"`);
  expect(boundary.layout.items.some(item => item.kind === 'text' && item.text === 'W'.repeat(255))).toBe(true);
});

it('keeps prototype-named directives, chords, annotations and palettes isolated', () => {
  const keys = ['__proto__', 'constructor', 'toString', 'valueOf'];
  const before = Object.getOwnPropertyDescriptors(Object.prototype);
  const inheritedLookup = vi.fn(() => '#123456');
  const inherited = Object.create(Object.defineProperties({}, Object.fromEntries(
    keys.map(key => [key, { get: inheritedLookup }]),
  )));
  for (const key of keys) {
    const header = `% notula: ${key}=polluted zoom=1.25 view=${key} audio=off`;
    expect(parseNotulaBlockHeader(header)).toEqual({ zoom: 1.25, audio: 'off' });
    const source = `${header}\n\\hl "${key}" { c'4^"${key}"^\\ch "C${key}" }`;
    const fallback = compile(source, { color: key, palette: inherited });
    expect(fallback.ir.diagnostics.map(diagnostic => diagnostic.code)).toContain('PARSE_INVALID_CHORD');
    expect(fallback.layout.items.some(item => item.kind === 'text' && item.text === key)).toBe(true);
    expect(compileMicro(`C${key}`).tree.items).toHaveLength(1);
    expect(fallback.svg).not.toContain('#123456');

    const own = compile(source, { palette: { [key]: '#123456' } });
    expect(own.svg).toContain('#123456');
    const invalid = compile(source, { palette: { [key]: 'url(#invalid)' } });
    expect(invalid.svg).not.toContain('url(#invalid)');
  }
  expect(inheritedLookup).not.toHaveBeenCalled();
  expect(Object.getOwnPropertyDescriptors(Object.prototype)).toEqual(before);
});

it('reproduces the same LayoutTree after compiling invalid syntax', () => {
  const source = String.raw`\tempo "Andante" 4 = 92 \relative c' { c4^"Text" d e f | g1 |. }`;
  const fresh = compile(source, { maxWidth: 24 });
  const invalid = compile(String.raw`\relative c' { \hl primary { <c e g>4[ \tempo "lost
    \tuplet 3/2 { d8^\"warn\" }`);
  expect(invalid.ir.diagnostics.some(diagnostic => diagnostic.severity === 'error')).toBe(true);
  const next = compile(source, { maxWidth: 24 });
  expect(next.ir.diagnostics).toEqual(fresh.ir.diagnostics);
  expect(next.layout).toEqual(fresh.layout);
});

it('lays out every measure of a narrow 128-bar score with finite coordinates', () => {
  const ir = analyze(parse("\\time 4/4 " + "c'4 d' e' f' | ".repeat(128)));
  expect(ir.measures).toHaveLength(128);
  const start = performance.now();
  const tree = layoutScore(ir, { maxWidth: 12 });
  expect(performance.now() - start).toBeLessThan(750);
  expect(tree.systems?.length).toBeGreaterThan(1);
  expect(tree.systems?.flatMap(system => system.measureIndices)).toEqual(Array.from({ length: 128 }, (_, i) => i));
  expect(tree.items.length).toBeGreaterThan(128);
  const numbers: unknown[] = [tree];
  while (numbers.length) {
    const value = numbers.pop();
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite layout geometry');
    if (value && typeof value === 'object') for (const child of Object.values(value)) numbers.push(child);
  }
});

it('hides Obsidian controls and keeps score blocks together when printing', () => {
  const css = readFileSync(new URL('../examples/obsidian-plugin/styles.css', import.meta.url), 'utf8');
  const print = css.match(/@media\s+print\s*\{((?:[^{}]|\{[^{}]*\})*)\}/)?.[1];
  expect(print).toMatch(/\.notula-obsidian-toolbar\b[^{}]*\{\s*display:\s*none;/);
  expect(print).toMatch(/\.notula-block\s*\{\s*break-inside:\s*avoid;\s*page-break-inside:\s*avoid;/);
});
