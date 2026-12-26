/**
 * Draws a site as a machine: a shaft from top to bottom with one part for each step, and the
 * origins of a step as wheels on an axle beside it. It is a function of where the page has the
 * rows, of what the model says is there, and of the requests under way. It keeps nothing but
 * what makes a change smooth.
 */
import type { Solid } from "../machine/geometry";
import { hub, rotorBlade, shroud } from "../machine/parts";
import { Batch, turnOf, type View } from "../machine/renderer";
import { calm, openStage, type Stage } from "../machine/scene";
import { bead, branch, length, type Shape } from "./solids";
import { CLIENT, END } from "./traffic";

export interface Place {
  x: number;
  y: number;
}

/** Where one part goes, from the layout of the page. In css pixels from the corner of the box. */
export interface PartSlot extends Place {
  key: string;
  shape: Shape;
  depth: number;
}

export interface WheelSlot extends Place {
  key: string;
  radius: number;
}

export interface Layout {
  parts: PartSlot[];
  wheels: WheelSlot[];
  /** Where the shaft ends. */
  bottom: number;
  /** The least distance between two parts on the shaft. */
  pitch: number;
  /** The widest a part may be. */
  width: number;
}

/** Something on the way from one place to another. */
export interface Mover {
  from: string;
  to: string;
  /** How far it is, from 0 to 1. */
  part: number;
  answer: boolean;
  /** Larger than the others, for one that is watched alone. */
  large?: boolean;
}

/** What a part or a wheel does at this moment. */
export interface Look {
  /** From 0, the metal, to 1, coral. */
  heat: number;
  light: number;
  /** Of a wheel, in radians a second. */
  speed?: number;
}

export interface Show {
  movers: Iterable<Mover>;
  look(key: string): Look;
  /** Of the shaft, in radians a second. */
  speed: number;
  /** Whether something will be different in the next picture. */
  busy: boolean;
}

/** The way to look at the shaft: from above, so that each part shows its face. */
const NOD = -1;
const SHAFT = turnOf(0, NOD);
/** The way to look at the wheels: from the side that requests come from. */
const ASIDE = -0.72;
const AXLE = turnOf(ASIDE, 0);

const RISE = Math.sin(-NOD);
const RUN = Math.sin(-ASIDE);
const BLADES = 9;
/** How far beside the shaft requests go down, and answers up. */
const LANE = 9;
/** How far in front of it, in units. */
const FRONT = -0.24;

interface Fitted {
  slot: PartSlot;
  y: number;
  /** From 0, not there, to 1. */
  size: number;
  gone: boolean;
  heat: number;
  light: number;
}

interface Hung {
  slot: WheelSlot;
  x: number;
  y: number;
  radius: number;
  size: number;
  gone: boolean;
  heat: number;
  light: number;
  angle: number;
  speed: number;
}

const near = (from: number, to: number, share: number): number => from + (to - from) * share;

export class Drawing {
  private layout: Layout = { parts: [], wheels: [], bottom: 0, pitch: 60, width: 100 };
  private readonly fitted = new Map<string, Fitted>();
  private readonly hung = new Map<string, Hung>();
  private readonly batches = new Map<() => Solid, Batch>();
  private readonly blade = rotorBlade.bind(null, BLADES);
  private scale = 0;
  private angle = 0.4;
  private bottom = 0;
  private readonly stage: { wake(): void; close(): void };

  /** `show` is asked before each picture, with the seconds since the one before. */
  constructor(
    box: HTMLElement,
    private readonly show: (seconds: number) => Show,
  ) {
    this.stage = openStage(box, {
      cell: (width) => (width >= 600 ? [6, 12] : [5, 10]),
      frame: (stage, seconds) => this.frame(stage, seconds),
    });
  }

  wake(): void {
    this.stage.wake();
  }

  /** Takes the places of the parts. New ones grow on the shaft, and old ones leave it. */
  place(layout: Layout): void {
    this.layout = layout;
    const first = this.fitted.size === 0;
    const keys = new Set(layout.parts.map((slot) => slot.key));
    for (const [key, one] of this.fitted) one.gone = !keys.has(key);
    for (const slot of layout.parts) {
      const old = this.fitted.get(slot.key);
      if (old) Object.assign(old, { slot, gone: false });
      else {
        const { y } = slot;
        const size = first ? 1 : 0;
        this.fitted.set(slot.key, { slot, size, y, gone: false, heat: 0, light: 1 });
      }
    }
    const wheels = new Set(layout.wheels.map((slot) => slot.key));
    for (const [key, one] of this.hung) one.gone = !wheels.has(key);
    for (const slot of layout.wheels) {
      const old = this.hung.get(slot.key);
      if (old) Object.assign(old, { slot, gone: false });
      else {
        const { x, y, radius } = slot;
        const [size, angle] = [first ? 1 : 0, this.hung.size * 0.7];
        const look = { heat: 0, light: 1, speed: 0 };
        this.hung.set(slot.key, { slot, x, y, radius, size, angle, gone: false, ...look });
      }
    }
    this.wake();
  }

