/** Puts the playground together: the file, the running config, the drawing and the requests. */
import { copy, say } from "../scripts/copy";
import { type Course, VERDICTS } from "./course";
import { Drawing, type Look, type Mover, type Show } from "./drawing";
import { Editor, type Mark } from "./editor";
import { answerOf } from "./answer";
import { button, paragraph, write } from "./elements";
import { ask } from "./engine";
import type { Diagnostic, Report, RequestTrace, TraceRequest } from "./engine-types";
import { fixFor } from "./fix";
import { guide } from "./guide";
import { formatOf } from "./highlight";
import { cacheOf, usersOf } from "./kinds";
import {
  lineMap,
  onRows,
  type Row,
  rowAt,
  type Running,
  running,
  siteAt,
  type SiteView,
} from "./model";
import { baseOf, candidates, fromVisitor, parseRequest, type Suggestion } from "./request";
import { INTAKE, Shaft } from "./shaft";
import { FIRST, STARTS } from "./starts";
import {
  aside,
  good,
  keep,
  keepFiles,
  keepGood,
  keptFiles,
  linkTo,
  opened,
  setAside,
} from "./store";
import { type Condition, type Flight, Traffic, working } from "./traffic";
import { Walk } from "./walk";
import { noHits, statusText } from "./words";

const $ = <E extends HTMLElement>(selector: string): E => {
  const found = document.querySelector<E>(selector);
  if (!found) throw new Error(`${selector} is not on the page`);
  return found;
};

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 899px)");
const page = $("#main");

/* ---------------------------------------------------------------- what there is */

/** The last config that compiled. The file may be another one by now. */
let now: Running | undefined;
let includes: Record<string, string> = {};
/** The included file in the editor, or null for the config itself. */
let file: string | null = null;
let main = FIRST;
let site = 0;

type Mode = "traffic" | "request";
let mode: Mode = "traffic";

let suggestions: Suggestion[] = [];
const silent = new Set<string>();
/** The suggestions that were left out of the traffic when they first came up. */
const quieted = new Set<string>();
const CROWDS = [1, 3, 12];
let crowd = CROWDS[0]!;
/** By suggestion, then by visitor. */
let courses: Course[][] = [];

/** Pixels a second of a request in the traffic, and of one that is watched. */
const PACE = { traffic: 620, request: 560 };

const travel = (pace: number) => (from: string, to: string) =>
  Math.max(0.08, drawing.distance(from, to) / pace);

const traffic = new Traffic({
  travel: (from, to) => travel(PACE.traffic)(from, to),
  random: Math.random,
});
let walk: Walk | undefined;
let turn = 0;
traffic.next = () => {
  const visitors = courses[(turn += 1) % Math.max(1, courses.length)];
  return visitors?.[Math.floor(Math.random() * visitors.length)];
};

const config = () => ({ text: main, format: formatOf(main), includes });
const view = () => now?.sites[site] ?? now?.sites[0];

/* ---------------------------------------------------------------- the drawing */

let pointed: string | undefined;
let last = 0;

/** Lets the time run. Called for every picture, and now and then where there are none. */
function pass(): void {
  const time = performance.now() / 1000;
  const seconds = Math.min(0.3, time - last);
  last = time;
  if (mode === "traffic") traffic.advance(traffic.now + seconds);
  else walk?.advance(seconds);
}

function* movers(): Iterable<Mover> {
  if (mode === "request") {
    const one = walk?.mover();
    if (one) yield one;
    return;
  }
  const time = traffic.now;
  for (const flight of traffic.flights) {
    if (working(flight)) continue;
    const { from, to, leftAt, arrivesAt, status, verdict } = flight;
    const part = (time - leftAt) / (arrivesAt - leftAt || 1);
    yield {
      from: placeOf(from, flight),
      to: placeOf(to, flight),
      part,
      answer: status !== undefined || verdict !== undefined,
    };
  }
}

