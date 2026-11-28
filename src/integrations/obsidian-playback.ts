import { NotulaPlayer, type AudioVoiceBackend } from '../audio/player.js';

export type LoadSampledPiano = (
  ctx: AudioContext, opts?: { signal?: AbortSignal; onRuntimeError?: () => void }
) => Promise<AudioVoiceBackend>;

export interface PlaybackBlock {
  begin(): void;
  play(player: NotulaPlayer, backend: AudioVoiceBackend | undefined, onEnd: () => void): void;
  status(message: '' | 'Loading…' | 'Offline fallback'): void;
  reset(keepSoundStatus?: boolean): void;
}

interface SampleLoad {
  readonly block: PlaybackBlock;
  readonly controller: AbortController;
  failed: boolean;
}

interface SampledBackend {
  readonly load: SampleLoad;
  readonly backend: AudioVoiceBackend;
  readonly voice: AudioVoiceBackend;
}

interface PlaybackSession {
  readonly token: number;
  readonly block: PlaybackBlock;
  player?: NotulaPlayer;
}

export class ObsidianPlayback {
  private builtinPlayer?: NotulaPlayer;
  private sampledContext?: AudioContext;
  private sampledPlayer?: NotulaPlayer;
  private sampledBackend?: SampledBackend;
  private pendingLoad?: SampleLoad;
  private session?: PlaybackSession;
  private playbackToken = 0;

  constructor(private readonly loadSampledPiano?: LoadSampledPiano) {}

  isActive(block: PlaybackBlock): boolean {
    return this.session?.block === block;
  }

  play(block: PlaybackBlock, sampled: boolean): void {
    this.stopActive();
    const cached = this.sampledBackend;
    if (cached && (!sampled || cached.load.block !== block || cached.load.failed)) this.releaseBackend();

    const session = { block, token: ++this.playbackToken };
    this.session = session;
    block.begin();
    if (sampled && this.loadSampledPiano) void this.playSampled(session, this.loadSampledPiano);
    else this.start(session, this.builtinPlayer ??= new NotulaPlayer());
  }

  restart(block: PlaybackBlock): void {
    const session = this.session;
    if (session?.block === block && session.player) {
      session.player.stop();
      block.reset(true);
      block.begin();
      this.start(session, session.player, this.sampledBackend?.voice);
    }
  }

  stop(block: PlaybackBlock): void {
    if (this.isActive(block)) this.stopActive();
  }

  release(block: PlaybackBlock): void {
    this.stop(block);
    if (this.sampledBackend?.load.block === block) this.releaseBackend();
  }

  dispose(): void {
    try {
      try {
        this.stopActive();
      } finally {
        this.releaseBackend();
      }
    } finally {
      const ctx = this.sampledContext;
      try {
        this.builtinPlayer?.dispose();
      } finally {
        try {
          this.sampledPlayer?.dispose();
        } finally {
          this.builtinPlayer = undefined;
          this.sampledPlayer = undefined;
          this.sampledContext = undefined;
          if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
        }
      }
    }
  }

  private stopActive(): void {
    const session = this.session;
    this.playbackToken++;
    this.session = undefined;
    const pending = this.pendingLoad;
    this.pendingLoad = undefined;
    pending?.controller.abort();
    try {
      session?.player?.stop();
    } finally {
      session?.block.reset();
    }
  }

  private releaseBackend(): void {
    const cached = this.sampledBackend;
    this.sampledBackend = undefined;
    if (!cached) return;
    try {
      try {
        this.sampledPlayer?.dispose();
      } finally {
        cached.backend.dispose?.();
      }
    } catch {
      // A failed instrument must not prevent the next playback or teardown.
    }
  }

  private start(session: PlaybackSession, player: NotulaPlayer, backend?: AudioVoiceBackend): void {
    session.player = player;
    const finish = () => {
      if (this.playbackToken !== session.token) return;
      this.session = undefined;
      this.playbackToken++;
      session.block.reset();
    };
    try {
      session.block.play(player, backend, finish);
    } catch {
      if (backend && this.sampledBackend) {
        this.runtimeFailure(this.sampledBackend.load);
      } else {
        try {
          player.stop();
        } finally {
          finish();
        }
      }
    }
  }

  private fallback(session: PlaybackSession): void {
    if (this.playbackToken !== session.token) return;
    session.block.status('Offline fallback');
    this.start(session, this.sampledPlayer ?? (this.builtinPlayer ??= new NotulaPlayer()));
  }

  private runtimeFailure(load: SampleLoad): void {
    if (load.failed) return;
    load.failed = true;
    const session = this.session;
    // Let the sampler finish dispatch before stopping and disposing its scheduler.
    queueMicrotask(() => {
      if (this.pendingLoad === load) {
        this.pendingLoad = undefined;
        load.controller.abort();
      } else if (this.sampledBackend?.load === load) {
        this.releaseBackend();
      } else {
        return;
      }
      if (session) this.fallback(session);
    });
  }

  private async playSampled(session: PlaybackSession, loadPiano: LoadSampledPiano): Promise<void> {
    let load: SampleLoad | undefined;
    try {
      const AudioCtx = typeof window === 'undefined' ? undefined :
        window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        this.fallback(session);
        return;
      }

      const ctx = this.sampledContext ??= new AudioCtx();
      const player = this.sampledPlayer ??= new NotulaPlayer(ctx);
      if (typeof ctx.resume === 'function' && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
        // Request resume during the original play gesture.
        void ctx.resume().catch(() => {});
      }
      if (!this.sampledBackend) {
        session.block.status('Loading…');
        const request = { block: session.block, controller: new AbortController(), failed: false };
        load = this.pendingLoad = request;
        const backend = await loadPiano(ctx, {
          signal: request.controller.signal,
          onRuntimeError: () => this.runtimeFailure(request),
        });
        if (request.failed || this.pendingLoad !== request || this.playbackToken !== session.token) {
          try {
            backend.dispose?.();
          } catch {
            // The stale result has no session to recover.
          }
          return;
        }
        this.pendingLoad = undefined;

        // The cache owns disposal. The player borrows the instrument for each score.
        this.sampledBackend = {
          load: request,
          backend,
          voice: {
            sharedOutput: backend.sharedOutput,
            noteOn: (context, dest, note) => {
              try {
                backend.noteOn(context, dest, note);
              } catch {
                this.runtimeFailure(request);
              }
            },
            stopAll: context => backend.stopAll?.(context),
          },
        };
      }
      session.block.status('');
      this.start(session, player, this.sampledBackend.voice);
    } catch {
      if (load && this.pendingLoad !== load) return;
      this.pendingLoad = undefined;
      load?.controller.abort();
      this.fallback(session);
    }
  }
}
