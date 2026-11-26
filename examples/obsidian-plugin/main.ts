import { compile } from 'notula';
import { NotulaPlayer } from 'notula/audio';

interface MarkdownRenderChildLike {
  readonly containerEl: HTMLElement;
  load?(): void;
  onload?(): void;
  onunload(): void;
  unload?(): void;
}

interface MarkdownPostProcessorContext {
  addChild(child: MarkdownRenderChildLike): void;
}

interface ObsidianPluginLike {
  registerMarkdownCodeBlockProcessor(
    language: string,
    handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void
  ): void;
}

function quantizeObsidianWidth(rawW: number, pxPerSp: number): number {
  return Math.floor(Math.max(28, rawW / pxPerSp - 2) * 2) / 2;
}

export default class NotulaObsidianPlugin {
  private readonly player = new NotulaPlayer();
  private readonly observers = new Set<ResizeObserver>();
  private readonly cleanups = new Set<() => void>();

  onload(plugin: ObsidianPluginLike): void {
    plugin.registerMarkdownCodeBlockProcessor('notula', (source, el, ctx) => {
      const pxPerSp = 12;
      const containerW = el.clientWidth > 0 ? el.clientWidth : 680;
      let lastMaxWidth = quantizeObsidianWidth(containerW, pxPerSp);

      let res = compile(source, {
        pxPerSp,
        maxWidth: lastMaxWidth,
        standalone: true, // Zero-font pure SVG paths — works inside Obsidian sandbox cleanly
      });

      (el as HTMLElement & { empty?: () => void }).empty?.();
      const wrap = document.createElement('div');
      wrap.className = 'notula-obsidian-block';

      const toolbar = document.createElement('div');
      toolbar.style.cssText = 'display:flex;justify-content:flex-end;margin-bottom:4px;';

      const playBtn = document.createElement('button');
      playBtn.textContent = 'Play';
      playBtn.type = 'button';
      playBtn.addEventListener('click', () => {
        if (this.player.isPlaying()) {
          this.player.stop();
          playBtn.textContent = 'Play';
          return;
        }
        playBtn.textContent = 'Stop';
        this.player.play(res.ir, {
          bpm: 100,
          onEnd: () => {
            playBtn.textContent = 'Play';
          },
        });
      });

      const stage = document.createElement('div');
      stage.innerHTML = res.svg;

      toolbar.appendChild(playBtn);
      wrap.appendChild(toolbar);
      wrap.appendChild(stage);
      el.appendChild(wrap);

      let observer: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver((entries) => {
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
          });
          stage.innerHTML = res.svg;
        });
        this.observers.add(observer);
        observer.observe(el);
      }

      const cleanup = (): void => {
        if (observer) {
          observer.disconnect();
          this.observers.delete(observer);
          observer = null;
        }
        this.cleanups.delete(cleanup);
      };
      this.cleanups.add(cleanup);

      ctx?.addChild?.({
        containerEl: el,
        load: cleanup ? () => {} : () => {},
        onload: () => {},
        onunload: cleanup,
        unload: cleanup,
      });
    });
  }

  onunload(): void {
    this.player.stop();
    for (const cleanup of Array.from(this.cleanups)) {
      cleanup();
    }
    for (const observer of Array.from(this.observers)) {
      observer.disconnect();
    }
    this.observers.clear();
    this.cleanups.clear();
  }
}
