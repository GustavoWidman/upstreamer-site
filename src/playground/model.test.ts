import { beforeAll, describe, expect, test } from "bun:test";

import * as engine from "../../engine/pkg/engine";
import { lineMap, rowAt, running, siteAt, type Running } from "./model";
import { matcherText, reason } from "./words";

beforeAll(async () => {
  const module = Bun.file(new URL("../../engine/pkg/engine_bg.wasm", import.meta.url));
  await engine.default({ module_or_path: await module.arrayBuffer() });
});

function run(text: string, previous?: Running): Running {
  const report = engine.inspect(text, "toml");
  if (!report.ok) throw new Error(report.diagnostics[0]!.text);
  return running(report, text, previous);
}

const site = (steps: string[], name = "a") => `[[sites]]
name = "${name}"
hosts = ["${name}.example"]
routes = [
${steps.map((step) => `  { ${step} },\n`).join("")}]
`;
const config = (...steps: string[]) => `version = 1\n${site(steps)}`;
const keysOf = ({ sites }: Running) => sites[0]!.rows.map((row) => row.key);

const LIMIT = 'limit.rate = "5/s"';
const PROXY = 'proxy = "http://10.0.0.1:1"';
const FILES = 'files.root = "/srv"';

describe("keys", () => {
  test("a step keeps its key when one is added before it", () => {
    const first = run(config(PROXY));
    const second = run(config(LIMIT, `when.path = "/x", ${FILES}`, PROXY), first);
    expect(keysOf(second)[2]).toBe(keysOf(first)[0]!);
    expect(new Set(keysOf(second)).size).toBe(3);
  });

  test("a step that changes is still the step it was", () => {
    const first = run(config(LIMIT, PROXY));
    const second = run(config('limit.rate = "50/s"', PROXY), first);
    expect(keysOf(second)).toEqual(keysOf(first));
  });

  test("of two alike, the one that did not change keeps its key", () => {
    const first = run(config(`when.path = "/x", ${PROXY}`, PROXY));
    const second = run(config(PROXY), first);
    expect(keysOf(second)).toEqual([keysOf(first)[1]!]);
  });
});

describe("rows", () => {
  const nested = `version = 1
${site([LIMIT, `routes = [{ ${LIMIT} }, { ${PROXY} }]`])}errors = [{ status = [404], routes = [{ respond.body = "no" }] }]
${site([FILES], "b")}`;

  test("nested steps and error routes are in the order a request comes to them", () => {
    const { rows } = run(nested).sites[0]!;
    expect(rows.map(({ step, depth, opens }) => [step.action.kind, depth, opens])).toEqual([
      ["limit", 0, false],
      ["routes", 0, false],
      ["limit", 1, false],
      ["proxy", 1, false],
      ["respond", 0, true],
    ]);
  });

  test("a line belongs to the innermost step written there", () => {
    const made = run(config(LIMIT, PROXY));
    expect(rowAt(made, 6)?.row.step.action.kind).toBe("limit");
    expect(rowAt(made, 7)?.row.step.action.kind).toBe("proxy");
    expect(rowAt(made, 1)).toBeUndefined();
    expect(siteAt(run(nested), 13)?.site.name).toBe("b");
  });

  test("discovered pods are drawn as three", () => {
    const made = run(config('proxy.to.kubernetes = { namespace = "n", service = "s", port = 1 }'));
    expect(made.sites[0]!.rows[0]!.wheels.map((wheel) => wheel.name)).toEqual([
      "pod 1",
      "pod 2",
      "pod 3",
    ]);
  });
});

test("lines move with the text around them", () => {
  const ran = "a\nb\nc\nd";
  const inserted = lineMap(ran, "a\nx\ny\nb\nc\nd");
  expect([1, 2, 3, 4].map(inserted)).toEqual([1, 4, 5, 6]);
  const removed = lineMap(ran, "a\nd");
  expect([1, 2, 3, 4].map(removed)).toEqual([1, undefined, undefined, 2]);
  const written = lineMap(ran, "a\nbb\nc\nd");
  expect([1, 2, 3, 4].map(written)).toEqual([1, 2, 3, 4]);
});

describe("words", () => {
  const when = (text: string) =>
    matcherText(run(config(`when = { ${text} }, ${FILES}`)).sites[0]!.rows[0]!.step.when!);

  test("a matcher is one short line", () => {
    expect(when('path = "/api/*"')).toBe("/api/*");
    expect(when('path = ["/a", "/b"], method = "POST"')).toBe("/a /b · POST");
    expect(when('header.X-A = "1"')).toBe("X-A: 1");
    expect(when('none = [{ path = "/a" }, { query.b = "2" }]')).toBe("not /a or ?b: 2");
    expect(when("after = 1796083200")).toBe("after 2026-12-01 00:00");
  });

  test("a reason names what decided", () => {
    const text = config(`when = { path = "/x", method = "GET" }, ${FILES}`);
    const trace = engine.trace(text, "toml", { url: "http://a.example/y", client: "1.2.3.4" });
    expect(trace.ok && reason(trace.events[0]!)).toBe("path is /y");
  });
});
