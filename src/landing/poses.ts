/** Where the machine stands in each stage, and how far it has come apart. */
import { turnOf } from "../machine/turn";
import { FEATURES } from "./features";
import { all, type Box, boxIn, type Layout, one, type StageName } from "./layout";
import { clamp, mix, smooth } from "./motion";
import { CASING, CASING_NAMES, type CasingName } from "./pieces";
import { seat } from "./ranks";

/**
 * All of it in numbers, so that a pose half way between two others is a sum. Positions along the
 * shaft end in `Z`. The names without an ending are lights, from 0 for gone to 1.
 */
const REST = {
  yaw: 0,
  pitch: 0,
  roll: 0,
  /** Of the origin, from the corner of the window, and how long a unit is. */
  x: 0,
  y: 0,
  scale: 100,
  depth: 0.07,
  /** Of the light: the ball its shadows fall in, how dark they are, how bright all is. */
  middle: -1.2,
  radius: 3.4,
  shade: 1,
  gain: 1,

  rotor: 1,
  rotorZ: 0.1,
  coral: 1,
  /** The rim around the blades, and how far they stand off the hub. */
  rim: 0,
  spread: 0,
  shaft: 1,
  /** The shaft of the config with its rings: the first one's place, and the way to the next. */
  axle: 0,
  axleZ: -9,
  rings: 0,
  ringZ: -8,
  ringGap: 1.6,
  spindle: 0,
  spindleZ: -13,
  /** Whether pointing at a line of the list lights its part. */
  picks: 0,
  ...(Object.fromEntries(
    CASING_NAMES.flatMap((name) => [
      [name, "spare" in CASING[name] ? 0 : 1],
      [`${name}Z`, "spare" in CASING[name] ? -9 : 0],
    ]),
  ) as Record<CasingName | `${CasingName}Z`, number>),
};
export type Pose = typeof REST;
const NUMBERS = Object.keys(REST) as (keyof Pose)[];
const LIGHTS = new Set<string>([
  "rotor",
  "rim",
  "axle",
  "rings",
  "spindle",
  "picks",
  "shaft",
  ...CASING_NAMES,
]);

/** The casing pulled off along the shaft, both ways. */
const OPEN: Partial<Pose> = {
  bell: 0,
  housing: 0,
  stator: 0,
  volute: 0,
  motor: 0,
  foot: 0,
  shaft: 0,
  bellZ: 8,
  housingZ: -6.5,
  statorZ: -7.6,
  voluteZ: -9,
  motorZ: -10.5,
  footZ: -10.5,
};
/** The rotor out of the way of the shaft with the rings. */
const FITTED: Partial<Pose> = {
  ...OPEN,
  rotor: 0,
  rotorZ: 9,
  coral: 0,
  rings: 1,
  axle: 1,
  axleZ: 0,
  spindleZ: 13,
};

const pose = (...changes: Partial<Pose>[]): Pose => Object.assign({}, REST, ...changes) as Pose;

/** Moves a pose so that the point `up` over the shaft at `z` is seen at a place in the view. */
function aim(at: Pose, view: Box, { up = 0, z = 0, x = 0.5, y = 0.5 } = {}): Pose {
  const turn = turnOf(at.yaw, at.pitch, at.roll);
  const nearer = 1 - (turn[5] * up + turn[8] * z) * at.depth;
  at.x = view.x + view.width * x - (at.scale * (turn[3] * up + turn[6] * z)) / nearer;
  at.y = view.y + view.height * y + (at.scale * (turn[4] * up + turn[7] * z)) / nearer;
  return at;
}

/** Rotors in a line, one to each row of the ranking. */
export interface Line {
  yaw: number;
  pitch: number;
  scale: number;
  /** Of the first one, from the corner of the pin. */
  x: number;
  y: number;
  /** From one to the next along the shaft. */
  gap: number;
  /** Where on the rims the arcs begin: at the lower end of the side that faces the reader. */
  start: number;
}

function lineUp({ wide, width, stage }: Layout): Line {
  const { pin, view } = stage("speed");
  const list = boxIn(pin, one("[data-ranking]"));
  const count = seat();
  if (wide) {
    const [yaw, scale, column] = [-1.2, view.height / 2.3, list.width / count];
    return {
      yaw,
      pitch: 0.07,
      scale,
      start: -1.05,
      x: list.x + column / 2,
      y: view.y + view.height / 2 + 8,
      gap: column / (scale * Math.sin(1.2)),
    };
  }
  const row = list.height / count;
  const small = width < 380;
  const scale = Math.min(width * (small ? 0.212 : 0.235), row * 1.55);
  // Seen flatter where the rows are low, so that no rotor covers the rim of the one behind it.
  const pitch = -Math.acos(clamp((row / scale) * 0.575 - 0.135, 0.24, 0.46));
  return {
    yaw: 0,
    pitch,
    scale,
    start: -2.9,
    x: width * (small ? 0.245 : 0.265),
    y: list.y + row / 2 + 2,
    gap: row / (scale * Math.sin(-pitch)),
  };
}

