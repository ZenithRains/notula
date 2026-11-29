// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import ts from 'typescript';
import { normalizePath } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, h, nextTick, ref, type Component } from 'vue';
import { liebestraumCadenza, pathetiqueGrave, rachmaninoffPrelude } from '../playground/classical-presets.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const guide = readFileSync(join(root, 'docs/INTEGRATIONS.md'), 'utf8');
const markdown = guide.match(/^````markdown\n([\s\S]*?)^````$/m)?.[1] ?? '';
const examples = Array.from(guide.matchAll(/^```tsx? ([\w.-]+)\n([\s\S]*?)^```$/gm));
const namespace = 'http://www.w3.org/2000/svg';
const score = "\\time 2/4 c'4 d' | e'2 |.";

it.each(['README.md', 'README.zh-CN.md'])('keeps all three exact showcase sources in %s', (filename) => {
  const readme = readFileSync(join(root, filename), 'utf8');
  const sourceBlocks = Array.from(readme.matchAll(
    /<details>\n<summary>Notula DSL source<\/summary>\n\n```text\n([\s\S]*?)```\n\n<\/details>/g,
  ), ([, source]) => source);
  expect(sourceBlocks).toEqual([pathetiqueGrave, rachmaninoffPrelude, liebestraumCadenza]);
  for (const asset of ['hero', 'chords', 'cadenza']) {
    expect(readme).toContain(`srcset="docs/assets/${asset}-dark.svg"`);
    expect(readme).toMatch(new RegExp(`<img src="docs/assets/${asset}-light\\.svg" alt="[^"]+" width="840">`));
  }
});

it('ships the expected font-independent README and favicon SVGs', () => {
  const directory = join(root, 'docs/assets');
  const files = readdirSync(directory).filter(name => /\.svg$/i.test(name)).sort();
  expect(files).toEqual([
    'favicon.svg',
    ...['cadenza', 'chords', 'hero', 'logo', 'wordmark']
      .flatMap(name => [`${name}-dark.svg`, `${name}-light.svg`]),
  ].sort());
  for (const file of files) {
    const svg = readFileSync(join(directory, file), 'utf8');
    expect(svg, file).not.toMatch(/<\/?(?:[\w.-]+:)?(?:text|tspan|image|foreignObject)\b|\bfont-family\s*[:=]/i);
    if (/^(hero|chords|cadenza)-/.test(file)) expect(svg).toMatch(/viewBox="0 0 840 /);
  }
});

const sampler = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), dispose: vi.fn() }));
vi.mock('smplr', () => ({ SplendidGrandPiano: () => ({ ...sampler, ready: Promise.resolve() }) }));

