import { measured, pathOf, places, plotOf, standing, US, US_ON_DISK } from "../benchmarks/compare";
import type { Lane } from "../benchmarks/compare";
import type { Numbers } from "../benchmarks/lanes";
import { drawTicks } from "../benchmarks/ticks";
import type { Measure } from "../lib/benchmarks";
import "./seen";

/* The charts of the benchmarks: which server to compare with, which test to plot, and by what. */

const numbers: Numbers = JSON.parse(document.querySelector("#numbers")?.textContent ?? "{}");
const picked = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value ?? "";

/** A server that ran in the tests of one chart may be missing from those of another. */
const KINDS = ["pages", "single", "cache"] as const;
const rivals = Object.fromEntries(
  KINDS.map((kind) => [kind, picked(`against-${kind}`) || "nginx"]),
) as Record<(typeof KINDS)[number], string>;

const NOTES: Record<Measure, string> = {
  latency: "the slowest 1 in 100 requests.",
  cpu: "what the server's own work costs.",
  memory: "at its peak.",
};

const set = (at: Element | null, name: string, value: number) =>
  (at as HTMLElement | SVGElement | null)?.style.setProperty(name, String(value));

function say(where: string, text: string): void {
  const place = document.querySelector(where);
  if (place) place.textContent = text;
}

/* The lanes. */

const charts = KINDS.flatMap((kind) => {
  const chart = document.querySelector<HTMLElement>(`[data-lanes="${kind}"]`);
  return chart ? [{ kind, chart, lanes: numbers[kind] }] : [];
});

function drawLanes(): void {
  for (const { kind, chart, lanes } of charts) {
    for (const lane of lanes) {
      const row = chart.querySelector(`[data-lane="${CSS.escape(lane.id)}"]`);
      if (!row) continue;
      const { us, them, times } = standing(lane, lanes, rivals[kind]);
      row.classList.toggle("alone", !them);
      set(row, "--them", them?.at ?? us.at);
      const text = row.querySelector("b.them");
      if (text) text.textContent = them?.text ?? "";
      const output = row.querySelector("output");
      if (output) output.textContent = times;
    }
  }
}

/* The plot. */

const plot = document.querySelector<HTMLElement>(".plot");
const kindOf = (server: string) =>
  server === US ? "us" : server === rivals.pages ? "them" : "other";
const shown = () => numbers.climbs[picked("climb")];
const measure = () => (picked("measure") || "latency") as Measure;

function drawPlot(): void {
  const climb = shown();
  if (!plot || !climb) return;
  const now = plotOf(climb, measure());
  const ticks = plot.querySelector(".ticks");
  if (ticks) ticks.innerHTML = drawTicks(now);
  for (const path of plot.querySelectorAll<SVGPathElement>("path")) {
    const line = now.lines.find(({ server }) => server === path.dataset.server);
    path.setAttribute("class", `${kindOf(path.dataset.server ?? "")} ${line ? "" : "none"}`);
    if (line) path.setAttribute("d", pathOf(line));
  }
  // What is drawn last lies on top.
  for (const server of [rivals.pages, US]) {
    const path = plot.querySelector(`path[data-server="${server}"]`);
    path?.parentNode?.append(path);
  }
  for (const end of plot.querySelectorAll<HTMLElement>("[data-end]")) {
    const point = now.lines.find(({ server }) => server === end.dataset.end)?.points.at(-1);
    end.className = `${kindOf(end.dataset.end ?? "")} ${point ? "" : "none"}`;
    if (!point) continue;
    set(end, "--x", point[0]);
    set(end, "--y", point[1]);
  }
  say("[data-note]", NOTES[measure()]);
  say("[data-title]", numbers.pages.find(({ id }) => id === picked("climb"))?.title ?? "");
}

function compareWith(server: string): void {
  for (const kind of KINDS) {
    const input = document.querySelector<HTMLInputElement>(
      `input[name="against-${kind}"][value="${server}"]`,
    );
    if (!input) continue;
    input.checked = true;
    rivals[kind] = server;
  }
  drawLanes();
  drawPlot();
}

document.addEventListener("change", ({ target }) => {
  if (!(target instanceof HTMLInputElement)) return;
  if (target.name.startsWith("against-")) compareWith(target.value);
  else if (target.name === "climb" || target.name === "measure") drawPlot();
});

// A browser keeps what was picked when a page is loaded again or gone back to.
drawLanes();
drawPlot();

/* What is under the pointer. */

const tip = Object.assign(document.createElement("div"), { className: "tip", hidden: true });

/**
 * Shows rows of a name and a number over a point of a chart: inside its sides, and beside the
 * point where there is no room under `ceiling`.
 */
