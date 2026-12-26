/**
 * One part of the machine standing alone in a small canvas. All parts of a page share a single
 * renderer, because a phone allows a page few WebGL contexts, and each canvas gets a copy.
 */
import { cross, type Solid, solidOf, STRIDE, TAU, upright, type Vec3 } from "./geometry";
import * as made from "./parts";
import {
  Batch,
  COLOURS,
  type Piece,
  type Renderer,
  type Turn,
  turnOf,
  type View,
} from "./renderer";
import { calm, createClock, keepRenderer, pixelRatio } from "./scene";

interface Fitted extends Piece {
  make: () => Solid;
  /** How far it turns when the part turns by one. Left out, it turns along. */
  gear?: number;
}

interface Assembly {
  yaw: number;
  pitch: number;
  roll?: number;
  /** Turns as a whole about the upright axis, for a part that stands on its foot. */
  upright?: boolean;
  pieces: Fitted[];
}

const alone = (make: () => Solid, yaw = -0.6, pitch = 0.22): Assembly => ({
  yaw,
  pitch,
  pieces: [{ make }],
});
const still = (make: () => Solid, piece: Piece = {}): Fitted => ({ make, gear: 0, ...piece });

const nine = (): Solid => made.rotorBlade(9);
const seven = (): Solid => made.rotorBlade(7);
const rotor = (blade: () => Solid, count: number, piece: Piece & { gear?: number }): Fitted[] => [
  { make: made.hub, ...piece },
  ...Array.from({ length: count }, (_, k) => ({
    make: blade,
    ...piece,
    angle: (k * TAU) / count,
  })),
];
const thickWasher = (): Solid => made.washer(0.3);
const throat = (): Solid => made.throat(0.7);
const vessel = (): Solid => upright(made.accumulator());

const ASSEMBLIES = {
  bell: alone(made.bell, -0.55, 0.2),
  housing: alone(made.housing, -0.75, 0.28),
  stator: alone(made.stator, -0.5, 0.2),
  volute: { yaw: -0.6, pitch: 0.2, upright: true, pieces: [{ make: made.volute, z: 1.56 }] },
  motor: alone(made.motor, -0.8, 0.3),
  limit: alone(made.limit, -0.5, 0.2),
  throat: alone(throat, -0.8, 0.26),
  proxy: alone(made.proxy, -0.5, 0.2),
  manifold: alone(made.manifold, -0.5, 0.2),
  files: alone(made.files, -0.85, 0.3),
  accumulator: { yaw: -0.6, pitch: 0.24, upright: true, pieces: [{ make: vessel }] },
  check: alone(made.check, -0.5, 0.2),
  wheel: alone(made.wheel, -0.45, 0.18),
  seal: alone(made.seal, -0.55, 0.24),
  coupling: alone(made.coupling, -0.85, 0.28),
  relief: alone(made.relief, -0.95, 0.3),
  shaft: { yaw: -0.95, pitch: 0.3, roll: 0.45, pieces: [{ make: made.stub }] },
  rotor: { yaw: -0.5, pitch: 0.18, pieces: rotor(nine, 9, { accent: 1 }) },
  gauge: {
    yaw: -0.4,
    pitch: 0.14,
    pieces: [
      still(made.gauge),
      still(made.dial, { light: 0.3 }),
      { make: made.needle, accent: 1, angle: made.GAUGE_FROM - 1.9, light: 1.6 },
    ],
  },
  axle: {
    yaw: -0.9,
    pitch: 0.24,
    roll: 0.3,
    pieces: [
      { make: made.axle, light: 0.9 },
      { make: made.limit, z: 1.75 },
      { make: made.proxy, accent: 1 },
      { make: made.files, z: -1.75 },
    ],
  },
  washer: {
    yaw: 0.2,
    pitch: -1.0,
    pieces: Array.from({ length: 4 }, (_, k) => ({
      make: thickWasher,
      z: k * 0.33,
      accent: k === 3 ? 1 : 0,
      x: [0, 0.05, -0.04, 0.03][k],
    })),
  },
  machine: {
    yaw: -0.62,
    pitch: 0.16,
    pieces: [
      ...[made.bell, made.housing, made.stator, made.volute, made.motor, made.foot].map((make) =>
        still(make),
      ),
      { make: made.shaft },
      ...rotor(nine, 9, { accent: 1, z: 0.1 }),
    ],
  },
  exploded: {
    yaw: -0.95,
    pitch: 0.24,
    roll: 0.24,
    pieces: [
      still(made.bell, { z: 3.1 }),
      still(made.housing, { z: 0.4 }),
      still(made.stator, { z: -0.6 }),
      still(made.volute, { z: -1.6 }),
      still(made.motor, { z: -2.2 }),
      ...rotor(nine, 9, { accent: 1, z: 1.7 }),
    ],
  },
  rank: {
    yaw: -0.95,
    pitch: 0.2,
    roll: 0.3,
    pieces: [1, 0.48, 0.24, 0.07].flatMap((gear, k) => {
      const piece = { gear, z: -1.15 * k, accent: k ? 0 : 1 };
      return [...rotor(seven, 7, piece), { make: made.shroud, ...piece }];
    }),
  },
} satisfies Record<string, Assembly>;

