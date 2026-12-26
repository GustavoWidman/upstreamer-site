import { describe, expect, test } from "bun:test";
import type { Did, StepAction, StepEvent } from "./engine-types";
import { kindOf } from "./kinds";
import type { Row } from "./model";
import { eventText, rowText } from "./words";

/** A step of a kind the page has no row for. */
const strange = {
  step: { action: { kind: "remember", label: "60s, by {path}" } },
} as unknown as Row;

const action = (kind: string, more = {}) => ({ kind, label: "", ...more }) as StepAction;

describe("a kind the page does not know", () => {
  test("has a solid and a page of the docs", () => {
    const { shape, page } = kindOf(action("remember"));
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
    expect(kindOf(action("remember")).gate).toBeUndefined();
    expect(kindOf(action("toString")).gate).toBeUndefined();
  });
});

describe("a proxy with a cache", () => {
  const row = (ttl: Record<string, number>) => {
    const step = { action: action("proxy", { label: "2 origins", config: { cache: { ttl } } }) };
    return { step } as unknown as Row;
  };

  test("is a kind of its own", () => {
    const { shape, page } = kindOf(row({}).step.action);
    expect(shape).not.toBe(kindOf(action("proxy", { config: { cache: null } })).shape);
    expect(page.href).toBe("/docs/caching");
  });

  test("says who decides how long an answer is kept", () => {
    expect(rowText(row({ 200: 300, 301: 300 }))).toEqual({
      name: "cached proxy",
      label: "kept 5m",
    });
    expect(rowText(row({ 404: 90 })).label).toBe("404 kept 90s");
    expect(rowText(row({})).label).toBe("by Cache-Control");
  });
});
