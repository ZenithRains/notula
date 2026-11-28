import { describe, expect, it } from 'vitest';
import type { ObsidianChildLike, ObsidianMarkdownContextLike } from '../src/integrations/obsidian.js';
import { MockMarkdownRenderChild, mockMarkdownContext } from './helpers/obsidian.js';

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

describe.skipIf(!HAS_DIST_DIR)('dist-lib build smoke, bundle graph & reflow benchmark', () => {
  it('breaks circular index<->integrations dependency and isolates audio bundle graph & sourcemaps', () => {
    expect(fs.existsSync(ENTRY_INDEX)).toBe(true);
    expect(fs.existsSync(ENTRY_AUDIO)).toBe(true);
    expect(fs.existsSync(ENTRY_INTEGRATIONS)).toBe(true);
    const integrationsClosure = collectReachableFiles(ENTRY_INTEGRATIONS);
    expect(integrationsClosure).not.toContain(ENTRY_INDEX);

    const audioClosure = collectReachableFiles(ENTRY_AUDIO);
    expect(audioClosure.length).toBeGreaterThanOrEqual(1);
    for (const file of audioClosure) {
      expect(file).not.toBe(ENTRY_INDEX);
      expect(file).not.toBe(ENTRY_INTEGRATIONS);
      const jsCode = fs.readFileSync(file, 'utf8');
      for (const spec of parseStaticSpecifiers(jsCode)) {
        expect(spec).not.toMatch(/layout|bravura-glyph-paths|integrations/);
      }
      const mapPath = `${file}.map`;
      expect(fs.existsSync(mapPath)).toBe(true);
      const map = JSON.parse(fs.readFileSync(mapPath, 'utf8')) as { sources?: string[] };
      const sources = map.sources ?? [];
      for (const src of sources) {
        expect(src).not.toMatch(/src\/layout\//);
        expect(src).not.toMatch(/bravura-glyph-paths/);
        expect(src).not.toMatch(/src\/integrations\//);
        expect(src).not.toMatch(/src\/micro\//);
        expect(src).not.toMatch(/src\/svg\//);
        expect(src).not.toMatch(/src\/render\.ts$/);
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
    expect(audioSize.gz).toBeLessThanOrEqual(35 * 1024);

    const integrationsSize = measureClosure(collectReachableFiles(ENTRY_INTEGRATIONS));
    expect(integrationsSize.raw).toBeLessThanOrEqual(320 * 1024);
    expect(integrationsSize.gz).toBeLessThanOrEqual(95 * 1024);

    const indexSize = measureClosure(collectReachableFiles(ENTRY_INDEX));
    expect(indexSize.raw).toBeLessThanOrEqual(350 * 1024);
    expect(indexSize.gz).toBeLessThanOrEqual(105 * 1024);

    const allJsFiles = fs
      .readdirSync(DIST_LIB_DIR)
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.resolve(DIST_LIB_DIR, f));
    const totalSize = measureClosure(allJsFiles);
    expect(totalSize.raw).toBeLessThanOrEqual(360 * 1024);
    expect(totalSize.gz).toBeLessThanOrEqual(110 * 1024);
  });

  it('runs runtime HAST, markdown-it, audio, Obsidian, and 16-bar Grand Staff reflow benchmark (< 250 ms) on dist-lib', async () => {
    const distIndex = (await import(url.pathToFileURL(ENTRY_INDEX).href)) as typeof import('../src/index.js');
    const distIntegrations = (await import(
      url.pathToFileURL(ENTRY_INTEGRATIONS).href
    )) as typeof import('../src/integrations/index.js');
    const distAudio = (await import(url.pathToFileURL(ENTRY_AUDIO).href)) as typeof import('../src/audio/index.js');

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

    // Obsidian plugin smoke (per-block child cleanup + stage-only resize preserving Play/Stop button)
    const obsidianEntry = '../examples/obsidian-plugin/main.js';
    const { default: NotulaObsidianPlugin } =
      (await import(obsidianEntry)) as typeof import('../examples/obsidian-plugin/main.js');
    const origDocument = (globalThis as { document?: unknown }).document;
    const origResizeObserver = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    const origWindow = (globalThis as { window?: unknown }).window;
    interface MockEl {
      className: string;
      textContent: string;
      type: string;
      innerHTML: string;
      clientWidth: number;
      style: { cssText: string };
      children: MockEl[];
      listeners: Record<string, () => void>;
      appendChild: (c: MockEl) => MockEl;
      addEventListener: (ev: string, fn: () => void) => void;
      empty: () => void;
    }
    const makeMockEl = (clientWidth = 600): MockEl => {
      const el: MockEl = {
        className: '',
        textContent: '',
        type: '',
        innerHTML: '',
        clientWidth,
        style: { cssText: '' },
        children: [],
        listeners: {},
        appendChild(c: MockEl) {
          el.children.push(c);
          return c;
        },
        addEventListener(ev: string, fn: () => void) {
          el.listeners[ev] = fn;
        },
        empty() {
          el.children = [];
        },
      };
      return el;
    };
    const obsRecords: Array<{
      cb: (entries: Array<{ contentRect: { width: number } }>) => void;
      disconnected: boolean;
    }> = [];
    (globalThis as { document: unknown }).document = {
      createElement: () => makeMockEl(),
    };
    (globalThis as { ResizeObserver: unknown }).ResizeObserver = class {
      private rec: (typeof obsRecords)[number];
      constructor(cb: (entries: Array<{ contentRect: { width: number } }>) => void) {
        this.rec = { cb, disconnected: false };
        obsRecords.push(this.rec);
      }
      observe() {}
      disconnect() {
        this.rec.disconnected = true;
      }
    };
    let closedContexts = 0;
    (globalThis as { window: unknown }).window = {
      AudioContext: class {
        state = 'suspended';
        currentTime = 0;
        resume() { return new Promise<void>(() => {}); }
        close() {
          this.state = 'closed';
          closedContexts += 1;
          return Promise.resolve();
        }
      },
    };
    try {
      const obsPlugin = new NotulaObsidianPlugin();
      let registeredHandler:
        | ((source: string, el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void)
        | null = null;
      obsPlugin.onload({
        registerMarkdownCodeBlockProcessor(_lang, handler) {
          registeredHandler = handler;
        },
      }, MockMarkdownRenderChild);
      const blockEl = makeMockEl(0);
      const childrenAdded: ObsidianChildLike[] = [];
      registeredHandler!("\\clef treble c'4 d'4 e'4 f'4 |.", blockEl as unknown as HTMLElement,
        mockMarkdownContext(blockEl, childrenAdded));
      expect(childrenAdded.length).toBe(1);
      let disposals = 0;
      childrenAdded[0]!.register!(() => { disposals += 1; });
      expect(obsRecords.length).toBe(1);
      const wrap = blockEl.children[0]!;
      const toolbar = wrap.children[0]!;
      const playBtn = toolbar.children[0]!;
      const stage = wrap.children[1]!;
      const initialSvg = stage.innerHTML;
      expect(initialSvg).toContain('<svg');
      playBtn.textContent = 'Stop';
      obsRecords[0]!.cb([{ contentRect: { width: 360 } }]);
      expect(stage.innerHTML).not.toBe(initialSvg);
      expect(playBtn.textContent).toBe('Stop');
      childrenAdded[0]!.unload();
      expect(obsRecords[0]!.disconnected).toBe(true);
      const resizedSvg = stage.innerHTML;
      obsRecords[0]!.cb([{ contentRect: { width: 960 } }]);
      expect(stage.innerHTML).toBe(resizedSvg);
      expect(disposals).toBe(1);

      const earlyEl = makeMockEl();
      let earlyChild: ObsidianChildLike | undefined;
      registeredHandler!("c'4", earlyEl as unknown as HTMLElement, {
        addChild(child) { earlyChild = child; },
      });
      earlyChild!.unload();
      expect(obsRecords[1]!.disconnected).toBe(true);

      for (let i = 0; i < 2; i += 1) {
        const activeEl = makeMockEl();
        registeredHandler!("c'4", activeEl as unknown as HTMLElement, mockMarkdownContext(activeEl, childrenAdded));
        if (i === 1) activeEl.children[0]!.children[0]!.children[0]!.listeners['click']!();
      }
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
      (globalThis as { document?: unknown }).document = origDocument;
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = origResizeObserver;
      (globalThis as { window?: unknown }).window = origWindow;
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
  it('bundles manifest.json, styles.css, and a self-contained CJS main.js with only obsidian external', () => {
    const mainPath = path.resolve(DIST_OBSIDIAN_DIR, 'main.js');
    const manifestPath = path.resolve(DIST_OBSIDIAN_DIR, 'manifest.json');
    const stylesPath = path.resolve(DIST_OBSIDIAN_DIR, 'styles.css');
    expect(fs.existsSync(mainPath)).toBe(true);
    expect(fs.existsSync(manifestPath)).toBe(true);
    expect(fs.existsSync(stylesPath)).toBe(true);

    const pkg = JSON.parse(fs.readFileSync(path.resolve(ROOT_DIR, 'package.json'), 'utf8')) as {
      version: string;
    };
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    expect(manifest.id).toBe('notula-scores');
    expect(manifest.name).toBe('Notula Music Scores');
    expect(manifest.version).toBe(pkg.version);
    expect(manifest.minAppVersion).toBe('1.4.0');
    expect(manifest.isDesktopOnly).toBe(false);

    const css = fs.readFileSync(stylesPath, 'utf8');
    expect(css).toContain('.notula-obsidian-block');
    expect(css).toContain('.notula-obsidian-toolbar');
    expect(css).toContain('.notula-obsidian-play-btn');
    expect(css).toContain('.notula-playing');

    const code = fs.readFileSync(mainPath, 'utf8');
    const reqSpecifiers: string[] = [];
    const reqRe = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    let reqMatch: RegExpExecArray | null;
    while ((reqMatch = reqRe.exec(code)) !== null) {
      if (reqMatch[1]) reqSpecifiers.push(reqMatch[1]);
    }
    expect(reqSpecifiers).toEqual(['obsidian']);

    class MockPlugin {
      codeProcessors = new Map<
        string,
        (source: string, el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void
      >();
      postProcessors: Array<
        (el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void
      > = [];
      registered: Array<() => void> = [];
      registerMarkdownCodeBlockProcessor(
        lang: string,
        handler: (
          source: string,
          el: HTMLElement,
          ctx: ObsidianMarkdownContextLike
        ) => void
      ) {
        this.codeProcessors.set(lang, handler);
      }
      registerMarkdownPostProcessor(
        processor: (el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void
      ) {
        this.postProcessors.push(processor);
      }
      register(cb: () => void) {
        this.registered.push(cb);
      }
      onload() {}
      onunload() {}
    }

    const cjsMod: { exports: unknown } = { exports: {} };
    const fakeRequire = (spec: string) => {
      if (spec === 'obsidian') return { Plugin: MockPlugin, MarkdownRenderChild: MockMarkdownRenderChild };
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

    interface SmokeEl {
      tagName: string;
      className: string;
      textContent: string;
      type: string;
      innerHTML: string;
      clientWidth: number;
      attrs: Record<string, string>;
      parentElement: SmokeEl | null;
      children: SmokeEl[];
      setAttribute: (k: string, v: string) => void;
      getAttribute: (k: string) => string | null;
      appendChild: (c: SmokeEl) => SmokeEl;
      addEventListener: () => void;
      replaceWith: (next: SmokeEl) => void;
      empty: () => void;
      querySelectorAll: (sel: string) => SmokeEl[];
    }
    const makeEl = (tag = 'div', className = '', text = '', clientWidth = 600): SmokeEl => {
      const el: SmokeEl = {
        tagName: tag,
        className,
        textContent: text,
        type: '',
        innerHTML: '',
        clientWidth,
        attrs: {},
        parentElement: null,
        children: [],
        setAttribute(k, v) {
          el.attrs[k] = v;
        },
        getAttribute(k) {
          return el.attrs[k] ?? null;
        },
        appendChild(c) {
          c.parentElement = el;
          el.children.push(c);
          return c;
        },
        addEventListener() {},
        replaceWith(next) {
          const p = el.parentElement;
          if (!p) return;
          const idx = p.children.indexOf(el);
          if (idx >= 0) p.children[idx] = next;
          next.parentElement = p;
          el.parentElement = null;
        },
        empty() {
          el.children = [];
          el.innerHTML = '';
        },
        querySelectorAll(sel) {
          if (sel === 'code') return el.children.filter((c) => c.tagName === 'code');
          return [];
        },
      };
      return el;
    };

    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document: unknown }).document = {
      createElement: (tag: string) => makeEl(tag),
    };
    try {
      const plugin = new ExportedCtor();
      plugin.onload();
      expect(plugin.codeProcessors.has('notula')).toBe(true);
      expect(plugin.postProcessors.length).toBe(1);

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
      expect(playBtn.textContent).toBe('▶ Play');
      const stage = wrap.children[1]!;
      expect(stage.innerHTML).toContain('<path class="notula-glyph');
      expect(stage.innerHTML).not.toContain('font-family="Bravura');

      const inlineEl = makeEl('p');
      inlineEl.appendChild(makeEl('code', '', 'notula:F#m7'));
      plugin.postProcessors[0]!(inlineEl as unknown as HTMLElement, mockMarkdownContext(inlineEl, addedChildren));
      expect(inlineEl.children[0]!.innerHTML).toContain('<path class="notula-glyph');

      expect(addedChildren).toHaveLength(2);
      for (const child of addedChildren) expect(child).toBeInstanceOf(MockMarkdownRenderChild);
      expect(plugin.registered).toEqual([]);
      addedChildren[0]!.unload();
      plugin.onunload();
      for (const child of addedChildren) expect(child).toMatchObject({ unloadCount: 1 });
    } finally {
      (globalThis as { document?: unknown }).document = origDoc;
    }
  });
});
