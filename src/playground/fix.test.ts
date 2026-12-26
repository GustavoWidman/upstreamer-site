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

  test("gets no answer when nothing is near it", () => {
    expect(
      fixFor(said("unknown field `colour`, expected `rate`", 1), "colour = 1"),
    ).toBeUndefined();
  });
});
