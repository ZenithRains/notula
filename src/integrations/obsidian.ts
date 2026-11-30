import type { EditorState, Extension, StateField } from '@codemirror/state';
import type { DecorationSet, EditorView, ViewUpdate } from '@codemirror/view';
import type { RenderOptions } from '../render.js';
import { isSafeCssColor } from '../core/color.js';
import { clamp, clampFinite } from '../core/number.js';
import { hasOwn } from '../dsl/ast.js';
import { parse } from '../dsl/parser.js';
import { analyze } from '../ir/analyze.js';
import type { ScoreIR } from '../ir/types.js';
import { layoutScore } from '../layout/layout.js';
import { emitSvgTree } from '../svg/emitter.js';
import { clearElementSafe, mountSvgNode } from '../svg/dom.js';
import type { PlaybackTimeline } from '../audio/timeline.js';
import { attachPlaybackHighlight, type PlaybackHighlightController } from '../audio/highlight.js';
import {
  compactInlineOptions, normalizeBlockBudget, renderInline, renderNotulaInElement, type MarkdownNotulaOptions,
} from './markdown.js';
import { observeResize } from './resize.js';
import { getNotulaInlineMode, isRenderedNotula } from './markdown-dom.js';
import { createPanoramaScroll } from './panorama-scroll.js';
import { createObsidianPlayback, type LoadSampledPiano, type PlaybackBlock } from './obsidian-playback.js';
import {
  trackObsidianRenderChild,
  type ObsidianMarkdownContextLike,
  type ObsidianRenderChildCtor,
} from './obsidian-child.js';

export type { ObsidianChildLike, ObsidianMarkdownContextLike, ObsidianRenderChildCtor } from './obsidian-child.js';
export type { LoadSampledPiano } from './obsidian-playback.js';
export {
  PIANO_SPRITE_ANCHORS,
  createPianoSpriteBackend,
  decodeBase64Audio,
  decodePianoSpriteBackend,
  getCachedPianoSpriteBackend,
  type PianoSpriteAnchor,
} from '../audio/piano-sprite.js';

export type ObsidianAppLike = object;

