type ResizeListener = (width: number) => void;
type ResizeDispatch = ((width: number) => void) & { listeners: Set<ResizeListener>; cancel(): void };

let dispatchers: Map<Element, ResizeDispatch>;
let observer: ResizeObserver | undefined;
let observerCtor: typeof ResizeObserver | undefined;
let activeCount = 0;

export function observeResize(element: HTMLElement, listener: ResizeListener, Observer = globalThis.ResizeObserver): () => void {
  if (!Observer) return () => {};
  if (Observer !== observerCtor || !observer) {
    const targets = new Map<Element, ResizeDispatch>();
    observer = new Observer(entries => {
      for (const { target, contentRect } of entries) targets.get(target)?.(contentRect?.width ?? 0);
    });
    observerCtor = Observer;
    dispatchers = targets;
    activeCount = 0;
  }
  const shared = observer;
  const targets = dispatchers;

  let dispatch = targets.get(element);
  if (!dispatch) {
    const listeners = new Set<ResizeListener>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hasClientWidth = false;
    const cancel = () => {
      clearTimeout(timer);
      timer = undefined;
    };
    dispatch = Object.assign((reportedWidth: number) => {
      cancel();
      const clientWidth = element.clientWidth;
      const width = reportedWidth > 0 ? reportedWidth : clientWidth;
      hasClientWidth ||= clientWidth > 0;
      if (!(width > 0) || (hasClientWidth && clientWidth <= 0)) return;
      timer = setTimeout(() => {
        timer = undefined;
        const clientWidth = element.clientWidth;
        hasClientWidth ||= clientWidth > 0;
        if (hasClientWidth && clientWidth <= 0) return;
        for (const notify of listeners) notify(clientWidth > 0 ? clientWidth : width);
      }, 120);
    }, { listeners, cancel });
    targets.set(element, dispatch);
    activeCount++;
    shared.observe(element);
  }
  const { listeners, cancel } = dispatch;
  listeners.add(listener);
  return () => {
    if (!listeners.delete(listener) || listeners.size) return;
    cancel();
    targets.delete(element);
    shared.unobserve?.(element);
    if (shared === observer && --activeCount === 0) {
      shared.disconnect?.();
      observer = undefined;
      observerCtor = undefined;
    } else if (targets.size === 0) shared.disconnect?.();
  };
}
