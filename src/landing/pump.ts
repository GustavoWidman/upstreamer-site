/** The rotor of the machine: how fast it turns, and who turns it. */
import { calm } from "../machine/clock";
import { clamp, share, TAU } from "./motion";

/** A turn each second: one turn is what upstreamer answers in that time. */
export const IDLE = TAU;
const FASTEST = 70;
/** Seconds in which most of what a push added is gone. */
const COASTS = 1.5;

/** A hand on a rotor. */
export interface Hold {
  /** How far it has turned the rotor since the last picture. */
  take(): number;
}

export const pump = {
  angle: 0.35,
  speed: IDLE,
  /** All the way it has turned since the page opened, in turns. */
  turns: 0,
  hold: null as Hold | null,
  /** A race moves the rotor instead. */
  driven: false,
  stopped: false,
};

/** Nothing moves by itself: the reader asked for that, here or in the system. */
export const still = (): boolean => pump.stopped || calm.matches;

/** Adds to the speed: a kick, the scrolling page, a passing pointer. */
export function push(speed: number): void {
  if (still() || pump.hold || pump.driven) return;
  pump.speed = clamp(pump.speed + speed, -FASTEST, FASTEST);
}

/** Lets go of the rotor at a speed. */
export function release(speed: number): void {
  pump.hold = null;
  pump.speed = clamp(speed, -FASTEST, FASTEST);
}

/** Moves the rotor on and returns how far it went. */
export function advance(seconds: number): number {
  if (pump.driven) return 0;
  if (!pump.hold) {
    const idle = still() ? 0 : IDLE;
    pump.speed = still() ? 0 : pump.speed + (idle - pump.speed) * share(seconds, COASTS);
  }
  const way = pump.hold ? pump.hold.take() : pump.speed * seconds;
  if (pump.hold) pump.speed = clamp(way / seconds, -FASTEST, FASTEST);
  pump.angle += way;
  pump.turns += Math.abs(way) / TAU;
  return way;
}
