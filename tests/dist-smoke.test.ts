import { MockElement, mockDocument, readSvgTree, SVG_NS } from './helpers/dom.js';
import { Window } from 'happy-dom';
import { StateField, type Extension } from '@codemirror/state';
import * as cmView from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import type { ObsidianChildLike } from '../src/integrations/obsidian.js';
import { BRAVURA_METRICS } from '../src/metrics/bravura-metrics.js';
import {
  MockMarkdownRenderChild, MockObsidianPlugin, mockMarkdownContext, mockObsidianModule, mockObsidianAudio, settingsRows,
} from './helpers/obsidian.js';

interface NodeFsLike {
  existsSync(path: string): boolean;
  readdirSync(path: string): string[];
  readFileSync(path: string, encoding: 'utf8'): string;
  readFileSync(path: string): Uint8Array;
}

interface NodePathLike {
  dirname(p: string): string;
  resolve(...paths: string[]): string;
}

interface NodeUrlLike {
  fileURLToPath(url: string): string;
  pathToFileURL(path: string): { href: string };
}

interface NodeZlibLike {
  gzipSync(buf: Uint8Array): Uint8Array;
}

const fs = (await import('node:fs' as string)) as NodeFsLike;
const path = (await import('node:path' as string)) as NodePathLike;
const url = (await import('node:url' as string)) as NodeUrlLike;
const zlib = (await import('node:zlib' as string)) as NodeZlibLike;

const ROOT_DIR = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const DIST_LIB_DIR = path.resolve(ROOT_DIR, 'dist-lib');
const DIST_OBSIDIAN_DIR = path.resolve(ROOT_DIR, 'dist-obsidian');
const ENTRY_INDEX = path.resolve(DIST_LIB_DIR, 'index.js');
const ENTRY_AUDIO = path.resolve(DIST_LIB_DIR, 'audio.js');
const ENTRY_INTEGRATIONS = path.resolve(DIST_LIB_DIR, 'integrations.js');
const ENTRY_ELEMENT = path.resolve(DIST_LIB_DIR, 'element.js');
const ENTRY_LILYPOND = path.resolve(DIST_LIB_DIR, 'lilypond.js');
const ENTRY_OBSIDIAN = path.resolve(DIST_LIB_DIR, 'obsidian.js');

const HAS_DIST_DIR = fs.existsSync(DIST_LIB_DIR);
const HAS_DIST_OBSIDIAN = fs.existsSync(DIST_OBSIDIAN_DIR);

function parseStaticSpecifiers(jsCode: string): string[] {
  const specs: string[] = [];
  const re = /\b(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(jsCode)) !== null) {
    const spec = m[1] ?? m[2];
    if (spec) specs.push(spec);
  }
  return specs;
}

function collectReachableFiles(entryPath: string): string[] {
  const visited = new Set<string>();
  const queue = [path.resolve(entryPath)];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    expect(fs.existsSync(cur)).toBe(true);
    visited.add(cur);
    const code = fs.readFileSync(cur, 'utf8');
    for (const spec of parseStaticSpecifiers(code)) {
      if (spec.startsWith('.')) {
        queue.push(path.resolve(path.dirname(cur), spec));
      }
    }
  }
  return Array.from(visited);
}

function readSourceMapSources(file: string): string[] {
  const mapPath = `${file}.map`;
  expect(fs.existsSync(mapPath)).toBe(true);
  const map = JSON.parse(fs.readFileSync(mapPath, 'utf8')) as { sources: string[] };
  return map.sources;
}