export type PartName = keyof typeof ASSEMBLIES;

export interface PartOptions {
  /** The angle it starts at, in radians. */
  angle?: number;
  /** From 0 to 1, how coral the whole part is. Left out, each part has its own accent. */
  accent?: number;
  /** Whether a reader can turn it by hand. They can unless this is false. */
  drag?: boolean;
}

export interface Part {
  /** Turns it about its shaft by this many radians, added to what it was given before. */
  turn(radians: number): void;
  destroy(): void;
}

/** Seconds a part takes to come most of the way to where it was turned. */
const INERTIA = 0.32;
const DEPTH = 0.045;
/** What stays free around a part, as a share of the box. */
const MARGIN = 0.04;
/** The size of a character, in css pixels: fine enough for the smallest part of the page. */
const cellFor = (size: number): [number, number] => (size < 200 ? [4, 8] : [5, 10]);

/**
 * Draws a part in `canvas`, as large as fits the size the stylesheet gives it, on a transparent
 * ground. The canvas gets `data-machine="on"` with the first picture and `data-machine="off"` where
 * nothing can be drawn.
 */
export function mountPart(
  canvas: HTMLCanvasElement,
  name: PartName,
  { angle: start = 0, accent, drag = true }: PartOptions = {},
): Part {
  const assembly: Assembly = ASSEMBLIES[name];
  const shape = shapeOf(assembly);
  const batches = new Map<() => Solid, Batch>();
  for (const { make } of assembly.pieces) {
    const finish = make === nine || make === seven ? { hubward: 1 } : {};
    if (!batches.has(make)) batches.set(make, new Batch(make, 1, finish));
  }
  let angle = start;
  let goal = start;
  let held = false;

  const drawn: Drawn = {
    canvas,
    width: 0,
    height: 0,
    seen: false,
    stale: true,
    move(seconds) {
      if (angle === goal) return false;
      const share = calm.matches || held ? 1 : 1 - Math.exp(-seconds / INERTIA);
      angle = Math.abs(goal - angle) < 0.002 ? goal : angle + (goal - angle) * share;
      drawn.stale = true;
      return angle !== goal;
    },
    view() {
      for (const batch of batches.values()) batch.clear();
      const spin = assembly.upright ? 0 : angle;
      for (const { make, gear = 1, ...piece } of assembly.pieces) {
        batches.get(make)?.add({
          ...piece,
          angle: (piece.angle ?? 0) + spin * gear,
          accent: accent ?? piece.accent,
        });
      }
      const { scale, centre } = fit(shape, drawn.width, drawn.height);
      return {
        turn: assembly.upright
          ? turnOf(assembly.yaw + angle, assembly.pitch, assembly.roll)
          : shape.turn,
        centre,
        scale,
        depth: DEPTH,
        batches: [...batches.values()],
        shadow: { middle: shape.middle, radius: shape.radius, strength: 0.9 },
        gain: 1.25,
      };
    },
  };
  const leave = workshop.add(drawn);
  const release = drag
    ? turnByHand(canvas, {
        axis: shape.axis,
        place: () => ({ ...fit(shape, drawn.width, drawn.height), radius: shape.radius }),
        hold(on) {
          held = on;
        },
        turn(radians) {
          goal += radians;
          workshop.wake();
        },
      })
    : () => {};

  return {
    turn(radians) {
      goal += radians;
      workshop.wake();
    },
    destroy() {
      release();
      leave();
    },
  };
}