/** An origin is drawn at each step that sends to it. */
function placeOf(place: string, { asks, course: { end } }: Flight): string {
  const step = asks ?? (end.kind === "proxy" ? end.step : undefined);
  if (step === undefined || !traffic.origin(place)) return place;
  return wheels.get(`${step} ${place}`) ?? place;
}
const wheels = new Map<string, string>();
const origins = new Map<string, string>();

const FLASH = 0.16;
/** How coral a part is that takes `rate` requests a second: half at `half`, and never quite all. */
const heatAt = (rate: number, half: number): number => rate / (rate + half);
const TURN = Math.PI * 2;

function look(key: string): Look {
  const chosen = pointed === undefined ? 1 : pointed === key ? 1.3 : 0.45;
  const origin = origins.get(key);
  if (origin !== undefined) return wheelLook(origin, key, chosen);
  if (key === INTAKE) return { heat: 0, light: pointed === undefined ? 0.95 : 0.5 };
  if (mode === "request") {
    const standing = list.querySelector<HTMLElement>(`[data-key="${key}"]`)?.dataset.standing;
    const light = { ran: 1.15, passed: 0.5 }[standing ?? ""] ?? 0.62;
    return { heat: standing === "ran" ? 1 : 0, light: light * chosen };
  }
  const meters = traffic.steps.get(key);
  if (!meters) return { heat: 0, light: 0.72 * chosen };
  const time = traffic.now;
  const rate = meters.ran.rate(time) + meters.refused.rate(time);
  const since = time - Math.max(meters.ran.last, meters.refused.last);
  const flash = Math.exp(-since / FLASH) * 0.5;
  const heat = traffic.emptied(key) ? 0 : heatAt(rate, 7);
  return { heat, light: (0.74 + 0.3 * heat + flash) * chosen };
}

function wheelLook(origin: string, key: string, chosen: number): Look {
  const state = traffic.origin(origin);
  if (!state) return { heat: 0, light: 0.6, speed: 0 };
  const chosenRow = pointed !== undefined && key.startsWith(`${pointed} `) ? 1.1 : chosen;
  if (state.condition === "down") return { heat: 0, light: 0.3 * chosenRow, speed: 0 };
  if (mode === "request") {
    const been = walk && [...walk.been()].includes(key);
    return { heat: been ? 1 : 0, light: (been ? 1.1 : 0.7) * chosenRow, speed: been ? 3 : 0 };
  }
  const rate = state.asked.rate(traffic.now);
  const out = state.out(traffic.now);
  // Each request turns a wheel on by one blade, up to a speed the eye can follow.
  const speed = Math.min(11, (rate / 9) * TURN) * (state.condition === "slow" ? 0.35 : 1);
  const heat = heatAt(rate, 3);
  return { heat, light: (out ? 0.35 : 0.75 + 0.35 * heat) * chosenRow, speed };
}

function show(): Show {
  pass();
  const flying = traffic.flights.size > 0 || traffic.rate > 0;
  const busy = mode === "traffic" ? flying && !calm.matches : Boolean(walk && !walk.over);
  const speed = mode === "traffic" ? Math.min(2.4, Math.sqrt(traffic.rate) * 0.22) : 0;
  return { movers: calm.matches ? [] : movers(), look, busy, speed };
}

const list = $(".rows");
const drawing = new Drawing($(".picture"), show);
const shaft = new Shaft($(".machine"), list, drawing, {
  point(row) {
    pointed = row?.key;
    shaft.light(row?.key);
    editor.light(row ? linesOf(row) : []);
    drawing.wake();
  },
  press(row) {
    open("file");
    if (row.step.file && row.step.file !== file) edit(row.step.file);
    else if (!row.step.file && file) edit(null);
    editor.light(linesOf(row), true);
    shaft.mark(row.key);
  },
  turn({ origin, auth }) {
    if (auth) turnServer(origin);
    else {
      const next = { up: "down", down: "slow", slow: "up" } as const;
      const condition: Condition = next[traffic.origin(origin)?.condition ?? "up"];
      traffic.put(origin, condition);
      say(`${origin} is ${condition}`);
    }
    if (mode === "request") void send();
    count();
    drawing.wake();
  },
  purge() {
    traffic.purge();
    say("the cache is empty");
    count();
    drawing.wake();
  },
});