describe.skipIf(!HAS_DIST_DIR)('dist-lib build smoke, bundle graph & reflow benchmark', () => {
  it('mounts and drives a streaming block from the built integrations entry in Node', async () => {
    const { mountNotulaBlock } = await import(url.pathToFileURL(ENTRY_INTEGRATIONS).href) as typeof import('notula/integrations');
    const window = new Window();
    const host = window.document.createElement('div');
    window.document.body.append(host);
    const container = host as unknown as HTMLElement;
    const cleanup = vi.fn();
    const onPlay = vi.fn(() => cleanup);
    const source = String.raw`c1 \bar "|." d`;
    try {
      const handle = mountNotulaBlock(container, source, { streaming: true, onPlay });
      try {
        expect(container.querySelector('svg')?.namespaceURI).toBe(SVG_NS);
        expect(container.querySelector<HTMLElement>('[role=status]')?.hidden).toBe(true);
        container.querySelector<HTMLButtonElement>('button[aria-label="Show source"]')!.click();
        expect(container.querySelector('code')?.textContent).toBe(source);
        container.querySelector<HTMLButtonElement>('button[aria-label="Play score"]')!.click();
        expect(onPlay).toHaveBeenCalledOnce();
        expect(container.querySelector('button[aria-label="Stop score"]')).not.toBeNull();
      } finally {
        handle.destroy();
      }
      expect(cleanup).toHaveBeenCalledOnce();
      expect(container.children).toHaveLength(0);
    } finally {
      await window.happyDOM.close();
    }
  });

  it('breaks circular index<->integrations dependency and isolates entry bundle graphs & sourcemaps', () => {
    expect(fs.existsSync(ENTRY_INDEX)).toBe(true);
    expect(fs.existsSync(ENTRY_AUDIO)).toBe(true);
    expect(fs.existsSync(ENTRY_INTEGRATIONS)).toBe(true);
    expect(fs.existsSync(ENTRY_OBSIDIAN)).toBe(true);
    const obsidianDeclaration = fs.readFileSync(path.resolve(DIST_LIB_DIR, 'integrations/obsidian.d.ts'), 'utf8');
    expect(obsidianDeclaration).not.toMatch(/['"]obsidian['"]/);
    const integrationsClosure = collectReachableFiles(ENTRY_INTEGRATIONS);
    expect(integrationsClosure).not.toContain(ENTRY_INDEX);
    for (const file of integrationsClosure) {
      expect(fs.readFileSync(file, 'utf8')).not.toContain('Object.hasOwn');
      for (const src of readSourceMapSources(file)) {
        expect(src).not.toMatch(/src\/audio\//);
        expect(src).not.toMatch(/src\/lilypond\//);
      }
    }

    const audioClosure = collectReachableFiles(ENTRY_AUDIO);
    expect(audioClosure.length).toBeGreaterThanOrEqual(1);
    for (const file of audioClosure) {
      expect(file).not.toBe(ENTRY_INDEX);
      expect(file).not.toBe(ENTRY_INTEGRATIONS);
      expect(file).not.toBe(ENTRY_OBSIDIAN);
      const jsCode = fs.readFileSync(file, 'utf8');
      for (const spec of parseStaticSpecifiers(jsCode)) {
        expect(spec).not.toMatch(/layout|bravura-glyph-paths|integrations/);
      }
      for (const src of readSourceMapSources(file)) {
        expect(src).not.toMatch(/src\/layout\//);
        expect(src).not.toMatch(/bravura-glyph-paths/);
        expect(src).not.toMatch(/src\/integrations\//);
        expect(src).not.toMatch(/src\/micro\//);
        expect(src).not.toMatch(/src\/svg\//);
        expect(src).not.toMatch(/src\/render\.ts$/);
        expect(src).not.toMatch(/src\/lilypond\//);
      }
    }
  });

  it('enforces raw and gzip bundle size ceilings across dist-lib entries', () => {
    const measureClosure = (files: string[]) => {
      let raw = 0;
      let gz = 0;
      for (const f of files) {
        const buf = fs.readFileSync(f);
        raw += buf.byteLength;
        gz += zlib.gzipSync(buf).byteLength;
      }
      return { raw, gz };
    };

    const audioSize = measureClosure(collectReachableFiles(ENTRY_AUDIO));
    expect(audioSize.raw).toBeLessThanOrEqual(120 * 1024);
    expect(audioSize.gz).toBeLessThanOrEqual(42 * 1024);

    const integrationsSize = measureClosure(collectReachableFiles(ENTRY_INTEGRATIONS));
    expect(integrationsSize.raw).toBeLessThanOrEqual(320 * 1024);
    expect(integrationsSize.gz).toBeLessThanOrEqual(98 * 1024);

    const indexSize = measureClosure(collectReachableFiles(ENTRY_INDEX));
    expect(indexSize.raw).toBeLessThanOrEqual(350 * 1024);
    expect(indexSize.gz).toBeLessThanOrEqual(110 * 1024);

    expect(zlib.gzipSync(fs.readFileSync(ENTRY_OBSIDIAN)).byteLength).toBeLessThanOrEqual(112 * 1024);

    const coreFiles = fs
      .readdirSync(DIST_LIB_DIR)
      .filter((f) => f.endsWith('.js') && f !== 'lilypond.js' && f !== 'element.js')
      .map((f) => path.resolve(DIST_LIB_DIR, f));
    const coreTotal = measureClosure(coreFiles);
    expect(coreTotal.raw).toBeLessThanOrEqual(360 * 1024);
    expect(coreTotal.gz).toBeLessThanOrEqual(120 * 1024);
  });

  it('ships a self-contained Web Component that auto-registers and renders both languages', async () => {
    const js = fs.readFileSync(ENTRY_ELEMENT, 'utf8');
    expect(parseStaticSpecifiers(js)).toEqual([]);
    expect(js).not.toMatch(/\bimport\s*\(|Object\.hasOwn|innerHTML/);
    expect(readSourceMapSources(ENTRY_ELEMENT).every(source => !/src\/audio\//.test(source))).toBe(true);
    expect(zlib.gzipSync(fs.readFileSync(ENTRY_ELEMENT)).byteLength).toBeLessThanOrEqual(105 * 1024);
    expect(fs.existsSync(path.resolve(DIST_LIB_DIR, 'integrations/element.d.ts'))).toBe(true);

    const entryUrl = url.pathToFileURL(ENTRY_ELEMENT).href;
    const ssr = await import(entryUrl) as typeof import('notula/element');
    expect(ssr.defineNotulaScoreElement()).toBe(ssr.NotulaScoreElement);

    const window = new Window();
    vi.stubGlobal('HTMLElement', window.HTMLElement);
    vi.stubGlobal('customElements', window.customElements);
    try {
      const browser = await import(`${entryUrl}?browser`) as typeof import('notula/element');
      expect(window.customElements.get('notula-score')).toBe(browser.NotulaScoreElement);
      for (const [lang, source] of [
        ['notula', "c'4 e' g' c'' |."],
        ['lilypond', String.raw`\relative c' { c4 d e f \bar "|." }`],
      ] as const) {
        const element = window.document.createElement('notula-score');
        if (lang === 'lilypond') element.setAttribute('lang', lang);
        element.textContent = source;
        window.document.body.append(element);
        expect(element.querySelector('svg')?.namespaceURI).toBe(SVG_NS);
        expect(element.querySelectorAll('.notula-notehead')).toHaveLength(4);
      }
    } finally {
      await window.happyDOM.close();
      vi.unstubAllGlobals();
    }
  });

  it('ships a standalone LilyPond subpath within its own gzip ceiling', () => {
    const declaration = path.resolve(DIST_LIB_DIR, 'lilypond/index.d.ts');
    expect(fs.existsSync(declaration)).toBe(true);
    expect(collectReachableFiles(ENTRY_LILYPOND)).toEqual([ENTRY_LILYPOND]);
    expect(readSourceMapSources(ENTRY_LILYPOND).every(source => /src\/lilypond\//.test(source))).toBe(true);
    expect(fs.readFileSync(ENTRY_LILYPOND, 'utf8')).not.toContain('Object.hasOwn');
    expect(zlib.gzipSync(fs.readFileSync(ENTRY_LILYPOND)).byteLength).toBeLessThanOrEqual(4_608);
    for (const file of new Set([
      ...collectReachableFiles(ENTRY_INDEX),
      ...collectReachableFiles(ENTRY_INTEGRATIONS),
      ...collectReachableFiles(ENTRY_AUDIO),
      ...collectReachableFiles(ENTRY_OBSIDIAN),
    ])) {
      expect(file).not.toBe(ENTRY_LILYPOND);
      expect(readSourceMapSources(file).some(source => /src\/lilypond\//.test(source))).toBe(false);
    }
  });

  it('imports LilyPond strings, English pitches, and numbered endings from the built bundle', async () => {
    const { fromLilypond } = await import(url.pathToFileURL(ENTRY_LILYPOND).href) as typeof import('notula/lilypond');
    expect(fromLilypond('{ c\'1 }')).toEqual({ ok: true, source: "c'1", omitted: [] });
    expect(fromLilypond('\\time 2/4 R1')).toEqual({
      ok: true, source: '\\time 2/4 \\measureRest \\measureRest', omitted: [],
    });
    expect(fromLilypond(String.raw`
      \version "2.24.4"
      \language "english"
      \repeat volta 2 { c1 \alternative { \volta 1 { d1 } \volta 2 { e1 } } }
      fs1^\markup "hello"
    `)).toEqual({
      ok: true, source: '|: c1 | \\volta 1 d1 :| \\volta 2 e1 | \\volta 0 fis1^ "hello"', omitted: [],
    });
  });

  it('ships zero-dependency audio and keeps Obsidian free of browser fetch', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      exports?: Record<string, { types: string; import: string }>;
    };
    expect(pkg.dependencies ?? {}).toEqual({});
    expect(pkg.exports?.['./obsidian']).toEqual({
      types: './dist-lib/integrations/obsidian.d.ts',
      import: './dist-lib/obsidian.js',
    });
    expect(pkg.exports?.['./lilypond']).toEqual({
      types: './dist-lib/lilypond/index.d.ts',
      import: './dist-lib/lilypond.js',
    });
    expect(pkg.exports?.['./element']).toEqual({
      types: './dist-lib/integrations/element.d.ts',
      import: './dist-lib/element.js',
    });
    for (const name of fs.readdirSync(DIST_LIB_DIR).filter(name => name.endsWith('.js'))) {
      const file = path.resolve(DIST_LIB_DIR, name);
      const js = fs.readFileSync(file, 'utf8');
      expect(parseStaticSpecifiers(js).every(spec => spec.startsWith('./'))).toBe(true);
      expect(js).not.toMatch(/\bimport\s*\(|SplendidGrandPiano/);
      const map = JSON.parse(fs.readFileSync(`${file}.map`, 'utf8')) as { sources: string[] };
      expect(map.sources.every(source => !/smplr|node_modules/.test(source))).toBe(true);
    }
    const obsidianClosure = collectReachableFiles(ENTRY_OBSIDIAN);
    for (const file of obsidianClosure) {
      const js = fs.readFileSync(file, 'utf8');
      expect(js).not.toMatch(/\bfetch\s*\(|\.\s*fetch\b/);
    }
  });

  it('runs runtime HAST, markdown-it, audio, Obsidian, and 16-bar Grand Staff reflow benchmark (< 250 ms) on dist-lib', async () => {
    const distIndex = (await import(url.pathToFileURL(ENTRY_INDEX).href)) as typeof import('../src/index.js');
    const distIntegrations = (await import(
      url.pathToFileURL(ENTRY_INTEGRATIONS).href
    )) as typeof import('../src/integrations/index.js');
    const distAudio = (await import(url.pathToFileURL(ENTRY_AUDIO).href)) as typeof import('../src/audio/index.js');
    const distObsidian = (await import(url.pathToFileURL(ENTRY_OBSIDIAN).href)) as typeof import('notula/obsidian');
    expect(distIndex.BRAVURA_METRICS).toEqual(BRAVURA_METRICS);
    expect(distIntegrations.extractCompletedPrefix('c1 | d')).toMatchObject({ renderable: 'c1 |', completedMeasures: 1 });
    expect(typeof distIntegrations.mountNotulaBlock).toBe('function');

    // HAST & markdown-it smoke
    const rehype = distIntegrations.createRehypeNotulaPlugin({ standalone: true })();
    const hastOut = rehype({
      type: 'root',
      children: [
        {
          type: 'element',
          tagName: 'pre',
          children: [
            {
              type: 'element',
              tagName: 'code',
              properties: { className: ['language-notula'] },
              data: { meta: 'compact maxWidth=48' },
              children: [{ type: 'text', value: "\\clef treble c'4 d'4 |." }],
            },
          ],
        },
        {
          type: 'element',
          tagName: 'code',
          children: [{ type: 'text', value: 'notula:F# \\note 4' }],
        },
      ],
    });
    expect(hastOut.children?.[0]?.type).toBe('element');
    expect(hastOut.children?.[0]?.tagName).toBe('div');
    expect(hastOut.children?.[0]?.children?.[0]?.tagName).toBe('svg');
    expect(hastOut.children?.[1]?.type).toBe('element');
    expect(hastOut.children?.[1]?.tagName).toBe('span');
    expect(hastOut.children?.[1]?.children?.[0]?.tagName).toBe('svg');

    const md = { renderer: { rules: {} as Record<string, (...args: unknown[]) => string> } };
    distIntegrations.notulaMarkdownItPlugin(md as never, { standalone: true });
    const mdHtml = md.renderer.rules.fence!([{ info: 'notula', content: "\\clef treble c'4 |." }], 0);
    expect(mdHtml).toContain('<div class="notula-block"><svg');

    // Audio smoke
    expect(distAudio.midiToFrequency(69)).toBeCloseTo(440, 6);
    const compiled = distIndex.compile("\\clef treble c'4 d'4 e'4 f'4 |.", { standalone: true });
    const tl = distAudio.buildPlaybackTimeline(compiled.ir, { bpm: 120 });
    expect(tl.events.length).toBe(4);
    expect(distIndex.emitSvgHast(compiled.layout, { standalone: true }).tagName).toBe('svg');
    expect(distIndex.compileMicroHast('Bb \\note 8', { standalone: true }).tagName).toBe('svg');
    const withoutTimeOrBar = distIndex.compile('c1', {
      hideTimeSig: true, suppressFinalImplicitBarline: true,
    });
    expect(withoutTimeOrBar.layout.items.some(item => item.role === 'timeSig' || item.role === 'barline'))
      .toBe(false);

    // Obsidian plugin smoke (per-block child cleanup + stage-only resize preserving Play/Stop button)
    expect(distObsidian.parseNotulaBlockHeader('% notula: zoom=1.5 view=panorama audio=off\nc4'))
      .toEqual({ zoom: 1.5, view: 'panorama', audio: 'off' });
    const NotulaObsidianPlugin = distObsidian.createNotulaObsidianPluginClass(MockObsidianPlugin, mockObsidianModule);
    const origDocument = (globalThis as { document?: unknown }).document;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const origWebkitAudioContext = (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext;
    const makeMockEl = (width = 600) => new MockElement('div', '', '', width);
    type ResizeEntry = { target: MockElement; contentRect: { width: number } };
    const obsRecords: Array<{
      cb: (entries: ResizeEntry[]) => void;
      observed: Set<Element>;
      unobserved: Set<Element>;
      disconnected: boolean;
    }> = [];
    (globalThis as { document: unknown }).document = mockDocument();
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
      private rec: (typeof obsRecords)[number];
      constructor(cb: (entries: ResizeEntry[]) => void) {
        this.rec = { cb, observed: new Set(), unobserved: new Set(), disconnected: false };
        obsRecords.push(this.rec);
      }
      observe(target: Element) { this.rec.observed.add(target); }
      unobserve(target: Element) {
        this.rec.observed.delete(target);
        this.rec.unobserved.add(target);
      }
      disconnect() {
        this.rec.disconnected = true;
      }
    };
    let closedContexts = 0;
    (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext = class {
      state = 'suspended';
      currentTime = 0;
      resume() { return new Promise<void>(() => {}); }
      close() {
        this.state = 'closed';
        closedContexts += 1;
        return Promise.resolve();
      }
    };
    try {
      vi.useFakeTimers();
      const obsPlugin = new NotulaObsidianPlugin();
      await obsPlugin.onload();
      const settingsTab = obsPlugin.settingsTabs[0]!;
      settingsTab.display();
      expect(settingsRows.get(settingsTab.containerEl)?.find(row => row.name === 'Sound source')?.description)
        .toMatch(/Grand piano \(offline\).*zero network requests/i);
      const registeredHandler = obsPlugin.codeProcessors.get('notula');
      const blockEl = makeMockEl(0);
      const childrenAdded: ObsidianChildLike[] = [];
      const score = "\\clef treble c'4 d'4 e'4 f'4 | g'4 a'4 b'4 c''4 | d''4 c''4 b'4 a'4 | g'1 |.";
      registeredHandler!(score, blockEl as unknown as HTMLElement,
        mockMarkdownContext(blockEl, childrenAdded));
      expect(childrenAdded.length).toBe(1);
      let disposals = 0;
      childrenAdded[0]!.register!(() => { disposals += 1; });
      const activeBlocks = [makeMockEl(), makeMockEl()];
      for (const activeEl of activeBlocks) {
        registeredHandler!("c'4", activeEl as unknown as HTMLElement, mockMarkdownContext(activeEl, childrenAdded));
      }
      expect(obsRecords.length).toBe(1);
      const wrap = blockEl.children[0]!;
      const toolbar = wrap.children[0]!;
      const playBtn = toolbar.children[0]!;
      const stage = wrap.children[1]!;
      stage.clientWidth = 0;
      const observer = obsRecords[0]!;
      const activeStages = activeBlocks.map(el => el.children[0]!.children[1]!);
      expect(observer.observed).toEqual(new Set([stage, ...activeStages]));
      const initialSvg = stage.children[0];
      expect(initialSvg).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      playBtn.textContent = '■';
      observer.cb([{ target: stage, contentRect: { width: 360 } }]);
      vi.advanceTimersByTime(119);
      expect(stage.children[0]).toBe(initialSvg);
      vi.advanceTimersByTime(1);
      expect(stage.children[0]).not.toBe(initialSvg);
      expect(readSvgTree(stage.children[0]!)).toEqual(distIndex.renderToSvgTree(score, {
        standalone: true, color: 'currentColor', pxPerSp: 12, maxWidth: 27.5,
      }));
      expect(stage.children[0]!.getAttribute('viewBox')).not.toBe(initialSvg!.getAttribute('viewBox'));
      expect(playBtn.textContent).toBe('■');
      childrenAdded[0]!.unload();
      expect(observer.unobserved).toContain(stage);
      expect(observer.observed).not.toContain(stage);
      expect(observer.disconnected).toBe(false);
      const resizedSvg = stage.children[0];
      observer.cb([{ target: stage, contentRect: { width: 960 } }]);
      vi.advanceTimersByTime(120);
      expect(stage.children[0]).toBe(resizedSvg);
      expect(disposals).toBe(1);

      const earlyEl = makeMockEl();
      let earlyChild: ObsidianChildLike | undefined;
      registeredHandler!("c'4", earlyEl as unknown as HTMLElement, {
        addChild(child) { earlyChild = child; },
      });
      earlyChild!.unload();
      expect(observer.unobserved).toContain(earlyEl.children[0]!.children[1]);

      activeBlocks[1]!.children[0]!.children[0]!.children[0]!.fire('click');
      const cleanupError = new Error('example child cleanup failed');
      childrenAdded[1]!.register!(() => { throw cleanupError; });
      expect(closedContexts).toBe(0);
      expect(() => obsPlugin.onunload()).toThrow(cleanupError);
      expect(obsRecords.every(({ disconnected }) => disconnected)).toBe(true);
      expect(childrenAdded[2]).toMatchObject({ unloadCount: 1 });
      expect(closedContexts).toBe(1);
      expect(() => obsPlugin.onunload()).not.toThrow();
      expect(closedContexts).toBe(1);
    } finally {
      vi.useRealTimers();
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
      (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext = origWebkitAudioContext;
    }

    // 16-bar Grand Staff reflow benchmark with active cross-system hairpins (< 250 ms)
    const rhBars = Array.from({ length: 16 }, (_, idx) => {
      if (idx === 0) return "c'8\\p\\<( d'8 e'8 f'8) g'4 <e' g'>4";
      if (idx === 3) return "c'8( d'8 e'8 f'8) g'4 <e' g'>4\\f";
      if (idx === 4) return "c'8\\>( d'8 e'8 f'8) g'4 <e' g'>4";
      if (idx === 7) return "c'8( d'8 e'8 f'8) g'4 <e' g'>4\\!";
      if (idx === 8) return "c'8\\<( d'8 e'8 f'8) g'4 <e' g'>4";
      if (idx === 11) return "c'8( d'8 e'8 f'8) g'4 <e' g'>4\\ff";
      if (idx === 12) return "c'8\\>( d'8 e'8 f'8) g'4 <e' g'>4";
      if (idx === 15) return "c'8( d'8 e'8 f'8) g'4 <e' g'>4\\p";
      return "c'8( d'8 e'8 f'8) g'4 <e' g'>4";
    });
    const lhBars = Array.from({ length: 16 }, (_, idx) => {
      if (idx === 0) return 'c4\\p\\< g4 <c g>2';
      if (idx === 3) return 'c4 g4 <c g>2\\f';
      if (idx === 8) return 'c4\\> g4 <c g>2';
      if (idx === 11) return 'c4 g4 <c g>2\\p';
      return 'c4 g4 <c g>2';
    });
    const rh = rhBars.join(' | ');
    const lh = lhBars.join(' | ');
    const grand16 = `\\grandStaff {\n  \\staff { \\clef treble \\time 4/4 ${rh} |. }\n  \\staff { \\clef bass \\time 4/4 ${lh} |. }\n}`;

    distIndex.compile("c'4 |.", { standalone: true });

    const t0 = performance.now();
    const pass1 = distIndex.compile(grand16, { maxWidth: 68, standalone: true });
    const pass2 = distIndex.compile(grand16, { maxWidth: 46, standalone: true });
    const elapsedMs = performance.now() - t0;

    expect(pass1.layout.systems?.length).toBeGreaterThanOrEqual(2);
    expect(pass2.layout.systems?.length).toBeGreaterThan(pass1.layout.systems!.length);
    expect(pass2.svg).toContain('<svg');
    expect(pass2.svg).toContain('notula-hairpin');
    expect(elapsedMs).toBeLessThan(250);
  });
});

describe.skipIf(!HAS_DIST_OBSIDIAN)('dist-obsidian CJS release artifact smoke', () => {
  it('bundles plugin assets and a CJS main.js using only Obsidian and CodeMirror host modules', async () => {
    const mainPath = path.resolve(DIST_OBSIDIAN_DIR, 'main.js');
    const manifestPath = path.resolve(DIST_OBSIDIAN_DIR, 'manifest.json');
    const stylesPath = path.resolve(DIST_OBSIDIAN_DIR, 'styles.css');
    expect(fs.readdirSync(DIST_OBSIDIAN_DIR).sort()).toEqual(['main.js', 'manifest.json', 'styles.css']);
    expect(fs.existsSync(mainPath)).toBe(true);
    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(fs.existsSync(stylesPath)).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(path.resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
      version: string;
    };
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    const sourceManifest = JSON.parse(fs.readFileSync(path.resolve(ROOT_DIR, 'examples/obsidian-plugin/manifest.json'), 'utf8'));
    expect(manifest).toEqual({ ...sourceManifest, version: pkg.version });
    expect(manifest.id).toBe('notula-scores');
    expect(manifest.name).toBe('Notula Music Scores');
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.minAppVersion).toBe('1.4.0');
    expect(manifest.authorUrl).toBe('https://github.com/ZenithRains/notula');
    expect(manifest.isDesktopOnly).toBe(false);

    const css = fs.readFileSync(stylesPath, 'utf8');
    expect(css).toBe(fs.readFileSync(path.resolve(ROOT_DIR, 'examples/obsidian-plugin/styles.css'), 'utf8'));
    expect(css).toContain('.notula-obsidian-block');
    expect(css).toContain('.notula-obsidian-toolbar');
    expect(css).toContain('.notula-obsidian-play-btn');
    expect(css).toContain('.notula-obsidian-code-btn');
    expect(css).toContain('.notula-obsidian-export-btn');
    expect(css).toContain('.notula-playing.notula-notehead');
    expect(css).toContain('.notula-playing.notula-graceSlash');

    const code = fs.readFileSync(mainPath, 'utf8');
    const reqSpecifiers: string[] = [];
    const reqRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let reqMatch: RegExpExecArray | null;
    while ((reqMatch = reqRe.exec(code)) !== null) {
      if (reqMatch[1]) reqSpecifiers.push(reqMatch[1]);
    }
    expect(reqSpecifiers).toContain('obsidian');
    expect(reqSpecifiers).toContain('@codemirror/view');
    expect(reqSpecifiers).toContain('@codemirror/language');
    expect(reqSpecifiers.every(spec => spec === 'obsidian' || spec.startsWith('@codemirror/'))).toBe(true);
    expect(code).not.toMatch(/\bimport\s*\(/);
    expect(code).not.toMatch(/innerHTML|Object\.hasOwn|\beval\s*\(/);
    expect(code).not.toMatch(/\bvault\s*\.\s*config\b|\battachmentFolderPath\b/);
    expect(code).not.toMatch(/\bconsole\s*\.\s*(?:warn|log)\b/);
    expect(code).toContain('Copyright (c) 2026 danigb');

    class MockPlugin extends MockObsidianPlugin {
      registered: Array<() => void> = [];
      editorExtensions: Extension[] = [];
      override register(cb: () => void) {
        this.registered.push(cb);
      }
      registerEditorExtension(extension: Extension) {
        this.editorExtensions.push(extension);
      }
    }

    const cjsMod: { exports: unknown } = { exports: {} };
    const fakeRequire = (spec: string) => {
      if (spec === 'obsidian') return {
        ...mockObsidianModule, Plugin: MockPlugin, Platform: { isMobile: false },
        editorLivePreviewField: StateField.define({ create: () => false, update: enabled => enabled }),
      };
      if (spec === '@codemirror/view') return cmView;
      if (spec === '@codemirror/language') return { syntaxTree: () => ({ length: 0, iterate() {} }) };
      throw new Error(`Unexpected runtime require in dist-obsidian/main.js: ${spec}`);
    };
    const factory = new Function('require', 'module', 'exports', code) as (
      req: (s: string) => unknown,
      mod: { exports: unknown },
      exp: unknown
    ) => void;
    factory(fakeRequire, cjsMod, cjsMod.exports);

    expect(typeof cjsMod.exports).toBe('function');
    const ExportedCtor = cjsMod.exports as new () => MockPlugin;

    const makeEl = (tag = 'div', className = '', text = '', width = 600) =>
      new MockElement(tag, className, text, width);

    const origDoc = (globalThis as { document?: unknown }).document;
    const doc = mockDocument();
    (globalThis as { document: unknown }).document = {
      ...doc,
      createElement(tag: string) {
        return tag === 'audio' ? { canPlayType: () => 'probably' } : doc.createElement(tag);
      },
    };
    const plugin = new ExportedCtor();
    vi.useFakeTimers();
    const { contexts, synth } = mockObsidianAudio('suspended');
    const arrayBuffer = vi.fn();
    const fetchSample = vi.fn(async (_url: string) => ({
      ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }), arrayBuffer,
    }));
    vi.stubGlobal('fetch', fetchSample);
    try {
      await plugin.onload();
      expect(plugin.editorExtensions).toHaveLength(1);
      expect(plugin.codeProcessors.has('notula')).toBe(true);
      expect(plugin.postProcessors.length).toBe(1);
      expect(plugin.postProcessorOrders).toEqual([1]);
      expect(plugin.settingsTabs).toHaveLength(1);
      const tab = plugin.settingsTabs[0]!;
      tab.display();
      const rows = settingsRows.get(tab.containerEl)!;
      expect(rows.map(row => row.name))
        .toEqual(['Default zoom', 'Default view', 'Default playback speed', 'Sound source', 'Export theme']);
      expect(rows[4]?.value).toBe('print-light');
      expect(rows[3]).toMatchObject({
        value: 'smplr',
        description: 'Grand piano (smplr) is the default. It downloads public-domain Steinway samples from smpldsnds.github.io only when you press Play. If loading fails or takes about 2.5 seconds, playback uses Built-in synth (offline).',
      });

      const blockEl = makeEl('div', '', '', 600);
      const addedChildren: ObsidianChildLike[] = [];
      plugin.codeProcessors.get('notula')!(
        "\\clef treble <c' e' g'>4 |.",
        blockEl as unknown as HTMLElement,
        mockMarkdownContext(blockEl, addedChildren)
      );

      const wrap = blockEl.children[0]!;
      expect(wrap.className).toBe('notula-obsidian-block notula-block');
      expect(wrap.getAttribute('data-notula-rendered')).toBe('1');
      const playBtn = wrap.children[0]!.children[0]!;
      expect(playBtn.textContent).toBe('▶');
      expect(playBtn.getAttribute('aria-label')).toBe('Play music snippet');
      const stage = wrap.children[1]!;
      expect(stage.children[0]).toMatchObject({ tagName: 'svg', namespaceURI: SVG_NS });
      expect(stage.querySelectorAll('.notula-notehead')[0]).toMatchObject({ tagName: 'path', namespaceURI: SVG_NS });
      expect(stage.querySelectorAll('text').every(node => !node.getAttribute('font-family')?.startsWith('Bravura'))).toBe(true);

      const toolbar = wrap.children[0]!;
      const codeButton = toolbar.querySelectorAll('.notula-obsidian-code-btn')[0]!;
      expect(toolbar.querySelectorAll('.notula-obsidian-export-btn')).toHaveLength(1);
      expect(toolbar.querySelectorAll('.notula-obsidian-sound-btn')).toHaveLength(0);
      const status = toolbar.querySelectorAll('.notula-obsidian-sound-status')[0]!;
      expect(codeButton.textContent).toBe('</>');
      expect(contexts).toHaveLength(0);
      expect(fetchSample).not.toHaveBeenCalled();
      await rows[3]!.change!('builtin');
      playBtn.fire('click');
      await vi.advanceTimersByTimeAsync(0);
      expect(synth).toHaveBeenCalledTimes(9);
      expect(fetchSample).not.toHaveBeenCalled();
      playBtn.fire('click');
      await rows[3]!.change!('smplr');
      expect(contexts).toHaveLength(1);
      expect(fetchSample).not.toHaveBeenCalled();
      playBtn.fire('click');
      expect(contexts).toHaveLength(2);
      expect(contexts[1]?.resume).toHaveBeenCalledOnce();
      expect(fetchSample).not.toHaveBeenCalled();
      codeButton.fire('click');
      expect(stage.hidden).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetchSample).toHaveBeenCalled();
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(fetchSample.mock.calls.every(([url]) =>
        url.startsWith('https://smpldsnds.github.io/sfzinstruments-splendid-grand-piano/samples/')
      )).toBe(true);
      expect(status.textContent).toBe('Offline fallback');
      expect(synth).toHaveBeenCalledTimes(18);
      codeButton.fire('click');
      expect(stage.hidden).toBe(false);
      expect(playBtn.textContent).toBe('■');

      const inlineEl = makeEl('p');
      inlineEl.appendChild(makeEl('code', '', 'notula:F#m7'));
      plugin.postProcessors[0]!(inlineEl as unknown as HTMLElement, mockMarkdownContext(inlineEl, addedChildren));
      expect(inlineEl.querySelectorAll('.notula-glyph')[0]).toMatchObject({ tagName: 'path', namespaceURI: SVG_NS });

      expect(addedChildren).toHaveLength(2);
      for (const child of addedChildren) expect(child).toBeInstanceOf(MockMarkdownRenderChild);
      expect(plugin.registered).toEqual([]);
      addedChildren[0]!.unload();
      plugin.onunload();
      for (const child of addedChildren) expect(child).toMatchObject({ unloadCount: 1 });
    } finally {
      plugin.onunload();
      vi.useRealTimers();
      vi.unstubAllGlobals();
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });
});