export interface ObsidianPluginLike {
  app?: ObsidianAppLike;
  loadData?(): Promise<unknown>;
  saveData?(settings: NotulaObsidianSettings): Promise<void>;
  addSettingTab?(tab: SettingsTab): void;
  registerMarkdownCodeBlockProcessor(
    language: string,
    handler: (
      source: string,
      el: HTMLElement,
      ctx: ObsidianMarkdownContextLike
    ) => void | Promise<void>
  ): unknown;
  registerMarkdownPostProcessor(
    processor: (el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void | Promise<void>,
    sortOrder?: number
  ): unknown;
  register(cb: () => void): void;
  registerEditorExtension?(extension: Extension): void;
  onload(): void | Promise<void>;
  onunload(): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ObsidianPluginCtor<T extends ObsidianPluginLike> = new (...args: any[]) => T;

type ScoreView = 'wrap' | 'panorama';
type SoundEngine = 'builtin' | 'smplr';

function validSound(value: unknown): SoundEngine | undefined {
  return value === 'builtin' || value === 'smplr' ? value : undefined;
}

export interface NotulaBlockHeader {
  zoom?: number;
  view?: ScoreView;
  speed?: number;
  audio?: 'on' | 'off';
  sound?: SoundEngine;
  theme?: 'inherit';
}

export interface NotulaObsidianSettings {
  readonly defaultZoom: number;
  readonly defaultView: ScoreView;
  readonly defaultSpeed: number;
  readonly defaultSound?: SoundEngine;
}

export const DEFAULT_OBSIDIAN_SETTINGS = Object.freeze<Required<NotulaObsidianSettings>>({
  defaultZoom: 1,
  defaultView: 'wrap',
  defaultSpeed: 1,
  defaultSound: 'smplr',
});

interface SettingsTab {
  containerEl: HTMLElement;
  display(): void;
}

interface SettingDropdown {
  addOption(value: string, label: string): unknown;
  setValue(value: string): unknown;
  onChange(cb: (value: string) => void | Promise<void>): unknown;
}

interface SettingRow {
  setName(name: string): SettingRow;
  setDesc?(desc: string): SettingRow;
  addDropdown(cb: (dropdown: SettingDropdown) => void): unknown;
}

type AddDropdown = (
  name: string, choices: Array<[string, string]>, value: string,
  onChange: (selected: string) => void | Promise<void>, description?: string
) => void;

export interface ObsidianBlockExtensionContext<T> {
  readonly secondary: HTMLElement;
  readonly stage: HTMLElement;
  readonly source: string;
  readonly sourcePath?: string;
  readonly doc: Document;
  readonly plugin: T;
  readonly getExtraSetting: (key: string) => unknown;
  readonly registerCleanup: (cleanup: () => void) => void;
}

export interface ObsidianSettingsExtensionContext<T> {
  readonly containerEl: HTMLElement;
  readonly plugin: T;
  readonly addDropdown: AddDropdown;
  readonly getExtraSetting: (key: string) => unknown;
  readonly saveExtraSetting: (key: string, value: unknown) => Promise<void>;
}

export interface NotulaObsidianOptions<T extends ObsidianPluginLike = ObsidianPluginLike> {
  readonly pxPerSp?: number;
  readonly maxWidthSp?: number;
  readonly maxBlocks?: number; // default 128, Infinity disables the limit
  readonly emPerSp?: number;
  readonly standalone?: boolean;
  readonly color?: string;
  readonly palette?: Readonly<Record<string, string>>;
  readonly enableAudio?: boolean;
  readonly loadSampledPiano?: LoadSampledPiano;
  /** Settings text describing when the optional sampler downloads audio. */
  readonly soundDescription?: string;
  readonly MarkdownRenderChild?: ObsidianRenderChildCtor;
  readonly livePreview?: ObsidianLivePreviewHost;
  readonly PluginSettingTab?: abstract new (app: NonNullable<T['app']>, plugin: T) => SettingsTab;
  readonly Setting?: new (containerEl: HTMLElement) => SettingRow;
  readonly onMountBlock?: (ctx: ObsidianBlockExtensionContext<T>) => void;
  readonly onRenderSettings?: (ctx: ObsidianSettingsExtensionContext<T>) => void;
}

export interface ObsidianLivePreviewHost {
  readonly editorLivePreviewField: StateField<boolean>;
  readonly Decoration: typeof import('@codemirror/view').Decoration;
  readonly ViewPlugin: typeof import('@codemirror/view').ViewPlugin;
  readonly WidgetType: typeof import('@codemirror/view').WidgetType;
  readonly syntaxTree: (state: EditorState) => {
    readonly length: number;
    iterate(spec: {
      from: number;
      to: number;
      enter(node: { readonly name: string; readonly from: number; readonly to: number }): void;
    }): void;
  };
}

export function createObsidianLivePreviewInlineExtension(
  host: ObsidianLivePreviewHost, options: MarkdownNotulaOptions = {},
): Extension {
  const { Decoration, ViewPlugin, WidgetType, editorLivePreviewField, syntaxTree } = host;
  const settings = compactInlineOptions(options);
  type Inline = NonNullable<ReturnType<typeof renderInline>>;

  class InlineScore extends WidgetType {
    constructor(readonly from: number, readonly inline: Inline) { super(); }

    override eq(other: InlineScore): boolean {
      return this.from === other.from && this.inline === other.inline;
    }

    override toDOM(view: EditorView): HTMLElement {
      const doc = view.dom.ownerDocument;
      const span = doc.createElement('span');
      span.className = `notula-inline notula-${this.inline.mode}-wrap notula-inline-editable`;
      mountSvgNode(doc, span, this.inline.svg);
      span.addEventListener('click', () => {
        view.dispatch({ selection: { anchor: this.from } });
        view.focus();
      });
      return span;
    }
  }

  class InlinePreview {
    decorations: DecorationSet = Decoration.none;
    private tree?: ReturnType<typeof syntaxTree>;
    private cache = new Map<string, Inline | undefined>();

    constructor(view: EditorView) { this.build(view); }

    private getTree(state: EditorState) {
      return state.field(editorLivePreviewField, false) ? syntaxTree(state) : undefined;
    }

    update(update: ViewUpdate): void {
      if (update.docChanged || update.viewportChanged || update.selectionSet ||
          this.tree !== this.getTree(update.state)) this.build(update.view);
    }

    private build(view: EditorView): void {
      const tree = this.tree = this.getTree(view.state);
      const previous = this.cache;
      this.cache = new Map();
      if (!tree) {
        this.decorations = Decoration.none;
        return;
      }
      const ranges: ReturnType<typeof Decoration.prototype.range>[] = [];
      const budget = { inline: Math.floor(options.maxInline ?? 512) };
      const { doc, selection } = view.state;
      let lastLine = 0;
      for (const visible of view.visibleRanges) {
        const last = doc.lineAt(visible.to).number;
        for (let number = Math.max(lastLine + 1, doc.lineAt(visible.from).number); number <= last; number++) {
          const line = doc.line(number);
          if (!(budget.inline > 0)) break;
          if (line.to > tree.length || !/notula(?:-compact)?:/.test(line.text)) continue;
          const code: { from: number; to: number }[] = [];
          let fenced = false;
          tree.iterate({ from: line.from, to: line.to, enter(node) {
            if (node.to <= line.from || node.from >= line.to) return;
            if (node.name === 'FencedCode' || node.name === 'CodeBlock' ||
                /(?:^|_)hmd-codeblock(?:_|$)/.test(node.name)) fenced = true;
            if (node.name === 'InlineCode' || /(?:^|_)inline-code(?:_|$)/.test(node.name)) {
              code.push({ from: node.from, to: node.to });
            }
          } });
          if (fenced || !code.length) continue;

          const ticks = [...line.text.matchAll(/`+/g)];
          for (let i = 0; i < ticks.length && budget.inline > 0; i++) {
            const open = ticks[i]!;
            let prev = open.index - 1;
            while (line.text[prev] === '\\') prev--;
            if ((open.index - 1 - prev) % 2) continue;
            let closeIndex = i + 1;
            while (closeIndex < ticks.length && ticks[closeIndex]![0].length !== open[0].length) closeIndex++;
            if (closeIndex === ticks.length) continue;
            i = closeIndex;
            const close = ticks[i]!;
            const start = open.index + open[0].length;
            const from = line.from + open.index;
            const to = line.from + close.index + close[0].length;
            if (!view.visibleRanges.some(visible => visible.from <= from && visible.to >= to) ||
                !code.some(node => node.from <= line.from + start && node.to > line.from + start) ||
                selection.ranges.some(range => range.from <= to && range.to >= from)) continue;
            let content = line.text.slice(start, close.index);
            // CommonMark removes one enclosing space when both ends are padded.
            if (content.startsWith(' ') && content.endsWith(' ')) content = content.slice(1, -1);
            if (!getNotulaInlineMode(content)) continue;
            const inline = this.cache.has(content) ? this.cache.get(content)
              : previous.has(content) ? previous.get(content)
              : renderInline(content, { inline: 1 }, settings);
            this.cache.set(content, inline);
            budget.inline--;
            if (inline) {
              const widget = new InlineScore(line.from + start, inline);
              ranges.push(Decoration.replace({ widget }).range(from, to));
            }
          }
        }
        lastLine = last;
      }
      this.decorations = Decoration.set(ranges);
    }
  }

  return ViewPlugin.fromClass(InlinePreview, { decorations: value => value.decorations });
}

const isExtraSetting = (key: string): boolean =>
  key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && !hasOwn(DEFAULT_OBSIDIAN_SETTINGS, key);

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5];
const ZOOMS = [0.75, 0.9, 1, 1.15, 1.25, 1.5];
const zoomLabel = (value: number): string => Math.round(value * 100) + '%';
const speedLabel = (value: number): string => value + '×';

function validFactor(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0.5 && value <= 2 ? value : undefined;
}

function validView(value: unknown): ScoreView | undefined {
  return value === 'wrap' || value === 'panorama' ? value : undefined;
}

export function parseNotulaBlockHeader(source: string): NotulaBlockHeader {
  const head = source.slice(0, 1024).trimStart();
  const lineEnd = head.search(/[\r\n]/);
  const header: NotulaBlockHeader = {};
  // Ignore a header whose first line is cut off by the scan limit.
  if (lineEnd < 0 && source.length > 1024 && !/[\r\n]/.test(source.charAt(1024))) return header;
  const firstLine = lineEnd < 0 ? head : head.slice(0, lineEnd);
  const directives = /^%\s*notula\s*:\s*([^\r\n]+)/i.exec(firstLine)?.[1];
  if (!directives) return header;
  for (const token of directives.toLowerCase().split(/\s+/)) {
    const pair = /^([a-z]+)=(.+)$/.exec(token);
    if (!pair) continue;
    const [, key, value] = pair;
    if ((key === 'zoom' || key === 'speed') && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value!)) {
      const factor = validFactor(Number(value));
      if (factor !== undefined) header[key] = factor;
    } else if (key === 'view') {
      const view = validView(value);
      if (view) header.view = view;
    } else if (key === 'audio' && (value === 'on' || value === 'off')) {
      header.audio = value;
    } else if (key === 'sound') {
      const sound = validSound(value);
      if (sound) header.sound = sound;
    } else if (key === 'theme' && value === 'inherit') {
      header.theme = value;
    }
  }
  return header;
}

function quantizeObsidianWidthSp(rawWidthPx: number, pxPerSp: number): number {
  return Math.floor(Math.max(16, rawWidthPx / pxPerSp - 2.4) * 2) / 2;
}

function hasNotulaCode(el: HTMLElement): boolean {
  for (const code of Array.from(el.querySelectorAll('code'))) {
    if (code.matches?.('pre > code.language-notula') && !isRenderedNotula(code)) return true;
    if (getNotulaInlineMode(code.textContent ?? '', code)) return true;
  }
  return false;
}

function withoutBreaks(ir: ScoreIR): ScoreIR {
  const clearBreaks = (measures: ScoreIR['measures']): ScoreIR['measures'] =>
    measures.map(measure => measure.breakAfter ? { ...measure, breakAfter: undefined } : measure);
  return {
    ...ir,
    measures: clearBreaks(ir.measures),
    staves: ir.staves.map(staff => ({ ...staff, measures: clearBreaks(staff.measures) })),
  };
}

function numericChoices(
  presets: readonly number[],
  current: number,
  label: (value: number) => string
): Array<[string, string]> {
  const values = presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
  return values.map(value => [String(value), label(value)]);
}

interface BlockHost {
  getSettings(): NotulaObsidianSettings;
  readonly playback: ReturnType<typeof createObsidianPlayback>;
}

interface BlockRenderOptions extends RenderOptions {
  readonly pxPerSp: number;
  readonly maxWidth?: number;
}

function createSourcePre(doc: Document, source: string): HTMLPreElement {
  const pre = doc.createElement('pre');
  const code = doc.createElement('code');
  code.textContent = source;
  pre.appendChild(code);
  return pre;
}

function setClassState(el: HTMLElement, name: string, active: boolean): void {
  el.classList?.[active ? 'add' : 'remove'](name);
}

function mountBlock(
  source: string,
  el: HTMLElement,
  doc: Document,
  host: BlockHost,
  baseOptions: BlockRenderOptions,
  enableAudio: boolean
) {
  const header = parseNotulaBlockHeader(source);
  let localZoom: number | undefined;
  let localView: ScoreView | undefined;
  let localSpeed: number | undefined;
  const getZoom = () => localZoom ?? header.zoom ?? host.getSettings().defaultZoom;
  const getView = () => localView ?? header.view ?? host.getSettings().defaultView;
  const getSpeed = () => localSpeed ?? header.speed ?? host.getSettings().defaultSpeed;
  const getSound = () => header.sound ?? host.getSettings().defaultSound ?? DEFAULT_OBSIDIAN_SETTINGS.defaultSound;
  let rawWidth = el.clientWidth;
  const renderOptions = (): BlockRenderOptions => {
    const pxPerSp = baseOptions.pxPerSp * getZoom();
    const containerWidth = Number.isFinite(rawWidth) && rawWidth > 0
      ? quantizeObsidianWidthSp(rawWidth, pxPerSp)
      : undefined;
    const maxWidth = baseOptions.maxWidth === undefined
      ? containerWidth
      : Math.min(baseOptions.maxWidth, containerWidth ?? Infinity);
    return {
      ...baseOptions,
      pxPerSp,
      maxWidth: getView() === 'panorama' ? undefined : maxWidth,
      color: header.theme === 'inherit' ? 'currentColor' : baseOptions.color,
    };
  };

  let lastOptions = renderOptions();
  let lastView = getView();
  const ir = analyze(parse(source));
  let panoramaIr: ScoreIR | undefined;
  const mountScore = (options: BlockRenderOptions): void => {
    const renderIr = getView() === 'panorama' ? (panoramaIr ??= withoutBreaks(ir)) : ir;
    mountSvgNode(doc, stage, emitSvgTree(layoutScore(renderIr, options), options));
  };

  const createDiv = (className: string): HTMLDivElement => {
    const div = doc.createElement('div');
    div.className = className;
    return div;
  };
  const wrap = createDiv('notula-obsidian-block notula-block');
  wrap.setAttribute?.('data-notula-rendered', '1');
  const toolbar = createDiv('notula-obsidian-toolbar');
  const secondary = createDiv('notula-obsidian-secondary');
  const stage = doc.createElement('div');
  const applyView = (): void => {
    const panorama = getView() === 'panorama';
    stage.className = panorama ? 'notula-obsidian-stage is-panorama' : 'notula-obsidian-stage';
    stage.tabIndex = panorama ? 0 : -1;
    stage.setAttribute?.('aria-label', 'Music score');
  };
  applyView();
  mountScore(lastOptions);

  const removeListeners: Array<() => void> = [];
  const listen = <K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (event: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void => {
    target.addEventListener(type, handler, options);
    removeListeners.push(() => target.removeEventListener?.(type, handler, options));
  };
  const button = (parent: HTMLElement, text: string, label: string, action: () => void): HTMLButtonElement => {
    const control = doc.createElement('button');
    control.type = 'button';
    control.textContent = text;
    control.setAttribute?.('aria-label', label);
    listen(control, 'click', action);
    parent.appendChild(control);
    return control;
  };

  let highlighter: PlaybackHighlightController | undefined;
  let timeline: PlaybackTimeline | undefined;
  let activeIds: readonly string[] = [];
  let elapsed = 0;
  let followPaused = false;
  let noteheads: Element[] = [];
  let playBtn: HTMLButtonElement | undefined;

  const isActive = () => host.playback.isActive(playbackBlock);
  const canPan = () => !stage.hidden && getView() === 'panorama' && stage.scrollWidth > stage.clientWidth;
  const scroll = createPanoramaScroll(stage);

  const followNote = (): void => {
    if (!timeline || !canPan() || !activeIds.length || followPaused) return;

    const latest = new Set<string>();
    let latestStart = -Infinity;
    for (const span of timeline.visualSpans) {
      if (span.startSec > elapsed + 1e-9) break;
      if (span.endSec <= elapsed + 1e-9 || !activeIds.includes(span.eventId)) continue;
      if (span.startSec > latestStart + 1e-9) {
        latest.clear();
        latestStart = span.startSec;
      }
      latest.add(span.eventId);
    }

    let sum = 0;
    let count = 0;
    const { scrollLeft, clientWidth, scrollWidth } = stage;
    const origin = stage.getBoundingClientRect().left + stage.clientLeft - scrollLeft;
    for (const head of noteheads) {
      const ids = head.getAttribute('data-event-id')?.split(/\s+/);
      if (!ids?.some(id => latest.has(id))) continue;
      const rect = head.getBoundingClientRect();
      sum += rect.left + rect.width / 2 - origin;
      count++;
    }
    if (!count) return;

    const x = sum / count;
    const left = scroll.target ?? scrollLeft;
    if (x >= left + 0.15 * clientWidth && x <= left + 0.65 * clientWidth) return;
    const target = clamp(x - 0.35 * clientWidth, 0, scrollWidth - clientWidth);
    if (Math.abs(target - left) < 1) return;
    const reducedMotion = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    scroll.to(target, !reducedMotion);
  };

  const indexNoteheads = (): void => {
    noteheads = getView() === 'panorama'
      ? Array.from(stage.querySelectorAll?.('.notula-notehead[data-event-id]') ?? [])
      : [];
  };

  const setPlaying = (playing: boolean): void => {
    if (!playBtn) return;
    playBtn.textContent = playing ? '■' : '▶';
    playBtn.setAttribute?.('aria-label', playing ? 'Stop music snippet' : 'Play music snippet');
    setClassState(playBtn, 'is-playing', playing);
  };

  const setFollowPaused = (paused: boolean): void => {
    followPaused = paused;
    resume.hidden = !paused;
    setClassState(toolbar, 'is-follow-paused', paused);
  };

  let soundButton: HTMLButtonElement | undefined;
  let statusLabel: HTMLElement | undefined;
  const playbackBlock: PlaybackBlock = {
    begin() {
      setPlaying(true);
    },
    status(message) {
      if (!statusLabel) return;
      statusLabel.hidden = !message;
      statusLabel.textContent = message;
      setClassState(secondary, 'has-sound-status', Boolean(message));
    },
    reset(keepSoundStatus) {
      timeline = undefined;
      activeIds = [];
      highlighter?.clear();
      scroll.cancel();
      setFollowPaused(false);
      setPlaying(false);
      if (!keepSoundStatus) playbackBlock.status('');
    },
    play(player, backend, onEnd) {
      if (getView() === 'panorama') scroll.to(0);
      highlighter ??= attachPlaybackHighlight(stage);
      indexNoteheads();
      const nextTimeline = player.play(ir, {
        backend,
        playbackRate: getSpeed(),
        onActiveEvents: (ids, elapsedSec) => {
          activeIds = ids;
          elapsed = elapsedSec;
          highlighter?.update(ids);
          followNote();
        },
        onEnd,
      });
      if (isActive()) {
        timeline = nextTimeline;
        followNote();
      }
    },
  };
  const startPlayback = () => host.playback.play(playbackBlock, getSound() === 'smplr');

  const hasNotes = ir.staves.some(staff =>
    staff.measures.some(measure => measure.events.some(ev => ev.kind === 'notes'))
  );
  if (enableAudio && header.audio !== 'off' && hasNotes) {
    playBtn = button(toolbar, '▶', 'Play music snippet', () => {
      if (isActive()) host.playback.stop(playbackBlock);
      else startPlayback();
    });
    playBtn.className = 'notula-obsidian-play-btn';
  }

  const toggleView = button(secondary, '', 'Score view', () => {
    localView = getView() === 'wrap' ? 'panorama' : 'wrap';
    update();
  });
  const speedSelect = doc.createElement('select');
  speedSelect.setAttribute?.('aria-label', 'Playback speed');
  secondary.appendChild(speedSelect);
  const updateSpeed = (): void => {
    const speed = getSpeed();
    if (speedSelect.value === String(speed)) return;
    clearElementSafe(speedSelect);
    for (const [value, label] of numericChoices(SPEEDS, speed, speedLabel)) {
      const option = doc.createElement('option');
      option.value = value;
      option.textContent = label;
      speedSelect.appendChild(option);
    }
    speedSelect.value = String(speed);
  };
  listen(speedSelect, 'change', () => {
    const speed = validFactor(Number(speedSelect.value));
    if (speed === undefined) return;
    localSpeed = speed;
    update();
  });

  const changeZoom = (zoom: number): void => {
    localZoom = clamp(Math.round(zoom * 100) / 100, 0.5, 2);
    update();
  };
  const zoomOut = button(secondary, '−', 'Zoom out', () => changeZoom(getZoom() - 0.1));
  const zoomReset = button(secondary, '', 'Reset zoom to 100%', () => changeZoom(1));
  const zoomIn = button(secondary, '+', 'Zoom in', () => changeZoom(getZoom() + 0.1));
  const resume = button(secondary, 'Resume follow', 'Resume follow for this score', () => {
    stage.focus?.({ preventScroll: true });
    scroll.resumeWhenIdle(() => {
      setFollowPaused(false);
      followNote();
    });
  });
  resume.className = 'notula-obsidian-resume';
  resume.hidden = true;
  if (playBtn) {
    statusLabel = doc.createElement('span');
    statusLabel.className = 'notula-obsidian-sound-status';
    statusLabel.setAttribute('role', 'status');
    statusLabel.hidden = true;
    secondary.appendChild(statusLabel);
  }
  toolbar.appendChild(secondary);

  const sourceEl = createDiv('notula-obsidian-source');
  sourceEl.hidden = true;
  const sourceBar = createDiv('notula-obsidian-source-bar');
  sourceEl.appendChild(sourceBar);
  sourceEl.appendChild(createSourcePre(doc, source));

  let disposed = false;
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  const copyBtn = button(sourceBar, 'Copy', 'Copy DSL source', async () => {
    try {
      const clipboard = (doc.defaultView?.navigator ?? globalThis.navigator)?.clipboard;
      if (!clipboard) return;
      await clipboard.writeText(source);
      if (disposed) return;
      copyBtn.textContent = 'Copied';
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
    } catch {
      // Clipboard access can be denied by the host.
    }
  });
  copyBtn.className = 'notula-obsidian-copy-btn';

  const codeBtn = button(toolbar, '</>', 'Show DSL source', () => {
    const showSource = sourceEl.hidden;
    stage.hidden = showSource;
    sourceEl.hidden = !showSource;
    setClassState(wrap, 'is-source-view', showSource);
    codeBtn.setAttribute('aria-pressed', String(showSource));
    codeBtn.setAttribute('aria-label', showSource ? 'Show engraved score' : 'Show DSL source');
    if (!showSource) {
      resize(stage.clientWidth);
      followNote();
    }
  });
  codeBtn.className = 'notula-obsidian-code-btn';
  codeBtn.setAttribute('aria-pressed', 'false');

  wrap.appendChild(toolbar);
  wrap.appendChild(stage);
  wrap.appendChild(sourceEl);
  clearElementSafe(el);
  el.appendChild(wrap);
  if (stage.clientWidth > 0 && stage.clientWidth < rawWidth) rawWidth = stage.clientWidth;

  let drag: { id: number; startX: number; startScroll: number; moved: boolean } | undefined;
  let touch: { x: number; y: number } | undefined;
  const pauseFollow = (): void => {
    if (!canPan() || !isActive() || followPaused) return;
    scroll.cancel();
    setFollowPaused(true);
  };
  const finishDrag = (): void => {
    const id = drag?.id;
    drag = undefined;
    stage.classList?.remove('is-panning');
    if (id !== undefined && stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id);
  };
  listen(stage, 'pointerdown', event => {
    if (!canPan() || !event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return;
    if (event.target === stage) {
      if (event.clientY >= stage.getBoundingClientRect().top + stage.clientTop + stage.clientHeight) pauseFollow();
      return;
    }
    drag = { id: event.pointerId, startX: event.clientX, startScroll: stage.scrollLeft, moved: false };
    stage.setPointerCapture?.(event.pointerId);
  });
  listen(stage, 'pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(dx) < 3) return;
      pauseFollow();
      drag.moved = true;
      drag.startScroll = stage.scrollLeft;
      stage.classList?.add('is-panning');
    }
    stage.scrollLeft = drag.startScroll - dx;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    listen(stage, type, event => {
      if (event.pointerId === drag?.id) finishDrag();
    });
  }
  listen(stage, 'wheel', event => {
    if (!event.ctrlKey && (event.deltaX || (event.shiftKey && event.deltaY))) pauseFollow();
  }, { passive: true });
  listen(stage, 'scroll', () => {
    if (scroll.movedManually()) pauseFollow();
  }, { passive: true });
  const singleTouch = (event: TouchEvent): Touch | undefined =>
    event.touches.length === 1 ? event.touches[0] : undefined;
  listen(stage, 'touchstart', event => {
    const point = singleTouch(event);
    touch = point ? { x: point.clientX, y: point.clientY } : undefined;
  }, { passive: true });
  listen(stage, 'touchmove', event => {
    const point = singleTouch(event);
    if (!point || !touch) return;
    const dx = Math.abs(point.clientX - touch.x);
    if (dx > 4 && dx > Math.abs(point.clientY - touch.y)) pauseFollow();
  }, { passive: true });
  listen(stage, 'keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') pauseFollow();
  });

  let lastSpeed = getSpeed();
  let lastSound = getSound();
  function update(): void {
    const zoom = getZoom();
    const view = getView();
    const speed = getSpeed();
    toggleView.textContent = view === 'wrap' ? 'Wrap' : 'Pano';
    toggleView.setAttribute?.('aria-label', view === 'wrap' ? 'Switch to panorama view' : 'Switch to wrap view');
    zoomReset.textContent = zoomLabel(zoom);
    zoomOut.disabled = zoom <= 0.5;
    zoomIn.disabled = zoom >= 2;
    updateSpeed();
    const sound = getSound();
    if (sound !== lastSound) {
      lastSound = sound;
      host.playback.release(playbackBlock);
    }

    const options = renderOptions();
    const viewChanged = view !== lastView;
    if (viewChanged || options.pxPerSp !== lastOptions.pxPerSp || options.maxWidth !== lastOptions.maxWidth) {
      if (viewChanged) {
        finishDrag();
        setFollowPaused(false);
        applyView();
        scroll.to(0);
      }
      scroll.cancel();
      highlighter?.dispose();
      mountScore(options);
      scroll.movedManually(); // Reflow can clamp the current scroll offset.
      if (highlighter) highlighter = attachPlaybackHighlight(stage);
      highlighter?.update(activeIds);
      indexNoteheads();
      followNote();
      lastOptions = options;
      lastView = view;
    }

    const speedChanged = speed !== lastSpeed;
    lastSpeed = speed;
    if (speedChanged) host.playback.restart(playbackBlock);
  }
  update();

  function resize(width: number): void {
    if (stage.hidden || !Number.isFinite(width) || width <= 0 || width === rawWidth) return;
    rawWidth = width;
    update();
  }

  const unobserve = observeResize(stage, width => {
    if (stage.hidden) return;
    resize(width);
    followNote();
  }, doc.defaultView?.ResizeObserver);

  return {
    secondary,
    stage,
    registerCleanup(cleanup: () => void) {
      if (disposed) cleanup();
      else removeListeners.push(cleanup);
    },
    update,
    dispose() {
      disposed = true;
      unobserve();
      clearTimeout(copyTimer);
      host.playback.release(playbackBlock);
      scroll.cancel();
      highlighter?.dispose();
      finishDrag();
      for (const remove of removeListeners.splice(0)) remove();
    },
  };
}

export function createNotulaObsidianPluginClass<T extends ObsidianPluginLike>(
  BasePlugin: abstract new (...args: ConstructorParameters<ObsidianPluginCtor<T>>) => T,
  opts: NotulaObsidianOptions<T> = {}
): ObsidianPluginCtor<T> {
  const pxPerSp = clampFinite(opts.pxPerSp, 4, 64) ?? 12;
  const maxWidth = clampFinite(opts.maxWidthSp, 12, 500);
  const blockBudget = normalizeBlockBudget(opts.maxBlocks);
  const emPerSp = opts.emPerSp;
  const standalone = opts.standalone ?? true;
  const color = isSafeCssColor(opts.color) ? opts.color : 'currentColor';
  const palette = opts.palette;
  const { PluginSettingTab, Setting, MarkdownRenderChild } = opts;

  const RuntimeBase: abstract new (...args: ConstructorParameters<ObsidianPluginCtor<T>>) => ObsidianPluginLike = BasePlugin;
  class NotulaObsidianPlugin extends RuntimeBase {
    private readonly cleanups = new Set<() => void>();
    private readonly liveBlocks = new Set<() => void>();
    private settings: NotulaObsidianSettings = DEFAULT_OBSIDIAN_SETTINGS;
    private extraSettings: Record<string, unknown> = Object.create(null);
    private saveQueue = Promise.resolve();
    private generation = 0;
    private readonly playback = createObsidianPlayback(opts.loadSampledPiano);

    private updateSettings(settings: NotulaObsidianSettings): void {
      this.settings = settings;
      for (const update of this.liveBlocks) update();
    }

    private readonly getExtraSetting = (key: string): unknown => this.extraSettings[key];

    private persistSettings(): Promise<void> {
      const settings = { ...this.extraSettings, ...this.settings };
      this.saveQueue = this.saveQueue.catch(() => {}).then(() => this.saveData?.(settings));
      return this.saveQueue;
    }

    private saveSetting<K extends keyof NotulaObsidianSettings>(
      key: K,
      value: NotulaObsidianSettings[K]
    ): Promise<void> {
      this.updateSettings({ ...this.settings, [key]: value });
      return this.persistSettings();
    }

    private registerSettings(): void {
      if (!PluginSettingTab || !Setting || !this.app || typeof this.addSettingTab !== 'function') return;
      const plugin = this;
      const SettingClass = Setting;
      class NotulaSettingsTab extends PluginSettingTab {
        override display(): void {
          clearElementSafe(this.containerEl);
          const addDropdown: AddDropdown = (name, choices, value, onChange, description) => {
            const row = new SettingClass(this.containerEl).setName(name);
            if (description) row.setDesc?.(description);
            row.addDropdown(dropdown => {
              for (const [key, label] of choices) dropdown.addOption(key, label);
              dropdown.setValue(value);
              dropdown.onChange(onChange);
            });
          };
          const { defaultZoom, defaultView, defaultSpeed, defaultSound } = plugin.settings;
          addDropdown('Default zoom', numericChoices(ZOOMS, defaultZoom, zoomLabel), String(defaultZoom),
            value => plugin.saveSetting('defaultZoom', Number(value)));
          addDropdown('Default view', [['wrap', 'Wrap'], ['panorama', 'Panorama']], defaultView,
            value => plugin.saveSetting('defaultView', validView(value) ?? DEFAULT_OBSIDIAN_SETTINGS.defaultView));
          addDropdown('Default playback speed', numericChoices(SPEEDS, defaultSpeed, speedLabel), String(defaultSpeed),
            value => plugin.saveSetting('defaultSpeed', Number(value)));
          const defaultEngine = DEFAULT_OBSIDIAN_SETTINGS.defaultSound;
          addDropdown('Sound source', [['smplr', 'Grand piano (offline)'], ['builtin', 'Felt piano (synth)']],
            defaultSound ?? defaultEngine, value => plugin.saveSetting('defaultSound', validSound(value) ?? defaultEngine),
            opts.soundDescription ?? 'Grand piano (offline) uses the built-in Steinway piano with zero network requests. Felt piano is a lightweight synthesizer fallback.');
          opts.onRenderSettings?.({
            containerEl: this.containerEl, plugin: plugin as unknown as T, addDropdown,
            getExtraSetting: plugin.getExtraSetting,
            saveExtraSetting: (key, value) => {
              if (!isExtraSetting(key)) return Promise.resolve();
              plugin.extraSettings[key] = value;
              return plugin.persistSettings();
            },
          });
        }
      }
      this.addSettingTab(new NotulaSettingsTab(this.app as NonNullable<T['app']>, this as unknown as T));
    }

    override onload(): void | Promise<void> {
      const superResult = super.onload?.();
      const generation = ++this.generation;
      if (opts.livePreview) {
        this.registerEditorExtension?.(createObsidianLivePreviewInlineExtension(opts.livePreview, opts));
      }
      const mountedBlocks = new WeakMap<HTMLElement, () => void>();
      const host: BlockHost = {
        getSettings: () => this.settings,
        playback: this.playback,
      };
      this.registerMarkdownCodeBlockProcessor('notula', (source, el, ctx) => {
        if (generation !== this.generation) return;
        mountedBlocks.get(el)?.();
        const doc = el.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined);
        if (!doc) return;
        if (this.liveBlocks.size >= blockBudget) {
          clearElementSafe(el);
          el.appendChild(createSourcePre(doc, source));
          return;
        }
        const block = mountBlock(source, el, doc, host, { pxPerSp, maxWidth, standalone, color, palette },
          opts.enableAudio !== false);
        this.liveBlocks.add(block.update);
        const unmount = trackObsidianRenderChild(el, ctx, this.cleanups, () => {
          mountedBlocks.delete(el);
          this.liveBlocks.delete(block.update);
          block.dispose();
        }, MarkdownRenderChild);
        if (!this.liveBlocks.has(block.update)) return;
        mountedBlocks.set(el, unmount);
        try {
          opts.onMountBlock?.({
            secondary: block.secondary, stage: block.stage, source, sourcePath: ctx?.sourcePath, doc,
            plugin: this as unknown as T, getExtraSetting: this.getExtraSetting, registerCleanup: block.registerCleanup,
          });
        } catch (error) {
          unmount();
          throw error;
        }
      });

      // Let Obsidian mount interactive fenced blocks before the generic Markdown fallback.
      this.registerMarkdownPostProcessor((el, ctx) => {
        if (generation !== this.generation) return;
        if (!el || typeof el.querySelectorAll !== 'function') return;
        if (isRenderedNotula(el) || !hasNotulaCode(el)) return;
        const handle = renderNotulaInElement(el, {
          defaultPxPerSp: pxPerSp,
          maxWidthSp: maxWidth,
          emPerSp,
          standalone,
          color,
          palette,
          autoResize: true,
        });
        trackObsidianRenderChild(el, ctx, this.cleanups, handle.destroy, MarkdownRenderChild);
      }, 1);

      if (typeof this.loadData !== 'function') {
        this.registerSettings();
        return superResult;
      }
      return Promise.resolve(superResult).then(async () => {
        let data: Partial<NotulaObsidianSettings> | null | undefined;
        try {
          data = await this.loadData?.() as typeof data;
        } catch {
          // A failed settings read still leaves the plugin usable with defaults.
        }
        if (generation !== this.generation) return;
        this.extraSettings = Object.create(null);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          for (const [key, value] of Object.entries(data)) {
            if (isExtraSetting(key)) this.extraSettings[key] = value;
          }
        }
        this.updateSettings({
          defaultZoom: validFactor(data?.defaultZoom) ?? DEFAULT_OBSIDIAN_SETTINGS.defaultZoom,
          defaultView: validView(data?.defaultView) ?? DEFAULT_OBSIDIAN_SETTINGS.defaultView,
          defaultSpeed: validFactor(data?.defaultSpeed) ?? DEFAULT_OBSIDIAN_SETTINGS.defaultSpeed,
          defaultSound: validSound(data?.defaultSound) ?? DEFAULT_OBSIDIAN_SETTINGS.defaultSound,
        });
        this.registerSettings();
      });
    }

    override onunload(): void {
      this.generation++;
      let firstError: unknown;
      try {
        for (const cleanup of [...this.cleanups, () => this.playback.dispose(), () => super.onunload?.()]) {
          try {
            cleanup();
          } catch (err) {
            firstError ??= err;
          }
        }
      } finally {
        this.cleanups.clear();
        this.liveBlocks.clear();
      }
      if (firstError !== undefined) throw firstError;
    }
  }
  return NotulaObsidianPlugin as unknown as ObsidianPluginCtor<T>;
}
