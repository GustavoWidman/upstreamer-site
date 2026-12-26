import { describe, expect, test } from "bun:test";
import type { Diagnostic } from "./engine-types";
import { fixFor } from "./fix";

const said = (message: string, column: number): Diagnostic => ({
  severity: "error",
  source: "upstreamer",
  message,
  line: 1,
  column,
  file: null,
  place: null,
  pointer: "",
  text: message,
});

describe("a misspelt name", () => {
  const message = "unknown field `rtae`, expected one of `rate`, `burst`, `key`";

  test("is found before the value the compiler points at", () => {
    const fix = fixFor(said(message, 14), 'limit.rtae = "50/s"');
    expect(fix).toEqual({ line: 1, column: 7, wrong: "rtae", right: "rate" });
  });

  test("is found where the compiler points at it", () => {
    const fix = fixFor(said(message, 11), 'limit = { rtae = "50/s" }');
    expect(fix?.column).toBe(11);
  });

  test("is looked for among the actions of a step", () => {
    const actions = "expected `name`, `when` or one action (set, rewrite, limit, proxy, files)";
    const fix = fixFor(said(`unknown key \`prox\` in a step; ${actions}`, 11), "  { prox = 1 }");
    expect(fix).toEqual({ line: 1, column: 5, wrong: "prox", right: "proxy" });
  });

  test("is found in the table whose heading the compiler points at", () => {
    const step =
      "unknown key `proxxy` in a step; expected `name`, `when` or one action (set, proxy)";
    const text = '[[sites.routes]]\nwhen.path = "/api/*"\nproxxy.to = "http://a"\n';
    const fix = fixFor(said(step, 1), text);
    expect(fix).toEqual({ line: 3, column: 1, wrong: "proxxy", right: "proxy" });
  });

  test("is not looked for in the next table", () => {
    const step =
      "unknown key `proxxy` in a step; expected `name`, `when` or one action (set, proxy)";
    const text = '[[sites.routes]]\nwhen.path = "/"\n[[sites.routes]]\nproxxy.to = "http://a"\n';
    expect(fixFor(said(step, 1), text)).toBeUndefined();
  });

  test("gets no answer when nothing is near it", () => {
    expect(
      fixFor(said("unknown field `colour`, expected `rate`", 1), "colour = 1"),
    ).toBeUndefined();
  });
});
