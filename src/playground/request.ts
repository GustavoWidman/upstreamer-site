/**
 * The request a visitor writes, as the text of an HTTP request, and good ones to try, made from
 * what a config looks at.
 */
import type { ConfigMap, Matcher, Site, TraceRequest } from "./engine-types";
import { cacheOf } from "./kinds";
import type { Row, SiteView } from "./model";

/** Addresses kept for documentation, which belong to nobody. */
export const visitorAddress = (n: number): string => `203.0.113.${7 + n}`;

const PROTOCOLS = { "1.1": "h1", "1": "h1", "2": "h2", "3": "h3" } as const;

/** Reads `POST https://a.example/x HTTP/2` and the header lines after it. */
export function parseRequest(text: string, base: string, client: string): TraceRequest {
  const [first = "", ...rest] = text.replaceAll("\r", "").split("\n");
  const words = first.trim().split(/\s+/);
  const request: TraceRequest = { url: base, client, headers: [] };
  const protocol = /^HTTP\/(\d(?:\.\d)?)$/i.exec(words.at(-1) ?? "")?.[1];
  if (protocol !== undefined) {
    request.protocol = PROTOCOLS[protocol as keyof typeof PROTOCOLS] ?? "h1";
    words.pop();
  }
  if (words.length > 1 || /^[A-Z]+$/.test(words[0] ?? "")) request.method = words.shift()!;
  const target = words.join("%20");
  if (/^https?:\/\//i.test(target)) request.url = target;
  else if (target.startsWith("/") || target === "") request.url = base + (target || "/");
  else request.url = `${base.split("://")[0]}://${target}`;
  for (const line of rest) {
    if (line.trim() === "") break;
    const colon = line.indexOf(":");
    if (colon <= 0) request.headers!.push([line.trim(), ""]);
    else request.headers!.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return request;
}

/** What a request must have for a step to run. */
interface Wanted {
  method?: string;
  path?: string;
  query: [string, string][];
  headers: [string, string][];
}

export interface Suggestion {
  label: string;
  text: string;
  request: TraceRequest;
  /** The status it is made to get. With another one, it is not worth suggesting. */
  gets?: number;
  /** Worth one request, and no traffic unless the visitor asks for it. */
  quiet?: boolean;
}

/** A text that a glob matches: something readable for each star. */
const fromGlob = (glob: string): string =>
  glob.replaceAll(/\*+(\.)?/g, (_, dot?: string) => (dot ? "app." : "1"));

/** A text a regex matches, for the plain regexes of configs. `undefined` for the others. */
export function fromRegex(source: string): string | undefined {
  let at = 0;
  const alternatives = (): string => {
    const first = sequence();
    while (source[at] === "|") {
      at += 1;
      sequence();
    }
    return first;
  };
  const sequence = (): string => {
    let text = "";
    while (at < source.length && source[at] !== ")" && source[at] !== "|") {
      const one = atom();
      const [quantifier = ""] = /^(?:[*+?]|\{\d+[^}]*\})\??/.exec(source.slice(at)) ?? [];
      at += quantifier.length;
      text += one.repeat(quantifier.startsWith("{") ? Number(quantifier.match(/\d+/)![0]) : 1);
    }
    return text;
  };
  const escaped = (letter: string): string =>
    ({ d: "1", w: "a", s: " ", b: "", A: "", z: "" })[letter] ?? letter;
  const atom = (): string => {
    const letter = source[at]!;
    at += 1;
    if (letter === "^" || letter === "$") return "";
    if (letter === ".") return "a";
    if (letter === "\\") return escaped(source[at++] ?? "");
    if (letter === "[") {
      const end = source.indexOf("]", at + 1);
      const inside = source.slice(at, end === -1 ? undefined : end);
      at = end === -1 ? source.length : end + 1;
      if (inside.startsWith("^")) return inside.includes("a") ? "1" : "a";
      return inside.startsWith("\\") ? escaped(inside[1] ?? "") : (inside[0] ?? "");
    }
    if (letter !== "(") return letter;
    at += /^\?(?::|P?<\w+>|i\))/.exec(source.slice(at))?.[0].length ?? 0;
    if (source[at - 1] === ")") return "";
    const inside = alternatives();
    at += 1;
    return inside;
  };
  const text = alternatives();
  try {
    return new RegExp(source.replace(/^\(\?i\)/, ""), "i").test(text) ? text : undefined;
  } catch {
    return undefined;
  }
}

