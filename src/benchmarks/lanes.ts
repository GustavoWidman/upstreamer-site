/** The rows of the charts, from the tests of `docs/benchmarks.md`. */
import type { Climb, Test } from "../lib/benchmarks";
import { NOT_A_SERVER } from "./compare";
import type { Lane } from "./compare";

export interface Group {
  title: string;
  lanes: Lane[];
}

/** What the page's script draws with. */
export interface Numbers {
  pages: Lane[];
  /** By the id of the lane. */
  climbs: Record<string, Climb>;
  single: Lane[];
  cache: Lane[];
}

/** Tests by the heading they have in the document, each in a few words. */
interface Named {
  title: string;
  tests: Record<string, string>;
}

const REQUESTS: Named[] = [
  {
    title: "small responses",
    tests: {
      h1: "http/1.1, no tls",
      "h1-tls": "http/1.1",
      "h2-tls": "http/2",
      h3: "http/3",
      "tls-handshake": "new connections",
      "static-h2": "static files",
    },
  },
  {
    title: "1 mib at a time",
    tests: {
      "large-response": "downloads",
      "large-response-h3": "downloads, http/3",
      "large-upload": "uploads",
    },
  },
];
const SINGLE: Named[] = [
  ...REQUESTS,
  { title: "10,000 idle connections", tests: { "idle-tls": "memory" } },
  {
    title: "with more to do",
    tests: {
      "h1-hdr": "one more header",
      "h1-lb2": "round robin",
      "h1-lb2-least": "least requests",
      "h1-lb2-hash": "consistent hash",
      "h1-limit": "limit per client",
      "h1-limit-const": "one limit for all",
      "h1-metrics": "metrics",
      "h1-all": "all of it, http/1.1",
      "h2-tls-all": "all of it, http/2",
    },
  },
];
const CACHE: Named[] = [
  {
    title: "1 kib",
    tests: {
      "cache-h1": "http/1.1, no tls",
      "cache-h1-many": "one of 10,000 pages",
      "cache-h1-tls": "http/1.1",
      "cache-h2-tls": "http/2",
      "cache-h3": "http/3",
    },
  },
  { title: "larger, http/1.1", tests: { "cache-64k": "64 kib", "cache-1m": "1 mib" } },
];
const isCached = ({ name }: Test) => name.startsWith("cache-");

function laneOf({ name: id, kind, results }: Test, name: string, group: string): Lane {
  return {
    id,
    name,
    title: `${name}, ${group}`,
    kind,
    results: results
      .filter(({ server }) => server !== NOT_A_SERVER)
      .map(({ server, value, bound }) => ({ server, value, bound })),
  };
}

/** Page loads, one group for each network path. */
export function pageLoads(tests: readonly Test[]): Group[] {
  const groups = new Map<string, Lane[]>();
  for (const test of tests.filter(({ kind }) => kind === "pages")) {
    const [, protocol, path] = /^(HTTP\/[\d.]+)[^,]*, (.+?) \(\w+\)$/.exec(test.name) ?? [];
    if (!protocol || !path) throw new Error(`benchmarks: no protocol and path in ${test.name}`);
    const lane = laneOf(test, protocol.toLowerCase(), path);
    groups.set(path, [...(groups.get(path) ?? []), lane]);
  }
  return [...groups].map(([title, lanes]) => ({ title, lanes }));
}

/** Tests in their groups. One that a release adds comes last, under its own name. */
function grouped(tests: readonly Test[], named: readonly Named[]): Group[] {
  const left = new Map(tests.map((test) => [test.name, test]));
  const groups = named.map(({ title, tests: names }) => ({
    title,
    lanes: Object.entries(names).flatMap(([id, name]) => {
      const test = left.get(id);
      left.delete(id);
      return test ? [laneOf(test, name, title)] : [];
    }),
  }));
  const more = [...left.values()].map((test) => laneOf(test, test.name, "more"));
  groups.push({ title: "more", lanes: more });
  return groups.filter(({ lanes }) => lanes.length > 0);
}

/** The tests that repeat one kind of request. */
export const singles = (tests: readonly Test[]) =>
  grouped(
    tests.filter((test) => test.kind !== "pages" && !isCached(test)),
    SINGLE,
  );

/** Those that an origin answers and that ask a proxy for nothing more. */
export function plainRequests(tests: readonly Test[]): Lane[] {
  const titles = new Set(REQUESTS.map(({ title }) => title));
  return singles(tests).flatMap(({ title, lanes }) => (titles.has(title) ? lanes : []));
}

/** The tests that a cache answers. */
export const cached = (tests: readonly Test[]) => grouped(tests.filter(isCached), CACHE);

export function numbersOf(tests: readonly Test[]): Numbers {
  return {
    pages: pageLoads(tests).flatMap(({ lanes }) => lanes),
    climbs: Object.fromEntries(
      tests.flatMap(({ name, climb }) => (climb ? [[name, climb] as const] : [])),
    ),
    single: singles(tests).flatMap(({ lanes }) => lanes),
    cache: cached(tests).flatMap(({ lanes }) => lanes),
  };
}
