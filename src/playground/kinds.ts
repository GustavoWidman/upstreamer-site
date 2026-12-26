/**
 * Every kind of step the page knows: one row for each, with its solid, its words, its page of the
 * docs and what it does to a request beside letting it on. A kind that has no row here is drawn as
 * a plain ring, and told in the engine's words.
 */
import type {
  ActionKind,
  Check,
  Did,
  Limit,
  Login,
  StepAction,
  StepCache,
  StepLogins,
} from "./engine-types";
import { type Page, PAGES } from "./pages";
import {
  check,
  collar,
  dial,
  files,
  frame,
  gear,
  limit,
  outlet,
  plain,
  plate,
  press,
  seal,
  type Shape,
  throat,
  turnedAway,
  vessel,
} from "./solids";

/** What may stop a request at a step that let the one before it on. */
export interface Gate {
  status: number;
  /** The bucket it takes a token from. */
  bucket: { limit: string; key: string };
}

export interface Kind {
  shape: Shape;
  page: Page;
  /** Its name on the page, where that is not the engine's name for it. */
  name?: string;
  /** Its label, from the engine's. */
  label?(label: string, action: StepAction): string;
  /** What it did to a request, where its label does not say that already. */
  deed?(did: Did): string;
  gate?(did: Did, limit: Limit | undefined): Gate | undefined;
}

const sent = (did: Did): string => ("location" in did && did.location ? `→ ${did.location}` : "");

const rewritten = (did: Did): string => {
  if (did.kind === "tryFiles" && did.found === null) return "none of them is there";
  return "to" in did && did.from !== did.to ? `→ ${did.to}` : "";
};

/** What a step asks an auth server about a request. */
export function question({ ask }: Check): string {
  const field = (wanted: string) => ask.headers.find(([name]) => name === wanted)?.[1] ?? "";
  return `${field("x-forwarded-method")} ${field("x-forwarded-uri")}?`;
}

/** The fields that a request goes on with. */
const copied = ({ copies }: Check | Login): string =>
  copies.flatMap(({ name, value }) => (value === null ? [] : `${name}: ${value}`)).join(", ");

/** What the server answers, and what the request goes on with. */
function verdict(check: Check): string {
  const { answer } = check;
  if (!answer) return "no answer";
  const location = answer.headers.find(([name]) => name === "location")?.[1];
  const said = `${answer.status}${location ? ` → ${location}` : ""}`;
  return [said, copied(check)].filter(Boolean).join(" · ");
}

/** What a step makes of the login in a request. */
function standing(did: Login): string {
  const { login, user } = did;
  if (login === "right") return copied(did) || `as ${user}`;
  return { none: "no login", unknown: `no user ${user}`, wrong: `not ${user}'s password` }[login];
}

/** The users of a `basicAuth` step. Of a file nobody gave this page, the engine makes one up. */
export function usersOf({ kind, config }: StepAction): string[] {
  // A step that can never run has no config.
  if (kind !== "basicAuth" || !config) return [];
  return (config as StepLogins).users ?? ["ada"];
}

/** Seconds in the largest unit that leaves no rest, as a config would have them. */
export function time(seconds: number): string {
  const units: [string, number][] = [
    ["h", 3600],
    ["m", 60],
  ];
  const [unit, size] = units.find(([, size]) => seconds && seconds % size === 0) ?? ["s", 1];
  return `${seconds / size}${unit}`;
}

/** The `cache` of a proxy step. */
export function cacheOf({ kind, config }: StepAction): StepCache | undefined {
  if (kind !== "proxy" || typeof config !== "object" || !config || !("cache" in config)) {
    return undefined;
  }
  return (config.cache as StepCache | null) ?? undefined;
}

/** How long a cached step keeps an answer, or who says so. It goes on from the name "cached". */
function kept(action: StepAction): string {
  const [first] = Object.entries(cacheOf(action)?.ttl ?? {});
  if (!first) return "by Cache-Control";
  const [status, seconds] = first;
  return `${status === "200" ? "" : `${status} `}for ${time(seconds)}`;
}

