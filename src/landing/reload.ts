/** The long shaft and the one that takes its place while the rotor turns. */
import { one } from "./layout";
import { calm } from "../machine/clock";
import { count } from "./rates";
import { pump, still } from "./pump";

const STIFFNESS = 26;
const DAMPING = 8.6;

/** How many shafts have come in, which moves on a spring to a whole number. */
export const change = { at: 0, speed: 0, to: 0 };

export function advanceChange(seconds: number): void {
  if (still()) {
    change.at = change.to;
    change.speed = 0;
    return;
  }
  const steps = 4;
  for (let k = 0; k < steps; k++) {
    const pull = (change.to - change.at) * STIFFNESS - change.speed * DAMPING;
    change.speed += (pull * seconds) / steps;
    change.at += (change.speed * seconds) / steps;
  }
}

export const changing = (): boolean =>
  Math.abs(change.to - change.at) > 0.001 || Math.abs(change.speed) > 0.001;

const turns = one("[data-turns]");
let told = "";

/** Says that the rotor never stopped. Only called while it is on the screen. */
export function tellTurns(): void {
  const text = still()
    ? "the rotor would keep turning."
    : `${count(Math.floor(pump.turns))} turns since you opened this page, and still turning.`;
  if (text === told) return;
  told = text;
  turns.textContent = text;
}

export function setUpReload(changed: () => void): void {
  const button = one("[data-reload]");
  let shown = false;
  const swap = (): void => {
    shown = true;
    change.to += 1;
    changed();
  };
  button.addEventListener("click", swap);
  // The first one comes by itself, for a reader who scrolls past the button.
  const sight = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      sight.disconnect();
      if (!calm.matches) setTimeout(() => shown || swap(), 700);
    },
    { threshold: 0.9 },
  );
  sight.observe(button);
}
