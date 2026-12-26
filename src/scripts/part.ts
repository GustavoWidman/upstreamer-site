import type { PartName } from "../machine/part";

/** Draws the part of the machine a page names, which turns as far as the page is scrolled. */
const canvas = document.querySelector<HTMLCanvasElement>("canvas[data-part]");
/** Radians for each pixel. */
const TURN = 0.0042;

async function stand(on: HTMLCanvasElement): Promise<void> {
  const { mountPart } = await import("../machine/part");
  const part = mountPart(on, on.dataset.part as PartName);
  let last = scrollY;
  addEventListener(
    "scroll",
    () => {
      part.turn((scrollY - last) * TURN);
      last = scrollY;
    },
    { passive: true },
  );
}

// Where the page has no room for it the canvas is not laid out, and nothing is loaded.
if (canvas && canvas.offsetWidth > 0) {
  const soon = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 120));
  soon(() => void stand(canvas));
}
