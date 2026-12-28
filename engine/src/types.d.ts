/** The syntaxes of a config. */
export type Format = "toml" | "json";

/** The text of the files `include` steps name, by the path the config gives. */
export type Includes = Record<string, string>;

/** Where something is written: its first and last line, from 1. */
export type Lines = [first: number, last: number];

export interface Diagnostic {
  severity: "error" | "warning";
  /**
   * Who says so. `upstreamer`: the message `upstreamer check` prints. `playground`: a limit of
   * this page, not a mistake in the config. `request`: the request to trace cannot be read.
   */
  source: "upstreamer" | "playground" | "request";
  /** A JSON pointer into the config, or into `file`. Empty for the whole document. */
  pointer: string;
  /** The site and step, as `site/step`. */
  place: string | null;
  /** The included file the pointer is into. */
  file: string | null;
  message: string;
  line: number | null;
  column: number | null;
  /** The whole line, as `upstreamer check` prints it. */
  text: string;
}

export interface Failure {
  ok: false;
  diagnostics: Diagnostic[];
}

export type Report =
  | Failure
  | {
      ok: true;
      /** The line `upstreamer check` prints. */
      summary: string;
      warnings: Diagnostic[];
      map: ConfigMap;
    };

export interface ConfigMap {
  listeners: Listener[];
  /** The config's sites in its order, then those upstreamer adds. */
  sites: Site[];
  pools: Pool[];
  origins: Origin[];
  limits: Limit[];
  cache: Cache | null;
  /** Whether a step serves metrics. */
  metrics: boolean;
  trustedProxies: { from: string[]; header: string } | null;
  server: {
    workers: number | null;
    maxHeadBytes: number;
    maxHeaderFields: number;
    maxStreams: number;
    /** Null when bodies have no limit. */
    maxBody: number | null;
    headerTimeoutMs: number;
    keepAliveMs: number;
    shutdownMs: number;
  };
}

/** The response cache. */
export interface Cache {
  /** The bytes it has for responses, in memory unless `disk` says where else. */
  size: number;
  /** Where it keeps the bodies, and the bytes of memory it has for the rest. */
  disk: { path: string; memory: number } | null;
  /** The ids of the steps that answer from it. */
  steps: string[];
}

export type ListenerKind = "http" | "https" | "quic";

export interface Listener {
  id: string;
  address: string;
  port: number;
  kind: ListenerKind;
  /** The sites on it, each with the hosts it has there. */
  sites: { site: string; hosts: string[] }[];
}

export interface Site {
  id: string;
  name: string;
  /**
   * Set for a site no config wrote. `httpsRedirect` sends plain http to https; `acmeTokens`
   * answers certificate validations and nothing else.
   */
  derived: null | "httpsRedirect" | "acmeTokens";
  pointer: string | null;
  lines: Lines | null;
  hosts: string[];
  /** Ids of listeners. */
  listeners: string[];
  tls: Tls;
  /** Headers every response of the site gets. */
  headers: HeaderEdit[];
  /** The path of its access log. */
  accessLog: string | null;
  steps: Step[];
  errors: ErrorRoute[];
}

export interface TlsFacts {
  http3: boolean;
  /** The value of `Strict-Transport-Security`. */
  hsts: string | null;
  /** Whether plain http is redirected here. */
  redirectHttp: boolean;
}

export type Tls =
  | { kind: "none" }
  | (TlsFacts & { kind: "files"; cert: string; key: string })
  | (TlsFacts & {
      kind: "acme";
      email: string | null;
      directory: string | null;
      challenge: "http-01" | "tls-alpn-01";
    });

/** A header set to a value, or removed when the value is null. */
export interface HeaderEdit {
  name: string;
  value: string | null;
}

export interface ErrorRoute {
  id: string;
  pointer: string;
  file: string | null;
  lines: Lines | null;
  /** The statuses it takes. Empty for all of them. */
  statuses: number[];
  steps: Step[];
}

export interface Step {
  /** Names the step in a trace. Stable while the steps before it stay where they are. */
  id: string;
  name: string | null;
  /** Null in a derived site. */
  pointer: string | null;
  /** The included file it is written in. */
  file: string | null;
  lines: Lines | null;
  when: Matcher | null;
  /** Whether it can never run, because its matcher can never hold. */
  never: boolean;
  action: StepAction;
  /** The steps of `routes`, `firstOf` and `include`. */
  steps: Step[];
}

