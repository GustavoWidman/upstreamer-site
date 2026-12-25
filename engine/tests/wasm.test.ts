// The module a page loads gives the answers of the native build, which the tests in Rust
// compare with the program: it has 32-bit sizes, another clock, no disk and a small stack.
// Run by tests/wasm.rs, which writes what the native build answered to the file ANSWERS names.

import { expect, test } from "bun:test";
import init, * as engine from "../pkg/engine.js";

type Answered = { call: "inspect" | "trace" | "convert"; args: unknown[]; answer: unknown };

const dir = import.meta.dir;
await init({ module_or_path: await Bun.file(`${dir}/../pkg/engine_bg.wasm`).arrayBuffer() });
const lines = (await Bun.file(process.env.ANSWERS!).text()).trimEnd().split("\n");
const answered: Answered[] = lines.map((line) => JSON.parse(line));

for (const call of ["inspect", "trace", "convert"] as const) {
  test(`${call} answers as the native build does`, () => {
    const calls = answered.filter((one) => one.call === call);
    expect(calls.length).toBeGreaterThan(50);
    for (const { args, answer } of calls) {
      const ours = (engine[call] as (...args: unknown[]) => unknown)(...args);
      if (!Bun.deepEquals(ours, answer, true)) {
        console.error(args);
        expect(ours).toEqual(answer);
      }
    }
  });
}

// A page's stack is smaller than a thread's: nesting must run into a limit, not a trap.
test("deep documents are answered", () => {
  const deep = 20_000;
  const json = (open: string, close: string) => open.repeat(deep) + close.repeat(deep);
  const step = '{"routes":[';
  const texts: [string, "toml" | "json"][] = [
    [json("[", "]"), "json"],
    [json('{"a":', "}"), "json"],
    [`{"version":1,"sites":[{"name":"a","hosts":["a"],"routes":[${json(step, "]}")}]}]}`, "json"],
    [`a = ${json("[", "]")}`, "toml"],
    [`a = ${json("{a=", "}")}`, "toml"],
    [`${"a.".repeat(deep)}a = 1`, "toml"],
    [`[${"a.".repeat(deep)}a]\nb = 1`, "toml"],
    [`x = "${"{".repeat(deep)}"`, "toml"],
  ];
  for (const nested of [20, 60, 100, 120, 200, 1000]) {
    const steps = step.repeat(nested) + '{"error":404}' + "]}".repeat(nested);
    texts.push([`{"version":1,"sites":[{"name":"a","hosts":["a"],"routes":[${steps}]}]}`, "json"]);
    const all = '{"all":['.repeat(nested) + '{"path":"/"}' + "]}".repeat(nested);
    texts.push([
      `{"version":1,"sites":[{"name":"a","hosts":["a"],"routes":[{"when":${all},"error":404}]}]}`,
      "json",
    ]);
    const regex = "(".repeat(nested) + "a" + ")".repeat(nested);
    texts.push([
      `{"version":1,"sites":[{"name":"a","hosts":["a"],"routes":[{"when":{"pathRegex":"${regex}"},"error":404}]}]}`,
      "json",
    ]);
  }
  const request = { url: "http://a/", client: "192.0.2.1" };
  const failed: string[] = [];
  for (const [text, format] of texts) {
    for (const call of [
      (one: typeof engine) => one.inspect(text, format),
      (one: typeof engine) => one.trace(text, format, request),
      (one: typeof engine) => one.convert(text, format),
    ]) {
      try {
        call(engine);
      } catch (error) {
        failed.push(`${call}: ${error} on ${text.length} bytes of ${format}: ${text.slice(0, 90)}`);
      }
    }
  }
  expect(failed).toEqual([]);
});

test("a call that makes no sense is answered too", () => {
  const call = engine.trace as (...args: unknown[]) => { ok: boolean };
  const config = 'version = 1\n[[sites]]\nname = "a"\nhosts = ["a"]\nroutes = [{ error = 404 }]';
  for (const request of [undefined, null, 3, "x", {}, { url: 1 }, { url: "http://a" }]) {
    expect(call(config, "toml", request).ok).toBe(false);
  }
  expect(engine.version()).toMatch(/^\d+\.\d+\.\d+/);
});
