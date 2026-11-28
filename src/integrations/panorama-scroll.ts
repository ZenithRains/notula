const FOLLOW_DURATION_MS = 180;
const SCROLL_IDLE_MS = 80;

export function createPanoramaScroll(stage: HTMLElement) {
  const view = stage.ownerDocument?.defaultView;
  let expectedLeft = stage.scrollLeft;
  let lastManualScroll = -Infinity;
  let frame: number | undefined;
  let target: number | undefined;

  const setLeft = (left: number): void => {
    if (typeof stage.scrollTo === 'function') stage.scrollTo({ left, behavior: 'auto' });
    else stage.scrollLeft = left;
    expectedLeft = stage.scrollLeft;
  };

  const cancel = (): void => {
    if (frame !== undefined) view?.cancelAnimationFrame(frame);
    frame = target = undefined;
  };

  return {
    get target() { return target; },
    cancel,
    resumeWhenIdle(resume: () => void): void {
      cancel();
      const wait = (): void => {
        // Native track clicks and touch gestures can keep scrolling after release.
        if (view?.requestAnimationFrame && view.performance.now() - lastManualScroll < SCROLL_IDLE_MS) {
          frame = view.requestAnimationFrame(wait);
        } else {
          frame = undefined;
          resume();
        }
      };
      wait();
    },
    to(left: number, smooth = false): void {
      cancel();
      if (!smooth || !view?.requestAnimationFrame) {
        setLeft(left);
        return;
      }

      target = left;
      const from = stage.scrollLeft;
      let start: number | undefined;
      const animate = (time: number): void => {
        // Leave a scroll from the user in place until the scroll handler sees it.
        if (stage.scrollLeft !== expectedLeft) {
          cancel();
          return;
        }
        start ??= time;
        const progress = Math.min(1, (time - start) / FOLLOW_DURATION_MS);
        setLeft(from + (left - from) * (1 - (1 - progress) ** 2));
        if (progress < 1) frame = view.requestAnimationFrame(animate);
        else frame = target = undefined;
      };
      frame = view.requestAnimationFrame(animate);
    },
    movedManually(): boolean {
      // Browser scroll events can be coalesced. Compare with the last applied offset.
      const left = stage.scrollLeft;
      const moved = left !== expectedLeft;
      expectedLeft = left;
      if (moved && view?.performance) lastManualScroll = view.performance.now();
      return moved;
    },
  };
}