/** An auth server goes through its answers, and after the last of them it is down. */
function turnServer(origin: string): void {
  const state = traffic.origin(origin);
  const next =
    state?.condition === "down" ? VERDICTS[0] : VERDICTS[VERDICTS.indexOf(state?.says ?? 0) + 1];
  traffic.put(origin, next === undefined ? "down" : "up");
  if (next !== undefined) traffic.tell(origin, next);
  say(next === undefined ? `${origin} is down` : `${origin} answers ${next}`);
}

/** The lines of a row in the file as it is written now. */
function linesOf({ step }: Row): number[] {
  if (!step.lines || !now || (step.file ?? null) !== file) return [];
  const place = step.file ? (line: number) => line : lineMap(now.text, main);
  const [first, end] = step.lines;
  return Array.from({ length: end - first + 1 }, (_, n) => place(first + n)).filter(
    (line) => line !== undefined,
  );
}

/* ---------------------------------------------------------------- the file */

const editor = new Editor({
  box: $(".paper"),
  language: formatOf,
  changed(text) {
    if (file === null) {
      main = text;
      keep(text);
    } else {
      includes[file] = text;
      keepFiles(includes);
    }
    void compile();
  },
  moved: (line) => caret(line),
});

/** The step the caret is in. */
let here: string | undefined;

function caret(line: number): void {
  const text = editor.text.split("\n")[line - 1] ?? "";
  let row: Row | undefined;
  if (now && file === null) {
    const back = lineMap(main, now.text)(line);
    const found = back === undefined ? undefined : rowAt(now, back);
    const place = found?.site ?? (back === undefined ? undefined : siteAt(now, back));
    if (place) visit(now.sites.indexOf(place));
    row = found?.row;
  }
  shaft.mark((here = row?.key));
  const { title, href } = guide(text, row);
  const link = $<HTMLAnchorElement>(".guide");
  write(link, `docs: ${title}`);
  link.href = href;
}

let compiling = 0;
let judging = 0;
/** Milliseconds a mistake has to stand before it is told, so that no half word is one. */
const PATIENCE = 450;

/** Asks the compiler about the file. A mistake leaves the config that runs alone. */
async function compile(): Promise<void> {
  const turn = (compiling += 1);
  const asked = config();
  let report: Report;
  try {
    report = await ask("inspect", asked);
  } catch (error) {
    if (turn === compiling) verdict(String(error));
    return;
  }
  if (turn !== compiling) return;
  window.clearTimeout(judging);
  if (!report.ok) {
    const patience = now ? PATIENCE : 0;
    if (!now) await standIn();
    if (turn === compiling) judging = window.setTimeout(judge, patience, report.diagnostics);
    return;
  }
  keepGood(asked.text);
  run(report, asked.text);
}

/** Runs the last config that was good, or the first one, when the page opens on a mistake. */
async function standIn(): Promise<void> {
  for (const text of [good() ?? FIRST, FIRST]) {
    const report = await ask("inspect", { text, format: formatOf(text), includes });
    if (now) return;
    if (report.ok) run(report, text);
  }
}

/** Puts a config that compiled to work. */
function run(report: Extract<Report, { ok: true }>, text: string): void {
  now = running(report, text, now);
  traffic.load(now.map);
  if (text === main) verdict(report.summary, report.warnings);
  const bare = now.sites.length === 0;
  page.toggleAttribute("data-bare", bare);
  if (bare) {
    verdictBox.append(paragraph("forwards are checked here, and only requests are drawn", "help"));
    courses = [];
    traffic.clear();
  }
  site = Math.max(0, Math.min(site, now.sites.length - 1));
  wheels.clear();
  origins.clear();
  for (const { rows } of now.sites) {
    for (const row of rows) {
      for (const wheel of row.wheels) {
        wheels.set(`${row.key} ${wheel.origin}`, wheel.key);
        origins.set(wheel.key, wheel.origin);
      }
    }
  }
  draw();
  caret(editor.caretLine);
}