interface Shape {
  turn: Turn;
  /** What it turns about, in the space of the view. */
  axis: Vec3;
  /** The box around everything the part passes through on the screen, for a scale of one. */
  box: [x0: number, y0: number, x1: number, y1: number];
  middle: Vec3;
  radius: number;
}

function shapeOf({ yaw, pitch, roll, upright, pieces }: Assembly): Shape {
  const turn = turnOf(yaw, pitch, roll);
  const box: Shape["box"] = [Infinity, Infinity, -Infinity, -Infinity];
  let [front, back, reach] = [-Infinity, Infinity, 0];
  const measured = new Set<string>();
  for (const { make, gear = 1, z = 0, angle = 0, x = 0, y = 0 } of pieces) {
    const still = !gear && !upright;
    // The blades of a rotor all pass through the same places.
    const key = `${solidOf(make).vertices.length},${z},${still ? angle : ""}`;
    if (measured.has(key)) continue;
    measured.add(key);
    const { vertices } = solidOf(make);
    const steps = still ? 1 : 16;
    for (let step = 0; step < steps; step++) {
      const way = (step * TAU) / steps;
      const c = Math.cos(upright ? angle : angle + way);
      const s = Math.sin(upright ? angle : angle + way);
      const seen = upright ? turnOf(yaw + way, pitch, roll) : turn;
      for (let k = 0; k < vertices.length; k += STRIDE) {
        const px = vertices[k] * c - vertices[k + 1] * s + x;
        const py = vertices[k] * s + vertices[k + 1] * c + y;
        const pz = vertices[k + 2] + z;
        const nearer = 1 / (1 - (seen[2] * px + seen[5] * py + seen[8] * pz) * DEPTH);
        const right = (seen[0] * px + seen[3] * py + seen[6] * pz) * nearer;
        const down = -(seen[1] * px + seen[4] * py + seen[7] * pz) * nearer;
        box[0] = Math.min(box[0], right);
        box[1] = Math.min(box[1], down);
        box[2] = Math.max(box[2], right);
        box[3] = Math.max(box[3], down);
        front = Math.max(front, pz);
        back = Math.min(back, pz);
        reach = Math.max(reach, Math.hypot(px, py));
      }
    }
  }
  const about = upright ? 3 : 6;
  return {
    turn,
    axis: [turn[about], turn[about + 1], turn[about + 2]],
    box,
    middle: [0, 0, (front + back) / 2],
    radius: Math.hypot(reach, (front - back) / 2),
  };
}

function fit({ box: [x0, y0, x1, y1] }: Shape, width: number, height: number) {
  const free = 1 - 2 * MARGIN;
  const scale = Math.min((width * free) / (x1 - x0), (height * free) / (y1 - y0));
  const centre: [number, number] = [
    width / 2 - (scale * (x0 + x1)) / 2,
    height / 2 - (scale * (y0 + y1)) / 2,
  ];
  return { scale, centre };
}

interface Drawn {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  /** On the screen, or close to it. */
  seen: boolean;
  stale: boolean;
  /** Moves it on and returns whether it goes on moving. */
  move(seconds: number): boolean;
  view(): View;
}