/** The stacks of washers, one over each number. */
export interface Stacks {
  /** Their middles, and the height they stand at, from the corner of the pin. */
  x: number[];
  y: number;
  /** The radius of a washer, and the way up from one to the next on the screen. */
  radius: number;
  pitch: number;
}
export const STACK_PITCH = -1.25;

function stackUp({ wide, stage }: Layout, cellHeight: number, most: number): Stacks {
  const { pin, view } = stage("memory");
  const columns = all("[data-stacks] li").map((element) => boxIn(pin, element));
  const radius = Math.min(columns[0].width * 0.44, wide ? 74 : 40);
  return {
    x: columns.map(({ x, width }) => x + width / 2),
    y: view.y + view.height - radius * 0.34 - 4,
    radius,
    pitch: Math.min(cellHeight, (view.height - 26) / (most + 1)),
  };
}

/** Everything apart, one part beside each line of the list. */
function takeApart({ wide, width, stage }: Layout): Pose {
  const { pin, view } = stage("parts");
  const list = boxIn(pin, one("[data-parts]"));
  const lines = all("[data-part]").map((element) => boxIn(pin, element));
  const count = lines.length;
  const away = Object.fromEntries(CASING_NAMES.map((name) => [name, 0]));
  const at = pose(OPEN, away, { rim: 1, picks: 1, depth: 0, middle: 0, radius: 7, spindleZ: 13 });
  let step: number;
  if (wide) {
    step = list.width / count;
    const scale = Math.min(view.height / 3.7, step / 1.56);
    Object.assign(at, { yaw: -1.08, pitch: 0.1, scale, gain: 1.2, shade: 0.5 });
    at.x = list.x + list.width / 2;
    // In the middle, or lower where that is far from the names.
    at.y = view.y + Math.max(view.height / 2 + scale * 0.2, view.height - scale * 2);
  } else {
    step = list.height / count;
    const scale = Math.min(width * 0.152, step * 0.92);
    Object.assign(at, { yaw: 0, pitch: -1, scale, gain: 1.4, shade: 0.4 });
    at.x = width * 0.245;
    at.y = list.y + list.height / 2;
  }
  const gap = step / (at.scale * Math.sin(wide ? 1.08 : 1));
  FEATURES.forEach(({ part }, k) => {
    const z = ((count - 1) / 2 - k) * gap;
    if (part === "rotor") at.rotorZ = z;
    else Object.assign(at, { [part]: 1, [`${part}Z`]: z - CASING[part].middle });
  });
  return at;
}

export interface Plan {
  poses: Record<StageName, Pose>;
  line: Line;
  stacks: Stacks;
}

