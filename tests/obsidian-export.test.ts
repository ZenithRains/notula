// @vitest-environment happy-dom

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EditorSelection, EditorState, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computePngExportPlan, copyPng, mountExportControl, prepareExportSvg, rasterizeSvgToPng,
  renderExportSettings, saveExportFile,
} from '../examples/obsidian-plugin/export.js';
import { createNotulaObsidianPluginClass, createObsidianLivePreviewInlineExtension } from '../src/integrations/obsidian.js';
import { renderNotulaInElement } from '../src/integrations/markdown.js';
import {
  MockObsidianPlugin, mockMarkdownContext, mockObsidianModule, settingsRows,
} from './helpers/obsidian.js';
import type { ObsidianChildLike } from '../src/integrations/obsidian.js';

const svgNs = 'http://www.w3.org/2000/svg';
const view = document.defaultView!;
const timerView: Window = view;
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
  document.body.removeAttribute('style');
});

function scoreFixture() {
  document.body.style.cssText = 'color: #eee; background-color: #202124;';
  const block = document.createElement('div');
  block.style.cssText = 'background-color: rgba(0,0,0,0); --text-muted: #8697a8; --paper: #24262a;';
  const stage = document.createElement('div');
  stage.style.color = '#f3f4f6';
  block.appendChild(stage);
  document.body.appendChild(block);
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('xmlns', svgNs);
  svg.setAttribute('viewBox', '5 10 400 200');
  svg.setAttribute('width', '400');
  svg.setAttribute('height', '200');
  vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100));
  stage.appendChild(svg);
  const glyph = document.createElementNS(svgNs, 'path');
  glyph.setAttribute('class', 'notula-notehead notula-playing');
  glyph.setAttribute('fill', 'currentColor');
  glyph.setAttribute('stroke', 'var(--text-muted)');
  glyph.setAttribute('style', 'stop-color: var(--paper); fill: currentColor !important;');
  svg.appendChild(glyph);
  const highlight = document.createElementNS(svgNs, 'line');
  highlight.setAttribute('class', 'notula-playing');
  highlight.setAttribute('stroke', '#dc2626');
  highlight.setAttribute('style', 'fill: #2563eb;');
  svg.appendChild(highlight);
  return { stage, block, svg, glyph };
}

function readSvg(source: string): Element {
  const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
  expect(parsed.documentElement.localName).toBe('svg');
  return parsed.documentElement;
}

describe('Obsidian Live Preview inline scores', () => {
  it('shares Reading View SVGs and reveals Markdown at the cursor, selection, or click', () => {
    const micro = 'notula:\\pitch fis';
    const compact = "notula-compact:<f' b'>4";
    const unknown = 'notula:\\foo';
    const opening = 'before ';
    const ticks = '`';
    const source = opening + ticks + micro + ticks + ' ' + ticks + compact + ticks +
      '\n' + ticks + unknown + ticks + '\n~~~markdown\n' + ticks + micro + ticks + '\n~~~';
    const microFrom = opening.length;
    const microTo = microFrom + micro.length + 2;
    const compactFrom = microTo + 1;
    const compactTo = compactFrom + compact.length + 2;
    const fenceFrom = source.indexOf('~~~');
    const nodes = [
      { name: 'inline-code', from: microFrom + 1, to: microTo - 1 },
      { name: 'strong_inline-code', from: compactFrom + 1, to: compactTo - 1 },
      { name: 'inline-code', from: compactTo + 2, to: fenceFrom - 1 },
      { name: 'line-HyperMD-codeblock_hmd-codeblock', from: fenceFrom, to: source.length },
      { name: 'inline-code', from: source.lastIndexOf(micro), to: source.lastIndexOf(micro) + micro.length },
    ];
    const setLivePreview = StateEffect.define<boolean>();
    const editorLivePreviewField = StateField.define({
      create: () => true,
      update: (enabled, tr) => tr.effects.find(effect => effect.is(setLivePreview))?.value ?? enabled,
    });
    const tree = {
      length: source.length,
      iterate({ enter }: { enter: (node: typeof nodes[number]) => void }) { nodes.forEach(enter); },
    };
    const syntaxTree = vi.fn(() => tree);
    const extension = createObsidianLivePreviewInlineExtension({
      Decoration, ViewPlugin, WidgetType, editorLivePreviewField, syntaxTree,
    });
    const editor = new EditorView({
      doc: source,
      extensions: [editorLivePreviewField, EditorState.allowMultipleSelections.of(true), extension],
      parent: document.body,
    });
    try {
      const readingView = document.createElement('p');
      for (const text of [micro, compact]) {
        const code = document.createElement('code');
        code.textContent = text;
        readingView.appendChild(code);
      }
      renderNotulaInElement(readingView).destroy();
      const widgets = () => Array.from(editor.dom.querySelectorAll('.notula-inline-editable svg'));
      expect(widgets()).toHaveLength(2);
      expect(widgets().map(svg => svg.outerHTML))
        .toEqual(Array.from(readingView.querySelectorAll('svg'), svg => svg.outerHTML));
      expect(editor.contentDOM.textContent).toContain(ticks + unknown + ticks);
      expect(editor.contentDOM.textContent).toContain(ticks + micro + ticks);
      expect(editor.state.doc.toString()).toBe(source);

      for (const anchor of [microFrom, microFrom + 1, microTo - 1, microTo]) {
        editor.dispatch({ selection: { anchor } });
        expect(widgets()).toHaveLength(1);
        expect(editor.contentDOM.querySelector('.cm-line')?.textContent).toContain(ticks + micro + ticks);
      }
      editor.dispatch({
        selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.range(microFrom, compactTo)]),
      });
      expect(widgets()).toHaveLength(0);

      editor.dispatch({ selection: { anchor: 0 } });
      widgets()[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(editor.state.selection.main.head).toBe(compactFrom + 1);
      expect(widgets()).toHaveLength(1);
      expect(editor.contentDOM.textContent).toContain(ticks + compact + ticks);

      syntaxTree.mockClear();
      editor.dispatch({ effects: setLivePreview.of(false) });
      expect(widgets()).toHaveLength(0);
      expect(syntaxTree).not.toHaveBeenCalled();
      expect(editor.contentDOM.querySelector('.cm-line')?.textContent)
        .toBe(source.split('\n')[0]);
    } finally {
      editor.destroy();
    }
  });
});