const verdictBox = $(".verdict");

function marksOf(diagnostics: Diagnostic[]): Mark[] {
  return diagnostics
    .filter((one) => one.line !== null && one.file === file)
    .map(({ line, column, severity }) => ({ line: line!, column, severity }));
}

function verdict(text: string, warnings: Diagnostic[] = []): void {
  editor.mark(marksOf(warnings));
  verdictBox.replaceChildren(paragraph(text), ...warnings.map((one) => told(one)));
}

/** A message of the compiler, which leads to its place in the file. */
function told(one: Diagnostic): HTMLElement {
  const { line, column, message, place, severity } = one;
  const where = line === null ? "" : ` (line ${line}, column ${column})`;
  const text = `${severity === "warning" ? "warning: " : ""}${place ? `${place}: ` : ""}${message}${where}`;
  const made = paragraph("", severity);
  if (line === null) made.textContent = text;
  else {
    made.append(
      button(text, () => {
        if (one.file !== file) edit(one.file);
        editor.goTo(line, column ?? 1);
      }),
    );
  }
  return made;
}

function judge(diagnostics: Diagnostic[]): void {
  // Warnings may stand before the mistake that stops it.
  const first = diagnostics.find((one) => one.severity === "error") ?? diagnostics[0];
  if (!first) return;
  const { line } = first;
  const fix = line === null ? undefined : fixFor(first, editor.text);
  editor.mark(
    marksOf([{ ...first, line: fix?.line ?? line, column: fix?.column ?? first.column }]),
  );
  const help = document.createElement("p");
  help.className = "help";
  if (fix) {
    const { line, column, wrong, right } = fix;
    help.append(button(`use ${right}`, () => editor.write(line, column, wrong.length, right)));
  }
  const path = first.source === "playground" ? /includes (\S+),/.exec(first.message)?.[1] : null;
  if (path) help.append(button("write that file here", () => edit(path)));
  if (now) help.append("the last good file still runs");
  verdictBox.replaceChildren(told(first), help);
}

const files = $(".files");

/** Opens the config, or a file it includes, in the editor. */
function edit(path: string | null): void {
  if (path !== null && includes[path] === undefined) {
    includes[path] = path.endsWith(".json")
      ? '{\n  "fragment": 1,\n  "routes": [\n    { "respond": { "body": "hello\\n" } }\n  ]\n}\n'
      : 'fragment = 1\nroutes = [{ respond.body = "hello\\n" }]\n';
    keepFiles(includes);
  }
  file = path;
  editor.start(path === null ? main : includes[path]!);
  tabsOfFiles();
  void compile();
}

/** Shows a button for each file, where there is more than the config. */
function tabsOfFiles(): void {
  const paths = [null, ...Object.keys(includes)];
  files.hidden = paths.length === 1;
  files.replaceChildren(
    ...paths.map((one) => {
      const made = button(one === null ? "config" : one.split("/").at(-1)!, () => edit(one));
      made.setAttribute("aria-pressed", String(one === file));
      return made;
    }),
  );
}

/** Puts another config in place of the one in the editor. */
function replace(text: string): void {
  if (main !== text && !Object.values(STARTS).includes(main)) setAside(main);
  includes = {};
  keepFiles(includes);
  if (file !== null) edit(null);
  files.hidden = true;
  site = 0;
  traffic.clear();
  silent.clear();
  quieted.clear();
  suggestions = [];
  editor.replace(text);
  menu();
}

const starts = $<HTMLSelectElement>(".starts select");

