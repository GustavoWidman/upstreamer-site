import { describe, expect, test } from "bun:test";

import { readFileSync } from "node:fs";

import { parseBenchmarks } from "../lib/benchmarks";
import { readSource } from "../lib/upstreamer";
import {
  firsts,
  pathOf,
  places,
  plotOf,
  RIVALS,
  rivalsOf,
  short,
  standing,
  times,
  US,
  US_ON_DISK,
} from "./compare";
import type { Lane } from "./compare";
import { charted, folded } from "./folded";
import { kernelGroups, withKernelChart } from "./kernels";
import { numbersOf, plainRequests } from "./lanes";

const markdown = readSource("docs/benchmarks.md");
const numbers = numbersOf(parseBenchmarks(markdown));

/** Page loads as the document has them. A release may leave them out. */
const PAGE_LOADS = `## Page loads

<picture>
  <img alt="page loads" src="img/page-load-light.svg">
</picture>

| page loads | upstreamer | best of the rest | difference |
|---|--:|--:|--:|
| HTTP/2, same network | 64,000 | 48,000 (h2o) | +33% |

A number with ≥ is a lower bound.

## Every server's page loads

### HTTP/2, same network (\`lan\`)

| server | sustained, req/s |
|---|--:|
| **upstreamer** | 64,000 |
| h2o † | 48,000 |

Request p99, in ms, at each rate:

| server | 48k/s | 64k/s |
|---|--:|--:|
| **upstreamer** | 1.2 | 3.4 |
| h2o | 5.6 | - |
`;

const lane = (kind: Lane["kind"], ...values: [string, number][]): Lane => ({
  id: "one",
  name: "one",
  title: "one",
  kind,
  results: values.map(([server, value]) => ({ server, value, bound: "exact" })),
});

describe("a ratio", () => {
  const score = (value: number, bound: "exact" | "atLeast" | "below" = "exact") => ({
    server: "",
    value,
    bound,
  });

  test("says how many times as much", () => {
    expect(times(score(48_000), score(24_000), "pages")).toBe("2×");
    expect(times(score(386_125), score(278_268), "requests")).toBe("1.4×");
    expect(times(score(24_000), score(32_000), "pages")).toBe("0.8×");
  });
  test("is turned around for memory, where less is better", () => {
    expect(times(score(19.7), score(349.4), "memory")).toBe("18×");
  });
  test("keeps the bounds of its numbers", () => {
    expect(times(score(32_000, "atLeast"), score(24_000), "pages")).toBe("≥ 1.3×");
    expect(times(score(24_000), score(1500, "below"), "pages")).toBe("≥ 16×");
    expect(times(score(24_000), score(32_000, "atLeast"), "pages")).toBe("≤ 0.8×");
    expect(times(score(24_000, "atLeast"), score(32_000, "atLeast"), "pages")).toBe("?");
  });
});

test("a number is as short as it can be", () => {
  expect([420_270, 1_793_277, 999_800, 9_999.9, 8191].map(short)).toEqual([
    "420k",
    "1.8m",
    "1m",
    "10k",
    "8,191",
  ]);
});

describe("a lane", () => {
  test("puts the best at its far end, the least memory too", () => {
    const speed = lane("requests", [US, 400], ["nginx", 100]);
    const memory = lane("memory", [US, 20], ["nginx", 80]);
    for (const one of [speed, memory]) {
      const { us, them, times: ratio } = standing(one, [one], "nginx");
      expect([us.at, them?.at, ratio]).toEqual([100, 25, "4×"]);
    }
  });
  test("of page loads has the scale of the others beside it", () => {
    const [slow, fast] = [lane("pages", [US, 32_000]), lane("pages", [US, 64_000])];
    expect(standing(slow, [slow, fast], "nginx")).toEqual({
      us: { at: 50, text: "32k" },
      them: undefined,
      times: "",
    });
  });
  test("names every server that shares a place", () => {
    const one = lane("requests", ["a", 100], ["b", 50], ["c", 50]);
    expect(places(one, [one]).map(({ at, servers }) => [at, servers])).toEqual([
      [50, ["b", "c"]],
      [100, ["a"]],
    ]);
  });
});

test("is first only where no other number can be as good", () => {
  const ahead = lane("requests", [US, 400], [US_ON_DISK, 500], ["nginx", 100]);
  const behind = lane("requests", [US, 400], ["nginx", 401]);
  const lighter = lane("memory", [US, 20], ["nginx", 80]);
  const open = lane("pages", [US, 32_000]);
  open.results.push({ server: "h2o", value: 24_000, bound: "atLeast" });
  expect([ahead, behind, lighter, open].map((one) => firsts([one]))).toEqual([1, 0, 1, 0]);
  expect(firsts([ahead, behind, lighter])).toBe(2);
});

describe("a plot", () => {
  const climb = {
    rates: [1000, 2000, 4000],
    measures: {
      latency: { [US]: [1, 1, 10], nginx: [1, 100, null] },
      cpu: { [US]: [30, 20, 10], nginx: [60, 50, null] },
      memory: { [US]: [8, 8, 8], nginx: [60, 60, null] },
    },
  };
  test("ends a line at the last rate the server sustained", () => {
    const [us, nginx] = plotOf(climb, "latency").lines;
    expect(us?.points.map(([x]) => x)).toEqual([0, 50, 100]);
    expect(nginx?.points.map(([x]) => x)).toEqual([0, 50]);
  });
  test("starts at zero only for cpu", () => {
    expect(plotOf(climb, "cpu").y[0]).toEqual({ at: 100, text: "0 µs" });
    expect(plotOf(climb, "latency").y.map(({ text }) => text)).toEqual(["1 ms", "10 ms", "100 ms"]);
  });
  test("gives every line as many points", () => {
    const counts = plotOf(climb, "cpu").lines.map((line) => pathOf(line).split("L").length);
    expect(new Set(counts)).toEqual(new Set([12]));
  });
});

