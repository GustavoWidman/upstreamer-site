/** A request on its way along the shaft of the running config, and what each step does with it. */
import { rings, runs } from "./fitting";
import { all, one } from "./layout";
import { clamp, mix } from "./motion";
import { still } from "./pump";
import type { Answer, Ask, Step } from "./states";

/** A light going along the shaft. */
interface Pulse {
  from: number;
  to: number;
  /** From 0 to 1, and a little on while it fades. */
  way: number;
  seconds: number;
  passes(z: number): void;
  arrives(): void;
}

let pulse: Pulse | null = null;

export function send(from: number, to: number, speed: number, on: Partial<Pulse> = {}): void {
  const seconds = Math.abs(from - to) / speed;
  pulse = { from, to, way: 0, seconds, passes() {}, arrives() {}, ...on };
}

const FADES = 0.25;

export function advancePulse(seconds: number): boolean {
  if (!pulse) return false;
  const before = pulse.way;
  pulse.way += seconds / pulse.seconds;
  pulse.passes(mix(pulse.from, pulse.to, clamp(pulse.way)));
  if (before < 1 && pulse.way >= 1) pulse.arrives();
  if (pulse && pulse.way > 1 + FADES) pulse = null;
  return true;
}

export const light = (): { z: number; width: number; strength: number } | undefined =>
  pulse
    ? {
        z: mix(pulse.from, pulse.to, clamp(pulse.way)),
        width: 0.34,
        strength: 1.5 * clamp(1 - (pulse.way - 1) / FADES),
      }
    : undefined;

const trace = one("[data-trace]");
const WAITS: Record<Step, string> = {
  limit: "waits for /api/*",
  proxy: "waits for /api/*",
  files: "takes the rest",
};

function write(row: string, says: string, state = ""): void {
  const line = one(`[data-row="${row}"]`, trace);
  line.className = state;
  one("span", line).textContent = says;
}

/** Forgets the last request and names what the running config has. */
export function rest(): void {
  pulse = null;
  for (const ring of rings) ring.glows = false;
  for (const button of all("[data-ask]")) button.classList.remove("sent");
  for (const { step } of rings) {
    write(step, runs().steps.includes(step) ? WAITS[step] : "not in the config");
  }
  write("nobody", "");
}

/** Where the rings stand, for the light to pass them. */
export interface Shaft {
  first: number;
  gap: number;
}

export function setUpAsking(shaft: () => Shaft, changed: () => void): void {
  rest();
  for (const button of all("[data-ask]")) {
    button.addEventListener("click", () => {
      const answer = runs().state.answers?.[button.dataset.ask as Ask];
      if (!answer) return;
      rest();
      button.classList.add("sent");
      go(answer, shaft());
      changed();
    });
  }
}

function go({ steps, nobody }: Answer, { first, gap }: Shaft): void {
  const seats = runs().steps;
  const at = (step: Step): number => first - seats.indexOf(step) * gap;
  const told = new Set<Step>();
  const tell = ({ step, says, answers }: Answer["steps"][number]): void => {
    if (told.has(step)) return;
    told.add(step);
    write(step, says, answers ? "answered" : "passed");
    for (const ring of rings) if (ring.step === step) ring.glows = answers;
  };
  const arrives = (): void => {
    steps.forEach(tell);
    for (const step of seats) if (!told.has(step)) write(step, "never gets here");
    if (nobody) write("nobody", nobody, "answered");
  };
  if (still()) {
    arrives();
    return;
  }
  const last = steps.at(-1);
  const end = last && !nobody ? at(last.step) : first - (seats.length + 0.4) * gap;
  send(first + 1, end, 5.2, {
    passes(z) {
      for (const one of steps) if (z <= at(one.step) + 0.1) tell(one);
    },
    arrives,
  });
}
