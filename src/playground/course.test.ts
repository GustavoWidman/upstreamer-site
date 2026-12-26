import { beforeAll, describe, expect, test } from "bun:test";

import * as engine from "../../engine/pkg/engine";
import { Courses, type Config } from "./course";
import type { Step, TraceRequest } from "./engine-types";

beforeAll(async () => {
  const module = Bun.file(new URL("../../engine/pkg/engine_bg.wasm", import.meta.url));
  await engine.default({ module_or_path: await module.arrayBuffer() });
});

const CLIENT = "203.0.113.7";

function courses(text: string, over: Partial<Config> = {}): Courses {
  const config: Config = { text, format: "toml", includes: {}, ...over };
  const report = engine.inspect(config.text, config.format, config.includes);
  if (!report.ok) throw new Error(report.diagnostics[0]!.text);
  const steps = new Map<string, Step>();
  const add = (step: Step): void => {
    steps.set(step.id, step);
    step.steps.forEach(add);
  };
  for (const site of report.map.sites) {
    [...site.steps, ...site.errors.flatMap((error) => error.steps)].forEach(add);
  }
  return new Courses(engine, config, steps, report.map.limits);
}

const course = (text: string, request: Partial<TraceRequest>, over?: Partial<Config>) =>
  courses(text, over).of({ url: "http://a.example/", client: CLIENT, ...request });

/** Of `wonderland`. */
const HASH = "$2y$04$lHu7JztbA9QsvP9v6rLnquMMxWZSeG3OZpVlMlTmLNw4xq2ltGi0q";
const SITE = `version = 1
[[sites]]
name = "a"
hosts = ["a.example"]
`;

