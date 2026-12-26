/**
 * The config a visitor takes apart. Each state of the file has upstreamer's own answer. The machine
 * follows only configs that compile: after one that does not, it keeps running the last that did.
 */
import { all, one } from "./layout";
import { mix, share } from "./motion";
import { still } from "./pump";
import { type ConfigState, stateOf, type Step, STEPS } from "./states";

const states: (ConfigState | null)[] = JSON.parse(one("[data-states]").dataset.states ?? "[]");
const file = one("[data-file]");
const says = one("[data-says]", file);
const kept = one("[data-kept]", file);
const misspell = one("[data-misspell]", file);
const spelt = one("[data-spelt]", file);
const open = one<HTMLAnchorElement>("[data-open]", file);
const blocks = all("[data-step]", file);

const written = new Set<Step>(STEPS);
let misspelt = false;
let running: { steps: Step[]; state: ConfigState } = { steps: [...STEPS], state: stateFor(STEPS) };

function stateFor(steps: readonly Step[]): ConfigState {
  const state = states[stateOf([...steps], misspelt && steps.includes("proxy"))];
  if (!state) throw new Error(`the page has no answer for ${steps.join(", ") || "no steps"}`);
  return state;
}

/** What the machine runs, which is not what the file says while that has a mistake. */
export const runs = (): typeof running => running;

interface Ring {
  step: Step;
  light: number;
  /** Its place on the shaft, counted from the front. */
  seat: number;
  /** Lit for a moment, when it answers or is touched. */
  glow: number;
  glows: boolean;
}

export const rings: Ring[] = STEPS.map((step, seat) => ({
  step,
  light: 1,
  seat,
  glow: 0,
  glows: false,
}));

export function advanceRings(seconds: number): boolean {
  const soon = still() ? 1 : share(seconds, 0.13);
  let moving = false;
  for (const ring of rings) {
    const seat = running.steps.indexOf(ring.step);
    const goal = seat < 0 ? { light: 0, seat: ring.seat } : { light: 1, seat };
    moving ||= Math.abs(goal.light - ring.light) + Math.abs(goal.seat - ring.seat) > 0.004;
    ring.light = mix(ring.light, goal.light, soon);
    ring.seat = mix(ring.seat, goal.seat, soon);
    ring.glow = mix(ring.glow, ring.glows ? 1 : 0, soon);
  }
  return moving;
}

function show(): void {
  const state = stateFor(STEPS.filter((step) => written.has(step)));
  spelt.textContent = misspelt ? "balence" : "balance";
  for (const block of blocks) {
    const inside = written.has(block.dataset.step as Step);
    block.classList.toggle("out", !inside);
    one("button", block).setAttribute("aria-pressed", String(inside));
  }
  misspell.setAttribute("aria-pressed", String(misspelt));
  misspell.toggleAttribute("disabled", !written.has("proxy"));
  says.textContent = state.says;
  says.classList.toggle("bad", !state.answers);
  kept.hidden = Boolean(state.answers);
  open.href = state.link;
  const lines = all(".line", file).filter((line) => line.offsetParent);
  lines.forEach((line, k) => line.classList.toggle("wrong", k + 1 === state.line));
  if (state.answers) running = { steps: STEPS.filter((step) => written.has(step)), state };
}

export function setUpFitting(changed: () => void): void {
  for (const block of blocks) {
    // The whole block answers a press, except one that ends a selection of its text.
    block.addEventListener("click", () => {
      if (!window.getSelection()?.isCollapsed) return;
      const step = block.dataset.step as Step;
      if (!written.delete(step)) written.add(step);
      show();
      changed();
    });
  }
  misspell.addEventListener("click", () => {
    misspelt = !misspelt;
    show();
    changed();
  });
}