function tell(
  chart: HTMLElement,
  { x, y, ceiling }: { x: number; y: number; ceiling: number },
  rows: [string, string][],
): void {
  if (tip.parentElement !== chart) chart.append(tip);
  tip.replaceChildren(
    ...rows.map(([name, value]) => {
      const row = document.createElement("p");
      const number = document.createElement("b");
      number.textContent = value;
      row.append(name, " ", number);
      return row;
    }),
  );
  tip.hidden = false;
  const box = chart.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = tip;
  const above = y - height - 14;
  const fits = above >= ceiling;
  const beside = x - width - 16 >= box.left ? x - width - 16 : x + 16;
  const left = Math.min(Math.max(fits ? x - width / 2 : beside, box.left), box.right - width);
  tip.style.left = `${left - box.left}px`;
  tip.style.top = `${(fits ? above : ceiling) - box.top}px`;
}
const hush = () => {
  tip.hidden = true;
};

function overLane(event: PointerEvent, chart: HTMLElement, lanes: Lane[]): void {
  const row =
    event.target instanceof Element ? event.target.closest<HTMLElement>("[data-lane]") : null;
  const track = row?.querySelector(".track");
  const lane = lanes.find(({ id }) => id === row?.dataset.lane);
  if (!track || !lane) return hush();
  const box = track.getBoundingClientRect();
  const away = ({ at }: { at: number }) =>
    Math.abs(box.left + (at / 100) * box.width - event.clientX);
  const [near] = places(lane, lanes).toSorted((a, b) => away(a) - away(b));
  if (!near || away(near) > 24) return hush();
  const x = box.left + (near.at / 100) * box.width;
  tell(
    chart,
    { x, y: box.top + box.height / 2, ceiling: -Infinity },
    near.servers.map((server) => [
      server === US_ON_DISK ? "upstreamer, on disk" : server,
      near.text,
    ]),
  );
}
for (const { chart, lanes } of charts) {
  const over = (event: PointerEvent) => {
    if (!(event.target instanceof Element) || event.target.closest(".plot")) return;
    overLane(event, chart, lanes);
  };
  chart.addEventListener("pointermove", over);
  chart.addEventListener("pointerdown", over);
  // A finger leaves as soon as it is lifted. What it asked for stays until it touches elsewhere.
  chart.addEventListener("pointerleave", ({ pointerType }) => pointerType === "mouse" && hush());
}
document.addEventListener("pointerdown", ({ target }) => {
  if (!(target instanceof Element && target.closest(".chart"))) hush();
});

/** The point of a line that is nearest to the pointer. */
function nearest(event: PointerEvent | MouseEvent) {
  const climb = shown();
  if (!plot || !climb) return undefined;
  const box = plot.getBoundingClientRect();
  const points = plotOf(climb, measure()).lines.flatMap(({ server, points: all }) =>
    all.map(([px, py], index) => {
      const x = box.left + (px / 100) * box.width;
      const y = box.top + (py / 100) * box.height;
      return { server, index, x, y, away: Math.hypot(x - event.clientX, y - event.clientY) };
    }),
  );
  const best = Math.min(...points.map(({ away }) => away));
  // Where lines meet, the two that are compared come first.
  const rank = (server: string) => (server === rivals.pages ? 0 : server === US ? 1 : 2);
  const [near] = points
    .filter(({ away }) => away <= best + 1)
    .toSorted((a, b) => rank(a.server) - rank(b.server));
  return near && near.away < 48 ? { ...near, climb } : undefined;
}

const overPlot = (event: PointerEvent) => {
  const near = nearest(event);
  const chart = plot?.closest<HTMLElement>(".chart");
  if (!plot || !near || !chart) return hush();
  const { climb, index, server, x, y } = near;
  const ceiling = plot.getBoundingClientRect().top - 14;
  const rows = [...new Set([US, rivals.pages, server])].map((name): [string, string] => {
    const value = climb.measures[measure()][name]?.[index];
    return [name, value ? measured(value, measure()) : "gave up"];
  });
  tell(chart, { x, y, ceiling }, [["at", `${(climb.rates[index] ?? 0) / 1000}k/s`], ...rows]);
};
plot?.addEventListener("pointermove", overPlot);
plot?.addEventListener("pointerdown", overPlot);
plot?.addEventListener("click", (event) => {
  const near = nearest(event);
  if (near && near.server !== US && near.server !== rivals.pages) compareWith(near.server);
});

/* A link to a test opens its tables. */

function openLinked(): void {
  const linked =
    location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const fold = linked && linked.closest("details");
  if (!fold || fold.open) return;
  fold.open = true;
  linked.scrollIntoView();
}
addEventListener("hashchange", openLinked);
openLinked();
