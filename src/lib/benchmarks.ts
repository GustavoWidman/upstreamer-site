import { readSource } from "./upstreamer";

/**
 * Every server's results, read from the tables of upstreamer's `docs/benchmarks.md`. Pages take
 * their numbers from here, so a number on the site is always one the harness published.
 */

/** How a printed number relates to the real one: `≥`, `<` or neither in the table. */
export type Bound = "exact" | "atLeast" | "below";

export interface Result {
  server: string;
  value: number;
  bound: Bound;
  /** The table marks the server as held back by something other than its CPU. */
  heldBack: boolean;
}

/** What a page-load test records at each rate: the request p99 in ms, CPU per request in µs, MiB. */
export const MEASURES = ["latency", "cpu", "memory"] as const;
export type Measure = (typeof MEASURES)[number];

/** A page-load test, rate by rate. A server has no number at the rates it did not sustain. */
export interface Climb {
  /** Requests per second offered, from the lowest. */
  rates: number[];
  measures: Record<Measure, Record<string, (number | null)[]>>;
}

export interface Test {
  /** The heading of the test, such as `HTTP/2, same network (lan)` or `h1-tls`. */
  name: string;
  /** `pages`: the highest page load sustained. `requests`: requests per second. `memory`: MiB. */
  kind: "pages" | "requests" | "memory";
  /** In the order of the table, upstreamer included. */
  results: Result[];
  /** Page loads alone have one. */
  climb?: Climb;
}

/** What the first number column of a test's table holds. Other tables are not results. */
function kindOf(column: string): Test["kind"] | undefined {
  switch (column) {
    case "sustained, req/s":
      return "pages";
    case "req/s":
      return "requests";
    case "proxy memory (PSS)":
      return "memory";
    default:
      return undefined;
  }
}

/** The measure a line above a table of rates announces. */
function measureOf(line: string): Measure | undefined {
  if (!line.endsWith("at each rate:")) return undefined;
  if (line.startsWith("Request p99, in ms")) return "latency";
  if (line.startsWith("Proxy CPU per request, in µs")) return "cpu";
  if (line.startsWith("Peak proxy memory (PSS), in MiB")) return "memory";
  throw new Error(`benchmarks: unknown measure in \`${line}\``);
}

/** The cells of a row of a table. */
function cellsOf(line: string): string[] {
  return line
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());
}

function serverOf(cell: string): string {
  return cell.replaceAll(/[*†‡§\\\s]/g, "");
}

function rateOf(cell: string): number {
  const rate = Number(/^([\d.]+)k\/s$/.exec(cell)?.[1]) * 1000;
  if (!Number.isFinite(rate)) throw new Error(`benchmarks: no rate in \`${cell}\``);
  return rate;
}

function boundOf(text: string): Bound {
  if (/[≥†]/.test(text)) return "atLeast";
  return text.includes("<") ? "below" : "exact";
}

export function parseBenchmarks(markdown: string): Test[] {
  const tests: Test[] = [];
  let heading = "";
  /** The test whose heading was read last, once its results have been. */
  let test: Test | undefined;
  let measure: Measure | undefined;
  /** What the rows that follow belong to. */
  let table: "results" | "climb" | undefined;

  for (const line of markdown.split("\n")) {
    const title = /^### (.+)/.exec(line)?.[1];
    if (title) {
      heading = title.replaceAll("`", "");
      test = undefined;
      measure = undefined;
      table = undefined;
    } else if (line.startsWith("| server | ")) {
      const [, first = "", ...rest] = cellsOf(line);
      const kind = kindOf(first);
      table = undefined;
      if (heading && kind) {
        test = { name: heading, kind, results: [] };
        tests.push(test);
        table = "results";
      } else if (test && measure) {
        test.climb ??= { rates: [], measures: { latency: {}, cpu: {}, memory: {} } };
        test.climb.rates = [first, ...rest].map(rateOf);
        table = "climb";
      }
    } else if (!line.trim()) {
      // A test's second table lists the servers that were left out, without numbers.
      table = undefined;
    } else if (measureOf(line)) {
      measure = measureOf(line);
    } else if (table && test && line.startsWith("| ")) {
      const [name = "", ...cells] = cellsOf(line);
      const [value = ""] = cells;
      if (table === "climb" && test.climb && measure) {
        const numbers = cells.map((cell) =>
          cell === "-" ? null : Number(cell.replaceAll(",", "")),
        );
        if (numbers.length !== test.climb.rates.length || numbers.some(Number.isNaN)) {
          throw new Error(`benchmarks: not a number for each rate in \`${line}\` under ${heading}`);
        }
        test.climb.measures[measure][serverOf(name)] = numbers;
        continue;
      }
      const parsed = Number(value.replaceAll(/[^\d.]/g, ""));
      if (!Number.isFinite(parsed) || !/\d/.test(value)) {
        throw new Error(`benchmarks: no number in \`${line}\` under ${heading}`);
      }
      test.results.push({
        server: serverOf(name),
        value: parsed,
        bound: boundOf(name + value),
        heldBack: name.replaceAll("**", "").includes("*"),
      });
    }
  }
  return tests;
}

let tests: Test[] | undefined;

export function benchmarks(): Test[] {
  tests ??= parseBenchmarks(readSource("docs/benchmarks.md"));
  return tests;
}

/** One test by its heading. Throws when a release renames it, so no page can show a stale one. */
export function benchmark(name: string): Test {
  const test = benchmarks().find((candidate) => candidate.name === name);
  if (!test) {
    const known = benchmarks().map((candidate) => candidate.name);
    throw new Error(`benchmarks: no test \`${name}\` among ${known.join(", ")}`);
  }
  return test;
}