const KINDS: Record<ActionKind | "cachedProxy", Kind> = {
  set: {
    shape: collar,
    page: PAGES.routes,
    deed(did) {
      if (did.kind !== "set") return "";
      const vars = Object.entries(did.vars);
      return vars.map(([name, value]) => `${name} = ${value || "nothing"}`).join(", ");
    },
  },
  headers: { shape: collar, page: PAGES.proxy },
  requestHeaders: { shape: collar, page: PAGES.proxy, name: "request headers" },
  rewrite: { shape: gear, page: PAGES.routes, deed: rewritten },
  stripPrefix: { shape: gear, page: PAGES.routes, name: "strip prefix", deed: rewritten },
  tryFiles: { shape: gear, page: PAGES.files, name: "try files", deed: rewritten },
  encode: { shape: press, page: PAGES.files },
  limit: {
    shape: limit,
    page: PAGES.limits,
    // The key is said by the bucket itself, once a request takes from it.
    label: (label) => label.replace(/, by \{remote_net\}$/, ""),
    deed(did) {
      if (did.kind !== "limit") return "";
      if (did.key === "") return "no key, not counted";
      return did.key === null ? "takes a token" : `takes a token of ${did.key}`;
    },
    gate(did, written) {
      // A key that expands to nothing is no key, and such a request is not counted.
      if (did.kind !== "limit" || !written || did.key === "") return undefined;
      return { status: 429, bucket: { limit: written.id, key: did.key ?? "" } };
    },
  },
  maxBody: { shape: throat, page: PAGES.body, name: "max body" },
  forwardAuth: {
    shape: check,
    page: PAGES.auth,
    name: "forward auth",
    // Its wheel names the server.
    label: () => "",
    deed: (did) => (did.kind === "forwardAuth" ? `${question(did)} ${verdict(did)}` : ""),
  },
  basicAuth: {
    shape: check,
    page: PAGES.login,
    name: "basic auth",
    label(label, action) {
      const { length } = usersOf(action);
      return length > 3 && !label.startsWith("/") ? `${length} users` : label;
    },
    deed: (did) => (did.kind === "basicAuth" ? standing(did) : ""),
  },
  routes: { shape: frame, page: PAGES.routes },
  firstOf: {
    shape: frame,
    page: PAGES.routes,
    name: "first of",
    label: (label) => label.replace(/^the first of /, ""),
  },
  include: { shape: frame, page: PAGES.config },
  proxy: { shape: outlet, page: PAGES.proxy },
  cachedProxy: {
    shape: vessel,
    page: PAGES.cache,
    name: "cached",
    // The wheels name its origins, and pods have no names there.
    label: (label, action) => kept(action) + (label.startsWith("kubernetes ") ? `, ${label}` : ""),
  },
  files: { shape: files, page: PAGES.files },
  respond: { shape: plate, page: PAGES.routes },
  redirect: { shape: turnedAway, page: PAGES.routes, deed: sent },
  error: { shape: seal, page: PAGES.errors },
  metrics: { shape: dial, page: PAGES.observe, label: () => "" },
  acmeChallenge: { shape: plate, page: PAGES.https, name: "acme" },
};

/** Says the plain facts of something the page has no words for. */
const facts = (did: Did): string =>
  Object.entries(did)
    .filter(([name, value]) => name !== "kind" && value !== null && typeof value !== "object")
    .map(([name, value]) => `${name} ${value}`)
    .join(", ");

const UNKNOWN: Kind = { shape: plain, page: PAGES.config, deed: facts };

export function kindOf(action: StepAction | undefined): Kind {
  if (!action) return UNKNOWN;
  if (cacheOf(action)) return KINDS.cachedProxy;
  return Object.hasOwn(KINDS, action.kind) ? KINDS[action.kind] : UNKNOWN;
}
