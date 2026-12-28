/** How upstreamer and one other server compare, as positions and words. The page and its script share it. */
import type { Climb, Measure, Result, Test } from "../lib/benchmarks";

export const US = "upstreamer";
/** upstreamer with its cache on disk, which the cache tests have beside the one in memory. */
export const US_ON_DISK = "upstreamer-disk";

/** A server that ran without a proxy in between, to show what the load generator can do. */
export const NOT_A_SERVER = "direct(noproxy)";

/** The others, the best known first. */
export const RIVALS = [
  "nginx",
  "h2o",
  "haproxy",
  "envoy",
  "caddy",
  "traefik",
  "varnish",
  "squid",
  "trafficserver",
  "sozu",
  "ferron",
  "httpd",
  "lighttpd",
] as const;

export type Kind = Test["kind"];
export type Amount = Pick<Result, "value" | "bound">;
export type Score = Amount & Pick<Result, "server">;

/** A row of a chart: one test, and what every server did in it. */
export interface Lane {
  id: string;
  name: string;
  /** Its name and its group's, for where it stands alone. */
  title: string;
  kind: Kind;
  results: Score[];
}

export interface Dot {
  /** Percent of the track, from its left end. */
  at: number;
  text: string;
}

export interface Standing {
  us: Dot;
  /** Missing where the server was left out of the test. */
  them?: Dot;
  /** How many times as much upstreamer does, or how many times less memory it takes. */
  times: string;
}

const MARKS = { exact: "", atLeast: "≥ ", below: "< " } as const;

/** `48k`, `1.8m` or `8,191`: short, and exact where that is as short. */
export function short(value: number): string {
  if (value >= 999_500) return `${trimmed(value / 1_000_000)}m`;
  if (value >= 9999.5) return `${Math.round(value / 1000)}k`;
  return Math.round(value).toLocaleString("en-US");
}

/** One digit after the point below ten, unless it is a zero. */
export function trimmed(value: number): string {
  return value >= 9.95 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "");
}

export function textOf({ value, bound }: Score, kind: Kind): string {
  const number =
    kind === "memory"
      ? `${trimmed(value)} mib`
      : kind === "pages"
        ? `${value / 1000}k`
        : short(value);
  return MARKS[bound] + number;
}

/** The far end of a track: the most of any test for page loads, else the best of the test. */
export function farEnd(lane: Lane, lanes: readonly Lane[]): number {
  if (lane.kind === "pages") {
    return Math.max(...lanes.flatMap(({ results }) => results.map(({ value }) => value)));
  }
  const values = lane.results.map(({ value }) => value);
  return lane.kind === "memory" ? Math.min(...values) : Math.max(...values);
}

export function placeOf(value: number, lane: Lane, end: number): number {
  const share = lane.kind === "memory" ? end / value : value / end;
  return Math.round(share * 1000) / 10;
}

/** What can be said of the ratio when either number may be only a bound of the real one. */
export function times(us: Amount, them: Amount, kind: Kind): string {
  const [more, less] = kind === "memory" ? [them, us] : [us, them];
  const ratio = trimmed(more.value / less.value);
  const atLeast = more.bound === "atLeast" || less.bound === "below";
  const atMost = more.bound === "below" || less.bound === "atLeast";
  if (atLeast && atMost) return "?";
  return `${atLeast ? "≥ " : atMost ? "≤ " : ""}${ratio}×`;
}

export function standing(lane: Lane, lanes: readonly Lane[], rival: string): Standing {
  const end = farEnd(lane, lanes);
  const dot = (server: string): [Score, Dot] | undefined => {
    const result = lane.results.find((one) => one.server === server);
    return (
      result && [result, { at: placeOf(result.value, lane, end), text: textOf(result, lane.kind) }]
    );
  };
  const us = dot(US);
  if (!us) throw new Error(`benchmarks: no upstreamer in ${lane.id}`);
  const them = dot(rival);
  return { us: us[1], them: them?.[1], times: them ? times(us[0], them[0], lane.kind) : "" };
}

/** The others that ran in any of some tests. */
export function rivalsOf(lanes: readonly Lane[]): string[] {
  const ran = new Set(lanes.flatMap(({ results }) => results.map(({ server }) => server)));
  return RIVALS.filter((server) => ran.has(server));
}