export function plan(layout: Layout, cellHeight: number, mostWashers: number): Plan {
  const { wide, width } = layout;
  const line = lineUp(layout);
  const stacks = stackUp(layout, cellHeight, mostWashers);
  const { hero, threads, upgrade, config, play, here, end } = Object.fromEntries(
    layout.stages.map((stage) => [stage.name, stage.view]),
  ) as Record<StageName, Box>;

  const speed = pose(OPEN, line, {
    depth: 0,
    rim: 1,
    shade: 0.25,
    gain: 1.2,
    middle: 0,
    radius: 1.3,
  });
  speed.rotorZ = 0;
  const memory = pose(OPEN, {
    pitch: STACK_PITCH,
    depth: 0,
    rotor: 0,
    scale: stacks.radius,
    x: stacks.x[0],
    y: stacks.y,
  });
  const poses = wide
    ? {
        hero: aim(
          pose({
            yaw: -0.62,
            pitch: 0.15,
            scale: Math.min(hero.width * 0.36, hero.height * 0.345),
          }),
          hero,
          { up: 0.06, z: -0.5, x: 0.555 },
        ),
        threads: aim(
          pose(OPEN, {
            yaw: -0.3,
            pitch: 0.14,
            spread: 0.42,
            shaft: 0.8,
            radius: 2,
            middle: -0.4,
            scale: Math.min(threads.height, threads.width) * 0.345,
          }),
          threads,
        ),
        upgrade: aim(
          pose(OPEN, {
            yaw: -0.92,
            pitch: 0.16,
            depth: 0.02,
            scale: upgrade.height / 2.55,
            spindle: 1,
            spindleZ: 0,
            rim: 1,
            coral: 0,
            radius: 5,
            middle: 0,
            shade: 0.8,
          }),
          upgrade,
          { z: 0.1, x: 0.4, y: 0.54 },
        ),
        config: aim(
          pose(FITTED, {
            yaw: -0.9,
            pitch: 0.22,
            depth: 0.04,
            radius: 3.8,
            middle: 0,
            ringZ: 1.7,
            ringGap: 1.75,
            shade: 0.8,
            gain: 1.1,
            scale: Math.min(config.height / 2.5, config.width / 4.6),
          }),
          config,
          { z: -0.1, y: 0.52 },
        ),
        play: aim(
          pose(FITTED, {
            yaw: -0.98,
            pitch: 0.2,
            depth: 0.03,
            radius: 4.4,
            middle: 0,
            ringZ: 2.3,
            ringGap: 2.3,
            shade: 0.8,
            gain: 1.1,
            scale: Math.min(play.height / 2.35, width / 7),
          }),
          play,
          { z: -0.1, y: 0.53 },
        ),
        here: aim(
          pose({ yaw: 0.82, pitch: 0.2, scale: Math.min(here.width * 0.3, here.height * 0.29) }),
          here,
          { up: 0.05, z: -1.35, x: 0.47, y: 0.52 },
        ),
        end: aim(
          pose({
            yaw: -0.12,
            pitch: 0.05,
            depth: 0.1,
            scale: Math.min(end.width * 0.42, end.height * 0.4),
          }),
          end,
          { z: 0.3, x: 0.52, y: 0.54 },
        ),
      }
    : {
        hero: aim(
          pose({
            yaw: -0.55,
            pitch: 0.15,
            scale: Math.min(hero.width * 0.345, hero.height / 2.95),
          }),
          hero,
          { up: 0.12, z: -0.4, x: 0.53 },
        ),
        threads: aim(
          pose(OPEN, {
            yaw: -0.3,
            pitch: 0.16,
            gain: 1.25,
            spread: 0.42,
            shaft: 0.8,
            radius: 2,
            middle: -0.4,
            scale: Math.min(threads.height, threads.width * 0.98) * 0.345,
          }),
          threads,
        ),
        upgrade: aim(
          pose(OPEN, {
            yaw: -0.86,
            pitch: 0.2,
            depth: 0.02,
            spindle: 1,
            spindleZ: 0,
            rim: 1,
            coral: 0,
            radius: 5,
            middle: 0,
            shade: 0.8,
            scale: Math.min(upgrade.height / 2.4, upgrade.width * 0.41),
          }),
          upgrade,
          { z: 0.1, y: 0.52 },
        ),
        config: aim(
          pose(FITTED, {
            yaw: -0.92,
            pitch: 0.2,
            depth: 0.03,
            ringZ: 1.35,
            ringGap: 1.4,
            radius: 3.4,
            middle: 0,
            shade: 0.7,
            gain: 1.4,
            scale: Math.min(config.height / 2.25, config.width / 3.9),
          }),
          config,
          { z: -0.05, y: 0.52 },
        ),
        play: aim(
          pose(FITTED, {
            yaw: -0.95,
            pitch: 0.24,
            depth: 0.03,
            ringZ: 1.7,
            ringGap: 1.72,
            radius: 3.8,
            middle: 0,
            shade: 0.7,
            gain: 1.4,
            scale: Math.min(play.height / 2.3, play.width / 4.1),
          }),
          play,
          { z: -0.05, y: 0.52 },
        ),
        here: aim(
          pose({
            yaw: 0.66,
            pitch: 0.2,
            gain: 1.35,
            scale: Math.min(here.width * 0.29, here.height / 3.7),
          }),
          here,
          { up: 0.1, z: -1.1, x: 0.47 },
        ),
        end: aim(
          pose({
            yaw: -0.08,
            pitch: 0.05,
            depth: 0.1,
            scale: Math.min(end.width * 0.345, end.height / 3),
          }),
          end,
          { up: 0.1, z: 0.3 },
        ),
      };
  if (wide) {
    // The bell keeps clear of the headline.
    const headline = all("h1, .text p", layout.stage("hero").pin).map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().right;
    });
    const { x, scale } = poses.hero;
    poses.hero.x += Math.max(0, Math.max(...headline) + width * 0.04 - (x - scale * 1.39));
  }
  return { poses: { ...poses, speed, memory, parts: takeApart(layout) }, line, stacks };
}

/**
 * The pose on the way from one to the next. Parts leave by sliding off the shaft, so they stay lit
 * until they are gone, and the ones that come are lit before they arrive.
 */
export function between(from: Pose, to: Pose, way: number): Pose {
  const along = smooth((way - 0.12) / 0.76);
  const leaves = smooth((way - 0.5) / 0.32);
  const comes = smooth((way - 0.08) / 0.28);
  // A dark shaft would cut through what it passes, so it leaves first and comes last.
  const shaftLeaves = smooth((way - 0.12) / 0.25);
  const shaftComes = smooth((way - 0.55) / 0.25);
  const now = { ...from };
  for (const name of NUMBERS) {
    const [out, back] = name === "shaft" ? [shaftLeaves, shaftComes] : [leaves, comes];
    const isLight = LIGHTS.has(name) && from[name] !== to[name];
    now[name] = mix(from[name], to[name], isLight ? (to[name] < from[name] ? out : back) : along);
  }
  return now;
}
