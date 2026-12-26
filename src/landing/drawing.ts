/** Draws the machine as the page has it at this moment. */
import type { Solid } from "../machine/geometry";
import * as parts from "../machine/parts";
import { Batch, turnOf, type View, type Words } from "../machine/renderer";
import { openStage } from "../machine/scene";
import { light } from "./asking";
import { rings } from "./fitting";
import { clamp, TAU } from "./motion";
import { anyPicked, glowOf, lightOf } from "./picks";
import { CASING_NAMES, type CasingName } from "./pieces";
import { type Line, type Pose, STACK_PITCH, type Stacks } from "./poses";
import { IDLE, pump, still } from "./pump";
import { rotors, startsAt } from "./ranks";
import { change } from "./reload";

export interface Moment {
  pose: Pose;
  /** Whether the rim of the rotor shows its rate. */
  measures: boolean;
  /** The rotors of the ranking after the first, while any of them is in the window. */
  line?: { at: Line; y: number };
  /** The washers, how far their fall has come, and how much each stack weighs. */
  stacks?: { at: Stacks; y: number; fallen: number; weights: number[] };
  words: Words[];
}

const { axle, hub, rotorBlade, shaft, shroud, spindle, washer } = parts;
const MADE: Record<CasingName, () => Solid> = parts;

const SEEN = 0.02;
/** From one shaft to the one that follows it in. */
const SHAFT_LENGTH = 15;
/** The blades of the rotors in the ranking, whatever this computer has. */
const SEVEN = 7;

export interface Drawing {
  wake(): void;
}

/**
 * Starts drawing in `box`. `moment` moves the page on by the seconds that passed and says what
 * there is to draw and whether more is coming.
 */
