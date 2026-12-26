/**
 * The front page in motion. Scrolling moves the machine from one stage to the next, and what a
 * reader does in a stage moves the machine there. Every control works without the machine too.
 */
import { calm, createClock } from "../machine/clock";
import type { Words } from "../machine/renderer";
import { turnOf } from "../machine/turn";
import { advancePulse, rest, setUpAsking } from "./asking";
import type { Drawing, Moment } from "./drawing";
import { advanceRings, setUpFitting } from "./fitting";
import { type Plane, turnByHand } from "./hand";
import { setUpHello } from "./hello";
import {
  all,
  type Layout,
  measure,
  one,
  pinTop,
  placeOf,
  type Stage,
  type StageName,
} from "./layout";
import { clamp, mix, share } from "./motion";
import { advancePicks, setUpPicks } from "./picks";
import { between, type Plan, plan, type Pose } from "./poses";
import { advance, pump, push, still } from "./pump";
import { advanceRanks, endRace, racing, rotors, setUpRanks, startAt } from "./ranks";
import { advanceChange, changing, setUpReload, tellTurns } from "./reload";

const COPIED = 34;
const SCROLLED = 0.022;
/** Seconds the eye of the machine is behind the page. A phone tells its scroll position in steps. */
const BEHIND = matchMedia("(pointer: coarse)").matches ? 0.09 : 0.045;
/** Stages whose machine belongs to their lines and goes along with them. */
const ATTACHED = new Set<StageName>(["speed", "memory", "parts"]);

const box = one("#machine");
const weights: number[] = JSON.parse(one("[data-weights]").dataset.weights ?? "[]");
const cpus = navigator.hardwareConcurrency || 0;
const blades = cpus ? clamp(cpus, 4, 16) : 9;

let layout: Layout;
let scene: Plan;
let cell: [number, number] = [5, 10];
let pose: Pose;
let scroll = window.scrollY;
let heard = window.scrollY;
let fallen = 0;
let drawing: Drawing | undefined;

function lay(): void {
  layout = measure();
  cell = layout.wide ? [6, 12] : [5, 10];
  scene = plan(layout, cell[1], Math.max(...weights) / weights[0]);
  startAt(scene.line.start);
}

/** How far the machine of a stage has moved with its pin. */
function shiftOf(stage: Stage): number {
  if (ATTACHED.has(stage.name)) return pinTop(stage, scroll);
  return clamp(stage.from - scroll, -stage.over, 0);
}
const poseOf = (stage: Stage): Pose => {
  const at = scene.poses[stage.name];
  return { ...at, y: at.y + shiftOf(stage) };
};

/** Moves everything on by the seconds that passed. */
function moment(seconds: number): { now: Moment; moves: boolean } {
  const page = window.scrollY;
  const scrolled = page - heard;
  heard = page;
  const far = 1.5 * layout.height;
  if (Math.abs(page - scroll) > far) scroll = page - Math.sign(page - scroll) * far;
  scroll = still() ? page : mix(scroll, page, share(seconds, BEHIND));
  if (Math.abs(page - scroll) < 0.5) scroll = page;

  const { stage, next, way } = placeOf(layout, scroll);
  const ranked = stage.name === "speed" || (next?.name === "speed" && way > 0.5);
  // Scrolling feeds the pump, but not where its speed is a measurement.
  if (scrolled && !ranked) push(clamp(scrolled, -120, 120) * SCROLLED);

  const seen = (name: StageName, margin = 0): number | undefined => {
    const one = layout.stage(name);
    const top = pinTop(one, scroll);
    const free = layout.height * margin;
    return top < layout.height - free && top + one.pin.offsetHeight > free ? top : undefined;
  };
  const lineTop = seen("speed");
  if (racing() && lineTop === undefined) endRace();
  const turned = advance(seconds);
  advanceRanks(turned, seconds);
  advanceChange(seconds);
  const falling = seen("memory", 0.3) !== undefined;
  fallen = still() ? 1.2 : clamp(fallen + (falling ? seconds / 1.7 : -seconds / 0.5), 0, 1.2);
  const moves = [advanceRings(seconds), advancePicks(seconds), advancePulse(seconds), changing()];
  if (seen("upgrade") !== undefined) tellTurns();

  const from = poseOf(stage);
  if (!next || !way) pose = from;
  else if (still()) pose = way > 0.5 ? poseOf(next) : from;
  else pose = between(from, poseOf(next), way);

  const words: Words[] = [];
  for (const { boxes, top } of layout.words) {
    const y = top(page);
    for (const { x, y: down, width, height, isLabel } of boxes) {
      const y0 = y + down;
      if (y0 > layout.height || y0 + height < 0) continue;
      const box: Words["box"] = [x - 6, y0 - 2, x + width + 6, y0 + height + 2];
      words.push({ box, strength: 0.95, edge: isLabel ? 16 : layout.wide ? 46 : 30 });
    }
  }
  const stacksTop = fallen ? seen("memory") : undefined;
  return {
    now: {
      pose,
      words,
      measures: ranked || (stage.name === "speed" && way < 0.5),
      line: lineTop === undefined ? undefined : { at: scene.line, y: lineTop },
      stacks:
        stacksTop === undefined ? undefined : { at: scene.stacks, y: stacksTop, fallen, weights },
    },
    moves: !still() || Boolean(pump.hold) || moves.includes(true),
  };
}

