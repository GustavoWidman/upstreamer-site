/**
 * What a drawing of the machine needs around it on a page: a renderer that survives the loss of its
 * context, a clock that rests when nothing moves, and a canvas that follows the size of its box.
 */
import { createClock } from "./clock";
import { loadFont } from "./glyphs";
import { type Colours, createRenderer, type Renderer } from "./renderer";

export { calm, type Clock, createClock } from "./clock";

/** More pixels than this cost time and show nothing. */
export const pixelRatio = (): number => Math.min(window.devicePixelRatio || 1, 2);

interface Keeping {
  /** A canvas nothing has drawn on. Asked for again after the context of the last one was lost. */
  canvas(): HTMLCanvasElement;
  colours?: Colours;
  ready(renderer: Renderer): void;
  /** The context is lost. `ready` follows with a new renderer, or `without`. */
  lost?(): void;
  /** There is no WebGL 2 here. */
  without?(): void;
}

/**
 * Keeps a renderer going until the returned function is called. A phone drops the context of a page
 * in the background, or of its oldest canvas when there are too many, and does not always give it
 * back, so a new canvas starts over as soon as the page is seen.
 */
export function keepRenderer({ canvas, colours, ready, lost, without }: Keeping): () => void {
  let ended = false;
  async function start(): Promise<void> {
    if (ended) return;
    const element = canvas();
    let gone = false;
    element.addEventListener(
      "webglcontextlost",
      () => {
        gone = true;
        if (ended) return;
        lost?.();
        whenSeen(() => void start());
      },
      { once: true },
    );
    const renderer = await createRenderer(element, colours).catch((error: unknown) => {
      console.error(error);
      return null;
    });
    if (ended || gone) return;
    if (renderer) ready(renderer);
    else without?.();
  }
  void loadFont().then(start);
  return () => {
    ended = true;
  };
}

function whenSeen(then: () => void): void {
  if (!document.hidden) {
    then();
    return;
  }
  document.addEventListener("visibilitychange", () => whenSeen(then), { once: true });
}

export interface Stage {
  readonly renderer: Renderer;
  /** Of the box, in css pixels. */
  readonly width: number;
  readonly height: number;
  /** Asks for a picture. Without it, nothing is drawn once `frame` has returned false. */
  wake(): void;
  close(): void;
}

export interface StageOptions {
  /** The size of a character for a box of this width, in css pixels. */
  cell?(width: number): [width: number, height: number];
  /** Moves the scene on, draws it with `stage.renderer`, and returns whether anything moves on. */
  frame(stage: Stage, seconds: number): boolean;
  colours?: Colours;
}

/**
 * Fills a box with a canvas and draws in it while it is on the screen. The box gets
 * `data-machine="on"` with the first picture and `data-machine="off"` where nothing can be drawn,
 * for the stylesheet to show something else.
 */
export function openStage(
  box: HTMLElement,
  options: StageOptions,
): { wake(): void; close(): void } {
  const { cell = () => [5, 10], frame, colours } = options;
  let canvas: HTMLCanvasElement | null = null;
  let renderer: Renderer | null = null;
  let seen = false;
  const size = { width: 0, height: 0 };

  const clock = createClock((seconds) => {
    if (!renderer || !canvas || !seen || !size.width || !size.height) return false;
    renderer.resize(size.width, size.height, pixelRatio(), cell(size.width));
    const moving = frame({ renderer, ...size, wake: clock.wake, close }, seconds);
    if (canvas.style.visibility) {
      canvas.style.visibility = "";
      box.dataset.machine = "on";
    }
    return moving;
  });
  const drop = keepRenderer({
    colours,
    canvas() {
      canvas?.remove();
      canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      // Safari gives no context to a canvas it has painted.
      canvas.style.cssText = "display:block;width:100%;height:100%;visibility:hidden";
      box.prepend(canvas);
      return canvas;
    },
    ready(made) {
      renderer = made;
      clock.wake();
    },
    lost() {
      renderer = null;
    },
    without() {
      canvas?.remove();
      box.dataset.machine = "off";
    },
  });
  const sizes = new ResizeObserver(([entry]) => {
    size.width = entry.contentRect.width;
    size.height = entry.contentRect.height;
    clock.wake();
  });
  sizes.observe(box);
  const sight = new IntersectionObserver(
    ([entry]) => {
      seen = entry.isIntersecting;
      if (seen) clock.wake();
    },
    { rootMargin: "25%" },
  );
  sight.observe(box);

  function close(): void {
    drop();
    clock.stop();
    sizes.disconnect();
    sight.disconnect();
    canvas?.remove();
    delete box.dataset.machine;
  }
  return { wake: clock.wake, close };
}