describe('integration guide against the built package', () => {
  const built = existsSync(join(root, 'dist-lib/index.js'));
  let directory: string;

  beforeAll(() => {
    directory = mkdtempSync(join(realpathSync(tmpdir()), 'notula-docs-'));
    let ready = false;
    try {
      // Preserve package self-reference and dependency resolution outside the checkout.
      copyFileSync(join(root, 'package.json'), join(directory, 'package.json'));
      symlinkSync(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction');
      if (built) symlinkSync(join(root, 'dist-lib'), join(directory, 'dist-lib'), 'junction');
      const sources = examples.map(([, filename, code]) => {
        const path = join(directory, filename!);
        writeFileSync(path, code!);
        return path;
      });
      const program = ts.createProgram(sources, {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        jsx: ts.JsxEmit.ReactJSX,
        strict: true,
        skipLibCheck: true,
        noEmitOnError: true,
        // A source-only checkout can still check the guide's API contracts.
        paths: built ? undefined : {
          notula: [join(root, 'src/index.ts')],
          'notula/audio': [join(root, 'src/audio/index.ts')],
          'notula/integrations': [join(root, 'src/integrations/index.ts')],
        },
      });
      const diagnostics = ts.getPreEmitDiagnostics(program);
      expect(ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: (name) => name,
        getCurrentDirectory: () => root,
        getNewLine: () => '\n',
      })).toBe('');
      if (built) expect(program.emit().emitSkipped).toBe(false);
      ready = true;
    } finally {
      if (!ready) rmSync(directory, { recursive: true, force: true });
    }
  }, 15_000);

  afterAll(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  function loadExample(filename: string) {
    return import(/* @vite-ignore */ `/@fs/${normalizePath(join(directory, filename))}`);
  }

  function createHost() {
    const host = document.createElement('div');
    document.body.append(host);
    return host;
  }

  it('type checks all eight copyable TypeScript modules', () => {
    expect(examples).toHaveLength(8);
  });

  it.skipIf(!built)('writes standalone SVG files and mounts a score with the SVG namespace', async () => {
    execFileSync(process.execPath, [join(directory, 'score-assets.js')]);
    for (const name of ['score.svg', 'note.svg']) {
      const svg = readFileSync(join(directory, name), 'utf8');
      expect(svg).toMatch(/^<svg\b.*<path\b/s);
      expect(svg).not.toMatch(/<(?:text|tspan)\b|font-family=/);
    }
    const host = createHost();
    host.id = 'score';
    await loadExample('mount-score.js');
    expect(host.querySelector('svg')?.namespaceURI).toBe(namespace);
  });

  it.skipIf(!built)('renders the same Markdown with the VitePress config and unified', async () => {
    const { default: config } = await loadExample('vitepress-config.js');
    const md = new MarkdownIt();
    config.markdown.config(md);
    const { markdownToHtml, scoreToHtml } = await loadExample('markdown-to-html.js');
    expect(scoreToHtml(score)).toMatch(/^<svg\b.*<path\b/s);
    for (const html of [md.render(markdown), await markdownToHtml(markdown)]) {
      expect(html).toContain('notula-micro-wrap');
      expect(html).toContain('notula-block');
      expect(html.match(/<svg\b/g)).toHaveLength(2);
      expect(html).not.toContain('language-notula');
    }
  });

  it.skipIf(!built)('observes the Markdown container and unobserves it on cleanup', async () => {
    const host = createHost();
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.className = 'language-notula';
    code.textContent = score;
    pre.append(code);
    host.append(pre);
    const observe = vi.spyOn(ResizeObserver.prototype, 'observe');
    const unobserve = vi.spyOn(ResizeObserver.prototype, 'unobserve');
    try {
      const { mountArticle } = await loadExample('responsive-article.js');
      const cleanup = mountArticle(host);
      expect(host.querySelector('svg')?.namespaceURI).toBe(namespace);
      expect(observe).toHaveBeenCalledWith(host);
      cleanup();
      expect(unobserve).toHaveBeenCalledExactlyOnceWith(host);
    } finally {
      observe.mockRestore();
      unobserve.mockRestore();
    }
  });

  it.skipIf(!built)('mounts and updates the score in React and Vue', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = createHost();
    const { Score } = await loadExample('Score.js');
    const react = createRoot(host);
    try {
      await act(async () => react.render(createElement(Score, { source: score })));
      const first = host.querySelector('svg');
      expect(first?.namespaceURI).toBe(namespace);
      await act(async () => react.render(createElement(Score, { source: "g'4 |." })));
      expect(host.querySelector('svg')).not.toBe(first);
    } finally {
      await act(async () => react.unmount());
    }

    const { VueScore } = await loadExample('VueScore.js');
    const source = ref(score);
    const vue = createApp({ render: () => h(VueScore as Component, { source: source.value }) });
    vue.mount(host);
    try {
      const first = host.querySelector('svg');
      expect(first?.namespaceURI).toBe(namespace);
      source.value = "g'4 |.";
      await nextTick();
      expect(host.querySelector('svg')).not.toBe(first);
    } finally {
      vue.unmount();
    }
  });

  it.skipIf(!built)('routes sampled voices through the player and disposes the sampler', async () => {
    const nodes: { gain: { value: number }; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }[] = [];
    const compressor = { threshold: { value: 0 }, ratio: { value: 0 }, connect: vi.fn() };
    const context = {
      createDynamicsCompressor: () => compressor,
      state: 'running', currentTime: 1, destination: {}, resume: vi.fn(async () => {}),
      createGain() {
        const node = { gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() };
        nodes.push(node);
        return node;
      },
    };
    const { playSampledScore } = await loadExample('sampled-piano.js');
    const player = await playSampledScore(context, score);
    try {
      expect(context.resume).toHaveBeenCalledOnce();
      expect(nodes[0]?.connect).toHaveBeenCalledWith(compressor);
      expect(sampler.start).toHaveBeenCalledWith(expect.objectContaining({ note: 60, time: 1.05 }));
    } finally {
      player.dispose();
    }
    expect(sampler.stop).toHaveBeenCalledOnce();
    expect(sampler.dispose).toHaveBeenCalledOnce();
    expect(nodes[0]?.disconnect).toHaveBeenCalledOnce();
  });
});