  /** The way between two places: along the shaft, and at the end along an axle. */
  path(from: string, to: string): Place[] {
    const [a, b] = [this.at(from), this.at(to)];
    if (!a || !b) return [];
    const x = this.layout.parts[0]?.x ?? 0;
    const way = [a];
    if (a.x !== x && (b.x === x || b.y !== a.y)) way.push({ x, y: a.y });
    if (b.x !== x && (a.x === x || b.y !== a.y)) way.push({ x, y: b.y });
    way.push(b);
    return way;
  }

  /** The length of the way between two places, in css pixels. */
  distance(from: string, to: string): number {
    const way = this.path(from, to);
    return way
      .slice(1)
      .reduce((sum, { x, y }, n) => sum + Math.hypot(x - way[n]!.x, y - way[n]!.y), 0);
  }

  private at(key: string): Place | undefined {
    const { parts, wheels, bottom } = this.layout;
    const x = parts[0]?.x ?? 0;
    if (key === CLIENT) return { x, y: -24 };
    if (key === END) return { x, y: bottom + 10 };
    return parts.find((slot) => slot.key === key) ?? wheels.find((slot) => slot.key === key);
  }

  private batch(make: () => Solid, finish = {}): Batch {
    let batch = this.batches.get(make);
    if (!batch) this.batches.set(make, (batch = new Batch(make, 8, finish)));
    return batch;
  }

  private frame({ renderer, height }: Stage, seconds: number): boolean {
    const { layout } = this;
    const show = this.show(seconds);
    const still = calm.matches;
    const quick = still ? 1 : 1 - Math.exp(-seconds / 0.09);
    let moving = show.busy;

    const wanted = Math.min(layout.width / 2, layout.pitch * 1.02);
    this.scale = this.scale ? near(this.scale, wanted, quick) : wanted;
    this.bottom = this.bottom ? near(this.bottom, layout.bottom, quick) : layout.bottom;
    const { scale } = this;
    if (!still) this.angle += show.speed * seconds;
    for (const batch of this.batches.values()) batch.clear();

    const x = layout.parts[0]?.x ?? 0;
    // Pixels down the box are units along the shaft, seen from the angle of the view.
    const along = (y: number): number => (height / 2 - y) / (scale * RISE);
    for (const [key, one] of this.fitted) {
      const look = show.look(key);
      const to = one.gone ? 0 : 1;
      one.size = near(one.size, to, quick);
      one.y = near(one.y, one.slot.y, quick);
      one.heat = near(one.heat, look.heat, quick);
      one.light = near(one.light, look.light, still ? 1 : 1 - Math.exp(-seconds / 0.05));
      if (one.gone && one.size < 0.02) {
        this.fitted.delete(key);
        continue;
      }
      if (Math.abs(one.size - to) > 0.01 || Math.abs(one.y - one.slot.y) > 0.5) moving = true;
      if (Math.abs(one.light - look.light) > 0.01 || Math.abs(one.heat - look.heat) > 0.01) {
        moving = true;
      }
      const { shape, depth } = one.slot;
      this.batch(shape.make).add({
        z: along(one.y),
        angle: shape.turns ? this.angle : 0,
        scale: shape.scale * one.size * 0.86 ** depth,
        accent: one.heat,
        light: one.light,
      });
    }

    const top = (layout.parts[0]?.y ?? 0) - 6;
    const [from, to] = [along(top), along(this.bottom)];
    const lengths = this.batch(length);
    for (let z = from - 0.5; z > to - 0.5; z -= 1) {
      lengths.add({ z: Math.max(z, to + 0.5), angle: this.angle, light: 0.85 });
    }
    const shaftView = [...this.batches.values()];

    const wheelScale = Math.max(12, ...layout.wheels.map((slot) => slot.radius));
    moving = this.hang(show, wheelScale, height, seconds) || moving;
    const beads = this.beads(show.movers, wheelScale, height);

    const middle = along(height / 2);
    const views: View[] = [
      {
        turn: AXLE,
        centre: [x, height / 2],
        scale: wheelScale,
        gain: 1.35,
        batches: [...this.wheelBatches, beads.axle],
      },
      {
        turn: SHAFT,
        centre: [x, height / 2],
        scale,
        gain: 1.3,
        shadow: {
          middle: [0, 0, middle],
          radius: Math.max(2, height / 2 / (scale * RISE) + 1),
          strength: 0.6,
        },
        batches: [...shaftView, beads.shaft],
      },
    ];
    renderer.draw(views, { share: still ? 1 : 0.72 });
    if (Math.abs(this.scale - wanted) > 0.2 || Math.abs(this.bottom - layout.bottom) > 0.5) {
      moving = true;
    }
    return moving || (!still && show.speed > 0);
  }

