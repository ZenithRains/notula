import { compile, type RenderOptions } from '../render.js';
import { NotulaPlayer } from '../audio/player.js';
import { attachPlaybackHighlight, type PlaybackHighlightController } from '../audio/highlight.js';
import { renderNotulaInElement } from './markdown.js';
import { isNotulaInlineCode, isRenderedNotula } from './markdown-dom.js';
import {
  trackObsidianRenderChild,
  type ObsidianMarkdownContextLike,
  type ObsidianRenderChildCtor,
} from './obsidian-child.js';

export type { ObsidianChildLike, ObsidianMarkdownContextLike, ObsidianRenderChildCtor } from './obsidian-child.js';

export interface ObsidianPluginLike {
  registerMarkdownCodeBlockProcessor(
    language: string,
    handler: (
      source: string,
      el: HTMLElement,
      ctx: ObsidianMarkdownContextLike
    ) => void | Promise<void>
  ): unknown;
  registerMarkdownPostProcessor(
    processor: (el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void | Promise<void>
  ): unknown;
  register(cb: () => void): void;
  onload(): void | Promise<void>;
  onunload(): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ObsidianPluginCtor<T extends ObsidianPluginLike> = new (...args: any[]) => T;

export interface NotulaObsidianOptions {
  readonly pxPerSp?: number;
  readonly maxWidthSp?: number;
  readonly emPerSp?: number;
  readonly standalone?: boolean;
  readonly color?: string;
  readonly palette?: Readonly<Record<string, string>>;
  readonly enableAudio?: boolean;
  readonly MarkdownRenderChild?: ObsidianRenderChildCtor;
}

interface PluginRuntimeState {
  readonly activeCleanups: Set<() => void>;
  stopActiveBlock: (() => void) | null;
}

const pluginStates = new WeakMap<object, PluginRuntimeState>();

function getPluginState(instance: object): PluginRuntimeState {
  let state = pluginStates.get(instance);
  if (!state) {
    state = {
      activeCleanups: new Set(),
      stopActiveBlock: null,
    };
    pluginStates.set(instance, state);
  }
  return state;
}

function sanitizeOptionalFinite(
  val: number | undefined,
  min: number,
  max: number
): number | undefined {
  return val === undefined || !Number.isFinite(val) ? undefined : Math.max(min, Math.min(max, val));
}

function sanitizeFinite(
  val: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  return sanitizeOptionalFinite(val, min, max) ?? fallback;
}

function resolveEmbedColor(color?: string): string {
  return typeof color === 'string' && color.trim().length > 0 ? color : 'currentColor';
}

function quantizeObsidianWidthSp(rawWidthPx: number, pxPerSp: number): number {
  return Math.floor(Math.max(24, rawWidthPx / pxPerSp - 2) * 2) / 2;
}

function hasNotulaCode(el: HTMLElement): boolean {
  for (const code of Array.from(el.querySelectorAll('code'))) {
    if (code.matches?.('pre > code.language-notula') && !isRenderedNotula(code)) return true;
    if (isNotulaInlineCode(code, code.textContent ?? '')) return true;
  }
  return false;
}

function clearElement(el: HTMLElement): void {
  const maybeEmpty = (el as HTMLElement & { empty?: () => void }).empty;
  if (typeof maybeEmpty === 'function') {
    maybeEmpty.call(el);
    return;
  }
  el.innerHTML = '';
}

export function createNotulaObsidianPluginClass<T extends ObsidianPluginLike>(
  BasePlugin: abstract new (...args: ConstructorParameters<ObsidianPluginCtor<T>>) => T,
  opts: NotulaObsidianOptions = {}
): ObsidianPluginCtor<T> {
  const pxPerSp = sanitizeFinite(opts.pxPerSp, 12, 4, 64);
  const fixedMaxWidthSp = sanitizeOptionalFinite(opts.maxWidthSp, 12, 500);
  const emPerSp = sanitizeFinite(opts.emPerSp, 0.25, 0.05, 2);
  const standalone = opts.standalone ?? true;
  const color = resolveEmbedColor(opts.color);
  const palette = opts.palette;
  const enableAudio = opts.enableAudio !== false;

  const RuntimeBase = BasePlugin as unknown as ObsidianPluginCtor<ObsidianPluginLike>;

  class NotulaObsidianPlugin extends RuntimeBase {
    override onload(): void | Promise<void> {
      const superResult = super.onload?.();
      const state = getPluginState(this);

      this.registerMarkdownCodeBlockProcessor('notula', (source, el, ctx) => {
        const doc = el.ownerDocument ?? (typeof document !== 'undefined' ? document : undefined);
        if (!doc) return;

        const makeRenderOpts = (maxWidth: number | undefined): RenderOptions => ({
          pxPerSp,
          maxWidth,
          standalone,
          color,
          palette,
        });

        const rawWidth = (el as { clientWidth?: number }).clientWidth ?? 0;
        let lastMaxWidth =
          fixedMaxWidthSp ??
          (Number.isFinite(rawWidth) && rawWidth > 0
            ? quantizeObsidianWidthSp(rawWidth, pxPerSp)
            : undefined);

        let res = compile(source, makeRenderOpts(lastMaxWidth));

        clearElement(el);

        const wrap = doc.createElement('div');
        wrap.className = 'notula-obsidian-block notula-block';
        wrap.setAttribute?.('data-notula-rendered', '1');

        const stageEl = doc.createElement('div');
        stageEl.className = 'notula-obsidian-stage';
        stageEl.innerHTML = res.svg;

        const hasNotes =
          enableAudio &&
          res.ir.staves.some((staff) =>
            staff.measures.some((measure) => measure.events.some((ev) => ev.kind === 'notes'))
          );

        let player: NotulaPlayer | null = null;
        let highlighter: PlaybackHighlightController | null = null;
        let playBtn: HTMLButtonElement | null = null;
        let onPlayClick: (() => void) | undefined;
        let cleaned = false;

        const stopBlockPlayback = (): void => {
          player?.stop();
          highlighter?.clear();
          if (playBtn) {
            playBtn.textContent = '▶ Play';
            playBtn.classList?.remove('is-playing');
          }
          if (state.stopActiveBlock === stopBlockPlayback) {
            state.stopActiveBlock = null;
          }
        };

        if (hasNotes) {
          const toolbar = doc.createElement('div');
          toolbar.className = 'notula-obsidian-toolbar';

          const btn = doc.createElement('button');
          btn.className = 'notula-obsidian-play-btn';
          btn.type = 'button';
          btn.textContent = '▶ Play';
          btn.setAttribute?.('aria-label', 'Play music snippet');
          playBtn = btn;

          onPlayClick = () => {
            if (cleaned) return;
            if (player?.isPlaying()) {
              stopBlockPlayback();
              return;
            }
            if (state.stopActiveBlock && state.stopActiveBlock !== stopBlockPlayback) {
              state.stopActiveBlock();
            }
            if (!player) {
              player = new NotulaPlayer();
            }
            if (!highlighter) {
              highlighter = attachPlaybackHighlight(stageEl);
            }
            btn.textContent = '■ Stop';
            btn.classList?.add('is-playing');
            state.stopActiveBlock = stopBlockPlayback;

            player.play(res.ir, {
              onActiveEvents: (activeEventIds, elapsedSec) => {
                highlighter?.onActiveEvents(activeEventIds, elapsedSec);
              },
              onEnd: () => {
                highlighter?.clear();
                btn.textContent = '▶ Play';
                btn.classList?.remove('is-playing');
                if (state.stopActiveBlock === stopBlockPlayback) {
                  state.stopActiveBlock = null;
                }
              },
            });
          };
          btn.addEventListener('click', onPlayClick);

          toolbar.appendChild(btn);
          wrap.appendChild(toolbar);
        }

        wrap.appendChild(stageEl);
        el.appendChild(wrap);

        let observer: ResizeObserver | null = null;
        const Observer = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
        if (fixedMaxWidthSp === undefined && Observer) {
          observer = new Observer((entries) => {
            if (!observer) return;
            const entry = entries[0];
            const nextRawW =
              entry?.contentRect && Number.isFinite(entry.contentRect.width)
                ? entry.contentRect.width
                : ((el as { clientWidth?: number }).clientWidth ?? 0);
            if (!Number.isFinite(nextRawW) || nextRawW <= 0) return;

            const nextMaxWidth = quantizeObsidianWidthSp(nextRawW, pxPerSp);
            if (nextMaxWidth === lastMaxWidth) return;
            lastMaxWidth = nextMaxWidth;

            res = compile(source, makeRenderOpts(nextMaxWidth));
            if (highlighter) {
              highlighter.dispose();
              stageEl.innerHTML = res.svg;
              highlighter = attachPlaybackHighlight(stageEl);
            } else {
              stageEl.innerHTML = res.svg;
            }
          });
          observer.observe(el);
        }

        trackObsidianRenderChild(el, ctx, state.activeCleanups, () => {
          cleaned = true;
          const currentObserver = observer;
          observer = null;
          try {
            player?.dispose();
          } finally {
            player = null;
            stopBlockPlayback();
            highlighter?.dispose();
            highlighter = null;
            if (onPlayClick) playBtn?.removeEventListener?.('click', onPlayClick);
            currentObserver?.disconnect();
          }
        }, opts.MarkdownRenderChild);
      });

      this.registerMarkdownPostProcessor((el, ctx) => {
        if (!el || typeof el.querySelectorAll !== 'function') return;
        if (isRenderedNotula(el) || !hasNotulaCode(el)) return;

        const handle = renderNotulaInElement(el, {
          defaultPxPerSp: pxPerSp,
          maxWidthSp: fixedMaxWidthSp,
          emPerSp,
          standalone,
          color,
          palette,
          autoResize: true,
        });

        trackObsidianRenderChild(el, ctx, state.activeCleanups, handle.destroy, opts.MarkdownRenderChild);
      });

      return superResult;
    }

    override onunload(): void {
      const state = getPluginState(this);
      let firstError: unknown;
      try {
        for (const cleanup of [...Array.from(state.activeCleanups), () => super.onunload?.()]) {
          try {
            cleanup();
          } catch (err) {
            firstError ??= err;
          }
        }
      } finally {
        state.activeCleanups.clear();
        state.stopActiveBlock = null;
      }
      if (firstError !== undefined) throw firstError;
    }
  }

  return NotulaObsidianPlugin as unknown as ObsidianPluginCtor<T>;
}