/** The request fields a template such as `{cookie.sid}` reads, with a value for each. */
function fieldsOf(template: string | null | undefined, value: string): Wanted {
  const wanted: Wanted = { query: [], headers: [] };
  for (const [, kind, name] of (template ?? "").matchAll(/\{(cookie|header|query)\.([^}]+)\}/g)) {
    if (kind === "cookie") wanted.headers.push(["Cookie", `${name}=${value}`]);
    else if (kind === "header") wanted.headers.push([name!, value]);
    else wanted.query.push([name!, value]);
  }
  return wanted;
}

function want(matcher: Matcher, wanted: Wanted): void {
  if ("of" in matcher) {
    if (matcher.test === "all") for (const part of matcher.of) want(part, wanted);
    if (matcher.test === "any" && matcher.of[0]) want(matcher.of[0], wanted);
    return;
  }
  const value = String(matcher.values[0] ?? "");
  const name = matcher.name ?? "";
  switch (matcher.test) {
    case "path":
      wanted.path = fromGlob(value);
      break;
    case "pathRegex":
      wanted.path = fromRegex(value) ?? wanted.path;
      break;
    case "method":
      wanted.method = value;
      break;
    case "header":
      wanted.headers.push([name, fromGlob(value)]);
      break;
    case "headerRegex":
      wanted.headers.push([name, fromRegex(value) ?? "1"]);
      break;
    case "query":
      wanted.query.push([name, value]);
      break;
    case "value":
    case "valueRegex": {
      const filled = matcher.test === "value" ? value : (fromRegex(value) ?? "1");
      const fields = fieldsOf(name, filled);
      wanted.headers.push(...fields.headers);
      wanted.query.push(...fields.query);
    }
  }
}

const both = (one: Wanted, other: Wanted = { query: [], headers: [] }): Wanted => ({
  method: other.method ?? one.method,
  path: other.path ?? one.path,
  query: [...one.query, ...other.query],
  headers: [...one.headers, ...other.headers],
});

/** The address of a site, up to the path. */
export function baseOf(site: Site, map: ConfigMap): string {
  const [first = "example.com"] = site.hosts;
  const host = first === "*" ? "example.com" : first.replace(/^\*/, "a");
  const mine = map.listeners.filter((listener) => site.listeners.includes(listener.id));
  const listener = mine.find((one) => one.kind === "https") ?? mine[0];
  const scheme = listener?.kind === "http" || !listener ? "http" : "https";
  const usual = scheme === "http" ? 80 : 443;
  const port = listener && listener.port !== usual ? `:${listener.port}` : "";
  return `${scheme}://${host}${port}`;
}

/** The first address of a range that may report the client's, such as `10.0.0.0/8`. */
function proxyIn(range: string): string {
  if (range === "cloudflare") return "173.245.48.1";
  const [address = "", bits] = range.split("/");
  if (address.includes(":")) return bits && address.endsWith("::") ? `${address}1` : address;
  return bits && bits !== "32" ? address.replace(/\d+$/, (last) => String(+last + 1)) : address;
}

const urlOf = (base: string, { path = "/", query }: Wanted): string => {
  const args = query.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&");
  return `${base}${path.startsWith("/") ? "" : "/"}${path}${args && `?${args}`}`;
};

function suggestion(base: string, wanted: Wanted, client: string): Suggestion {
  const { method = "GET", headers } = wanted;
  const url = urlOf(base, wanted);
  const path = url.slice(base.length);
  const extra = headers.map(([name]) => ` + ${name}`).join("");
  return {
    label: `${method === "GET" ? "" : `${method} `}${path}${extra}`,
    text: [`${method} ${url}`, ...headers.map(([name, value]) => `${name}: ${value}`)].join("\n"),
    request: { method, url, headers, client },
  };
}

/** A request with a body one byte over the limit. */
function over(bytes: number, base: string, wanted: Wanted): Suggestion {
  const one = suggestion(base, { ...wanted, method: wanted.method ?? "POST" }, visitorAddress(0));
  const length: [string, string] = ["Content-Length", String(bytes + 1)];
  return {
    label: `${one.label}, too large`,
    text: `${one.text}\n${length.join(": ")}`,
    request: { ...one.request, headers: [...(one.request.headers ?? []), length] },
    gets: 413,
    quiet: true,
  };
}