describe("the released numbers", () => {
  test("have every rate of every measure of a page load", () => {
    for (const { id, results } of numbers.pages) {
      const climb = numbers.climbs[id];
      expect(climb?.rates.length).toBeGreaterThan(4);
      expect(climb?.rates).toEqual(climb?.rates.toSorted((a, b) => a - b) ?? []);
      const ran = results.filter(({ bound }) => bound !== "below").map(({ server }) => server);
      for (const table of Object.values(climb?.measures ?? {})) {
        expect(Object.keys(table).toSorted()).toEqual(ran.toSorted());
      }
    }
  });
  test("fit in the plot, whatever is measured", () => {
    for (const climb of Object.values(numbers.climbs)) {
      for (const measure of ["latency", "cpu", "memory"] as const) {
        const { x, y, lines } = plotOf(climb, measure);
        const all = [...x, ...y].map(({ at }) => at).concat(lines.flatMap((l) => l.points.flat()));
        expect(Math.min(...all)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...all)).toBeLessThanOrEqual(100);
        expect(y.length).toBeGreaterThanOrEqual(3);
        expect(y.length).toBeLessThanOrEqual(7);
      }
    }
  });
  test("are of servers the page can compare with", () => {
    const lanes = [...numbers.pages, ...numbers.single, ...numbers.cache];
    const servers = new Set(lanes.flatMap(({ results }) => results.map(({ server }) => server)));
    servers.delete(US);
    servers.delete(US_ON_DISK);
    expect([...servers].filter((server) => !RIVALS.some((rival) => rival === server))).toEqual([]);
    expect(rivalsOf(lanes)).toHaveLength(servers.size);
  });
  test("have the nine requests the front page counts", () => {
    expect(plainRequests(parseBenchmarks(markdown))).toHaveLength(9);
  });
});

test("page loads are read with their rates, and folded under a chart", () => {
  const { pages, climbs } = numbersOf(parseBenchmarks(PAGE_LOADS));
  expect(pages.map(({ title }) => title)).toEqual(["http/2, same network"]);
  expect(pages[0]?.results).toEqual([
    { server: US, value: 64_000, bound: "exact" },
    { server: "h2o", value: 48_000, bound: "atLeast" },
  ]);
  expect(climbs[pages[0]?.id ?? ""]?.rates).toEqual([48_000, 64_000]);
  expect(climbs[pages[0]?.id ?? ""]?.measures.latency.h2o).toEqual([5.6, null]);
  const { charts } = charted(folded(PAGE_LOADS));
  expect(charts.map(([name]) => name)).toEqual(["page-load"]);
  expect(charts[0]?.[1]).toContain("</details>\n\nA number with ≥ is a lower bound.");
});

describe("the folded document", () => {
  const page = folded(markdown);
  const charts = charted(page).charts.length;
  test("has a chart for every picture", () => {
    expect(charts).toBe(markdown.match(/<picture>/g)?.length ?? 0);
    expect(page).not.toContain("<picture>");
  });
  test("has every test under a fold, and every line of the original", () => {
    const tests = parseBenchmarks(markdown).length;
    expect(page.match(/<details/g)).toHaveLength(tests + charts);
    expect(page.match(/<\/details>/g)).toHaveLength(tests + charts);
    const lines = new Set(page.split("\n"));
    const lost = markdown
      .replaceAll(/<picture>[\s\S]*?<\/picture>/g, "")
      .replace(" Requests per second, except the last row, which is memory.", "")
      .split("\n")
      .filter((line) => !lines.has(line));
    expect(lost).toEqual([]);
  });
});

describe("the kernels", () => {
  const guide = readFileSync(new URL("../../docs/epitaph.md", import.meta.url), "utf8");
  test("are compared from the tables of the page", () => {
    const groups = kernelGroups(guide);
    expect(groups.map(({ title }) => title)).toEqual(["1 KiB responses", "1 MiB responses"]);
    const [upstreamer, nginx] = groups[0]?.proxies ?? [];
    expect(upstreamer).toEqual({
      name: "upstreamer",
      linux: { text: "282k", value: 282_000, bound: "exact" },
      epitaph: { text: "479k", value: 479_000, bound: "exact" },
      own: { text: "698k", value: 698_000, bound: "exact" },
    });
    expect(nginx?.own).toBeUndefined();
  });
  test("say how many times as much one does, and that it could be more", () => {
    const [small, large] = kernelGroups(guide).map(({ proxies }) => proxies[0]);
    if (!small?.own || !large?.own) throw new Error("upstreamer has a build for Epitaph");
    expect(times(small.own, small.epitaph, "requests")).toBe("1.5×");
    expect(times(large.own, large.epitaph, "requests")).toBe("≥ 1.8×");
  });
  test("keep their tables, under the chart", () => {
    const page = withKernelChart(guide);
    expect(charted(page).charts.map(([name]) => name)).toEqual(["kernels"]);
    expect(page).toContain("| upstreamer | 8,230 | 18,500 |");
  });
});