export type Matcher =
  | {
      test: "path" | "pathRegex" | "method" | "header" | "headerRegex" | "query" | "value" | "valueRegex" | "file" | "after";
      /** The header, the query parameter, the template of a value, or the root of a file test. */
      name?: string;
      /** One of them must hold. */
      values: (string | number)[];
    }
  | { test: "all" | "any" | "none"; of: Matcher[] };

export type ActionKind =
  | "set"
  | "rewrite"
  | "stripPrefix"
  | "tryFiles"
  | "headers"
  | "requestHeaders"
  | "encode"
  | "limit"
  | "maxBody"
  | "forwardAuth"
  | "basicAuth"
  | "routes"
  | "firstOf"
  | "include"
  | "proxy"
  | "files"
  | "respond"
  | "redirect"
  | "error"
  | "metrics"
  | "acmeChallenge";

export interface StepAction {
  kind: ActionKind;
  /** Whether it answers the request, so that no later step runs. */
  terminal: boolean;
  /** The action in a few words. */
  label: string;
  /** What the config says about it, defaults filled in. Its shape goes by `kind`. */
  config: unknown;
  /** Of `proxy`: the pool or the origin it sends requests to. */
  pool?: string | null;
  /** Of `forwardAuth` too: the auth server. */
  origin?: string | null;
  /** Of `limit`. */
  limit?: string | null;
  /** Of `maxBody`. Null when it lifts the limit. */
  bytes?: number | null;
}

/** What `config` of a `forwardAuth` step is. */
export interface StepAuth {
  /** The URL that is asked. */
  to: string;
  /** The fields a request goes on with, each with the field of the answer it is taken from. */
  copies: { name: string; from: string }[];
  /** The field of the answer that names the user in the access log. */
  user: string | null;
  timeoutMs: number;
  /** Whether the client gets the refusal of the auth server, or what error routes make of it. */
  denied: "pass" | "errors";
  /** Edits of the request to the auth server. */
  headers: HeaderEdit[];
}

/** What `config` of a `basicAuth` step is. No hash is in it. */
export interface StepLogins {
  /** The names of the users. Null when they are in a file the page was not given. */
  users: string[] | null;
  usersFile: string | null;
  /** The `WWW-Authenticate` field of a refusal. */
  challenge: string;
  /** The field that tells the origin the name. */
  userHeader: string | null;
  /** Whether the origin gets the login too. */
  forwardAuthorization: boolean;
}

/** What `config.cache` of a `proxy` step is, when it has one. Times are in seconds. */
export interface StepCache {
  /**
   * How long a response is fresh whose origin does not say, by its status. Empty without a `ttl`:
   * such a response is not stored.
   */
  ttl: Record<string, number>;
  /** 0 without one, as below. */
  staleWhileRevalidate: number;
  staleIfError: number;
  /** Templates whose values the response depends on. */
  by: string[];
  /** The largest body stored, in bytes. */
  maxObject: number;
  /** The bytes of a file that are asked for and stored at a time, or null for all of them. */
  slice: number | null;
  /** Whether responses say `Cache-Status`. */
  statusHeader: boolean;
}

export interface Pool {
  id: string;
  policy: Policy;
  /** The template a `hash` policy hashes. */
  key: string | null;
  members: { origin: string; weight: number }[];
  /** Where the members come from when the config does not list them. */
  source: DiscoverySource | null;
  retries: number;
  /** Statuses that count as a failure, as inclusive ranges. */
  failStatuses: [number, number][];
  passive: { maxFails: number; cooldownMs: number } | null;
  /** Ids of the steps that send requests to it. */
  steps: string[] | null;
}

export type Policy = "roundRobin" | "leastRequests" | "p2c" | "hash";

/** Pods, which only the running program learns of. */
export interface DiscoverySource {
  kind: "kubernetes";
  label: string;
  namespace: string;
  service: string | null;
  selector: string | null;
  port: number | string;
  tls: { serverName: string | null; verify: boolean } | null;
  probe: Probe | null;
}

export interface Origin {
  id: string;
  url: string;
  host: string;
  port: number;
  tls: { serverName: string; verify: boolean } | null;
  idleMs: number;
  probe: Probe | null;
  /** Ids of pools. */
  pools: string[];
  /** Ids of the steps that send requests straight to it, or ask it about them. */
  steps: string[];
}

export interface Probe {
  path: string | null;
  host: string | null;
  intervalMs: number;
  timeoutMs: number;
  expect: [number, number][];
  healthyAfter: number;
  unhealthyAfter: number;
}

