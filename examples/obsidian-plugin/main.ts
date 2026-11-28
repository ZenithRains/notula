import { compile } from 'notula';
import {
  attachPlaybackHighlight,
  NotulaPlayer,
  type PlaybackHighlightController,
} from 'notula/audio';
import {
  trackObsidianRenderChild,
  type ObsidianMarkdownContextLike,
  type ObsidianRenderChildCtor,
} from '../../src/integrations/obsidian-child.js';

interface ObsidianPluginLike {
  registerMarkdownCodeBlockProcessor(
    language: string,
    handler: (source: string, el: HTMLElement, ctx: ObsidianMarkdownContextLike) => void
  ): void;
}

const OBSIDIAN_HIGHLIGHT_STYLE_ID = 'notula-playback-highlight-style';
const OBSIDIAN_HIGHLIGHT_CSS = `
.notula-score .notula-playing.notula-notehead,
.notula-score .notula-playing.notula-flag,
.notula-score .notula-playing.notula-dot,
.notula-score .notula-playing.notula-accidental,
.notula-score .notula-playing.notula-stem,
.notula-score .notula-playing.notula-ledgerLine {
  fill: var(--interactive-accent, var(--accent, #2563eb)) !important;
}
.notula-score .notula-playing.notula-graceSlash {
  stroke: var(--interactive-accent, var(--accent, #2563eb)) !important;
}
`.trim();

function quantizeObsidianWidth(rawW: number, pxPerSp: number): number {
  return Math.floor(Math.max(28, rawW / pxPerSp - 2) * 2) / 2;
}

export default class NotulaObsidianPlugin {
  private readonly player = new NotulaPlayer();
  private readonly cleanups = new Set<() => void>();
  private readonly injectedStyleEls = new Set<HTMLStyleElement>();
  private activeBlock: {
    playBtn: HTMLButtonElement;
    highlight: PlaybackHighlightController;
    lastActiveIds: readonly string[];
  } | null = null;

  private ensureHighlightStyle(targetDoc?: Document | null): void {
    const doc = targetDoc ?? (typeof document !== 'undefined' ? document : null);
    if (!doc || !doc.head || typeof doc.head.appendChild !== 'function') {
      return;
    }
    const existing =
      typeof doc.getElementById === 'function'
        ? doc.getElementById(OBSIDIAN_HIGHLIGHT_STYLE_ID)
        : null;
    if (existing) return;
    const style = doc.createElement('style');
    style.id = OBSIDIAN_HIGHLIGHT_STYLE_ID;
    style.textContent = OBSIDIAN_HIGHLIGHT_CSS;
    doc.head.appendChild(style);
    this.injectedStyleEls.add(style);
  }

  private stopActiveBlock(): void {
    this.player.stop();
    if (this.activeBlock) {
      this.activeBlock.highlight.clear();
      this.activeBlock.playBtn.textContent = 'Play';
      this.activeBlock = null;
    }
  }