describe("a course", () => {
  test("has the steps that run, the bucket, and the pool", () => {
    const got = course(
      `${SITE}routes = [
  { when.path = "/x", respond.body = "x" },
  { limit = { rate = "5/s" } },
  { proxy.to = ["http://10.0.0.1:1", "http://10.0.0.2:1"] },
]`,
      {},
    )!;
    expect(got.passes).toEqual([
      { step: "/sites/0/routes/1", bucket: { limit: "limit/0", key: CLIENT } },
    ]);
    expect(got.end).toMatchObject({
      kind: "proxy",
      step: "/sites/0/routes/2",
      pool: "pool/0",
      unreachable: { status: 502, passes: [] },
      nobody: { status: 503, passes: [] },
    });
  });

  test("knows what an error route makes of a refusal", () => {
    const text = `${SITE}routes = [
  { limit = { rate = "5/s" } },
  { proxy = "http://10.0.0.1:1" },
]
errors = [
  { status = [429], routes = [{ headers.X-A = "b" }, { respond = { status = 503, body = "slow down" } }] },
  { status = [502], routes = [{ respond.body = "gone" }] },
]`;
    const got = course(text, {})!;
    expect(got.refused["/sites/0/routes/0"]).toEqual({
      status: 503,
      passes: ["/sites/0/errors/0/routes/0", "/sites/0/errors/0/routes/1"],
    });
    expect(got.end).toMatchObject({
      origin: "origin/0",
      unreachable: { status: 502, passes: ["/sites/0/errors/1/routes/0"] },
      nobody: { status: 503, passes: [] },
    });
  });

  test("reads a limit inside an included file", () => {
    const text = `${SITE}routes = [{ include = "/etc/part.toml" }]`;
    const part = `fragment = 1
routes = [{ limit = { rate = "1/s", key = "all" } }, { respond.body = "x" }]
errors = [{ routes = [{ respond.body = "no" }] }]`;
    const got = course(text, {}, { includes: { "/etc/part.toml": part } })!;
    const [limited] = got.passes.filter((pass) => pass.bucket);
    expect(limited!.bucket).toEqual({ limit: "limit/0", key: "" });
    const answer = got.refused[limited!.step]!;
    expect(answer.status).toBe(429);
    expect(answer.passes).toHaveLength(1);
  });

  test("a request without a key takes from no bucket", () => {
    const text = `${SITE}routes = [
  { limit = { rate = "5/s", key = "{header.X-Key}" } },
  { respond.body = "x" },
]`;
    expect(course(text, {})!.passes[0]).toEqual({ step: "/sites/0/routes/0" });
    expect(course(text, { headers: [["X-Key", "k"]] })!.passes[0]!.bucket!.key).toBe("k");
  });

  test("a hashed key prefers one origin, and others when that is gone", () => {
    const text = `${SITE}routes = [{ proxy = {
  to = ["http://10.0.0.1:1", "http://10.0.0.2:1", "http://10.0.0.3:1"],
  balance.hash = "{cookie.sid}",
} }]`;
    const preferred = (headers: [string, string][]) => {
      const { end } = course(text, { headers })!;
      return end.kind === "proxy" ? end.preferred : undefined;
    };
    const order = preferred([["Cookie", "sid=a"]])!;
    expect(order.length).toBeGreaterThan(0);
    expect(new Set(order).size).toBe(order.length);
    expect(preferred([])).toEqual([]);
  });

  test("falls through when no step answers", () => {
    const text = `${SITE}routes = [{ when.path = "/x", respond.body = "x" }]`;
    expect(course(text, {})!.end).toEqual({
      kind: "answer",
      answer: { status: 404, passes: [] },
      unanswered: true,
    });
  });

  test("a POST is not repeated", () => {
    const text = `${SITE}routes = [{ proxy = "http://10.0.0.1:1" }]`;
    expect(course(text, { method: "POST" })!.replayable).toBe(false);
    expect(course(text, {})!.replayable).toBe(true);
  });

  test("knows what a client gets for each answer of an auth server", () => {
    const text = (denied: string) => `${SITE}routes = [
  { when.path = "/open", respond.body = "x" },
  { forwardAuth = { to = "http://10.0.0.9:1/check", denied = "${denied}" } },
  { proxy = "http://10.0.0.1:1" },
]
errors = [
  { status = [401], routes = [{ respond = { status = 403, body = "no" } }] },
  { status = [502], routes = [{ respond.body = "later" }] },
]`;
    const step = "/sites/0/routes/1";
    const [no, later] = ["/sites/0/errors/0/routes/0", "/sites/0/errors/1/routes/0"];
    const away = { status: 302, passes: [] };
    const down = { status: 502, passes: [later] };
    const passed = course(text("pass"), {})!;
    const check = {
      origin: "origin/0",
      answers: { 401: { status: 401, passes: [] }, 302: away, 502: down },
    };
    expect(passed.passes).toEqual([{ step, check }]);
    expect(passed.end).toMatchObject({ kind: "proxy", origin: "origin/1" });
    const { answers } = course(text("errors"), {})!.passes[0]!.check!;
    expect(answers).toEqual({ 401: { status: 403, passes: [no] }, 302: away, 502: down });
    expect(course(text("pass"), { url: "http://a.example/open" })!.passes).toHaveLength(1);
  });

  test("logs in as a user, and ends where there is none to log in as", () => {
    const text = `${SITE}routes = [
  { when.path = "/a*", basicAuth.users = { ann = "HASH" } },
  { when.path = "/ab", basicAuth.users = { bob = "HASH" } },
  { proxy = "http://10.0.0.1:1" },
]
errors = [{ routes = [{ respond = { status = 403, body = "no" } }] }]`.replaceAll("HASH", HASH);
    const [ann, bob] = ["/sites/0/routes/0", "/sites/0/routes/1"];
    const through = course(text, { url: "http://a.example/a" })!;
    expect(through.passes).toEqual([{ step: ann }]);
    expect(through.end).toMatchObject({ kind: "proxy", origin: "origin/0" });
    const out = course(text, { url: "http://a.example/ab" })!;
    expect(out.passes).toEqual([{ step: ann }, { step: bob, refuses: true }]);
    const answer = { status: 403, passes: ["/sites/0/errors/0/routes/0"] };
    expect(out.end).toEqual({ kind: "answer", answer, unanswered: false });
    const none = course(text, { url: "http://a.example/a", login: "none" })!;
    expect(none.passes).toEqual([{ step: ann, refuses: true }]);
    expect(none.end).toEqual(out.end);
  });

  test("ends before the first step where origins could read the path in too many ways", () => {
    const text = `${SITE}routes = [{ forwardAuth.to = "http://10.0.0.9:1" }, { respond.body = "x" }]`;
    const { passes, end } = course(text, { url: "http://a.example/a%5cb" })!;
    expect(passes).toEqual([]);
    expect(end).toEqual({
      kind: "answer",
      answer: { status: 400, passes: [] },
      unanswered: false,
    });
  });

  test("says what the cache of its step makes of it", () => {
    const text = `${SITE}routes = [{ proxy = { to = "http://10.0.0.1:1", cache = { ttl = "5s", staleIfError = "1h" } } }]`;
    const end = (request: Partial<TraceRequest>) => {
      const { end } = course(text, request)!;
      if (end.kind !== "proxy") throw new Error(end.kind);
      return end;
    };
    const { cache } = end({});
    expect(cache).toMatchObject({ stored: true, answered: true });
    expect(cache!.fresh).toEqual({ ttl: 5, staleWhileRevalidate: 0, staleIfError: 3600 });
    expect(end({}).cache!.key).toBe(cache!.key);
    expect(end({ url: "http://a.example/b" }).cache!.key).not.toBe(cache!.key);
    expect(end({ headers: [["Cookie", "a=b"]] }).cache).toMatchObject({
      stored: false,
      answered: false,
    });
    const post = end({ method: "POST" });
    expect(post.cache!.key).toBeNull();
    expect(post.invalidates).toBe(cache!.url);
  });

  test("a host no site serves has none", () => {
    const text = `${SITE}routes = [{ respond.body = "x" }]`;
    expect(course(text, { url: "http://b.example/" })).toBeUndefined();
  });
});
