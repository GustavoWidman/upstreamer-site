/** The line of the list a reader points at, and the part of the machine that lights up with it. */
import { all } from "./layout";
import { mix, share } from "./motion";
import type { PieceName } from "./pieces";
import { still } from "./pump";

const lines = all("[data-part]");
let picked: string | undefined;

const glow: Partial<Record<string, number>> = {};
let dimmed = 0;

/** How coral a part is, from 0 to 1. */
export const glowOf = (part: PieceName): number => glow[part] ?? 0;
/** The others step back while one is lit. */
export const lightOf = (part: PieceName): number => 1 - 0.5 * dimmed * (1 - glowOf(part));
export const anyPicked = (): number => dimmed;

export function advancePicks(seconds: number): boolean {
  const soon = still() ? 1 : share(seconds, 0.12);
  let moving = false;
  for (const { dataset } of lines) {
    const part = dataset.part ?? "";
    const goal = part === picked ? 1 : 0;
    const before = glow[part] ?? 0;
    glow[part] = mix(before, goal, soon);
    moving ||= Math.abs(goal - before) > 0.004;
  }
  dimmed = mix(dimmed, picked ? 1 : 0, soon);
  return moving;
}

export function setUpPicks(changed: () => void): void {
  const pick = (part?: string): void => {
    picked = part;
    for (const line of lines) line.classList.toggle("lit", line.dataset.part === part);
    changed();
  };
  for (const line of lines) {
    const { part } = line.dataset;
    const leave = (): void => (picked === part ? pick() : undefined);
    line.addEventListener("pointerenter", () => pick(part));
    line.addEventListener("pointerleave", leave);
    line.addEventListener("focusin", () => pick(part));
    line.addEventListener("focusout", leave);
  }
}
