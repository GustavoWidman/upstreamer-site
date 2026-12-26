import { describe, expect, test } from "bun:test";
import type { Did, StepEvent } from "./engine-types";
import { kindOf } from "./kinds";
import type { Row } from "./model";
import { eventText, rowText } from "./words";

/** A step of a kind the page has no row for. */
const strange = {
  step: { action: { kind: "remember", label: "60s, by {path}" } },
} as unknown as Row;

describe("a kind the page does not know", () => {
  test("has a solid and a page of the docs", () => {
    const { shape, page } = kindOf("remember");
    expect(shape.make().triangles.length).toBeGreaterThan(0);
    expect(page.href).toStartWith("/docs/");
  });

  test("is named in the engine's words", () => {
    expect(rowText(strange)).toEqual({ name: "remember", label: "60s, by {path}" });
  });

  test("says the facts of what it did", () => {
    const did = { kind: "remember", age: 12, stored: true, of: ["a"], none: null };
    const event = { step: "s", matched: true, because: null, did: did as unknown as Did };
    expect(eventText(event as StepEvent, strange)).toBe("age 12, stored true");
  });

  test("lets a request on", () => {
    expect(kindOf("remember").gate).toBeUndefined();
    expect(kindOf("toString").gate).toBeUndefined();
  });
});
