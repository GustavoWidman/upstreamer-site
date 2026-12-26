/**
 * The running config as the page shows it: the last one that compiled, as sites with their steps
 * in the order a request comes to them. A step keeps its key while the file around it changes, so
 * its row, its part of the machine and the requests on it stay the same ones.
 */
import type { ConfigMap, Diagnostic, ErrorRoute, Report, Site, Step } from "./engine-types";

/** One step of a site, as one row. */
export interface Row {
  key: string;
  step: Step;
  /** How many blocks of steps it is inside. */
  depth: number;
  /** The error route it belongs to. */
  error: ErrorRoute | null;
  /** Whether it is the first step of its error route. */
  opens: boolean;
  /** Where it sends requests. */
  wheels: Wheel[];
}

/** An origin at one `proxy` step. */
export interface Wheel {
  key: string;
  /** The id of the origin in the traffic. */
  origin: string;
  name: string;
  weight: number;
}

export interface SiteView {
  site: Site;
  rows: Row[];
}

export interface Running {
  /** Counts the configs that ran on this page. */
  version: number;
  /** The text that compiled. */
  text: string;
  summary: string;
  warnings: Diagnostic[];
  map: ConfigMap;
  sites: SiteView[];
  /** Rows by the id of their step, in this version. */
  rows: ReadonlyMap<string, Row>;
}

/** Pods are only known to the running program. The page draws this many. */
const PODS = 3;

const nameOf = (url: string): string => url.replace(/^https?:\/\//, "");

/** Gives the pools whose members are found at run time some members to draw. */
function withPods(map: ConfigMap): ConfigMap {
  if (map.pools.every((pool) => !pool.source)) return map;
  const origins = [...map.origins];
  const pools = map.pools.map((pool) => {
    const { source } = pool;
    if (!source) return pool;
    const members = Array.from({ length: PODS }, (_, n) => {
      const id = `${pool.id}/pod/${n + 1}`;
      origins.push({
        id,
        url: `${source.label}#${n + 1}`,
        host: `pod ${n + 1}`,
        port: 0,
        tls: null,
        idleMs: 0,
        probe: source.probe,
        pools: [pool.id],
        steps: [],
      });
      return { origin: id, weight: 1 };
    });
    return { ...pool, members };
  });
  return { ...map, origins, pools };
}

function wheelsOf(step: Step, map: ConfigMap): Omit<Wheel, "key">[] {
  const { pool: poolId, origin: originId } = step.action;
  const members =
    map.pools.find((pool) => pool.id === poolId)?.members ??
    (originId ? [{ origin: originId, weight: 1 }] : []);
  return members.flatMap(({ origin, weight }) => {
    const facts = map.origins.find((one) => one.id === origin);
    if (!facts) return [];
    return { origin, weight, name: facts.port === 0 ? facts.host : nameOf(facts.url) };
  });
}

/** What a step is, without where it is. */
const signature = ({ action, when, name }: Step): string =>
  JSON.stringify([action.kind, action.label, when, name]);

/** How much two rows are the same step: 0 is not at all. */
function likeness(a: Row, b: Row): number {
  if (a.step.action.kind !== b.step.action.kind || !a.error !== !b.error) return 0;
  if (signature(a.step) === signature(b.step)) return 4;
  return a.step.name !== null && a.step.name === b.step.name ? 3 : 2;
}

/**
 * Pairs the rows of two versions of a site in order, so that the most alike pairs add up to the
 * most. Gives the index of the old row for each new one.
 */
function align(old: Row[], now: Row[]): (number | undefined)[] {
  const best = Array.from({ length: old.length + 1 }, () => new Uint32Array(now.length + 1));
  for (let i = old.length - 1; i >= 0; i -= 1) {
    for (let j = now.length - 1; j >= 0; j -= 1) {
      const like = likeness(old[i]!, now[j]!);
      const paired = like && like + best[i + 1]![j + 1]!;
      best[i]![j] = Math.max(paired, best[i + 1]![j]!, best[i]![j + 1]!);
    }
  }
  const pairs: (number | undefined)[] = now.map(() => undefined);
  for (let i = 0, j = 0; i < old.length && j < now.length;) {
    const like = likeness(old[i]!, now[j]!);
    if (like && best[i]![j] === like + best[i + 1]![j + 1]!) {
      pairs[j] = i;
      i += 1;
      j += 1;
    } else if (best[i]![j] === best[i + 1]![j]!) i += 1;
    else j += 1;
  }
  return pairs;
}

let keys = 0;

/** The view of a config that compiled. Rows it shares with `previous` keep their keys. */
export function running(
  report: Extract<Report, { ok: true }>,
  text: string,
  previous?: Running,
): Running {
  const map = withPods(report.map);
  const rows = new Map<string, Row>();
  const sites = map.sites
    .filter((site) => !site.derived)
    .map((site, index): SiteView => {
      const list: Row[] = [];
      const add = (steps: Step[], depth: number, error: ErrorRoute | null): void => {
        steps.forEach((step, n) => {
          const opens = error !== null && depth === 0 && n === 0;
          const wheels = wheelsOf(step, map).map((wheel) => ({ ...wheel, key: "" }));
          list.push({ key: "", step, depth, error, opens, wheels });
          add(step.steps, depth + 1, error);
        });
      };
      add(site.steps, 0, null);
      for (const error of site.errors) add(error.steps, 0, error);

      const old =
        previous?.sites.find((one) => one.site.name === site.name) ?? previous?.sites[index];
      const pairs = align(old?.rows ?? [], list);
      list.forEach((row, n) => {
        const pair = pairs[n];
        row.key = pair === undefined ? `step-${(keys += 1)}` : old!.rows[pair]!.key;
        for (const wheel of row.wheels) wheel.key = `${row.key} ${wheel.name}`;
        rows.set(row.step.id, row);
      });
      return { site, rows: list };
    });
  const version = (previous?.version ?? 0) + 1;
  const { summary, warnings } = report;
  return { version, text, summary, warnings, map, sites, rows };
}

/**
 * Where the lines of the running config are in the file as it is written now. A change moves the
 * lines after it, and a line inside the change has no place.
 */
export function lineMap(ran: string, written: string): (line: number) => number | undefined {
  const [a, b] = [ran.split("\n"), written.split("\n")];
  const shorter = Math.min(a.length, b.length);
  let head = 0;
  while (head < shorter && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < shorter - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return (line) => {
    if (line <= head) return line;
    if (line > a.length - tail) return line + b.length - a.length;
    // One line that is being written is still the line it was.
    return a.length === b.length ? line : undefined;
  };
}

/** The innermost row written at a line, among the rows of every site. */
export function rowAt(running: Running, line: number): { site: SiteView; row: Row } | undefined {
  let found: { site: SiteView; row: Row; size: number } | undefined;
  for (const site of running.sites) {
    for (const row of site.rows) {
      const { lines, file } = row.step;
      if (!lines || file || line < lines[0] || line > lines[1]) continue;
      const size = lines[1] - lines[0];
      if (!found || size <= found.size) found = { site, row, size };
    }
  }
  return found;
}

/** The site written at a line. */
export function siteAt(running: Running, line: number): SiteView | undefined {
  return running.sites.find(({ site: { lines } }) => lines && line >= lines[0] && line <= lines[1]);
}