describe('standalone exports', () => {
  it('pads the CSS-sized SVG, restores the normal playback appearance, and uses print colors in a dark host', () => {
    const { stage, svg, glyph } = scoreFixture();
    const prepared = prepareExportSvg(stage, 'print-light', 'svg')!;
    expect(prepared).toMatchObject({ width: 240, height: 140 });
    expect(prepared.svg.match(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g)).toHaveLength(1);
    const copy = readSvg(prepared.svg);
    expect(copy.getAttribute('viewBox')).toBe('-35 -30 480 280');
    expect(copy.getAttribute('width')).toBe('240');
    expect(copy.getAttribute('height')).toBe('140');
    expect(copy.getAttribute('color')).toBe('#111827');
    const paper = copy.firstElementChild!;
    expect(paper.localName).toBe('rect');
    expect(['x', 'y', 'width', 'height', 'fill'].map(attr => paper.getAttribute(attr)))
      .toEqual(['-35', '-30', '480', '280', '#ffffff']);
    const exportedGlyph = copy.querySelector('path')!;
    expect(exportedGlyph.getAttribute('class')).toBe('notula-notehead');
    expect(exportedGlyph.getAttribute('fill')).toBe('#111827');
    expect(exportedGlyph.getAttribute('stroke')).toBe('#111827');
    expect(exportedGlyph.getAttribute('style')).toMatch(/stop-color:\s*#ffffff/);
    expect(exportedGlyph.getAttribute('style')).toMatch(/fill:\s*#111827\s*!important/);
    const line = copy.querySelector('line')!;
    expect(line.hasAttribute('class')).toBe(false);
    expect(line.getAttribute('stroke')).toBe('#dc2626');
    expect(line.getAttribute('style')).toContain('#2563eb');
    expect(prepared.svg).not.toMatch(/notula-playing|currentColor|var\(/i);
    expect(svg.firstElementChild).toBe(glyph);
    expect(glyph.classList.contains('notula-playing')).toBe(true);
    expect(glyph.getAttribute('fill')).toBe('currentColor');
  });

  it('takes current colors from the stage, block and body, with concrete color fallbacks', () => {
    const { stage, block, glyph } = scoreFixture();
    // Happy DOM resolves CSS variable uses but omits custom properties from computed styles.
    const getComputed = view.getComputedStyle.bind(view);
    const computed = getComputed(glyph);
    const getProperty = computed.getPropertyValue.bind(computed);
    vi.spyOn(computed, 'getPropertyValue').mockImplementation(property =>
      block.style.getPropertyValue(property) || getProperty(property));
    const copy = readSvg(prepareExportSvg(stage, 'current-theme', 'svg')!.svg);
    expect(copy.firstElementChild?.getAttribute('fill')).toMatch(/#202124|rgb\(32, 33, 36\)/);
    expect(copy.querySelector('path')?.getAttribute('fill')).toMatch(/#f3f4f6|rgb\(243, 244, 246\)/);
    expect(copy.querySelector('path')?.getAttribute('stroke')).toMatch(/#8697a8|rgb\(134, 151, 168\)/);
    expect(copy.querySelector('path')?.getAttribute('style')).toMatch(/stop-color:\s*(#24262a|rgb\(36, 38, 42\))/);
    expect(copy.querySelector('line')?.getAttribute('stroke')).toBe('#dc2626');
    expect(copy.outerHTML).not.toMatch(/currentColor|var\(/i);

    document.body.style.cssText = 'background-color: transparent; color: rgba(0, 0, 0, 0);';
    block.removeAttribute('style');
    stage.removeAttribute('style');
    glyph.setAttribute('stroke', 'var(--missing, var(--also-missing, #123456))');
    const defaults = readSvg(prepareExportSvg(stage, 'current-theme', 'svg')!.svg);
    expect(defaults.firstElementChild?.getAttribute('fill')).toBe('#ffffff');
    expect(defaults.querySelector('path')?.getAttribute('fill')).toBe('#111827');
    expect(defaults.querySelector('path')?.getAttribute('stroke')).toBe('#123456');
  });

  it('omits paper only in transparent SVG and preserves explicit inherited ink', () => {
    const { stage, glyph } = scoreFixture();
    glyph.setAttribute('color', '#2563eb');
    const transparent = readSvg(prepareExportSvg(stage, 'transparent', 'svg')!.svg);
    expect(transparent.firstElementChild?.localName).toBe('path');
    expect(transparent.getAttribute('color')).toBe('#111827');
    expect(transparent.querySelector('path')?.getAttribute('fill')).toBe('#2563eb');
    const forPng = readSvg(prepareExportSvg(stage, 'transparent', 'png')!.svg);
    expect(forPng.firstElementChild?.localName).toBe('rect');
    expect(forPng.firstElementChild?.getAttribute('fill')).toBe('#ffffff');
  });

  it.each(['print-light', 'transparent'] as const)('neutralizes inherited host ink in %s', theme => {
    const { stage, svg, glyph } = scoreFixture();
    svg.setAttribute('color', '#f3f4f6');
    const group = document.createElementNS(svgNs, 'g');
    group.setAttribute('color', '#fff');
    group.appendChild(glyph);
    svg.appendChild(group);
    const nested = document.createElementNS(svgNs, 'svg');
    nested.setAttribute('color', 'var(--paper)');
    const accent = document.createElementNS(svgNs, 'path');
    accent.setAttribute('color', '#2563eb');
    accent.setAttribute('fill', 'currentColor');
    nested.appendChild(accent);
    group.appendChild(nested);

    const copy = readSvg(prepareExportSvg(stage, theme, 'svg')!.svg);
    expect(copy.getAttribute('color')).toBe('#111827');
    expect(copy.querySelector('g')?.getAttribute('color')).toBe('#111827');
    expect(copy.querySelector('g > path')?.getAttribute('fill')).toBe('#111827');
    expect(copy.querySelector('g > svg')?.getAttribute('color')).toBe('#111827');
    expect(copy.querySelector('g > svg > path')?.getAttribute('fill')).toBe('#2563eb');
    expect(copy.querySelector('line')?.getAttribute('stroke')).toBe('#dc2626');
  });
});

function mockRaster(blob: Blob | null, imageError = false, pending?: 'decode' | 'encode') {
  const createUrl = vi.spyOn(view.URL, 'createObjectURL').mockReturnValue('blob:notula');
  const revoke = vi.spyOn(view.URL, 'revokeObjectURL').mockImplementation(() => {});
  class FakeImage {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private source = '';
    get src() { return this.source; }
    set src(src: string) {
      this.source = src;
      if (src && pending !== 'decode') queueMicrotask(() => (imageError ? this.onerror : this.onload)?.());
    }
  }
  const images: FakeImage[] = [];
  const image = vi.spyOn(view, 'Image').mockImplementation(() => {
    const instance = new FakeImage();
    images.push(instance);
    return instance as unknown as HTMLImageElement;
  });
  const draw = vi.fn();
  const context = vi.spyOn(view.HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ drawImage: draw } as unknown as CanvasRenderingContext2D);
  const callbacks: BlobCallback[] = [];
  const encode = vi.spyOn(view.HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement, callback, type,
  ) {
    dimensions.push([this.width, this.height, type]);
    callbacks.push(callback);
    if (pending !== 'encode') callback(blob);
  });
  const dimensions: Array<[number, number, string | undefined]> = [];
  return { createUrl, revoke, image, images, draw, context, encode, dimensions, callbacks };
}

const samplePng = () => new Blob(['png'], { type: 'image/png' });

describe('PNG export', () => {
  it('uses 2× when possible and respects both desktop and mobile limits', () => {
    expect(computePngExportPlan(500, 200, false))
      .toEqual({ width: 1000, height: 400, scale: 2, downsampled: false });
    expect(computePngExportPlan(8000, 1000, false))
      .toEqual({ width: 12_000, height: 1500, scale: 1.5, downsampled: true });
    expect(computePngExportPlan(6500, 6500, false)?.scale).toBe(1);
    expect(computePngExportPlan(3000, 3000, true))
      .toEqual({ width: 3750, height: 3750, scale: 1.25, downsampled: true });
    expect(computePngExportPlan(4096, 4096, true)?.scale).toBe(1);
    expect(computePngExportPlan(12_001, 100, false)).toBeNull();
    expect(computePngExportPlan(10_000, 7000, false)).toBeNull();
    expect(computePngExportPlan(4097, 100, true)).toBeNull();
    expect(computePngExportPlan(Infinity, 100, true)).toBeNull();
  });

  it('downsamples, draws at the planned resolution and releases the temporary URL and canvas', async () => {
    const blob = samplePng();
    const { createUrl, revoke, draw, encode, dimensions } = mockRaster(blob);
    const notice = vi.fn();
    await expect(rasterizeSvgToPng({ svg: '<svg/>', width: 8000, height: 300 }, document, false, notice))
      .resolves.toBe(blob);
    expect(notice).toHaveBeenCalledWith('Wide score downsampled to 1.5× for PNG export.');
    expect(dimensions).toEqual([[12_000, 450, 'image/png']]);
    expect(draw).toHaveBeenCalledWith(expect.anything(), 0, 0, 12_000, 450);
    expect((createUrl.mock.calls[0]?.[0] as Blob)?.type).toBe('image/svg+xml;charset=utf-8');
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:notula');
    expect(encode.mock.contexts[0]).toMatchObject({ width: 0, height: 0 });
  });

  it('rejects oversize scores before allocating an image, Blob URL or canvas', async () => {
    const { createUrl, image, context } = mockRaster(samplePng());
    const notice = vi.fn();
    await expect(rasterizeSvgToPng({ svg: '<svg/>', width: 4097, height: 100 }, document, true, notice))
      .resolves.toBeNull();
    expect(notice).toHaveBeenCalledWith(expect.stringMatching(/too wide.*Save SVG/));
    expect(createUrl).not.toHaveBeenCalled();
    expect(image).not.toHaveBeenCalled();
    expect(context).not.toHaveBeenCalled();
  });

  it.each([null, new Blob([])])('fails cleanly when the encoder returns %s', async blob => {
    const { revoke, encode } = mockRaster(blob);
    const notice = vi.fn();
    await expect(rasterizeSvgToPng({ svg: '<svg/>', width: 100, height: 40 }, document, false, notice))
      .resolves.toBeNull();
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('Save SVG'));
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:notula');
    expect(encode.mock.contexts[0]).toMatchObject({ width: 0, height: 0 });
  });

  it('releases the URL on image decode failure before creating a canvas', async () => {
    const { revoke, context } = mockRaster(null, true);
    const notice = vi.fn();
    await expect(rasterizeSvgToPng({ svg: '<svg/>', width: 100, height: 40 }, document, false, notice))
      .resolves.toBeNull();
    expect(notice).toHaveBeenCalledWith(expect.stringContaining('Save SVG'));
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:notula');
    expect(context).not.toHaveBeenCalled();
  });
});

describe('clipboard and attachment delivery', () => {
  it('calls clipboard.write while the PNG is still pending and supplies its promise to ClipboardItem', async () => {
    let finish!: (blob: Blob) => void;
    const pending = new Promise<Blob>(resolve => { finish = resolve; });
    const blob = samplePng();
    const notice = vi.fn();
    let offered: Promise<Blob> | undefined;
    vi.spyOn(view, 'ClipboardItem').mockImplementation(data => {
      offered = data['image/png'] as Promise<Blob>;
      return {
        types: Object.keys(data), presentationStyle: 'unspecified', getType: async () => await offered!,
      };
    });
    const write = vi.spyOn(view.navigator.clipboard, 'write').mockImplementation(async items => {
      expect(items[0]?.types).toEqual(['image/png']);
      expect(await offered).toBe(blob);
    });
    const copying = copyPng(document, () => pending, notice);
    expect(write).toHaveBeenCalledOnce();
    expect(notice).not.toHaveBeenCalled();
    finish(blob);
    await copying;
    expect(notice).toHaveBeenCalledExactlyOnceWith('Copied PNG to clipboard.');
  });

  it('reports a clipboard error and avoids rasterizing when copy is unsupported', async () => {
    const notice = vi.fn();
    const encode = vi.fn(async () => samplePng());
    vi.spyOn(view.navigator.clipboard, 'write').mockRejectedValue(new Error('Permission denied'));
    await copyPng(document, encode, notice);
    expect(notice).toHaveBeenCalledWith(expect.stringMatching(/unavailable.*Save PNG \(2×\)/));
    const before = encode.mock.calls.length;
    vi.spyOn(view.navigator, 'clipboard', 'get').mockReturnValue(undefined as unknown as Clipboard);
    await copyPng(document, encode, notice);
    expect(encode).toHaveBeenCalledTimes(before);
    expect(notice).toHaveBeenCalledTimes(2);
  });

  function mockVault() {
    return {
      fileManager: { getAvailablePathForAttachment: vi.fn(async filename => 'Attachments/' + filename) },
      vault: { create: vi.fn(async () => {}), createBinary: vi.fn(async () => {}) },
    };
  }

  it('downloads a safe filename on desktop and revokes the URL after the click', async () => {
    const app = mockVault();
    const notice = vi.fn();
    const createUrl = vi.spyOn(view.URL, 'createObjectURL').mockReturnValue('blob:download');
    const revoke = vi.spyOn(view.URL, 'revokeObjectURL').mockImplementation(() => {});
    const schedule = vi.spyOn(timerView, 'setTimeout').mockReturnValue(1);
    vi.spyOn(timerView, 'clearTimeout').mockImplementation(() => {});
    const click = vi.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      expect(document.body.contains(this)).toBe(true);
      expect(this.download).toBe('notula-etude-3.svg');
    });

    await saveExportFile(document, '<svg/>', '../Notes/Étude #3.md', false, app, notice);
    expect(click).toHaveBeenCalledOnce();
    expect((createUrl.mock.calls[0]?.[0] as Blob)?.type).toBe('image/svg+xml;charset=utf-8');
    expect(document.querySelector('a')).toBeNull();
    expect(app.fileManager.getAvailablePathForAttachment).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledExactlyOnceWith('Downloaded notula-etude-3.svg.');
    expect(revoke).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 10_000);
    const expire = schedule.mock.calls[0]![0] as () => void;
    expire();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:download');
  });

  it('saves PNG and SVG through Vault on mobile and falls back to Vault if a desktop click fails', async () => {
    const app = mockVault();
    const notice = vi.fn();
    const click = vi.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('Download blocked');
    });
    const createUrl = vi.spyOn(view.URL, 'createObjectURL').mockReturnValue('blob:blocked');
    const revoke = vi.spyOn(view.URL, 'revokeObjectURL').mockImplementation(() => {});
    const sourcePath = 'Notes/Score.md';

    await saveExportFile(document, samplePng(), sourcePath, true, app, notice);
    await saveExportFile(document, '<svg/>', sourcePath, true, app, notice);
    expect(click).not.toHaveBeenCalled();
    expect(createUrl).not.toHaveBeenCalled();
    expect(app.fileManager.getAvailablePathForAttachment.mock.calls).toEqual([
      ['notula-score.png', sourcePath], ['notula-score.svg', sourcePath],
    ]);
    expect(app.vault.createBinary).toHaveBeenCalledExactlyOnceWith('Attachments/notula-score.png', expect.any(ArrayBuffer));
    expect(app.vault.create).toHaveBeenCalledExactlyOnceWith('Attachments/notula-score.svg', '<svg/>');
    expect(notice.mock.calls).toEqual([['Saved Attachments/notula-score.png.'], ['Saved Attachments/notula-score.svg.']]);

    vi.spyOn(Date, 'now').mockReturnValue(12345);
    await saveExportFile(document, '<svg/>', undefined, false, app, notice);
    expect(click).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:blocked');
    expect(app.fileManager.getAvailablePathForAttachment).toHaveBeenLastCalledWith('notula-12345.svg', '');
    expect(notice).toHaveBeenLastCalledWith('Saved Attachments/notula-12345.svg.');
  });

  it('saves and deduplicates both formats in an Obsidian 1.4.0 mobile vault', async () => {
    const files = new Set([
      'Notes', 'Notes/notula-score.png', 'Notes/notula-score-1.png', 'Notes/notula-score.svg',
    ]);
    const vault = {
      getAbstractFileByPath: vi.fn((path: string) => files.has(path)),
      createBinary: vi.fn(async (_path: string, _data: ArrayBuffer) => {}),
      create: vi.fn(async (_path: string, _data: string) => {}),
    };
    const app = { fileManager: {}, vault };
    const notice = vi.fn();
    const click = vi.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await saveExportFile(document, samplePng(), 'Notes/Score.md', true, app, notice);
    await saveExportFile(document, '<svg/>', 'Notes/Score.md', true, app, notice);

    expect(click).not.toHaveBeenCalled();
    expect(vault.createBinary).toHaveBeenCalledExactlyOnceWith('Notes/notula-score-2.png', expect.any(ArrayBuffer));
    expect(vault.create).toHaveBeenCalledExactlyOnceWith('Notes/notula-score-1.svg', '<svg/>');
    expect(notice.mock.calls).toEqual([
      ['Saved Notes/notula-score-2.png.'], ['Saved Notes/notula-score-1.svg.'],
    ]);
  });

  it.each([
    ['Notes/Score.md', 'Notes/notula-score.svg'],
    ['../Notes/Score.md', 'notula-score.svg'],
    ['Score.md', 'notula-score.svg'],
    [undefined, 'notula-12345.svg'],
  ])('selects a safe fallback path for a minimal vault when the note is %s', async (source, path) => {
    vi.spyOn(Date, 'now').mockReturnValue(12345);
    const create = vi.fn(async () => {});
    await saveExportFile(document, '<svg/>', source, true, { vault: { create } }, vi.fn());
    expect(create).toHaveBeenCalledExactlyOnceWith(path, '<svg/>');
  });

  it('creates missing folders along the source note path', async () => {
    const folder = 'Notes/Exports/Scores';
    const entries = new Set(['Notes']);
    const createFolder = vi.fn(async (path: string) => { entries.add(path); });
    const create = vi.fn(async () => {});
    const vault = {
      getAbstractFileByPath: (path: string) => entries.has(path),
      createFolder, create,
    };

    await saveExportFile(document, '<svg/>', folder + '/Score.md', true, { vault }, vi.fn());
    expect(createFolder.mock.calls).toEqual([['Notes/Exports'], [folder]]);
    expect(create).toHaveBeenCalledExactlyOnceWith(folder + '/notula-score.svg', '<svg/>');
  });

  it('uses a timestamp after 100 occupied names', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(12345);
    const entries = new Set(Array.from({ length: 100 }, (_, n) =>
      'notula-score' + (n ? '-' + n : '') + '.svg'));
    const create = vi.fn(async () => {});
    const vault = { getAbstractFileByPath: (path: string) => entries.has(path), create };
    await saveExportFile(document, '<svg/>', 'Score.md', true, { vault }, vi.fn());
    expect(create).toHaveBeenCalledExactlyOnceWith('notula-score-12345.svg', '<svg/>');
  });

  it('deduplicates concurrent legacy saves while the vault writes are pending', async () => {
    const create = vi.fn(async (_path: string, _data: string) => {});
    let finish!: () => void;
    create.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const app = { vault: { create, getAbstractFileByPath: () => null } };
    const save = () => saveExportFile(document, '<svg/>', 'Notes/Score.md', true, app, vi.fn());
    const first = save();
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    await save();
    finish();
    await first;
    expect(create.mock.calls).toEqual([
      ['Notes/notula-score.svg', '<svg/>'], ['Notes/notula-score-1.svg', '<svg/>'],
    ]);
  });
});