export interface Limit {
  id: string;
  step: string;
  rate: string;
  burst: number;
  key: string;
  /** Whether all requests share one bucket. */
  shared: boolean;
  keys: number;
  bytes: number;
}

export interface TraceRequest {
  /** `GET` when absent. */
  method?: string;
  /** Scheme, host, port, path and query. */
  url: string;
  /** `h1` when absent. */
  protocol?: "h1" | "h2" | "h3";
  headers?: [name: string, value: string][];
  /** The address of the client. */
  client: string;
  /**
   * The files that exist. Without it, a `file` test and a `tryFiles` step find nothing and the
   * file a `files` step looks for is taken to be there.
   */
  files?: string[];
  /** Unix seconds. The clock of the page when absent. */
  now?: number;
  /** Origins and auth servers that refuse connections, by URL, `host:port` or id. */
  down?: string[];
  /**
   * The status that an auth server answers, by its URL, `host:port` or id. 200 when absent, with a
   * made-up value for each field the step copies: the request may go on.
   */
  auth?: Record<string, number>;
  /**
   * The login the client sends once a `basicAuth` step asks for one, as a browser does: from the
   * start, and in an `Authorization` field, unless the request has its own. `right` when absent.
   * Nothing is hashed: this also says whether the password of a request's own login is right.
   */
  login?: "right" | "wrong" | "none";
  /** Whose login it is. The first user of the step when absent, and `ada` of a file not given. */
  user?: string;
}

export type Trace = Failure | RequestTrace;

export interface RequestTrace {
  ok: true;
  listener: { id: string; address: string; kind: ListenerKind; why: string } | null;
  site: {
    id: string;
    name: string;
    derived: Site["derived"];
    /** The host pattern that matched. */
    host: string | null;
    why: string;
  } | null;
  client: {
    /** The address the steps see, taken from a header when the peer is a trusted proxy. */
    ip: string;
    peer: string;
    trustedPeer: boolean;
  } | null;
  /** Whether the answer is the redirect of a derived site from http to https. */
  redirectsToHttps: boolean;
  events: StepEvent[];
  /** What the site's steps came to. A `failed` status in it goes on to `error`. */
  outcome: Outcome;
  error: {
    status: number;
    /** The id of the error route that takes the status. */
    route: string | null;
    events: StepEvent[];
    outcome: Outcome;
  } | null;
  response: {
    /** Null when it is the origin's own. */
    status: number | null;
    /** `auth`: an auth server's refusal, passed on. */
    from: "upstreamer" | "origin" | "auth";
    /** The headers upstreamer adds, and those of an auth server's refusal. */
    headers: [name: string, value: string][];
    /** The headers it takes out of an origin's response. */
    removes: string[];
    compressed: boolean;
  } | null;
  notes: string[];
}

/** A step the request came to, in the order it came to them. */
export interface StepEvent {
  /** The id of a {@link Step}. */
  step: string;
  matched: boolean;
  because: Because | null;
  /** Null when the step did not match. */
  did: Did | null;
}

/** A matcher with what each of its tests looked at. */
export type Because =
  | { test: string; name?: string; got: string | number | null; ok: boolean }
  | { test: "all" | "any" | "none"; ok: boolean; of: Because[] };

/** A request head as it goes over the wire. */
export interface RequestHead {
  method: string;
  target: string;
  headers: [name: string, value: string][];
  raw: string;
}

/** What a `forwardAuth` step asked, and what came of it. */
export interface Check {
  kind: "forwardAuth";
  /** The id of the {@link Origin} that was asked. */
  origin: string;
  ask: RequestHead;
  /** Null when the server did not answer. */
  answer: { status: number; headers: [name: string, value: string][] } | null;
  result: "passed" | "denied" | "failed";
  /** The fields the request goes on with. A null is a field that the answer lacks. */
  copies: HeaderEdit[];
}

/** What a `basicAuth` step made of the login in a request. */
export interface Login {
  kind: "basicAuth";
  /** The name in it. */
  user: string | null;
  /** `unknown`: of nobody the step knows. `none`: there is none, or none that can be read. */
  login: "right" | "wrong" | "unknown" | "none";
  result: "passed" | "denied";
  /** The fields the request goes on with. A null is a field that is taken out. */
  copies: HeaderEdit[];
}

