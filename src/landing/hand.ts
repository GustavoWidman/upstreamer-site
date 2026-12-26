/** A hand on the rotors: it holds one at the point it grabbed, and can throw it. */
import type { Turn } from "../machine/turn";
import { clamp, mix, TAU, turnTo } from "./motion";
import { pump, push, release } from "./pump";

/** The plane a rotor turns in, as it lies on the screen. */
export interface Plane {
  turn: Turn;
  /** Of the origin of the machine, in the window. */
  x: number;
  y: number;
  scale: number;
  depth: number;
  /** Where on the shaft the plane is. */
  z: number;
  /** How fast this rotor turns beside the pump. */
  ratio: number;
}

/** Where a pointer meets a plane: its angle about the shaft, and how far from it. */
function meet({ turn, x, y, scale, depth, z }: Plane, event: PointerEvent): [number, number] {
  const nearer = 1 - turn[8] * z * depth;
  const right = (event.clientX - x) / scale - (turn[6] * z) / nearer;
  const up = (y - event.clientY) / scale - (turn[7] * z) / nearer;
  const size = turn[0] * turn[4] - turn[1] * turn[3];
  const a = (right * turn[4] - up * turn[3]) / size;
  const b = (up * turn[0] - right * turn[1]) / size;
  return [Math.atan2(b, a), Math.hypot(a, b)];
}

const nearest = (planes: Plane[], event: PointerEvent): Plane =>
  planes.reduce((best, plane) => (meet(plane, event)[1] < meet(best, event)[1] ? plane : best));

/** A flick leaves at the most it had within this time, in milliseconds. */
const RECENT = 170;
/** A hand that has rested this long lets go of a rotor that stands. */
const RESTED = 90;

/** Lets a reader turn what is seen in `element`. A finger moving up or down scrolls instead. */
export function turnByHand(element: HTMLElement, planes: () => Plane[], grabbed: () => void): void {
  let held: ((event: PointerEvent) => void) | null = null;
  let letGo = (): void => {};
  let brushed: number | null = null;

  element.addEventListener("pointerdown", (event) => {
    if (event.button || pump.hold) return;
    grabbed();
    const plane = nearest(planes(), event);
    const ratio = Math.max(0.03, plane.ratio);
    let [angle] = meet(plane, event);
    let [owed, speed, last] = [0, 0, performance.now()];
    const past: { time: number; speed: number }[] = [];
    pump.hold = {
      take() {
        const way = owed;
        owed = 0;
        return way;
      },
    };
    held = (moved) => {
      const [now, radius] = meet(plane, moved);
      // Close to the shaft a small move is a large angle.
      const way = (turnTo(angle, now) * clamp(radius / 0.3)) / ratio;
      const time = performance.now();
      const passed = Math.max(4, time - last) / 1000;
      [angle, last] = [now, time];
      owed += way;
      speed = mix(speed, way / passed, 0.45);
      past.push({ time, speed });
      if (past.length > 24) past.shift();
    };
    letGo = () => {
      const time = performance.now();
      const best = past
        .filter((one) => time - one.time < RECENT)
        .reduce((most, one) => (Math.abs(one.speed) > Math.abs(most) ? one.speed : most), 0);
      release(time - last > RESTED ? 0 : best * 1.15);
    };
    element.setPointerCapture(event.pointerId);
    element.classList.add("held");
  });
  element.addEventListener("pointermove", (event) => {
    if (held) {
      for (const each of event.getCoalescedEvents?.() ?? [event]) held(each);
      return;
    }
    // A mouse that passes brushes the blades along.
    if (event.pointerType !== "mouse") return;
    const [angle, radius] = meet(nearest(planes(), event), event);
    if (brushed !== null && radius < 1.2) {
      push(clamp(turnTo(brushed, angle), -TAU / 10, TAU / 10) * radius * 1.6);
    }
    brushed = angle;
  });
  element.addEventListener("pointerleave", () => (brushed = null));
  const drop = (): void => {
    if (!held) return;
    held = null;
    element.classList.remove("held");
    letGo();
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
    element.addEventListener(type, drop);
  }
}
