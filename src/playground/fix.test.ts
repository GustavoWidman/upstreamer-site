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
    expect(fix).toEqual({ column: 7, wrong: "rtae", right: "rate" });
  });

  test("is found where the compiler points at it", () => {
    const fix = fixFor(said(message, 11), 'limit = { rtae = "50/s" }');
    expect(fix?.column).toBe(11);
  });

  test("is looked for among the actions of a step", () => {
    const actions = "expected `name`, `when` or one action (set, rewrite, limit, proxy, files)";
    const fix = fixFor(said(`unknown key \`prox\` in a step; ${actions}`, 11), "  { prox = 1 }");
    expect(fix).toEqual({ column: 5, wrong: "prox", right: "proxy" });
  });

  test("gets no answer when nothing is near it", () => {
    expect(
      fixFor(said("unknown field `colour`, expected `rate`", 1), "colour = 1"),
    ).toBeUndefined();
  });
});