/** In how many of some tests no other server does as much, whatever their numbers are bounds of. */
export function firsts(lanes: readonly Lane[]): number {
  return lanes.filter(({ kind, results }) => {
    const us = results.find(({ server }) => server === US);
    const others = results.filter(({ server }) => server !== US && server !== US_ON_DISK);
    return others.every((them) => {
      const [more, less] = kind === "memory" ? [them, us] : [us, them];
      if (!more || !less) return false;
      return more.value > less.value && more.bound !== "below" && less.bound !== "atLeast";
    });
  }).length;
}

/** Every place of a lane where a server stands, with the servers that share it. */
export function places(lane: Lane, lanes: readonly Lane[]): (Dot & { servers: string[] })[] {
  const end = farEnd(lane, lanes);
  const found = new Map<number, Dot & { servers: string[] }>();
  for (const result of lane.results) {
    const at = placeOf(result.value, lane, end);
    const place = found.get(at) ?? { at, text: textOf(result, lane.kind), servers: [] };
    place.servers.push(result.server);
    found.set(at, place);
  }
  return [...found.values()].toSorted((a, b) => a.at - b.at);
}

/* The climb: one measure of every server, against the load offered. */

export interface Tick {
  at: number;
  text: string;
}
export interface Line {
  server: string;
  /** `[x, y]` in percent of the plot, y from the top. */
  points: [number, number][];
}
export interface Plot {
  x: Tick[];
  y: Tick[];
  lines: Line[];
}

const UNITS: Record<Measure, (value: number) => string> = {
  latency: (value) => (value >= 1000 ? `${trimmed(value / 1000)} s` : `${trimmed(value)} ms`),
  cpu: (value) => `${trimmed(value)} µs`,
  memory: (value) => (value >= 1000 ? `${trimmed(value / 1024)} gib` : `${trimmed(value)} mib`),
};

export function measured(value: number, measure: Measure): string {
  return UNITS[measure](value);
}

/** 1, 2 and 5 times the powers of ten between two numbers, or the powers alone if those are enough. */
function roundNumbers(low: number, high: number): number[] {
  const powers = [0.1, 1, 10, 100, 1000, 10_000];
  const inside = (value: number) => value >= low && value <= high;
  const tens = powers.filter(inside);
  if (tens.length >= 3) return tens;
  return powers.flatMap((power) => [power, 2 * power, 5 * power]).filter(inside);
}

function scaleOf(
  values: number[],
  measure: Measure,
): { ticks: number[]; at: (v: number) => number } {
  const [least, most] = [Math.min(...values), Math.max(...values)];
  if (measure === "cpu") {
    const step = [10, 20, 25, 50, 100, 200, 500].find((size) => most / size <= 5) ?? 1000;
    const top = Math.max(most * 1.06, step);
    const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, index) => index * step);
    return { ticks, at: (value) => 100 - (value / top) * 100 };
  }
  // Equal steps are equal ratios, so that 1 ms and 1 s fit in one plot. It spans at least a factor
  // of ten, for servers that do much the same to look it.
  const high = Math.log(most * 1.35);
  const low = Math.min(Math.log(least / 1.35), high - Math.log(10));
  return {
    ticks: roundNumbers(Math.exp(low), Math.exp(high)),
    at: (value) => 100 - ((Math.log(value) - low) / (high - low)) * 100,
  };
}

const tenth = (value: number) => Math.round(value * 10) / 10;

export function plotOf(climb: Climb, measure: Measure): Plot {
  const { rates } = climb;
  const table = climb.measures[measure];
  const values = Object.values(table).flatMap((row) => row.filter((value) => value !== null));
  const scale = scaleOf(values, measure);
  const [first = 1, last = 1] = [rates[0], rates.at(-1)];
  const x = (rate: number) => tenth((Math.log(rate / first) / Math.log(last / first)) * 100);
  return {
    x: rates.map((rate) => ({ at: x(rate), text: `${rate / 1000}k` })),
    y: scale.ticks.map((value) => ({ at: tenth(scale.at(value)), text: measured(value, measure) })),
    lines: Object.entries(table).map(([server, row]) => ({
      server,
      points: rates.flatMap((rate, index): [number, number][] => {
        const value = row[index];
        return value === null || value === undefined ? [] : [[x(rate), tenth(scale.at(value))]];
      }),
    })),
  };
}

/** A line as path data. Every line has as many points, so that one can turn into another. */
export function pathOf({ points }: Line, count = 12): string {
  const last = points.at(-1) ?? [0, 100];
  const all = [
    ...points,
    ...Array.from({ length: Math.max(0, count - points.length) }, () => last),
  ];
  return `M${all.map(([x, y]) => `${x} ${y}`).join("L")}`;
}
