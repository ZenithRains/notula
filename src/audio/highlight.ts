export interface PlaybackHighlightOptions {
  readonly className?: string;
}

export interface PlaybackHighlightController {
  update(activeEventIds: readonly string[]): void;
  onActiveEvents(activeEventIds: readonly string[], elapsedSec: number): void;
  onEvent(activeEventIds: readonly string[], elapsedSec: number): void;
  onEnd(): void;
  clear(): void;
  dispose(): void;
}

export function attachPlaybackHighlight(
  root: { querySelectorAll(sel: string): Iterable<Element> | ArrayLike<Element> },
  options: PlaybackHighlightOptions = {}
): PlaybackHighlightController {
  const trimmed = options.className?.trim();
  const className = trimmed && trimmed.length > 0 ? trimmed : 'notula-playing';

  const ownerElements = new Map<string, Element[]>();
  const matched =
    root && typeof root.querySelectorAll === 'function'
      ? Array.from(root.querySelectorAll('[data-event-id]'))
      : [];
  for (const el of matched) {
    const rawAttr = el.getAttribute('data-event-id');
    if (!rawAttr) continue;
    const owners = rawAttr.trim().split(/\s+/);
    const seen = new Set<string>();
    for (const ownerId of owners) {
      if (!ownerId || seen.has(ownerId)) continue;
      seen.add(ownerId);
      let list = ownerElements.get(ownerId);
      if (!list) {
        list = [];
        ownerElements.set(ownerId, list);
      }
      list.push(el);
    }
  }

  let activeElements = new Set<Element>();
  let disposed = false;

  const update = (activeEventIds: readonly string[]): void => {
    if (disposed) return;

    const nextActive = new Set<Element>();
    for (const id of activeEventIds) {
      const els = ownerElements.get(id);
      if (!els) continue;
      for (const el of els) {
        nextActive.add(el);
      }
    }

    for (const el of activeElements) {
      if (!nextActive.has(el)) {
        el.classList.remove(className);
      }
    }
    for (const el of nextActive) {
      if (!activeElements.has(el)) {
        el.classList.add(className);
      }
    }
    activeElements = nextActive;
  };

  return {
    update,
    onActiveEvents(activeEventIds: readonly string[], _elapsedSec: number): void {
      update(activeEventIds);
    },
    onEvent(activeEventIds: readonly string[], _elapsedSec: number): void {
      update(activeEventIds);
    },
    onEnd(): void {
      update([]);
    },
    clear(): void {
      update([]);
    },
    dispose(): void {
      if (disposed) return;
      update([]);
      ownerElements.clear();
      activeElements.clear();
      disposed = true;
    },
  };
}
