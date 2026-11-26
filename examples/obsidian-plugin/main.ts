import { compile } from 'notula';
import { NotulaPlayer } from 'notula/audio';

interface MarkdownPostProcessorContext {
  addChild(child: unknown): void;
}

interface ObsidianPluginLike {
  registerMarkdownCodeBlockProcessor(
    language: string,
    handler: (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void
  ): void;
}

export default class NotulaObsidianPlugin {
  private readonly player = new NotulaPlayer();

  onload(plugin: ObsidianPluginLike): void {
    plugin.registerMarkdownCodeBlockProcessor('notula', (source, el) => {
      const pxPerSp = 12;
      const containerW = el.clientWidth > 0 ? el.clientWidth : 680;
      const maxWidth = Math.max(28, containerW / pxPerSp - 2);

      const res = compile(source, {
        pxPerSp,
        maxWidth,
        standalone: true, // Zero-font pure SVG paths — works inside Obsidian sandbox cleanly
      });

      el.empty?.();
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
    });
  }

  onunload(): void {
    this.player.stop();
  }
}
