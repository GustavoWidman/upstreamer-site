/** The measured rates the page shows, picked from upstreamer's published tables. */
import { benchmark, type Result } from "../lib/benchmarks";
import { readSource } from "../lib/upstreamer";
import type { Protocol, Ranked } from "./rates";

const US = "upstreamer";
/** What most readers run today. The runner-up of each test joins them. */
const FAMILIAR = ["nginx", "haproxy", "caddy", "envoy", "traefik"];
const TESTS: Record<Protocol, string> = {
  "http/1.1": "h1-tls",
  "http/2": "h2-tls",
  "http/3": "h3",
};

/** The servers of a test, fastest first. */
function field(test: string): Ranked[] {
  const results = benchmark(test).results.toSorted((a, b) => b.value - a.value);
  if (results[0].server !== US) throw new Error(`${test}: ${results[0].server} leads the ranking`);
  return results
    .filter(({ server }, place) => place < 2 || FAMILIAR.includes(server))
    .map((result) => ({
      server: result.server,
      rate: exact(test, result),
      heldBack: result.heldBack,
    }));
}

function exact(test: string, { server, value, bound }: Result): number {
  if (bound !== "exact") throw new Error(`${test}: the number of ${server} is a bound, not a rate`);
  return value;
}

export const rates = (): Record<Protocol, Ranked[]> => ({
  "http/1.1": field(TESTS["http/1.1"]),
  "http/2": field(TESTS["http/2"]),
  "http/3": field(TESTS["http/3"]),
});

/** How many servers were measured, and how many the page leaves to the benchmarks. */
export const measured = (): number => benchmark(TESTS["http/1.1"]).results.length;

const STACKED: Record<string, string> = {
  upstreamer: "upstreamer",
  h2o: "h2o",
  nginx: "nginx",
  caddy: "caddy",
  httpd: "apache",
};

/** Memory for ten thousand idle connections, in MiB. */
export const memory = (): { server: string; mib: number }[] => {
  const { results } = benchmark("idle-tls");
  return Object.entries(STACKED).map(([server, name]) => {
    const result = results.find((one) => one.server === server);
    if (!result) throw new Error(`idle-tls has no ${server}`);
    return { server: name, mib: exact("idle-tls", result) };
  });
};

/** The processor every server ran on, such as `i9-13900k`. */
export const processor = (): string => {
  const [, name] =
    /bare-metal (?:Intel|AMD) (.+?) running/.exec(readSource("docs/benchmarks.md")) ?? [];
  if (!name) throw new Error("docs/benchmarks.md does not name the processor");
  return name.toLowerCase();
};

/** What one idle connection costs upstreamer, as the table prints it, such as `1.3 kib`. */
export const perConnection = (): string => {
  const [, table = ""] = readSource("docs/benchmarks.md").split("### `idle-tls`");
  const size = /^\| \*\*upstreamer\*\* \|.*\| ([\d.]+ KiB) \|$/m.exec(table)?.[1];
  if (!size) throw new Error("idle-tls has no size per connection");
  return size.toLowerCase();
};