  onload(
    plugin: ObsidianPluginLike,
    MarkdownRenderChild?: ObsidianRenderChildCtor
  ): void {
    this.ensureHighlightStyle();
    plugin.registerMarkdownCodeBlockProcessor('notula', (source, el, ctx) => {
      const ownerDoc = el.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
      this.ensureHighlightStyle(ownerDoc);
      const doc = ownerDoc ?? document;
      const pxPerSp = 12;
      const containerW = el.clientWidth > 0 ? el.clientWidth : 680;
      let lastMaxWidth = quantizeObsidianWidth(containerW, pxPerSp);

      let res = compile(source, {
        pxPerSp,
        maxWidth: lastMaxWidth,
        standalone: true, // Zero-font pure SVG paths — works inside Obsidian sandbox cleanly
        color: 'currentColor',
      });

      (el as HTMLElement & { empty?: () => void }).empty?.();
      const wrap = doc.createElement('div');
      wrap.className = 'notula-obsidian-block';

      const toolbar = doc.createElement('div');
      toolbar.style.cssText = 'display:flex;justify-content:flex-end;margin-bottom:4px;';

      const playBtn = doc.createElement('button');
      playBtn.textContent = 'Play';
      playBtn.type = 'button';

      const stage = doc.createElement('div');
      stage.innerHTML = res.svg;
      let highlight = attachPlaybackHighlight(stage);

      let cleaned = false;
      const onPlayClick = () => {
        if (cleaned) return;
        if (this.activeBlock?.playBtn === playBtn && this.player.isPlaying()) {
          this.stopActiveBlock();
          return;
        }
        this.stopActiveBlock();
        playBtn.textContent = 'Stop';
        this.activeBlock = { playBtn, highlight, lastActiveIds: [] };
        this.player.play(res.ir, {
          onActiveEvents: (ids, elapsedSec) => {
            if (this.activeBlock?.playBtn === playBtn) {
              this.activeBlock.lastActiveIds = ids;
            }
            highlight.onActiveEvents(ids, elapsedSec);
          },
          onEnd: () => {
            if (this.activeBlock?.playBtn === playBtn) {
              this.stopActiveBlock();
            } else {
              highlight.clear();
              playBtn.textContent = 'Play';
            }
          },
        });
      };
      playBtn.addEventListener('click', onPlayClick);

      toolbar.appendChild(playBtn);
      wrap.appendChild(toolbar);
      wrap.appendChild(stage);
      el.appendChild(wrap);

      let observer: ResizeObserver | null = null;
      const Observer = doc.defaultView?.ResizeObserver ?? globalThis.ResizeObserver;
      if (Observer) {
        observer = new Observer((entries) => {
          if (!observer) return;
          const entry = entries[0];
          const rawW =
            entry?.contentRect && Number.isFinite(entry.contentRect.width)
              ? entry.contentRect.width
              : el.clientWidth;
          if (!Number.isFinite(rawW) || rawW <= 0) return;

          const nextMaxWidth = quantizeObsidianWidth(rawW, pxPerSp);
          if (nextMaxWidth === lastMaxWidth) return;
          lastMaxWidth = nextMaxWidth;

          res = compile(source, {
            pxPerSp,
            maxWidth: nextMaxWidth,
            standalone: true,
            color: 'currentColor',
          });
          highlight.dispose();
          stage.innerHTML = res.svg;
          highlight = attachPlaybackHighlight(stage);
          if (this.activeBlock?.playBtn === playBtn) {
            const activeIds = this.activeBlock.lastActiveIds;
            this.activeBlock = { playBtn, highlight, lastActiveIds: activeIds };
            if (activeIds.length > 0) {
              highlight.update(activeIds);
            }
          }
        });
        observer.observe(el);
      }

      trackObsidianRenderChild(el, ctx, this.cleanups, () => {
        cleaned = true;
        playBtn.removeEventListener?.('click', onPlayClick);
        if (this.activeBlock?.playBtn === playBtn) {
          this.stopActiveBlock();
        }
        highlight.dispose();
        const currentObserver = observer;
        observer = null;
        currentObserver?.disconnect();
      }, MarkdownRenderChild);
    });
  }

  onunload(): void {
    let firstError: unknown;
    const styleCleanups = Array.from(this.injectedStyleEls, (styleEl) => () => {
      if (typeof styleEl.remove === 'function') styleEl.remove();
      else styleEl.parentNode?.removeChild?.(styleEl);
    });
    try {
      for (const cleanup of [...Array.from(this.cleanups), () => this.player.dispose(), ...styleCleanups]) {
        try {
          cleanup();
        } catch (err) {
          firstError ??= err;
        }
      }
    } finally {
      this.cleanups.clear();
      this.injectedStyleEls.clear();
      this.activeBlock = null;
    }
    if (firstError !== undefined) throw firstError;
  }
}
