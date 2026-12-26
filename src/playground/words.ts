/** What the page says about a config and a request, in few words made from the engine's facts. */
import type { Because, Listener, Matcher, Outcome, Site, StepEvent } from "./engine-types";
import type { Row } from "./model";

const PLACES: Partial<Record<Matcher["test"], (name: string) => string>> = {
  header: (name) => name,
  headerRegex: (name) => name,
  query: (name) => `?${name}`,
  value: (name) => name,
  valueRegex: (name) => name,
  file: (name) => `file in ${name}`,
};

/** A matcher as a line of text: `/api/* · POST`. */
export function matcherText(matcher: Matcher): string {
  if ("of" in matcher) {
    const parts = matcher.of.map((part) =>
      "of" in part && matcher.test !== "none" && part.of.length > 1
        ? `(${matcherText(part)})`
        : matcherText(part),
    );
    if (matcher.test === "none") return `not ${parts.join(" or ")}`;
    return parts.join(matcher.test === "any" ? " or " : " · ");
  }
  const values = matcher.values.join(" ");
  if (matcher.test === "after") {
    const seconds = Number(matcher.values[0]);
    return `after ${new Date(seconds * 1000).toISOString().slice(0, 16).replace("T", " ")}`;
  }
  const place = PLACES[matcher.test]?.(matcher.name ?? "");
  return place ? `${place}: ${values}` : values;
}

/** The tests of a matcher that decided it: those that failed, or all of them. */
function deciding(because: Because): Extract<Because, { got: unknown }>[] {
  if ("got" in because) return [because];
  if (because.test === "none") {
    return because.of.filter((part) => part.ok !== because.ok).flatMap(deciding);
  }
  return because.of.filter((part) => part.ok === because.ok).flatMap(deciding);
}

function gotText({ test, name, got }: Extract<Because, { got: unknown }>): string {
  const what = {
    path: "path",
    pathRegex: "path",
    method: "method",
    header: name,
    headerRegex: name,
    query: `?${name}`,
    value: name,
    valueRegex: name,
    file: "file",
    after: "time",
  }[test];
  if (got === null || got === "") return `no ${what}`;
  return `${what} is ${got}`;
}

/** Why a step ran or did not. Empty for a step without a condition. */
export function reason({ because }: StepEvent): string {
  if (!because) return "";
  return [...new Set(deciding(because).map(gotText))].join(", ");
}

/** What a step that ran did, where its label does not say it already. */
export function deed({ did }: StepEvent): string {
  switch (did?.kind) {
    case "rewrite":
      return did.from === did.to ? "" : `${did.from} → ${did.to}`;
    case "tryFiles":
      return did.found === null ? "none of them is there" : `→ ${did.to}`;
    case "set":
      return Object.entries(did.vars)
        .map(([name, value]) => `${name} = ${value || "nothing"}`)
        .join(", ");
    case "limit":
      if (did.key === "") return "no key, not counted";
      return did.key === null ? "takes a token" : `takes a token of ${did.key}`;
    case "answer":
      return did.location ? `→ ${did.location}` : "";
    default:
      return "";
  }
}

/** The names of the site's addresses: `:443 https, http/3`. */
export function listenerText(site: Site, listeners: Listener[]): string {
  const kinds = { http: "http", https: "https", quic: "http/3" };
  const ports = new Map<number, Set<string>>();
  for (const listener of listeners) {
    if (!site.listeners.includes(listener.id)) continue;
    const set = ports.get(listener.port) ?? new Set();
    ports.set(listener.port, set.add(kinds[listener.kind]));
  }
  return [...ports].map(([port, names]) => `:${port} ${[...names].join(", ")}`).join("  ");
}

/** The name of a row's part: what it does, and to what. */
export function rowText({ step }: Row): { kind: string; label: string } {
  const { kind, label } = step.action;
  const names: Partial<Record<typeof kind, string>> = { acmeChallenge: "acme" };
  // The key is said by the bucket itself once a request takes from it.
  const short = kind === "limit" ? label.replace(/, by \{remote_net\}$/, "") : label;
  return { kind: names[kind] ?? kind, label: kind === "metrics" ? "" : short };
}

const REASONS: Record<number, string> = {
  200: "ok",
  201: "created",
  204: "no content",
  301: "moved permanently",
  302: "found",
  303: "see other",
  304: "not modified",
  307: "temporary redirect",
  308: "permanent redirect",
  400: "bad request",
  401: "unauthorized",
  403: "forbidden",
  404: "not found",
  405: "method not allowed",
  408: "request timeout",
  410: "gone",
  413: "content too large",
  418: "i'm a teapot",
  421: "misdirected request",
  429: "too many requests",
  500: "internal server error",
  502: "bad gateway",
  503: "service unavailable",
  504: "gateway timeout",
};

export const statusText = (status: number): string => REASONS[status] ?? "";

/** Why there is no answer from a step. */
export function outcomeText(outcome: Outcome): string {
  switch (outcome.kind) {
    case "noListener":
    case "noCertificate":
    case "noSite":
    case "noStep":
      return outcome.reason;
    case "refused":
    case "proxy":
      return outcome.reason ?? "";
    default:
      return "";
  }
}
