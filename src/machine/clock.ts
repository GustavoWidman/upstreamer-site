/** When things move, and whether they should. Small, for scripts that draw nothing themselves. */

/** Matches for a reader who asked for less motion: draw what is there, and move nothing alone. */
export const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

export interface Clock {
  /** Makes sure that `step` runs before the next picture. */
  wake(): void;
  stop(): void;
}

/**
 * Calls `step` before each picture with the seconds since the last one, until it returns false.
 * After a pause of the tab or a slow picture it gets a twentieth of a second at most.
 */
export function createClock(step: (seconds: number) => boolean): Clock {
  let request = 0;
  let last = 0;
  function tick(now: number): void {
    const seconds = last ? Math.min((now - last) / 1000, 1 / 20) : 1 / 60;
    last = now;
    request = requestAnimationFrame(tick);
    if (step(seconds)) return;
    stop();
  }
  function stop(): void {
    cancelAnimationFrame(request);
    request = 0;
    last = 0;
  }
  return {
    wake() {
      request ||= requestAnimationFrame(tick);
    },
    stop,
  };
}