describe('Obsidian integration', () => {
  function launch(data: unknown, notice = vi.fn(), Menu?: Parameters<typeof mountExportControl>[1]['Menu'], isMobile = true) {
    const create = vi.fn(async (_path: string, _data: string) => {});
    const createBinary = vi.fn(async (_path: string, _data: ArrayBuffer) => {});
    const getAvailablePathForAttachment = vi.fn(async (filename: string) => 'Images/' + filename);
    class ExportPlugin extends MockObsidianPlugin {
      override app = {
        fileManager: { getAvailablePathForAttachment },
        vault: { create, createBinary },
      };
    }
    const Plugin = createNotulaObsidianPluginClass(ExportPlugin, {
      ...mockObsidianModule,
      onRenderSettings: renderExportSettings,
      onMountBlock: ctx => mountExportControl(ctx, { notice, isMobile, Menu }),
    });
    const plugin = new Plugin();
    plugin.data = data;
    const ready = plugin.onload();
    const children: ObsidianChildLike[] = [];
    const mount = () => {
      const el = document.createElement('div');
      document.body.appendChild(el);
      plugin.codeProcessors.get('notula')!("c'1 \\break d'1", el, {
        ...mockMarkdownContext(el, children), sourcePath: 'Notes/Export Test.md',
      });
      return el;
    };
    return { plugin, ready, children, mount, create, createBinary, getAvailablePathForAttachment, notice };
  }

  function chooseExport(el: HTMLElement, label: string): void {
    el.querySelector<HTMLButtonElement>('.notula-obsidian-export-btn')!.click();
    Array.from(el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
      .find(item => item.textContent === label)!.click();
  }

  it.each(['block', 'plugin'])('clears outstanding desktop download timers on %s unload', async unload => {
    const timers = new Set<number>();
    let nextTimer = 0;
    const schedule = vi.spyOn(timerView, 'setTimeout').mockImplementation(() => {
      const id = ++nextTimer;
      timers.add(id);
      return id;
    });
    vi.spyOn(timerView, 'clearTimeout').mockImplementation(timer => {
      if (typeof timer === 'number') timers.delete(timer);
    });
    const createUrl = vi.spyOn(view.URL, 'createObjectURL')
      .mockReturnValueOnce('blob:download-first').mockReturnValueOnce('blob:download-second');
    const revoke = vi.spyOn(view.URL, 'revokeObjectURL').mockImplementation(() => {});
    const click = vi.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { plugin, ready, mount, children, create } = launch(undefined, vi.fn(), undefined, false);
    await ready;
    const el = mount();
    chooseExport(el, 'Save SVG');
    chooseExport(el, 'Save SVG');
    expect(click).toHaveBeenCalledTimes(2);
    expect(createUrl).toHaveBeenCalledTimes(2);
    expect(create).not.toHaveBeenCalled();
    expect(schedule.mock.calls).toEqual([[expect.any(Function), 10_000], [expect.any(Function), 10_000]]);
    expect(timers.size).toBe(2);
    expect(revoke).not.toHaveBeenCalled();

    if (unload === 'plugin') plugin.onunload();
    else children[0]!.unload();
    expect(timers.size).toBe(0);
    expect(revoke.mock.calls).toEqual([['blob:download-first'], ['blob:download-second']]);
    if (unload === 'block') plugin.onunload();
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it('replaces a pending PNG decode with the latest save and delivers only that image', async () => {
    const png = samplePng();
    const { images, createUrl, revoke, encode } = mockRaster(png, false, 'decode');
    createUrl.mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
    const click = vi.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { plugin, ready, mount, getAvailablePathForAttachment, createBinary, notice } = launch(undefined);
    await ready;
    const el = mount();

    chooseExport(el, 'Save PNG (2×)');
    const firstLoad = images[0]!.onload!;
    expect(images[0]!.src).toBe('blob:first');
    chooseExport(el, 'Save PNG (2×)');
    expect(images[0]).toMatchObject({ src: '', onload: null, onerror: null });
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:first');
    expect(getAvailablePathForAttachment).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
    firstLoad();
    expect(encode).not.toHaveBeenCalled();

    images[1]!.onload!();
    await vi.waitFor(() => expect(notice).toHaveBeenCalledExactlyOnceWith('Saved Images/notula-export-test.png.'));
    expect(encode).toHaveBeenCalledOnce();
    expect(getAvailablePathForAttachment).toHaveBeenCalledOnce();
    expect(createBinary).toHaveBeenCalledExactlyOnceWith('Images/notula-export-test.png', expect.any(ArrayBuffer));
    expect(click).not.toHaveBeenCalled();
    expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:second']]);
    plugin.onunload();
  });

  it.each([
    { phase: 'decode', action: 'Save PNG (2×)', isMobile: true, unloadPlugin: true },
    { phase: 'encode', action: 'Save PNG (2×)', isMobile: false, unloadPlugin: false },
    { phase: 'encode', action: 'Copy PNG', isMobile: false, unloadPlugin: true },
  ] as const)('cancels $action at $phase on unload and immediately releases its resources', async (
    { phase, action, isMobile, unloadPlugin },
  ) => {
    const png = samplePng();
    const { images, revoke, context, encode, callbacks } = mockRaster(png, false, phase);
    const click = vi.spyOn(view.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const clipboard = vi.spyOn(view.navigator.clipboard, 'write').mockResolvedValue();
    const { plugin, ready, children, mount, getAvailablePathForAttachment, create, createBinary, notice } =
      launch(undefined, vi.fn(), undefined, isMobile);
    await ready;
    const el = mount();
    const bounds = new DOMRect(0, 0, isMobile ? 3000 : 8000, 100);
    vi.spyOn(el.querySelector('.notula-obsidian-stage svg')!, 'getBoundingClientRect').mockReturnValue(bounds);

    chooseExport(el, action);
    const lateLoad = images[0]!.onload!;
    if (phase === 'encode') await vi.waitFor(() => expect(encode).toHaveBeenCalledOnce());
    else expect(context).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();

    if (unloadPlugin) plugin.onunload();
    else children[0]!.unload();
    expect(images[0]).toMatchObject({ src: '', onload: null, onerror: null });
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:notula');
    if (phase === 'encode') expect(encode.mock.contexts[0]).toMatchObject({ width: 0, height: 0 });
    else expect(context).not.toHaveBeenCalled();

    if (phase === 'decode') lateLoad();
    else callbacks[0]!(png);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(encode).toHaveBeenCalledTimes(phase === 'encode' ? 1 : 0);
    expect(getAvailablePathForAttachment).not.toHaveBeenCalled();
    expect(createBinary).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(click).not.toHaveBeenCalled();
    expect(clipboard).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
    if (!unloadPlugin) plugin.onunload();
  });

  it('discards a downsampling notice when unloaded during attachment path lookup', async () => {
    mockRaster(samplePng());
    const { plugin, ready, mount, getAvailablePathForAttachment, createBinary, notice } = launch(undefined);
    let finish!: (path: string) => void;
    getAvailablePathForAttachment.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await ready;
    const el = mount();
    vi.spyOn(el.querySelector('.notula-obsidian-stage svg')!, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 3000, 100));
    chooseExport(el, 'Save PNG (2×)');
    await vi.waitFor(() => expect(getAvailablePathForAttachment).toHaveBeenCalledOnce());
    expect(notice).not.toHaveBeenCalled();
    plugin.onunload();
    finish('Images/notula-export-test.png');
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(createBinary).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });

  it('keeps extension settings and core settings across queued writes and reloads', async () => {
    const data = JSON.parse('{"exportTheme":"current-theme","defaultSound":"smplr","future":7,"__proto__":1,"constructor":2,"prototype":3}');
    const { plugin, ready } = launch(data);
    await ready;
    const tab = plugin.settingsTabs[0]!;
    tab.display();
    const [,,, sound, theme] = settingsRows.get(tab.containerEl)!;
    expect(theme?.name).toBe('Export theme');
    expect(theme?.description).toMatch(/Print light.*dark mode.*slides, Anki, or WeChat/);
    expect(theme?.value).toBe('current-theme');
    expect([...theme!.options]).toEqual([
      ['print-light', 'Print light (white)'],
      ['current-theme', 'Follow current theme'],
      ['transparent', 'Transparent (SVG only, white for PNG)'],
    ]);

    await Promise.all([theme!.change!('transparent'), sound!.change!('builtin')]);
    expect(plugin.savedData).toEqual([
      { defaultZoom: 1, defaultView: 'wrap', defaultSpeed: 1, defaultSound: 'smplr', exportTheme: 'transparent', future: 7 },
      { defaultZoom: 1, defaultView: 'wrap', defaultSpeed: 1, defaultSound: 'builtin', exportTheme: 'transparent', future: 7 },
    ]);
    const saved = plugin.savedData[1]!;
    for (const forbidden of ['__proto__', 'constructor', 'prototype']) {
      expect(Object.keys(saved)).not.toContain(forbidden);
    }
    plugin.onunload();

    const reload = launch(saved);
    await reload.ready;
    const tab2 = reload.plugin.settingsTabs[0]!;
    tab2.display();
    expect(settingsRows.get(tab2.containerEl)?.slice(-2).map(row => row.value)).toEqual(['builtin', 'transparent']);
    reload.plugin.onunload();
  });

  it('opens an accessible fallback menu, changes focus using keys, and releases listeners on unmount', async () => {
    const { plugin, ready, children, mount } = launch(undefined);
    await ready;
    const el = mount();
    const button = el.querySelector<HTMLButtonElement>('.notula-obsidian-export-btn')!;
    const menu = () => el.querySelector<HTMLElement>('.notula-obsidian-export-menu');
    const listeners = vi.spyOn(document, 'removeEventListener');
    expect(button.getAttribute('aria-label')).toBe('Export score image');
    expect(button.title).toBe('Export image (PNG / SVG)');
    expect(button.querySelector('svg')?.getAttribute('width')).toBe('14');
    button.click();
    const items = menu()!.querySelectorAll('[role="menuitem"]');
    expect(Array.from(items, item => item.textContent)).toEqual(['Copy PNG', 'Save PNG (2×)', 'Save SVG']);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items[0]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(document.activeElement).toBe(items[1]);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');

    button.click();
    document.body.click();
    expect(menu()).toBeNull();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    listeners.mockClear();
    children[0]!.unload();
    expect(menu()).toBeNull();
    expect(el.contains(button)).toBe(false);
    expect(listeners).toHaveBeenCalledWith('click', expect.any(Function), true);
    expect(listeners).toHaveBeenCalledWith('keydown', expect.any(Function), true);
    button.click();
    expect(menu()).toBeNull();
    plugin.onunload();
  });

  it('uses a native menu when supplied, anchors it to the button and hides it at plugin unload', async () => {
    const items: string[] = [];
    const actions: Array<() => void> = [];
    const show = vi.fn();
    const hide = vi.fn();
    class NativeMenu {
      hidden?: () => void;
      addItem(cb: (item: { setTitle(title: string): void; onClick(cb: () => void): void }) => void) {
        cb({ setTitle: title => items.push(title), onClick: action => actions.push(action) });
      }
      showAtPosition = show;
      hide() { hide(); this.hidden?.(); }
      onHide(cb: () => void) { this.hidden = cb; }
    }
    const { plugin, ready, mount, create } = launch(undefined, vi.fn(), NativeMenu);
    await ready;
    const el = mount();
    const button = el.querySelector<HTMLButtonElement>('.notula-obsidian-export-btn')!;
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 35, 20, 20));
    button.click();
    expect(show).toHaveBeenCalledExactlyOnceWith({ x: 10, y: 55 }, document);
    expect(items).toEqual(['Copy PNG', 'Save PNG (2×)', 'Save SVG']);
    expect(el.querySelector('.notula-obsidian-export-menu')).toBeNull();
    actions[2]!();
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    plugin.onunload();
    expect(hide).toHaveBeenCalledOnce();
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('exports the live SVG after switching to Panorama and changing zoom', async () => {
    const { plugin, ready, mount, create, notice } = launch({ exportTheme: 'transparent' });
    await ready;
    const el = mount();
    const stage = el.querySelector<HTMLElement>('.notula-obsidian-stage')!;
    const initialSvg = stage.querySelector('svg');
    el.querySelector<HTMLButtonElement>('[aria-label="Switch to panorama view"]')!.click();
    el.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click();
    const liveSvg = stage.querySelector('svg')!;
    expect(stage.classList.contains('is-panorama')).toBe(true);
    expect(liveSvg).not.toBe(initialSvg);
    el.querySelector<HTMLButtonElement>('.notula-obsidian-export-btn')!.click();
    el.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')[2]!.click();
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    const [path, serialized] = create.mock.calls[0]!;
    expect(path).toBe('Images/notula-export-test.svg');
    const saved = readSvg(serialized);
    expect(Number(saved.getAttribute('width'))).toBe(Number(liveSvg.getAttribute('width')) + 40);
    expect(saved.querySelectorAll('path').length).toBeGreaterThan(0);
    expect(saved.querySelector('rect')?.getAttribute('fill')).not.toBe('#ffffff');
    expect(notice).toHaveBeenCalledWith('Saved Images/notula-export-test.svg.');
    plugin.onunload();
  });
});

describe('export artifact guardrails', () => {
  it('clears the Live Preview edit control and hides export controls in print', () => {
    const css = readFileSync(join(repoRoot, 'examples/obsidian-plugin/styles.css'), 'utf8');
    expect(css).toMatch(/\.markdown-source-view\.mod-cm6 \.cm-preview-code-block \.notula-obsidian-toolbar\s*\{\s*padding-right: 2\.25rem;/);
    expect(css).toMatch(/@media print\s*\{\s*\.notula-obsidian-toolbar,\s*\.notula-obsidian-export-menu,\s*\.notula-obsidian-source\s*\{\s*display: none;/);
  });

  it('keeps prohibited DOM and JavaScript APIs out of source and examples', () => {
    for (const root of ['src', 'examples']) {
      const dir = join(repoRoot, root);
      for (const file of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
        if (!/\.(?:[cm]?[jt]sx?|html)$/.test(file)) continue;
        const source = readFileSync(join(dir, file), 'utf8');
        expect(source, root + '/' + file).not.toMatch(/\binnerHTML\b|\beval\s*\(|\bObject\s*\.\s*hasOwn\b/);
      if (root === 'examples') expect(source, root + '/' + file).not.toMatch(/\bvault\s*\.\s*config\b|\battachmentFolderPath\b/);
      }
    }
  });
});