function menu(): void {
  const option = (text: string, value = text) => new Option(text, value);
  const other = formatOf(main) === "toml" ? "json" : "toml";
  const kept = aside();
  const group = (label: string, options: HTMLOptionElement[]) => {
    const made = document.createElement("optgroup");
    made.label = label;
    made.append(...options);
    return made;
  };
  starts.replaceChildren(
    group("start from", [
      ...(kept && kept !== main ? [option("your file from before", "before")] : []),
      ...Object.keys(STARTS).map((name) => option(name)),
    ]),
    group("turn it into", [option(other, `to ${other}`)]),
  );
  starts.selectedIndex = -1;
}

starts.addEventListener("change", async () => {
  const { value } = starts;
  if (value === "before") replace(aside() ?? main);
  else if (value.startsWith("to ")) {
    const converted = await ask("convert", main, formatOf(main));
    if ("text" in converted) editor.replace(converted.text);
    else say(converted.error);
  } else replace(STARTS[value] ?? main);
  menu();
});

/** Says in the button itself that it did what it says. */
async function press(target: HTMLButtonElement, done: string, text: string): Promise<void> {
  const before = target.dataset.name ?? (target.dataset.name = target.textContent!);
  const copied = await copy(text);
  target.textContent = copied ? done : "not allowed";
  target.classList.toggle("did", copied);
  say(copied ? done : "the browser did not allow copying");
  window.setTimeout(() => {
    target.textContent = before;
    target.classList.remove("did");
  }, 1600);
}
$(".copy").addEventListener("click", () => {
  void press($(".copy"), "copied", editor.text);
});
$(".share").addEventListener("click", async () => {
  const link = await linkTo(main);
  history.replaceState(history.state, "", link);
  void press($(".share"), "link copied", link);
});

/* ---------------------------------------------------------------- the site and its requests */

const sites = $(".sites");

function draw(): void {
  const shown = view();
  if (!now || !shown) return;
  sites.hidden = now.sites.length < 2;
  sites.replaceChildren(
    ...now.sites.map((one, n) => {
      const made = button(one.site.name, () => visit(n));
      made.setAttribute("aria-pressed", String(one === shown));
      return made;
    }),
  );
  shaft.render(now, shown);
  logins(shown);
  void suggest();
  drawing.wake();
}

function visit(n: number): void {
  if (n === site || n < 0) return;
  site = n;
  traffic.clear();
  walk = undefined;
  written = false;
  draw();
}

/** What tells ways through a site apart. The cache has a key for each URL, which is none of it. */
function wayOf({ site, passes, end }: Course): string {
  const urls = new Set(["key", "url", "invalidates"]);
  const steps = passes.map(({ step }) => step);
  return JSON.stringify([site, steps, end], (name, value: unknown) =>
    urls.has(name) ? undefined : value,
  );
}

let suggesting = false;
let again = false;

/** Finds which requests take different ways through the site, and the ways of all visitors. */
async function suggest(): Promise<void> {
  if (suggesting) {
    again = true;
    return;
  }
  suggesting = true;
  again = false;
  const [asked, shown] = [now, view()];
  if (asked && shown) {
    const text = { text: asked.text, format: formatOf(asked.text), includes };
    const tried = candidates(shown, asked.map);
    try {
      const ways = await ask(
        "courses",
        text,
        tried.map((one) => one.request),
      );
      const seen = new Set<string>();
      const kept = tried.filter((one, n) => {
        const way = ways[n];
        const same = way && wayOf(way);
        const status = way?.end.kind === "answer" ? way.end.answer.status : undefined;
        if (one.gets !== undefined && one.gets !== status) return false;
        if (!same || seen.has(same) || tried.slice(0, n).some((other) => other.text === one.text)) {
          return false;
        }
        seen.add(same);
        return true;
      });
      for (const { quiet, label } of kept) {
        if (!quiet || quieted.has(label)) continue;
        quieted.add(label);
        silent.add(label);
      }
      const people = Array.from({ length: crowd }, (_, n) => n);
      const loud = kept.filter((one) => !silent.has(one.label));
      const requests = loud.flatMap((one) =>
        people.map((visitor) => fromVisitor(one, shown, asked.map, visitor)),
      );
      const all = await ask("courses", text, requests);
      if (asked === now && shown === view()) {
        suggestions = kept;
        courses = loud.map((_, n) =>
          all.slice(n * crowd, (n + 1) * crowd).flatMap((one) => (one ? [onRows(asked, one)] : [])),
        );
        chips();
        if (mode === "request") {
          const fits = written || suggestions.some((one) => one.text === asking.text);
          if (!fits) fill();
          void send(!fits);
        }
      }
    } catch (error) {
      verdict(String(error));
    }
  }
  suggesting = false;
  if (again) void suggest();
}