// Where nothing is drawn, the race and the requests still take their time.
const drawn = (): boolean => drawing !== undefined && box.dataset.machine !== "off";
const clock = createClock((seconds) => {
  if (drawn()) return false;
  moment(seconds);
  return racing() || advancePulse(0);
});
const wake = (): void => (drawn() ? drawing?.wake() : clock.wake());
/** After a change to the words or the window. */
function relay(): void {
  lay();
  wake();
}

function planes(name: StageName): Plane[] {
  if (name === "speed") {
    const { line } = scene;
    const y = line.y + pinTop(layout.stage("speed"), window.scrollY);
    const turn = turnOf(line.yaw, line.pitch);
    return rotors
      .filter(({ light }) => light > 0.5)
      .map(({ ratio, place }) => ({ ...line, y, turn, depth: 0, z: -place * line.gap, ratio }));
  }
  const { yaw, pitch, roll, x, y, scale, depth, rotor, rotorZ } = pose;
  return [{ turn: turnOf(yaw, pitch, roll), x, y, scale, depth, z: rotor ? rotorZ : 0, ratio: 1 }];
}

function setUp(): void {
  if (cpus >= 4 && cpus <= 16) {
    one("[data-cores]").textContent =
      `your browser reports ${cpus} cpus, so this rotor has ${cpus} blades.`;
  }
  tellTurns();
  lay();
  setUpRanks(relay);
  setUpReload(wake);
  setUpFitting(() => {
    rest();
    relay();
  });
  setUpAsking(() => ({ first: scene.poses.play.ringZ, gap: scene.poses.play.ringGap }), relay);
  setUpPicks(wake);
  setUpHello(relay);
  for (const element of all("[data-hand]")) {
    const name = element.closest<HTMLElement>("[data-stage]")?.dataset.stage as StageName;
    turnByHand(
      element,
      () => planes(name),
      () => {
        if (name === "speed") endRace();
        wake();
      },
    );
  }

  document.addEventListener("copied", () => {
    push(COPIED);
    wake();
  });
  const get = one("[data-get]");
  const command = one(".hero .command");
  new IntersectionObserver(([entry]) => {
    get.classList.toggle("shown", !entry.isIntersecting && entry.boundingClientRect.top < 0);
  }).observe(command);

  const stop = one("[data-stop]");
  stop.addEventListener("click", () => {
    pump.stopped = !pump.stopped;
    stop.setAttribute("aria-pressed", String(pump.stopped));
    if (!pump.stopped) pump.speed = 0;
    endRace();
    wake();
  });
  calm.addEventListener("change", wake);
  window.addEventListener("scroll", wake, { passive: true });
  let soon = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(soon);
    soon = requestAnimationFrame(() => {
      relay();
    });
  }).observe(document.body);
  window.addEventListener("resize", relay);
}

setUp();
// The text is on the screen before the machine is asked for.
requestAnimationFrame(() =>
  setTimeout(async () => {
    try {
      const { startDrawing } = await import("./drawing");
      drawing = startDrawing(box, blades, () => cell, moment);
    } catch (error) {
      console.error(error);
      box.dataset.machine = "off";
    }
  }),
);
