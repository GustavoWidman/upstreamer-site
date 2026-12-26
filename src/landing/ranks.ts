/**
 * The rotors of the ranking and their race. All turn at their measured rates, so that one turn of
 * any of them is as many requests as the fastest answers in a second. The rim of each is lit as far
 * as it gets in that second, whatever a hand does to the rotors.
 */
import { all, one } from "./layout";
import { mix, share, TAU, turnTo } from "./motion";
import { pump, release, still } from "./pump";
import { count, isSpare, type Protocol, type Ranked, seconds } from "./rates";

const GATHERING = 0.45;

interface Rotor {
  angle: number;
  /** Which row it stands beside, counted without the ones that are not shown. */
  place: number;
  /** How fast it is beside the first. */
  ratio: number;
  /** How far its rim is lit, in turns. */
  lit: number;
  light: number;
}

type Race = { state: "off" | "done" } | { state: "gathering" | "running"; since: number };

const element = one("[data-rates]");
const rates: Record<Protocol, Ranked[]> = JSON.parse(element.dataset.rates ?? "{}");
const list = one("[data-ranking]");
const button = one("[data-race]");

let field: Ranked[] = rates["http/2"];
let race: Race = { state: "off" };
/** Where the arcs and the race begin. */
let start = 0;

export const rotors: Rotor[] = Array.from(
  { length: Math.max(...Object.values(rates).map((one) => one.length)) },
  (_, k) => ({
    angle: 0,
    place: k,
    ratio: field[k] ? field[k].rate / field[0].rate : 0,
    lit: field[k] ? field[k].rate / field[0].rate : 0,
    light: field[k] ? 1 : 0,
  }),
);

const rows = (): HTMLElement[] => all("li", list);
/** Whether the window has room for a row. */
let shown: boolean[] = rotors.map(() => true);
/** The slowest server on show, which ends the race. */
const last = (): Ranked => field.findLast((_, k) => shown[k]) ?? field[0];

/** Gives every rotor on show its place in the line, and says how many there are. */
export function seat(): number {
  shown = rows().map((row) => row.offsetHeight > 0);
  let count = 0;
  rotors.forEach((rotor, k) => {
    rotor.place = Math.max(0, shown[k] ? count++ : count - 1);
  });
  return count;
}

export const racing = (): boolean => race.state !== "off";
export const startAt = (angle: number): void => void (start = angle);
export const startsAt = (): number => start;

export function advanceRanks(way: number, passed: number): void {
  const now = performance.now();
  if (race.state === "gathering" && now - race.since > GATHERING * 1000) {
    race = { state: "running", since: now };
  }
  const ran = race.state === "running" ? (now - race.since) / 1000 : 0;
  rotors.forEach((rotor, k) => {
    const ratio = field[k] ? field[k].rate / field[0].rate : 0;
    const soon = still() ? 1 : share(passed, 0.16);
    rotor.ratio = mix(rotor.ratio, ratio, soon);
    rotor.light = mix(rotor.light, field[k] && shown[k] ? 1 : 0, soon);
    if (race.state === "off") {
      rotor.angle += way * rotor.ratio;
      rotor.lit = mix(rotor.lit, ratio, soon);
    } else if (race.state === "gathering") {
      const near = share(passed, 0.09);
      rotor.angle += turnTo(rotor.angle, start) * near;
      rotor.lit = mix(rotor.lit, 0, near);
    } else {
      const end = still() ? ratio : 1;
      rotor.lit = race.state === "done" ? end : Math.min(1, ran * ratio);
      rotor.angle = start + rotor.lit * TAU;
    }
  });
  if (race.state === "off") {
    rotors[0].angle = pump.angle;
    return;
  }
  if (still()) return;
  pump.angle = rotors[0].angle;
  if (race.state === "running") {
    tell((rate) => Math.min(ran, field[0].rate / rate));
    if (ran >= field[0].rate / last().rate) finish();
  }
}

/** Shows a time in place of each rate. */
function tell(timeOf: (rate: number) => number): void {
  rows().forEach((row, k) => {
    if (!field[k]) return;
    const time = timeOf(field[k].rate);
    const text = seconds(time);
    const value = one("b", row);
    if (value.textContent !== text) value.textContent = text;
    row.classList.toggle("done", time >= field[0].rate / field[k].rate);
  });
}

function finish(): void {
  race = { state: "done" };
  button.textContent = "send them again";
}

function begin(): void {
  if (still()) {
    // Without motion the rims keep what one second gives, and the times are there at once.
    race = { state: "done" };
    tell((rate) => field[0].rate / rate);
    button.textContent = "back to the rates";
    return;
  }
  race = { state: "gathering", since: performance.now() };
  pump.driven = true;
  tell(() => 0);
  button.textContent = "stop";
}

/** Ends the race and shows the rates again. */
export function endRace(): void {
  if (race.state === "off") return;
  race = { state: "off" };
  pump.driven = false;
  release(0);
  fill();
}

function fill(): void {
  rows().forEach((row, k) => {
    const ranked = field[k];
    row.hidden = !ranked;
    row.classList.remove("done");
    if (!ranked) return;
    row.classList.toggle("spare", isSpare(ranked));
    one("span", row).textContent = ranked.server + (ranked.heldBack ? "*" : "");
    one("b", row).textContent = count(ranked.rate);
  });
  button.textContent = `send ${count(field[0].rate)} to each`;
}

export function setUpRanks(changed: () => void): void {
  button.addEventListener("click", () => {
    const again = race.state === "done" && !still();
    if (race.state === "off" || again) begin();
    else endRace();
    changed();
  });
  for (const choice of all("[data-protocol]")) {
    choice.addEventListener("click", () => {
      const protocol = choice.dataset.protocol as Protocol;
      if (rates[protocol] === field) return;
      endRace();
      field = rates[protocol];
      for (const other of all("[data-protocol]")) {
        other.setAttribute("aria-pressed", String(other === choice));
      }
      for (const number of all("[data-first]")) number.textContent = count(field[0].rate);
      one("[data-protocol-name]").textContent = protocol;
      one("[data-held-back]").hidden = !field.some(({ heldBack }) => heldBack);
      fill();
      changed();
    });
  }
}