function chips(): void {
  for (const holder of document.querySelectorAll<HTMLElement>(".paths")) {
    const toggles = holder.dataset.for === "traffic";
    const made = suggestions.map((one) => {
      const chip = button(one.label, () => {
        if (toggles) {
          if (!silent.delete(one.label)) silent.add(one.label);
          void suggest();
        } else {
          fill(one);
          void send();
        }
      });
      if (toggles) chip.setAttribute("aria-pressed", String(!silent.has(one.label)));
      else chip.classList.toggle("on", one.text === asking.text);
      return chip;
    });
    const same =
      holder.children.length === made.length &&
      made.every((chip, n) => chip.isEqualNode(holder.children[n]!));
    if (!same) holder.replaceChildren(...made);
  }
}

/* ---------------------------------------------------------------- one request */

const asking = new Editor({
  box: $(".sheet"),
  language: () => "http",
  changed: () => {
    written = true;
    chips();
  },
  enter: () => void send(),
});
/** Whether the visitor wrote the request that is there. The others go with their config. */
let written = false;
const from = $<HTMLInputElement>(".from input");
const answer = $(".answer");

function fill(
  one = suggestions.find(({ request }) => request.url.startsWith("https")) ?? suggestions[0],
): void {
  if (!one) return;
  written = false;
  asking.start(one.text);
  chips();
}

const loginBox = $(".login");
const loginMenu = $<HTMLSelectElement>(".login select");
/** The login that the visitor chose. Without one, the engine sends that of the step's first user. */
let login: Pick<TraceRequest, "login" | "user"> = {};

/** Offers the users that the steps of a site know. */
function logins({ rows }: SiteView): void {
  const steps = rows.filter(({ step }) => step.action.kind === "basicAuth");
  loginBox.hidden = steps.length === 0;
  const users = new Set(steps.flatMap(({ step }) => usersOf(step.action)));
  const option = (text: string, chosen: typeof login) => new Option(text, JSON.stringify(chosen));
  loginMenu.replaceChildren(
    ...[...users].map((user) => option(user, { user })),
    option("wrong", { login: "wrong" }),
    option("none", { login: "none" }),
  );
  if (!pick(login)) login = {};
}

/** Shows a login in the menu, if it is there. */
function pick(chosen: typeof login): boolean {
  const value = JSON.stringify(chosen);
  const there = [...loginMenu.options].some((one) => one.value === value);
  if (there) loginMenu.value = value;
  return there;
}

/** Shows whose login the engine sent. */
function sent({ events }: RequestTrace): void {
  if (Object.keys(login).length > 0) return;
  for (const { did } of events) if (did?.kind === "basicAuth" && did.user) pick({ user: did.user });
}

loginMenu.addEventListener("change", () => {
  login = JSON.parse(loginMenu.value) as typeof login;
  void send();
});

let sending = 0;