/** `refused` is the status a step ends the request with, when it does. */
export type Did = { refused?: number } & (
  | { kind: "enter"; block: "routes" | "firstOf" }
  | { kind: "set"; vars: Record<string, string> }
  | { kind: "rewrite"; from: string; to: string }
  | { kind: "tryFiles"; tried: string[]; found: string | null; from: string; to: string }
  | { kind: "responseHeaders" | "requestHeaders"; edits: HeaderEdit[] }
  | { kind: "encode"; encodings: string[] }
  | { kind: "limit"; shared: boolean; key: string | null }
  | Check
  | Login
  /** Origins read the path in several ways, and only some of them match the step. */
  | { kind: "ambiguous" }
  /** Null when the step lifts the limit. */
  | { kind: "maxBody"; bytes: number | null }
  | { kind: "answer"; with: "proxy" | "files" | "error" | "metrics" | "acmeChallenge" | "respond" | "redirect"; root?: string; status?: number; body?: string; location?: string }
);

export type Outcome =
  | { kind: "noListener"; reason: string }
  /** The TLS handshake fails: there is no request to answer. */
  | { kind: "noCertificate"; reason: string }
  | { kind: "noSite"; status: number; reason: string }
  | { kind: "noStep"; status: number; reason: string }
  /** `step` is absent when the request never got to one. */
  | { kind: "refused"; status: number | null; reason?: string; step?: string }
  | { kind: "respond"; step: string; status: number; body: string; failed: number | null }
  | { kind: "redirect"; step: string; status: number; location: string; failed: number | null }
  | { kind: "error"; step: string; status: number; failed: number | null }
  | { kind: "metrics" | "acmeChallenge"; step: string; failed: number | null }
  | FilesOutcome
  | ProxyOutcome
  /** An error no route answers: a response without a body. */
  | { kind: "bare"; status: number };

export interface FilesOutcome {
  kind: "files";
  step: string;
  failed: number | null;
  root: string;
  /** The file served. */
  path?: string;
  /** Whether it was only assumed to exist, because the request has no `files`. */
  assumed?: boolean;
}

export interface ProxyOutcome {
  kind: "proxy";
  step: string;
  failed: number | null;
  /** Why upstreamer answers without an origin. */
  reason?: string;
  /** The request head as the origin gets it. */
  upstream: RequestHead | null;
  /** Null when the step names a single origin. */
  pool?: string | null;
  policy?: Policy;
  /** The text a `hash` policy hashed; null when it is the same for every request. */
  key?: string | null;
  /** The origin picked, or null when it depends on other requests. */
  origin?: string | null;
  url?: string | null;
  source?: DiscoverySource;
  /** The members of the pool, each with its part of the requests. */
  candidates?: { origin: string; url: string; weight: number; share: number; state: "up" | "drained" | "ejected" | "failingProbe" }[];
  /** The origins tried, in order. */
  attempts?: { origin: string; refused: boolean }[];
  /** Null at a step without `cache`. */
  cache: CacheOutcome | null;
  /** The {@link CacheOutcome.url} whose stored responses this request removes. */
  invalidates: string | null;
}

/**
 * What the response cache makes of a request that finds it empty, with an origin that answers a
 * 200 and says nothing about how long it is fresh.
 */
export interface CacheOutcome {
  /** How the access log names it. `bypass`: the cache does not handle such a request. */
  result: "miss" | "bypass";
  /** Stands for all that a request is looked up by. Null for a `bypass`. */
  key: string | null;
  /** Stands for the URL the origin gets, of which there may be responses under many keys. */
  url: string | null;
  /** Whether the response to this request is stored. */
  stored: boolean;
  /** Why the request is passed by, or why its response is not stored. */
  reason: string | null;
  /** Whether a response that is stored under its key, on the word of `ttl`, answers it. */
  answered: boolean;
  /** Seconds a stored response is fresh, and serves for after that. Null when none is stored. */
  fresh: { ttl: number; staleWhileRevalidate: number; staleIfError: number } | null;
}

/** What `upstreamer check` makes of a config, and the map of one it accepts. */
export function inspect(text: string, format: Format, includes?: Includes): Report;

/** What happens to a request under a config. */
export function trace(text: string, format: Format, request: TraceRequest, includes?: Includes): Trace;

/** What `upstreamer convert` makes of a document: the other syntax. */
export function convert(text: string, from: Format): { text: string } | { error: string };

/** The release of upstreamer this engine is made from. */
export function version(): string;
