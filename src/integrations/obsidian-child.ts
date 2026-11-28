export interface ObsidianChildLike {
  containerEl?: HTMLElement;
  load(): void;
  onload(): void;
  unload(): void;
  onunload(): void;
  register?(cb: () => void): void;
  addChild?(child: ObsidianChildLike): ObsidianChildLike;
  removeChild?(child: ObsidianChildLike): ObsidianChildLike;
}

export type ObsidianRenderChildCtor = new (containerEl: HTMLElement) => ObsidianChildLike;

export interface ObsidianMarkdownContextLike {
  readonly sourcePath?: string;
  addChild?(child: ObsidianChildLike): void;
}

function createObsidianRenderChild(
  containerEl: HTMLElement,
  onUnload: () => void,
  RenderChildCtor?: ObsidianRenderChildCtor
): ObsidianChildLike {
  if (RenderChildCtor) {
    class NotulaRenderChild extends RenderChildCtor {
      constructor() {
        super(containerEl);
      }

      override unload(): void {
        try {
          super.unload?.();
        } finally {
          onUnload();
        }
      }

      override onunload(): void {
        try {
          onUnload();
        } finally {
          super.onunload?.();
        }
      }
    }
    return new NotulaRenderChild();
  }

  let loaded = false;
  let unloaded = false;
  const callbacks: Array<() => void> = [];
  const children = new Set<ObsidianChildLike>();

  return {
    containerEl,
    load() {
      this.onload();
    },
    onload() {
      if (loaded || unloaded) return;
      loaded = true;
      for (const child of children) child.load();
    },
    unload() {
      this.onunload();
    },
    onunload() {
      if (unloaded) return;
      unloaded = true;
      const pending = [onUnload, ...callbacks, ...Array.from(children, (child) => () => child.unload())];
      callbacks.length = 0;
      children.clear();
      const errors: unknown[] = [];
      for (const dispose of pending) {
        try {
          dispose();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0) throw errors[0];
    },
    register(cb) {
      if (unloaded) cb();
      else callbacks.push(cb);
    },
    addChild(child) {
      if (unloaded) child.unload();
      else if (!children.has(child)) {
        children.add(child);
        if (loaded) child.load();
      }
      return child;
    },
    removeChild(child) {
      if (children.delete(child) && loaded) child.unload();
      return child;
    },
  };
}

export function trackObsidianRenderChild(
  containerEl: HTMLElement,
  ctx: ObsidianMarkdownContextLike | undefined,
  activeCleanups: Set<() => void>,
  onUnload: () => void,
  RenderChildCtor?: ObsidianRenderChildCtor
): () => void {
  let child: ObsidianChildLike | undefined;
  let dispose: (() => void) | undefined = onUnload;
  const release = (): void => {
    activeCleanups.delete(cleanup);
    const run = dispose;
    dispose = undefined;
    run?.();
  };
  const cleanup = (): void => {
    try {
      child?.unload();
    } finally {
      release();
    }
  };

  activeCleanups.add(cleanup);
  if (ctx?.addChild) {
    try {
      child = createObsidianRenderChild(containerEl, release, RenderChildCtor);
      ctx.addChild(child);
    } catch (error) {
      cleanup();
      throw error;
    }
  }
  return cleanup;
}
