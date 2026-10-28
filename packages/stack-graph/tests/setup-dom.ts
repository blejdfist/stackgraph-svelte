// `svelte/motion` calls `window.matchMedia` as soon as it is imported, and jsdom has none.
// Tests default to reduced motion so tweens and fades settle synchronously.
const REDUCE_KEY = '__diagramReduceMotion';
const flags = globalThis as unknown as Record<string, boolean>;

export function setReducedMotion(reduce: boolean): void {
  flags[REDUCE_KEY] = reduce;
}

setReducedMotion(true);

if (typeof window !== 'undefined' && !window.matchMedia) {
  window.matchMedia = (query: string): MediaQueryList => ({
    media: query,
    get matches() {
      return query.includes('prefers-reduced-motion') && flags[REDUCE_KEY];
    },
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false
  });
}

// jsdom has no pointer capture; the pan/zoom drag handling calls it on background pointerdown.
if (typeof Element !== 'undefined' && !Element.prototype.setPointerCapture) {
  Element.prototype.setPointerCapture = (): void => {};
  Element.prototype.releasePointerCapture = (): void => {};
  Element.prototype.hasPointerCapture = (): boolean => false;
}

// jsdom has no Web Animations API. Svelte's `fade` transition calls `Element.animate`
// even when motion is allowed, so unreduced-motion tests need a stub that settles async
// instead of hanging; it does not try to mimic real animation timing.
if (typeof Element !== 'undefined' && !Element.prototype.animate) {
  Element.prototype.animate = function (): Animation {
    const animation = {
      playState: 'running',
      currentTime: 0,
      effect: null,
      onfinish: null as (() => void) | null,
      oncancel: null,
      cancel() {
        this.playState = 'idle';
      },
      finish() {
        this.playState = 'finished';
      }
    };
    queueMicrotask(() => {
      animation.playState = 'finished';
      animation.onfinish?.();
    });
    return animation as unknown as Animation;
  };
}