/** Sends the request that is written, and follows it if `slowly`. */
async function send(slowly = true): Promise<void> {
  const shown = view();
  if (!now || !shown) return;
  const turn = (sending += 1);
  const running = now;
  const request = {
    ...parseRequest(asking.text, baseOf(shown.site, running.map), from.value.trim()),
    down: running.map.origins
      .filter((one) => traffic.origin(one.url)?.condition === "down")
      .map((one) => one.url),
    auth: Object.fromEntries(
      running.map.origins.flatMap(({ url }) => {
        const says = traffic.origin(url)?.says ?? 200;
        return says === 200 ? [] : [[url, says]];
      }),
    ),
    ...login,
  };
  const text = { text: running.text, format: formatOf(running.text), includes };
  const trace = await ask("trace", text, request);
  if (turn !== sending || running !== now) return;
  if (!trace.ok) {
    answer.replaceChildren(paragraph(trace.diagnostics[0]?.message ?? "", "error"));
    return;
  }
  const other = running.sites.findIndex((one) => one.site.id === trace.site?.id);
  if (other !== -1 && other !== site) {
    site = other;
    draw();
  }
  sent(trace);
  for (const { key } of view()!.rows) shaft.tell(key, slowly ? "ahead" : "", "");
  if (slowly) answer.replaceChildren();
  walk = new Walk(
    trace,
    running,
    travel(PACE.request),
    (key, standing, why) => {
      shaft.tell(key, standing, why);
      const row = view()?.rows.find((one) => one.key === key);
      if (row) editor.light(linesOf(row));
    },
    () => {
      editor.light([]);
      const told = answerOf(trace, running);
      answer.replaceChildren(...told);
      say(told[0]!.textContent ?? "");
    },
  );
  if (!slowly || calm.matches || $(".picture").dataset.machine !== "on") walk.finish();
  drawing.wake();
}

$(".send").addEventListener("click", () => void send());

/* ---------------------------------------------------------------- traffic */

const slider = $<HTMLInputElement>(".slider");
const rateText = $(".rate output");
const counts = $(".counts");

/** The slider is finer where the rate is low. */
const MOST = 300;
const rateAt = (value: number): number => Math.round((value / 100) ** 2 * MOST);

function setRate(): void {
  const rate = rateAt(Number(slider.value));
  traffic.rate = rate;
  traffic.hurry();
  write(rateText, String(rate));
  slider.setAttribute("aria-valuetext", `${rate} requests a second`);
  slider.style.setProperty("--at", `${slider.value}%`);
  drawing.wake();
}
slider.addEventListener("input", setRate);

const crowdButton = $(".crowd");
crowdButton.addEventListener("click", () => {
  crowd = CROWDS[(CROWDS.indexOf(crowd) + 1) % CROWDS.length]!;
  write(crowdButton, crowd === 1 ? "one client" : `${crowd} clients`);
  void suggest();
});

const perSecond = (rate: number): string =>
  rate === 0 ? "" : `${rate < 10 ? rate.toFixed(1).replace(/\.0$/, "") : Math.round(rate)}/s`;

function countStep({ key, step }: Row, time: number): void {
  const meters = traffic.steps.get(key);
  const [ran, refused] = [meters?.ran.rate(time) ?? 0, meters?.refused.rate(time) ?? 0];
  if (step.action.kind === "forwardAuth") {
    // Its wheel says what happens to all of them.
    const some = ran > 0 && refused > 0;
    shaft.count(key, some ? "" : perSecond(ran + refused), "");
    shaft.countKept(
      key,
      some ? `${perSecond(ran)} in` : "",
      some ? `${perSecond(refused)} turned away` : "",
    );
    return;
  }
  shaft.count(key, perSecond(ran), refused ? `${perSecond(refused)} refused` : "");
  const cache = cacheOf(step.action);
  if (traffic.emptied(key)) {
    shaft.countKept(key, "empty", "");
    return;
  }
  const [hit, stale] = [meters?.hit.rate(time) ?? 0, meters?.stale.rate(time) ?? 0];
  shaft.countKept(
    key,
    cache && !cache.ttl[200] && ran ? noHits(cache) : hit ? `${perSecond(hit)} hit` : "",
    stale ? `${perSecond(stale)} stale` : "",
  );
}