export function startDrawing(
  box: HTMLElement,
  blades: number,
  cell: () => [number, number],
  moment: (seconds: number) => { now: Moment; moves: boolean },
): Drawing {
  const bladeOfMany = (): Solid => rotorBlade(blades);
  const bladeOfSeven = (): Solid => rotorBlade(SEVEN);
  const casing = CASING_NAMES.map((name) => ({ name, batch: new Batch(MADE[name]) }));
  const one = {
    axle: new Batch(axle),
    hub: new Batch(hub),
    blade: new Batch(bladeOfMany, blades, { hubward: 1 }),
    shroud: new Batch(shroud),
    shaft: new Batch(shaft),
    spindle: new Batch(spindle, 2),
  };
  const line = {
    hub: new Batch(hub, rotors.length),
    blade: new Batch(bladeOfSeven, rotors.length * SEVEN, { hubward: 1 }),
    shroud: new Batch(shroud, rotors.length),
  };
  const washers = new Map<number, Batch>();

  function drawMachine(pose: Pose, measures: boolean): View {
    for (const { batch } of casing) batch.clear();
    for (const batch of Object.values(one)) batch.clear();
    for (const { name, batch } of casing) {
      const strength = pose[name] * (1 - pose.picks + pose.picks * lightOf(name));
      if (strength < SEEN) continue;
      batch.add({ z: pose[`${name}Z`], light: strength, accent: pose.picks * glowOf(name) });
    }
    const { angle } = pump;
    if (pose.shaft > SEEN) one.shaft.add({ angle, light: pose.shaft });
    if (pose.axle > SEEN) one.axle.add({ angle, z: pose.axleZ, light: pose.axle * 0.9 });
    if (pose.rotor > SEEN) {
      const strength = pose.rotor * (1 - pose.picks + pose.picks * lightOf("rotor"));
      const picked = pose.picks * anyPicked();
      const accent = pose.coral * (1 - picked) + glowOf("rotor") * picked;
      const z = pose.rotorZ;
      one.hub.add({ angle, z, light: strength });
      for (let k = 0; k < blades; k++) {
        const at = angle + (k * TAU) / blades;
        one.blade.add({ angle: at, z, radius: pose.spread, accent, light: strength });
      }
      if (pose.rim > SEEN) {
        const [{ lit }] = rotors;
        const rim = measures ? { from: startsAt(), reach: lit * TAU } : undefined;
        one.shroud.add({ angle, z, accent, light: strength * pose.rim, rim });
      }
    }
    if (pose.spindle > SEEN) {
      const first = Math.floor(change.at);
      for (const k of [first, first + 1]) {
        // The newest shaft is coral, and loses it to the one that pushes it out.
        const left = k === change.to ? 0 : change.at - k;
        const accent = k > 0 ? clamp(1 - left * 5) : 0;
        const z = pose.spindleZ + (change.at - k) * SHAFT_LENGTH;
        one.spindle.add({ angle, z, accent, light: pose.spindle });
      }
    }
    for (const ring of rings) {
      const strength = pose.rings * ring.light;
      if (strength < SEEN) continue;
      const out = 1 - ring.light;
      const batch = casing.find(({ name }) => name === ring.step)?.batch;
      batch?.clear().add({
        angle: ring.step === "proxy" ? TAU / 4 : 0.1,
        z: pose.ringZ - ring.seat * pose.ringGap - out * 1.6,
        scale: 1 + out * 0.25,
        accent: 1,
        light: strength * (0.86 + 0.5 * ring.glow),
      });
    }
    return {
      turn: turnOf(pose.yaw, pose.pitch, pose.roll),
      centre: [pose.x, pose.y],
      scale: pose.scale,
      depth: pose.depth,
      batches: [...casing.map(({ batch }) => batch), ...Object.values(one)],
      shadow: { middle: [0, 0, pose.middle], radius: pose.radius, strength: pose.shade },
      gain: pose.gain,
      pulse: light(),
    };
  }

  function drawLine({ at, y }: NonNullable<Moment["line"]>): View {
    for (const batch of [line.hub, line.blade, line.shroud]) batch.clear();
    rotors.forEach(({ angle, lit, light: strength, place }, k) => {
      if (!k || strength < SEEN) return;
      const z = -place * at.gap;
      line.hub.add({ angle, z, light: strength * 0.92 });
      for (let j = 0; j < SEVEN; j++) {
        line.blade.add({ angle: angle + (j * TAU) / SEVEN, z, light: strength * 0.4 });
      }
      line.shroud.add({ angle, z, light: strength, rim: { from: at.start, reach: lit * TAU } });
    });
    return {
      turn: turnOf(at.yaw, at.pitch),
      centre: [at.x, at.y + y],
      scale: at.scale,
      batches: [line.hub, line.blade, line.shroud],
      gain: 1.15,
    };
  }

  function drawStacks({ at, y, fallen, weights }: NonNullable<Moment["stacks"]>): View {
    const { radius, x } = at;
    const up = at.pitch / radius / Math.sin(-STACK_PITCH);
    const thickness = Math.round(up * 0.86 * 50) / 50;
    let batch = washers.get(thickness);
    if (!batch) {
      batch = new Batch(() => washer(thickness), 0, { grain: 0 });
      washers.set(thickness, batch);
    }
    batch.clear();
    const most = Math.max(...weights) / weights[0];
    for (const [column, weight] of weights.entries()) {
      const count = weight / weights[0];
      for (let k = 0; k < count; k++) {
        // All fall at one rate, so a higher stack takes longer.
        const landed = clamp((fallen - (k / most) * 0.82) / 0.16);
        if (landed <= 0) break;
        const whole = Math.min(1, count - k);
        const off = Math.sin(k * 12.9 + column * 4.1);
        const shaded = column && k % 2 ? 0.42 : 1;
        batch.add({
          angle: off * 3,
          z: (k + whole / 2) * up + (1 - landed) ** 2 * 9,
          accent: column ? 0 : 1,
          light: Math.min(1, landed * 3) * shaded * (0.94 + 0.06 * off) * (whole < 1 ? 0.8 : 1),
          x: (x[column] - x[0]) / radius + off * 0.06,
        });
      }
    }
    return {
      turn: turnOf(0, STACK_PITCH),
      centre: [x[0], at.y + y],
      scale: radius,
      batches: [batch],
      gain: 1.9,
    };
  }

  return openStage(box, {
    cell,
    frame({ renderer }, seconds) {
      const { now, moves } = moment(seconds);
      const views: View[] = [];
      if (now.line) views.push(drawLine(now.line));
      if (now.stacks) views.push(drawStacks(now.stacks));
      views.push(drawMachine(now.pose, now.measures));
      // Past half a gap between two blades in one picture, the eye sees a disc.
      const gaps = (Math.max(0, Math.abs(pump.speed) - IDLE) / 60 / TAU) * blades;
      renderer.draw(views, {
        words: now.words,
        share: still() ? 1 : clamp(1.1 - gaps * 1.1, 0.3, 1),
      });
      return moves;
    },
  });
}
