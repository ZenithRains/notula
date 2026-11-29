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
  loadingTimer?: ReturnType<typeof setTimeout>;
  failed: boolean;
}

interface SampledBackend {
  readonly load: SampleLoad;
  readonly backend: AudioVoiceBackend;
  readonly voice: AudioVoiceBackend;
}

interface PlaybackSession {
  readonly block: PlaybackBlock;
  player?: NotulaPlayer;
}

export function createObsidianPlayback(loadSampledPiano?: LoadSampledPiano) {
  let builtinPlayer: NotulaPlayer | undefined;
  let sampledContext: AudioContext | undefined;
  let sampledPlayer: NotulaPlayer | undefined;
  let sampledBackend: SampledBackend | undefined;
  let pendingLoad: SampleLoad | undefined;
  let activeSession: PlaybackSession | undefined;

  function isActive(block: PlaybackBlock): boolean {
    return activeSession?.block === block;
  }

  function play(block: PlaybackBlock, sampled: boolean): void {
    stopActive();
    const cached = sampledBackend;
    if (cached && (!sampled || cached.load.block !== block || cached.load.failed)) releaseBackend();

    const session: PlaybackSession = { block };
    activeSession = session;
    block.begin();
    if (sampled && loadSampledPiano) void playSampled(session, loadSampledPiano);
    else start(session, builtinPlayer ??= new NotulaPlayer());
  }

  function restart(block: PlaybackBlock): void {
    const session = activeSession;
    if (session?.block === block && session.player) {
      session.player.stop();
      block.reset(true);
      block.begin();
      start(session, session.player, sampledBackend?.voice);
    }
  }

  function stop(block: PlaybackBlock): void {
    if (isActive(block)) stopActive();
  }

  function release(block: PlaybackBlock): void {
    stop(block);
    if (sampledBackend?.load.block === block) releaseBackend();
  }

  function dispose(): void {
    try {
      try {
        stopActive();
      } finally {
        releaseBackend();
      }
    } finally {
      const ctx = sampledContext;
      try {
        builtinPlayer?.dispose();
      } finally {
        try {
          sampledPlayer?.dispose();
        } finally {
          builtinPlayer = undefined;
          sampledPlayer = undefined;
          sampledContext = undefined;
          if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
        }
      }
    }
  }

  function stopActive(): void {
    const session = activeSession;
    activeSession = undefined;
    const pending = pendingLoad;
    pendingLoad = undefined;
    if (pending?.loadingTimer !== undefined) {
      clearTimeout(pending.loadingTimer);
      pending.loadingTimer = undefined;
    }
    pending?.controller.abort();
    try {
      session?.player?.stop();
    } finally {
      session?.block.reset();
    }
  }

  function releaseBackend(): void {
    const cached = sampledBackend;
    sampledBackend = undefined;
    if (!cached) return;
    try {
      try {
        sampledPlayer?.dispose();
      } finally {
        cached.backend.dispose?.();
      }
    } catch {
      // A failed instrument must not prevent the next playback or teardown.
    }
  }

  function start(session: PlaybackSession, player: NotulaPlayer, backend?: AudioVoiceBackend): void {
    session.player = player;
    const finish = () => {
      if (activeSession !== session) return;
      activeSession = undefined;
      session.block.reset();
    };
    try {
      session.block.play(player, backend, finish);
    } catch {
      if (backend && sampledBackend) {
        runtimeFailure(sampledBackend.load);
      } else {
        try {
          player.stop();
        } finally {
          finish();
        }
      }
    }
  }

  function fallback(session: PlaybackSession): void {
    if (activeSession !== session) return;
    session.block.status('Offline fallback');
    start(session, sampledPlayer ?? (builtinPlayer ??= new NotulaPlayer()));
  }

  function runtimeFailure(load: SampleLoad): void {
    if (load.failed) return;
    load.failed = true;
    const session = activeSession;
    // Let the sampler finish dispatch before stopping and disposing its scheduler.
    queueMicrotask(() => {
      if (pendingLoad === load) {
        pendingLoad = undefined;
        load.controller.abort();
      } else if (sampledBackend?.load === load) {
        releaseBackend();
      } else {
        return;
      }
      if (session) fallback(session);
    });
  }

  async function playSampled(session: PlaybackSession, loadPiano: LoadSampledPiano): Promise<void> {
    let load: SampleLoad | undefined;
    try {
      const AudioCtx = globalThis.AudioContext ??
        (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        fallback(session);
        return;
      }

      const ctx = sampledContext ??= new AudioCtx();
      const player = sampledPlayer ??= new NotulaPlayer(ctx);
      if (typeof ctx.resume === 'function' && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
        // Request resume during the original play gesture.
        void ctx.resume().catch(() => {});
      }
      if (!sampledBackend) {
        const request: SampleLoad = { block: session.block, controller: new AbortController(), failed: false };
        load = pendingLoad = request;
        request.loadingTimer = setTimeout(() => {
          request.loadingTimer = undefined;
          if (pendingLoad === request && activeSession === session) {
            session.block.status('Loading…');
          }
        }, 150);
        let backend: AudioVoiceBackend;
        try {
          backend = await loadPiano(ctx, {
            signal: request.controller.signal,
            onRuntimeError: () => runtimeFailure(request),
          });
        } finally {
          if (request.loadingTimer !== undefined) {
            clearTimeout(request.loadingTimer);
            request.loadingTimer = undefined;
          }
        }
        if (request.failed || pendingLoad !== request || activeSession !== session) {
          try {
            backend.dispose?.();
          } catch {
            // The stale result has no session to recover.
          }
          return;
        }
        pendingLoad = undefined;

        // The cache owns disposal. The player borrows the instrument for each score.
        sampledBackend = {
          load: request,
          backend,
          voice: {
            sharedOutput: backend.sharedOutput,
            noteOn: (context, dest, note) => {
              try {
                backend.noteOn(context, dest, note);
              } catch {
                runtimeFailure(request);
              }
            },
            stopAll: context => backend.stopAll?.(context),
          },
        };
      }
      session.block.status('');
      start(session, player, sampledBackend.voice);
    } catch {
      if (load && pendingLoad !== load) return;
      pendingLoad = undefined;
      load?.controller.abort();
      fallback(session);
    }
  }
  return { isActive, play, restart, release, stop, dispose };
}