const workshop = (() => {
  const parts = new Set<Drawn>();
  let bench: HTMLCanvasElement | null = null;
  let renderer: Renderer | null = null;
  let state: "" | "starting" | "off" = "";

  const clock = createClock((seconds) => {
    if (!renderer || !bench) return false;
    let moving = false;
    // One size for all, so that parts of different sizes do not take turns resizing it.
    let [width, height, least] = [0, 0, Infinity];
    for (const part of parts) {
      if (part.seen) moving = part.move(seconds) || moving;
      width = Math.max(width, part.width);
      height = Math.max(height, part.height);
      least = Math.min(least, part.width, part.height);
    }
    if (!width || !height) return false;
    const ratio = pixelRatio();
    renderer.resize(width, height, ratio, cellFor(least));
    for (const part of parts) {
      if (!part.seen || !part.stale || !part.width || !part.height) continue;
      renderer.draw([part.view()]);
      const { canvas } = part;
      const pen = canvas.getContext("2d");
      // Setting the size also clears what was there.
      canvas.width = Math.round(part.width * ratio);
      canvas.height = Math.round(part.height * ratio);
      pen?.drawImage(bench, 0, 0);
      canvas.dataset.machine = "on";
      part.stale = false;
    }
    return moving;
  });

  function refresh(): void {
    for (const part of parts) part.stale = true;
    clock.wake();
  }
  function start(): void {
    if (state) return;
    state = "starting";
    keepRenderer({
      colours: { ...COLOURS, ground: null },
      canvas: () => (bench = document.createElement("canvas")),
      ready(made) {
        renderer = made;
        refresh();
      },
      lost() {
        renderer = null;
      },
      without() {
        state = "off";
        for (const { canvas } of parts) canvas.dataset.machine = "off";
      },
    });
  }

  const byCanvas = new WeakMap<Element, Drawn>();
  const sizes = new ResizeObserver((entries) => {
    for (const { target, contentRect } of entries) {
      const part = byCanvas.get(target);
      if (!part) continue;
      part.width = contentRect.width;
      part.height = contentRect.height;
      part.stale = true;
    }
    clock.wake();
  });
  const sight = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        const part = byCanvas.get(target);
        if (part) part.seen = isIntersecting;
        if (isIntersecting) start();
      }
      clock.wake();
    },
    { rootMargin: "50%" },
  );

  return {
    wake: clock.wake,
    /** Draws a part from now on, until the returned function is called. */
    add(part: Drawn): () => void {
      parts.add(part);
      byCanvas.set(part.canvas, part);
      part.canvas.setAttribute("aria-hidden", "true");
      if (state === "off") part.canvas.dataset.machine = "off";
      sizes.observe(part.canvas);
      sight.observe(part.canvas);
      return () => {
        parts.delete(part);
        sizes.unobserve(part.canvas);
        sight.unobserve(part.canvas);
      };
    },
  };
})();

interface Hand {
  /** The shaft, in the space of the view. */
  axis: Vec3;
  place(): { centre: [number, number]; scale: number; radius: number };
  hold(on: boolean): void;
  turn(radians: number): void;
}

/**
 * Lets a hand turn a part. The point of its surface under the pointer follows the pointer as far as
 * the shaft allows. A finger that moves up or down scrolls the page instead.
 */
function turnByHand(canvas: HTMLCanvasElement, { axis, place, hold, turn }: Hand): () => void {
  const listening = new AbortController();
  const { signal } = listening;
  let last: { x: number; y: number; time: number; speed: number } | null = null;

  canvas.style.touchAction = "pan-y";
  canvas.style.cursor = "grab";
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button) return;
      canvas.setPointerCapture(event.pointerId);
      canvas.style.cursor = "grabbing";
      last = { x: event.offsetX, y: event.offsetY, time: event.timeStamp, speed: 0 };
      hold(true);
    },
    { signal },
  );
  canvas.addEventListener(
    "pointermove",
    (event) => {
      if (!last) return;
      const { centre, scale, radius } = place();
      const reach = scale * radius;
      const x = event.offsetX - centre[0];
      const y = centre[1] - event.offsetY;
      const front = Math.sqrt(Math.max(0, reach * reach - x * x - y * y));
      // How the grabbed point moves on the screen for each radian. The page takes the way of a
      // finger up and down, so only its way across counts.
      let [right, up] = cross(axis, [x, y, front]);
      if (event.pointerType === "touch") {
        right = Math.max(Math.abs(right), reach / 2) * (right < 0 ? -1 : 1);
        up = 0;
      }
      const moved = (event.offsetX - last.x) * right + (last.y - event.offsetY) * up;
      const radians = moved / Math.max(right * right + up * up, (reach * reach) / 9);
      const seconds = Math.max(event.timeStamp - last.time, 1) / 1000;
      last = {
        x: event.offsetX,
        y: event.offsetY,
        time: event.timeStamp,
        speed: last.speed * 0.4 + (radians / seconds) * 0.6,
      };
      turn(radians);
    },
    { signal },
  );
  const release = (event: PointerEvent): void => {
    if (!last) return;
    canvas.style.cursor = "grab";
    hold(false);
    // It keeps the speed it was let go at, and comes to rest from there.
    const rested = event.timeStamp - last.time > 80;
    if (!rested && !calm.matches) turn(Math.max(-24, Math.min(24, last.speed)) * INERTIA);
    last = null;
  };
  canvas.addEventListener("pointerup", release, { signal });
  canvas.addEventListener("pointercancel", release, { signal });
  return () => {
    listening.abort();
    canvas.style.touchAction = "";
    canvas.style.cursor = "";
  };
}
