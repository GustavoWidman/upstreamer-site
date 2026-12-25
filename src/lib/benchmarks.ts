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

export interface Test {
  /** The heading of the test, such as `HTTP/2, same network (lan)` or `h1-tls`. */
  name: string;
  /** `pages`: the highest page load sustained. `requests`: requests per second. `memory`: MiB. */
  kind: "pages" | "requests" | "memory";
  /** In the order of the table, upstreamer included. */
  results: Result[];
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

function boundOf(text: string): Bound {
  if (/[≥†]/.test(text)) return "atLeast";
  return text.includes("<") ? "below" : "exact";
}

export function parseBenchmarks(markdown: string): Test[] {
  const tests: Test[] = [];
  let heading = "";
  let current: Test | undefined;
  for (const line of markdown.split("\n")) {
    const title = /^### (.+)/.exec(line)?.[1];
    if (title) {
      heading = title.replaceAll("`", "");
      current = undefined;
    } else if (line.startsWith("| server | ")) {
      const kind = kindOf(line.split("|")[2]?.trim() ?? "");
      current = heading && kind ? { name: heading, kind, results: [] } : undefined;
      if (current) tests.push(current);
    } else if (!line.trim()) {
      // A test's second table lists the servers that were left out, without numbers.
      current = undefined;
    } else if (current && line.startsWith("| ")) {
      const [name = "", value = ""] = line
        .split("|")
        .slice(1, 3)
        .map((cell) => cell.trim());
      const parsed = Number(value.replaceAll(/[^\d.]/g, ""));
      if (!Number.isFinite(parsed) || !/\d/.test(value)) {
        throw new Error(`benchmarks: no number in \`${line}\` under ${heading}`);
      }
      current.results.push({
        server: name.replaceAll(/[*†‡\\\s]/g, ""),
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
