import { beforeAll, expect, test } from "bun:test";

import * as engine from "../../engine/pkg/engine";
import type { TraceRequest } from "./engine-types";
import { running } from "./model";
import { Walk } from "./walk";

beforeAll(async () => {
  const module = Bun.file(new URL("../../engine/pkg/engine_bg.wasm", import.meta.url));
  await engine.default({ module_or_path: await module.arrayBuffer() });
});

const TEXT = `version = 1
[[sites]]
name = "a"
hosts = ["a.example"]
routes = [
  { forwardAuth = { to = "http://10.0.0.9:1/check", copyHeaders = ["Remote-User"] } },
  { proxy = "http://10.0.0.1:1" },
]`;

/** Where a request goes, and what the rows say on the way. */
function walk(change: Partial<TraceRequest>, text = TEXT) {
  const report = engine.inspect(text, "toml");
  if (!report.ok) throw new Error(report.diagnostics[0]!.text);
  const now = running(report, text);
  const request = { url: "http://a.example/x", client: "203.0.113.7", ...change };
  const trace = engine.trace(text, "toml", request);
  if (!trace.ok) throw new Error(trace.diagnostics[0]!.text);
  const told: string[] = [];
  const one = new Walk(
    trace,
    now,
    () => 1,
    (_, standing, why) => told.push(`${standing} ${why}`.trim()),
    () => {},
  );
  one.finish();
  const names = new Map(
    now.sites[0]!.rows.flatMap(({ key, step, wheels }): [string, string][] => [
      [key, step.action.kind],
      ...wheels.map((wheel): [string, string] => [wheel.key, wheel.name]),
    ]),
  );
  return { told, been: [...one.been()].map((place) => names.get(place) ?? place) };
}

test("a request waits at an auth step while its server is asked", () => {
  expect(walk({})).toEqual({
    told: ["ran GET /x?", "ran GET /x? 200 · remote-user: ada", "ran"],
    been: ["client", "forwardAuth", "10.0.0.9:1", "forwardAuth", "proxy", "10.0.0.1:1", "client"],
  });
});

test("and leaves there when it is refused", () => {
  const { told, been } = walk({ auth: { "http://10.0.0.9:1": 401 } });
  expect(told).toEqual(["ran GET /x?", "ran GET /x? 401"]);
  expect(been).toEqual(["client", "forwardAuth", "10.0.0.9:1", "forwardAuth", "client"]);
});

test("a login goes with the request, and gets no further when it is wrong", () => {
  const users = 'users = { ann = "HASH" }, userHeader = "X-User"';
  const hash = "$2y$04$lHu7JztbA9QsvP9v6rLnquMMxWZSeG3OZpVlMlTmLNw4xq2ltGi0q";
  const step = `{ basicAuth = { ${users.replace("HASH", hash)} } },`;
  const text = TEXT.replace(/\{ forwardAuth.*/, step);
  expect(walk({}, text)).toEqual({
    told: ["ran x-user: ann", "ran"],
    been: ["client", "basicAuth", "proxy", "10.0.0.1:1", "client"],
  });
  const been = ["client", "basicAuth", "client"];
  expect(walk({ login: "wrong" }, text)).toEqual({ told: ["ran not ann's password"], been });
  expect(walk({ login: "none" }, text)).toEqual({ told: ["ran no login"], been });
});