/**
 * Requests that are likely to take different ways through a site, one for what each step looks
 * for. The engine then says which of them really do.
 */
export function candidates({ site, rows }: SiteView, map: ConfigMap): Suggestion[] {
  const base = baseOf(site, map);
  const keyOf = ({ step }: Row): string | null | undefined =>
    map.limits.find((limit) => limit.id === step.action.limit)?.key ??
    map.pools.find((pool) => pool.id === step.action.pool)?.key;
  const made: Suggestion[] = [];
  const around: Matcher[] = [];
  const steps: { row: Row; wanted: Wanted }[] = [];
  for (const row of rows) {
    if (row.error) continue;
    around.length = row.depth;
    const { when } = row.step;
    const wanted: Wanted = { query: [], headers: [] };
    for (const matcher of around) if (matcher) want(matcher, wanted);
    if (when) want(when, wanted);
    const keys = fieldsOf(keyOf(row), "a1");
    wanted.headers.push(...keys.headers);
    wanted.query.push(...keys.query);
    if (when) around[row.depth] = when;
    steps.push({ row, wanted });
    made.push(suggestion(base, wanted, visitorAddress(0)));
  }
  made.push(suggestion(base, { path: "/", query: [], headers: [] }, visitorAddress(0)));
  const proxied = steps.findLast(({ row }) => row.step.action.kind === "proxy")?.wanted;
  for (const { bytes, wanted } of [
    { bytes: map.server.maxBody, wanted: undefined },
    ...steps.map(({ row, wanted }) => ({ bytes: row.step.action.bytes, wanted })),
  ]) {
    if (typeof bytes !== "number" || !proxied) continue;
    // Where the limit is for every path, the request goes to a step that reads its body.
    const to = wanted?.path === undefined ? both(proxied, wanted) : wanted;
    made.push(over(bytes, base, to));
  }
  for (const { row, wanted } of steps) {
    // The `ttl` of a cached step does not cover a request with a cookie.
    if (!cacheOf(row.step.action) || wanted.headers.some(([name]) => name === "Cookie")) continue;
    const headers: Wanted["headers"] = [...wanted.headers, ["Cookie", "sid=a1"]];
    made.push({ ...suggestion(base, { ...wanted, headers }, visitorAddress(0)), quiet: true });
  }
  if (site.tls.kind !== "none" && site.tls.redirectHttp) {
    const plain = base.replace("https:", "http:");
    const one = suggestion(plain, { path: "/", query: [], headers: [] }, visitorAddress(0));
    made.push({ ...one, label: "http://", quiet: true });
  }
  return made;
}

/**
 * The same request from another visitor: with an address of their own, and a value of their own
 * in each field that a limit or a balancer tells visitors apart by.
 */
export function fromVisitor(
  { request }: Suggestion,
  { site }: SiteView,
  map: ConfigMap,
  visitor: number,
): TraceRequest {
  const address = visitorAddress(visitor);
  const templates = [
    ...map.limits.filter((one) => one.step.startsWith(`${site.id}/`)).map((one) => one.key),
    ...map.pools.map((pool) => pool.key),
  ];
  const headers = new Map(request.headers?.map(([name, value]) => [name.toLowerCase(), value]));
  let { url } = request;
  for (const template of templates) {
    const fields = fieldsOf(template, `v${visitor + 1}`);
    for (const [name, value] of fields.headers) {
      const before = headers.get(name.toLowerCase());
      const [cookie] = value.split("=");
      const others = name === "Cookie" ? (before ?? "").split("; ") : [];
      const kept = others.filter((one) => one && !one.startsWith(`${cookie}=`));
      headers.set(name.toLowerCase(), [...kept, value].join("; "));
    }
    for (const [name, value] of fields.query) {
      if (!url.includes(`${name}=`)) url += `${url.includes("?") ? "&" : "?"}${name}=${value}`;
    }
  }
  // Where the path tells requests apart, each visitor wants something else.
  if (visitor > 0 && templates.some((template) => /\{(path|uri)\}/.test(template ?? ""))) {
    url = url.replace(/\/1?(?=$|\?)/, `/${visitor + 1}`);
  }
  const proxy = map.trustedProxies;
  if (proxy) headers.set(proxy.header.toLowerCase(), address);
  const client = proxy ? proxyIn(proxy.from[0] ?? address) : address;
  return { ...request, url, headers: [...headers], client };
}
