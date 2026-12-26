import { describe, expect, test } from "bun:test";
import type { Did, StepAction, StepEvent } from "./engine-types";
import { kindOf, usersOf } from "./kinds";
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

describe("an auth step", () => {
  const login = {
    step: { action: action("forwardAuth", { label: "http://10.0.0.9:1/check" }) },
  } as unknown as Row;
  const ask = {
    headers: [
      ["x-forwarded-method", "POST"],
      ["x-forwarded-uri", "/a?b"],
    ],
  };
  const says = (did: object): string => {
    const event = { step: "s", matched: true, because: null };
    const check = { kind: "forwardAuth", ask, copies: [], ...did };
    return eventText({ ...event, did: check as unknown as Did } as StepEvent, login);
  };

  test("leaves the name of the server to its wheel", () => {
    expect(rowText(login)).toEqual({ name: "forward auth", label: "" });
  });

  test("says what it asked and what came back", () => {
    const copies = [
      { name: "remote-user", value: "ada" },
      { name: "remote-name", value: null },
    ];
    const answer = (status: number, headers: string[][] = []) => ({ answer: { status, headers } });
    expect(says({ ...answer(200), copies })).toBe("POST /a?b? 200 · remote-user: ada");
    expect(says(answer(401))).toBe("POST /a?b? 401");
    expect(says(answer(302, [["location", "https://b/"]]))).toBe("POST /a?b? 302 → https://b/");
    expect(says({ answer: null })).toBe("POST /a?b? no answer");
  });
});

describe("a step with users of its own", () => {
  const row = (label: string, config: object | null) =>
    ({ step: { action: action("basicAuth", { label, config }) } }) as unknown as Row;

  test("names a few of them", () => {
    const users = ["ada", "bob", "cy"];
    expect(rowText(row("ada, bob, cy", { users }))).toEqual({
      name: "basic auth",
      label: "ada, bob, cy",
    });
    const more = { users: [...users, "di"] };
    expect(rowText(row("ada, bob, cy, di", more)).label).toBe("4 users");
    expect(rowText(row("/etc/users", { users: null })).label).toBe("/etc/users");
    expect(rowText(row("/etc/users", more)).label).toBe("/etc/users");
  });

  test("offers a login where there may be one", () => {
    expect(usersOf(row("", { users: ["bob"] }).step.action)).toEqual(["bob"]);
    expect(usersOf(row("", { users: null }).step.action)).toEqual(["ada"]);
    expect(usersOf(row("", null).step.action)).toEqual([]);
    expect(usersOf(action("proxy", { config: {} }))).toEqual([]);
  });

  test("says what it made of a login", () => {
    const says = (login: string, user: string | null, copies: object[] = []) => {
      const did = { kind: "basicAuth", login, user, copies } as unknown as Did;
      const event = { step: "s", matched: true, because: null, did };
      return eventText(event as StepEvent, row("ada", { users: ["ada"] }));
    };
    const taken = { name: "authorization", value: null };
    expect(says("right", "ada", [taken])).toBe("as ada");
    expect(says("right", "ada", [taken, { name: "remote-user", value: "ada" }])).toBe(
      "remote-user: ada",
    );
    expect(says("wrong", "ada")).toBe("not ada's password");
    expect(says("unknown", "bob")).toBe("no user bob");
    expect(says("none", null)).toBe("no login");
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
      name: "cached",
      label: "for 5m",
    });
    expect(rowText(row({ 404: 90 })).label).toBe("404 for 90s");
    expect(rowText(row({})).label).toBe("by Cache-Control");
  });
});