/** Writes the numbers of the moment into the rows. */
function count(): void {
  const shown = view();
  if (!shown) return;
  const time = traffic.now;
  for (const row of shown.rows) {
    if (mode === "traffic") countStep(row, time);
    for (const wheel of row.wheels) {
      const state = traffic.origin(wheel.origin);
      if (!state) continue;
      const { health, condition } = state;
      const left = Math.ceil(health.ejectedUntil - time);
      const rate = mode === "traffic" ? perSecond(state.asked.rate(time)) : "";
      const says = wheel.auth && condition !== "down" && state.says !== 200 ? state.says : null;
      let text = condition === "up" ? rate : condition === "slow" ? `slow ${rate}` : "down";
      if (says !== null) text = `${says} ${rate}`;
      if (health.probeDown) text = "out";
      else if (left > 0) text = `out ${left}s`;
      const standing = says === null ? condition : `answers ${says}`;
      shaft.countWheel(row.key, wheel.key, text, standing);
    }
  }
  const statuses = [...traffic.statuses].sort(([a], [b]) => a - b);
  while (counts.children.length > statuses.length) counts.lastElementChild!.remove();
  for (const [n, [status, total]] of statuses.entries()) {
    const item = counts.children[n] ?? counts.appendChild(document.createElement("li"));
    item.classList.toggle("bad", status >= 400);
    if (!item.firstElementChild) {
      item.append(document.createElement("span"), " ", document.createElement("b"));
    }
    write(item.firstElementChild!, `${status} ${statusText(status)}`);
    write(item.lastElementChild!, total.toLocaleString("en"));
  }
}

window.setInterval(() => {
  if (document.hidden || !now) return;
  if (performance.now() / 1000 - last > 0.2) pass();
  count();
  if (calm.matches) drawing.wake();
}, 250);

/* ---------------------------------------------------------------- the tabs, and the phone */

type Tab = "file" | Mode;
const tabs = [...document.querySelectorAll<HTMLButtonElement>("[data-tab]")];

function open(tab: Tab): void {
  page.dataset.open = tab;
  if (tab !== "file" && tab !== mode) {
    mode = tab;
    page.dataset.mode = mode;
    if (mode === "request") {
      for (const { key } of view()?.rows ?? []) {
        shaft.count(key, "", "");
        shaft.countKept(key, "", "");
      }
      if (!asking.text) fill();
      void send();
    } else {
      walk = undefined;
      editor.light([]);
      count();
    }
  }
  for (const one of tabs) {
    const { tab: name } = one.dataset;
    one.setAttribute("aria-pressed", String(name === tab));
    one.classList.toggle("on", name === mode);
  }
  drawing.wake();
}
for (const tab of tabs) tab.addEventListener("click", () => open(tab.dataset.tab as Tab));

/**
 * While the keyboard of a phone is up, the page is as large as what it leaves free, so that the
 * machine stays in sight above the line that is written.
 */
const sight = window.visualViewport;
function fit(): void {
  const field = document.activeElement;
  const writing = field instanceof HTMLTextAreaElement && page.contains(field);
  const covered = sight ? sight.height < document.documentElement.clientHeight * 0.78 : false;
  const typing = narrow.matches && writing && covered;
  document.documentElement.classList.toggle("typing", typing);
  if (!sight || !typing) return;
  page.style.setProperty("--top", `${sight.offsetTop}px`);
  page.style.setProperty("--tall", `${sight.height}px`);
  shaft.mark(here);
}
sight?.addEventListener("resize", fit);
sight?.addEventListener("scroll", fit);
document.addEventListener("focusin", fit);
document.addEventListener("focusout", () => requestAnimationFrame(fit));

/* ---------------------------------------------------------------- the start */

window.addEventListener("hashchange", async () => {
  const text = await opened();
  if (text !== undefined && text !== main) replace(text);
});

async function start(): Promise<void> {
  const text = (await opened()) ?? FIRST;
  main = text;
  includes = keptFiles();
  if (text !== editor.text) editor.start(text);
  tabsOfFiles();
  menu();
  setRate();
  open(narrow.matches ? "file" : "traffic");
  if (text === FIRST) {
    const report = JSON.parse($("#report").textContent!) as Report;
    if (report.ok) run(report, text);
  }
  await compile();
  page.dataset.ready = "";
}
void start();