  private readonly hubs = new Batch(hub, 4);
  private readonly rims = new Batch(shroud, 4);
  private readonly blades = new Batch(this.blade, 36, { hubward: 0.8 });
  private readonly branches = new Batch(branch, 16);
  private readonly wheelBatches = [this.branches, this.hubs, this.blades, this.rims];

  /** Hangs the wheels on their axles. */
  private hang(show: Show, scale: number, height: number, seconds: number): boolean {
    const still = calm.matches;
    const quick = still ? 1 : 1 - Math.exp(-seconds / 0.09);
    const x0 = this.layout.parts[0]?.x ?? 0;
    // A wheel further to the right is further along its axle.
    const along = (x: number): number => (x0 - x) / (scale * RUN);
    const up = (y: number): number => (height / 2 - y) / scale;
    let moving = false;
    for (const batch of this.wheelBatches) batch.clear();
    const ends = new Map<number, number>();
    for (const [key, one] of this.hung) {
      const look = show.look(key);
      const to = one.gone ? 0 : 1;
      one.size = near(one.size, to, quick);
      if (one.gone && one.size < 0.02) {
        this.hung.delete(key);
        continue;
      }
      one.x = near(one.x, one.slot.x, quick);
      one.y = near(one.y, one.slot.y, quick);
      one.radius = near(one.radius, one.slot.radius, quick);
      one.heat = near(one.heat, look.heat, quick);
      one.light = near(one.light, look.light, quick);
      // A wheel is heavy: it takes a moment to come up to speed, and longer to stop.
      const speed = look.speed ?? 0;
      one.speed = near(one.speed, speed, 1 - Math.exp(-seconds / (speed > one.speed ? 0.3 : 0.7)));
      if (still) one.speed = 0;
      one.angle += one.speed * seconds;
      moving ||=
        one.speed > 0.02 ||
        Math.abs(one.size - to) > 0.01 ||
        Math.abs(one.x - one.slot.x) + Math.abs(one.y - one.slot.y) > 0.5 ||
        Math.abs(one.light - look.light) + Math.abs(one.heat - look.heat) > 0.02;
      const size = (one.radius / scale) * one.size;
      const at = { z: along(one.x), y: up(one.y), accent: one.heat, light: one.light };
      this.hubs.add({ ...at, angle: one.angle, scale: size });
      this.rims.add({ ...at, scale: size * 0.96, light: one.light * 0.8 });
      for (let n = 0; n < BLADES; n += 1) {
        const angle = one.angle + (n / BLADES) * Math.PI * 2;
        this.blades.add({ ...at, angle, scale: size * 0.96 });
      }
      ends.set(one.y, Math.max(ends.get(one.y) ?? 0, one.x + one.radius * 0.8));
    }
    for (const [y, end] of ends) {
      const [from, to] = [along(x0), along(end)];
      for (let z = from - 0.5; z > to - 0.5; z -= 1) {
        this.branches.add({ z: Math.max(z, to + 0.5), y: up(y), light: 0.7 });
      }
    }
    return moving;
  }

  private readonly onShaft = new Batch(bead, 64, { grain: 0 });
  private readonly onAxle = new Batch(bead, 64, { grain: 0 });

  /** Puts a bead where each request is, and the answers beside them on their way back. */
  private beads(movers: Iterable<Mover>, wheelScale: number, height: number) {
    const [shaft, axle] = [this.onShaft.clear(), this.onAxle.clear()];
    const x0 = this.layout.parts[0]?.x ?? 0;
    const lane = Math.min(LANE, this.scale * 0.2);
    for (const { from, to, part, answer, large } of movers) {
      const way = this.path(from, to);
      if (way.length === 0) continue;
      let left = this.distance(from, to) * part;
      let at = way.at(-1)!;
      let level = way.length > 1 && way.at(-2)!.y === at.y;
      for (let n = 1; n < way.length; n += 1) {
        const [a, b] = [way[n - 1]!, way[n]!];
        const span = Math.hypot(b.x - a.x, b.y - a.y);
        if (left <= span) {
          const share = span ? left / span : 1;
          at = { x: near(a.x, b.x, share), y: near(a.y, b.y, share) };
          level = a.y === b.y;
          break;
        }
        left -= span;
      }
      const look = { accent: answer ? 0 : 1, light: large ? 5 : 3.4 };
      const pixels = large ? 26 : 17;
      if (level) {
        axle.add({
          ...look,
          scale: pixels / wheelScale,
          z: (x0 - at.x) / (wheelScale * RUN),
          y: (height / 2 - at.y + (answer ? -6 : 6)) / wheelScale,
        });
      } else {
        // In front of the shaft, where the view from above shows it a little lower.
        shaft.add({
          ...look,
          scale: pixels / this.scale,
          z: ((height / 2 - at.y) / this.scale - FRONT * Math.cos(NOD)) / RISE,
          x: (answer ? lane : -lane) / this.scale,
          y: FRONT,
        });
      }
    }
    return { shaft, axle };
  }
}
