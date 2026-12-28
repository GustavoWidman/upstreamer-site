import { describe, expect, test } from "bun:test";

import { Balancer, sequence } from "./balance";
import { Buckets } from "./bucket";
import type { Course, End } from "./course";
import type { CacheOutcome, Limit, Origin, Policy, Pool, Probe } from "./engine-types";
import { Traffic, type Rules } from "./traffic";

/** A generator that gives the same numbers in every run. */
function seeded(seed = 7): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

const PROBE: Probe = {
  path: "/healthz",
  host: null,
  intervalMs: 5000,
  timeoutMs: 2000,
  expect: [[200, 399]],
  healthyAfter: 2,
  unhealthyAfter: 3,
};

const origin = (id: string, probe: Probe | null = null): Origin => ({
  id,
  url: `http://${id}:3000`,
  host: id,
  port: 3000,
  tls: null,
  idleMs: 120_000,
  probe,
  pools: ["pool"],
  steps: [],
});

const pool = (weights: Record<string, number>, over: Partial<Pool> = {}): Pool => ({
  id: "pool",
  policy: "roundRobin",
  key: null,
  members: Object.entries(weights).map(([id, weight]) => ({ origin: id, weight })),
  source: null,
  retries: 1,
  failStatuses: [],
  passive: { maxFails: 3, cooldownMs: 10_000 },
  steps: ["proxy"],
  ...over,
});

const limit = (rate: string, burst: number): Limit => ({
  id: "limit",
  step: "limit",
  rate,
  burst,
  key: "{remote_net}",
  shared: false,
  keys: 65_536,
  bytes: 0,
});

type Proxied = Extract<End, { kind: "proxy" }>;
type Changes = Partial<Omit<Course, "end">> & { end?: Partial<Proxied> | End };

function course(over: Changes = {}): Course {
  return {
    site: "site",
    passes: [],
    refused: {},
    replayable: true,
    ...over,
    end: {
      kind: "proxy",
      step: "proxy",
      pool: "pool",
      origin: null,
      preferred: [],
      unreachable: { status: 502, passes: [] },
      nobody: { status: 503, passes: [] },
      cache: null,
      invalidates: null,
      ...over.end,
    } as End,
  };
}

const NOTHING: Rules = { pools: [], origins: [], limits: [], cache: null };

function traffic(rules: Partial<Rules>, seed?: number): Traffic {
  const made = new Traffic({ travel: () => 0.05, random: seeded(seed) });
  made.load({ ...NOTHING, ...rules });
  return made;
}

/** Runs `rate` requests a second of one course for `seconds`, and gives what each origin got. */
function run(made: Traffic, one: Course, rate: number, seconds: number, step = 1 / 60) {
  made.next = () => one;
  made.rate = rate;
  // Half a gap short of the end, so that the last request is not one more than asked for.
  const until = made.now + seconds - 0.5 / rate;
  while (made.now < until) made.advance(Math.min(until, made.now + step));
  made.rate = 0;
  made.advance(made.now + 10);
}

const asked = (made: Traffic, id: string) => made.origin(id)!.asked.total;

describe("weights", () => {
  test("the sequence is the one of upstreamer's own tests", () => {
    expect(sequence([1, 1, 1])).toEqual([0, 1, 2]);
    expect(sequence([7, 7])).toEqual([0, 1]);
    expect(sequence([5, 1, 1])).toEqual([0, 0, 1, 0, 2, 0, 0]);
    expect(sequence([2, 0, 1])).toEqual([0, 2, 0]);
    expect(sequence([])).toEqual([]);
    expect(sequence([0, 0])).toEqual([]);
    const long = sequence([1000, 999, 1]);
    expect(long.length).toBeLessThanOrEqual(4098);
    expect(long.filter((i) => i === 2)).toHaveLength(1);
  });

  test("round robin gives an origin of weight 3 three times the share", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 3 })] });
    run(made, course(), 40, 10);
    expect(asked(made, "a")).toBe(100);
    expect(asked(made, "b")).toBe(300);
    expect(made.statuses).toEqual(new Map([[200, 400]]));
  });

  test("weight 0 is out of rotation", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 0, b: 1 })] });
    run(made, course(), 40, 1);
    expect(asked(made, "a")).toBe(0);
  });
});

describe("policies", () => {
  const pick = (policy: Policy, busy: Record<string, number>, balancer: Balancer) =>
    balancer.pick({
      policy,
      preferred: [],
      tried: [],
      random: seeded(3),
      standing: (id) => ({ busy: busy[id]!, probeDown: false, ejected: false }),
    });

  test("least requests counts requests in flight for the weight", () => {
    const members = [
      { origin: "a", weight: 1 },
      { origin: "b", weight: 4 },
    ];
    expect(pick("leastRequests", { a: 2, b: 7 }, new Balancer(members))).toBe("b");
    expect(pick("leastRequests", { a: 1, b: 5 }, new Balancer(members))).toBe("a");
  });

  test("least requests breaks ties in turn", () => {
    const balancer = new Balancer(["a", "b", "c"].map((id) => ({ origin: id, weight: 1 })));
    const idle = { a: 0, b: 0, c: 0 };
    expect([1, 2, 3, 4].map(() => pick("leastRequests", idle, balancer))).toEqual([
      "a",
      "b",
      "c",
      "a",
    ]);
  });

  for (const policy of ["leastRequests", "p2c"] as const) {
    test(`${policy} sends a slow origin less than round robin does`, () => {
      const share = (which: Policy) => {
        const ids = ["a", "b", "c"];
        const made = traffic({
          origins: ids.map((id) => origin(id)),
          pools: [pool({ a: 1, b: 1, c: 1 }, { policy: which })],
        });
        made.put("a", "slow");
        run(made, course(), 40, 20);
        return asked(made, "a") / 800;
      };
      expect(share("roundRobin")).toBeCloseTo(1 / 3, 2);
      expect(share(policy)).toBeLessThan(0.22);
    });
  }

  test("two choices only compares the two it drew", () => {
    const members = ["a", "b", "c", "d"].map((id) => ({ origin: id, weight: 1 }));
    const balancer = new Balancer(members);
    const random = seeded(11);
    const got = new Set<string>();
    for (let n = 0; n < 400; n += 1) {
      const busy: Record<string, number> = { a: 9, b: 1, c: 2, d: 3 };
      got.add(
        balancer.pick({
          policy: "p2c",
          preferred: [],
          tried: [],
          random,
          standing: (id) => ({ busy: busy[id]!, probeDown: false, ejected: false }),
        })!,
      );
    }
    // The busiest loses to anyone it is compared with; the others win some pair.
    expect([...got].sort()).toEqual(["b", "c", "d"]);
  });

  test("a hashed key stays on its origin, and moves on when that is out", () => {
    const made = traffic({
      origins: [origin("a"), origin("b"), origin("c")],
      pools: [pool({ a: 1, b: 1, c: 1 }, { policy: "hash", key: "{cookie.sid}" })],
    });
    const sticky = course({ end: { preferred: ["b", "c", "a"] } });
    run(made, sticky, 20, 2);
    expect([asked(made, "a"), asked(made, "b"), asked(made, "c")]).toEqual([0, 40, 0]);
    made.put("b", "down");
    run(made, sticky, 20, 2);
    expect(asked(made, "a")).toBe(0);
    expect(asked(made, "c")).toBe(40);
  });

  test("a request without a key goes in turn", () => {
    const made = traffic({
      origins: [origin("a"), origin("b")],
      pools: [pool({ a: 1, b: 1 }, { policy: "hash", key: "{cookie.sid}" })],
    });
    run(made, course(), 20, 2);
    expect(asked(made, "a")).toBe(asked(made, "b"));
  });
});

describe("the token bucket", () => {
  test("lets the burst through at once, then the rate", () => {
    const buckets = new Buckets("20/s", 40);
    const took = (at: number, count: number) =>
      Array.from({ length: count }, () => buckets.take("k", at)).filter((wait) => wait === 0);
    expect(took(0, 60)).toHaveLength(40);
    expect(took(1, 60)).toHaveLength(20);
    expect(took(100, 60)).toHaveLength(40);
  });

  test("says how long to wait, a second at least", () => {
    const slow = new Buckets("5/m", 1);
    expect(slow.take("k", 0)).toBe(0);
    expect(slow.take("k", 0)).toBe(12);
    expect(slow.take("k", 11.5)).toBe(1);
    expect(slow.take("k", 12)).toBe(0);
  });

  test("counts each key alone", () => {
    const buckets = new Buckets("1/s", 1);
    expect(buckets.take("a", 0)).toBe(0);
    expect(buckets.take("b", 0)).toBe(0);
    expect(buckets.take("a", 0)).toBe(1);
  });

  const limited = course({
    passes: [{ step: "limit", bucket: { limit: "limit", key: "203.0.113.7" } }],
    refused: { limit: { status: 429, passes: ["page"] } },
    end: { kind: "answer", answer: { status: 200, passes: [] }, unanswered: false },
  });

  test("a step passes its rate and refuses the rest", () => {
    const made = traffic({ limits: [limit("10/s", 10)] });
    run(made, limited, 30, 10);
    expect(made.statuses.get(200)).toBeWithin(108, 112);
    expect(made.statuses.get(429)).toBe(300 - made.statuses.get(200)!);
    expect(made.steps.get("limit")!.refused.total).toBe(made.statuses.get(429)!);
  });

  test("a reload keeps the buckets of a step that did not change", () => {
    const made = traffic({ limits: [limit("1/m", 1)] });
    run(made, limited, 10, 1);
    made.load({ ...NOTHING, limits: [limit("1/m", 1)] });
    run(made, limited, 10, 1);
    expect(made.statuses.get(200)).toBe(1);
    made.load({ ...NOTHING, limits: [limit("2/m", 1)] });
    run(made, limited, 10, 1);
    expect(made.statuses.get(200)).toBe(2);
  });

  test("a request without a key is not counted", () => {
    const made = traffic({ limits: [limit("1/m", 1)] });
    run(made, { ...limited, passes: [{ step: "limit" }] }, 10, 1);
    expect(made.statuses).toEqual(new Map([[200, 10]]));
  });
});

describe("retries and health", () => {
  test("a refused attempt goes to another origin", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })] });
    made.put("a", "down");
    run(made, course(), 20, 2);
    expect(made.statuses).toEqual(new Map([[200, 40]]));
    expect(asked(made, "b")).toBe(40);
  });

  test("three failures in a row put an origin out for the cooldown, then twice as long", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })] });
    made.put("a", "down");
    run(made, course(), 20, 1);
    expect(asked(made, "a")).toBe(3);
    const { health } = made.origin("a")!;
    expect(made.origin("a")!.out(made.now)).toBe(false);
    expect(health.ejectedUntil).toBeWithin(10, 11);
    run(made, course(), 20, 1);
    expect(asked(made, "a")).toBe(6);
    expect(health.ejectedUntil - made.now).toBeWithin(8, 20);
  });

  test("a request that may not be repeated gets the failure", () => {
    const made = traffic({
      origins: [origin("a"), origin("b")],
      pools: [pool({ a: 1, b: 1 }, { passive: null })],
    });
    made.put("a", "down");
    run(made, course({ replayable: false }), 20, 2);
    expect(made.statuses).toEqual(
      new Map([
        [200, 20],
        [502, 20],
      ]),
    );
  });

  test("retries = 0 makes one attempt", () => {
    const made = traffic({
      origins: [origin("a"), origin("b")],
      pools: [pool({ a: 1, b: 1 }, { retries: 0, passive: null })],
    });
    made.put("a", "down");
    run(made, course(), 20, 2);
    expect(made.statuses.get(502)).toBe(20);
  });

  test("ejecting every origin sends requests to them all the same", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })] });
    made.put("a", "down");
    made.put("b", "down");
    run(made, course(), 20, 3);
    expect(made.statuses).toEqual(new Map([[502, 60]]));
    made.put("b", "up");
    run(made, course(), 20, 1);
    expect(made.statuses.get(200)).toBe(20);
  });

  test("no origin that passes its probe is a 503, until two good probes", () => {
    const made = traffic({ origins: [origin("a", PROBE)], pools: [pool({ a: 1 })] });
    made.put("a", "down");
    made.advance(16);
    expect(made.origin("a")!.health.probeDown).toBe(true);
    run(made, course(), 10, 1);
    expect(made.statuses).toEqual(new Map([[503, 10]]));
    made.put("a", "up");
    made.advance(made.now + 11);
    expect(made.origin("a")!.health.probeDown).toBe(false);
    run(made, course(), 10, 1);
    expect(made.statuses.get(200)).toBe(10);
  });

  test("requests an origin works on fail when it goes down, and are made again", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })] });
    made.send(course());
    made.advance(0.2);
    expect(made.origin("a")!.busy).toBe(1);
    made.put("a", "down");
    made.advance(5);
    expect(asked(made, "b")).toBe(1);
    expect(made.statuses).toEqual(new Map([[200, 1]]));
  });

  test("an origin keeps its health over a reload, and requests under way finish", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })] });
    made.put("a", "down");
    made.send(course());
    made.advance(0.12);
    made.load({ ...NOTHING, origins: [{ ...origin("a"), id: "z" }] });
    expect(made.origin("z")!.condition).toBe("down");
    made.advance(5);
    expect(made.statuses).toEqual(new Map([[200, 1]]));
    expect(made.flights.size).toBe(0);
  });

  test("nothing stays in flight", () => {
    const made = traffic({ origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })] });
    run(made, course(), 100, 3);
    expect(made.flights.size).toBe(0);
    expect([made.origin("a")!.busy, made.origin("b")!.busy]).toEqual([0, 0]);
  });
});

describe("an auth server", () => {
  const LOGIN = course({
    passes: [
      {
        step: "login",
        check: {
          origin: "auth",
          answers: {
            302: { status: 302, passes: [] },
            401: { status: 403, passes: ["sorry"] },
            502: { status: 502, passes: [] },
          },
        },
      },
    ],
    end: { pool: null, origin: "app" },
  });
  const made = () => traffic({ origins: [origin("auth"), origin("app")] });
  const steps = (one: Traffic) => {
    const { ran, refused } = one.steps.get("login")!;
    return [ran.total, refused.total];
  };

  test("is asked about each request, which then goes on", () => {
    const one = made();
    run(one, LOGIN, 10, 2);
    expect([asked(one, "auth"), asked(one, "app")]).toEqual([20, 20]);
    expect(steps(one)).toEqual([20, 0]);
    expect(one.statuses).toEqual(new Map([[200, 20]]));
  });

  test.each([
    [401, 403],
    [302, 302],
  ])("that answers %d ends them at the step", (says, gets) => {
    const one = made();
    one.tell("auth", says);
    run(one, LOGIN, 10, 2);
    expect([asked(one, "auth"), asked(one, "app")]).toEqual([20, 0]);
    expect(steps(one)).toEqual([0, 20]);
    expect(one.statuses).toEqual(new Map([[gets, 20]]));
  });

  test("lets nobody through when it is down, nor those it was asked about", () => {
    const one = made();
    one.next = () => LOGIN;
    one.send(LOGIN);
    one.advance(0.15);
    one.put("auth", "down");
    one.advance(1);
    run(one, LOGIN, 10, 1);
    expect(asked(one, "app")).toBe(0);
    expect(one.statuses).toEqual(new Map([[502, 11]]));
    expect(one.origin("auth")!.busy).toBe(0);
    expect(one.flights.size).toBe(0);
  });
});

test("a request that a step refuses counts there, and is no load for the origin", () => {
  const one = traffic({ origins: [origin("app")] });
  const passes = [{ step: "open" }, { step: "login", refuses: true as const }];
  const answer = { status: 401, passes: [] };
  run(one, { ...course({}), passes, end: { kind: "answer", answer, unanswered: false } }, 10, 2);
  const totals = (step: string) => [
    one.steps.get(step)!.ran.total,
    one.steps.get(step)!.refused.total,
  ];
  expect([totals("open"), totals("login")]).toEqual([
    [20, 0],
    [0, 20],
  ]);
  expect(asked(one, "app")).toBe(0);
  expect(one.statuses).toEqual(new Map([[401, 20]]));
});

describe("the response cache", () => {
  const looksUp = (over: Partial<CacheOutcome> = {}): CacheOutcome => ({
    result: "miss",
    key: "page",
    url: "url",
    stored: true,
    reason: null,
    answered: true,
    fresh: { ttl: 5, staleWhileRevalidate: 0, staleIfError: 0 },
    ...over,
  });
  const cached = (over?: Partial<CacheOutcome>) => course({ end: { cache: looksUp(over) } });
  const kept = (staleWhileRevalidate: number, staleIfError: number) =>
    cached({ fresh: { ttl: 5, staleWhileRevalidate, staleIfError } });
  const SIZE = { size: 1 << 28, disk: null, steps: ["proxy"] };
  const rules = { origins: [origin("a"), origin("b")], pools: [pool({ a: 1, b: 1 })], cache: SIZE };
  const all = (made: Traffic) => asked(made, "a") + asked(made, "b");
  const down = (made: Traffic) => {
    made.put("a", "down");
    made.put("b", "down");
  };

  test("one request fetches for all that wait, and the next ones are hits", () => {
    const made = traffic(rules);
    run(made, cached(), 50, 4);
    expect(all(made)).toBe(1);
    expect(made.statuses).toEqual(new Map([[200, 200]]));
    expect(made.steps.get("proxy")!.hit.total).toBe(199);
  });

  test("once a response is stale, one request asks for the next one", () => {
    const made = traffic(rules);
    run(made, cached(), 50, 16);
    expect(all(made)).toBe(3);
  });

  test("a stale response is served while one request asks again", () => {
    const made = traffic(rules);
    made.send(kept(10, 0));
    made.advance(8);
    const { arrivesAt } = made.send(kept(10, 0));
    made.advance(8.12);
    expect(arrivesAt).toBeCloseTo(8.05);
    expect(made.statuses.get(200)).toBe(2);
    expect(made.steps.get("proxy")!.stale.total).toBe(1);
    made.advance(12);
    expect(all(made)).toBe(2);
    expect(made.statuses.get(200)).toBe(2);
    made.send(kept(10, 0));
    made.advance(12.5);
    expect(all(made)).toBe(2);
  });

  test("answers for as long as the config says while every origin is down", () => {
    const made = traffic(rules);
    const page = kept(0, 60);
    run(made, page, 10, 2);
    down(made);
    run(made, page, 10, 40);
    expect([...made.statuses.keys()]).toEqual([200]);
    made.advance(70);
    run(made, page, 10, 1);
    expect(made.statuses.get(502)).toBe(10);
  });

  test("without a stored response, a failure is everyone's", () => {
    const made = traffic(rules);
    down(made);
    run(made, kept(10, 60), 20, 1);
    expect(made.statuses).toEqual(new Map([[502, 20]]));
  });

  test("a request that `ttl` does not cover goes to the origin", () => {
    const made = traffic(rules);
    run(made, cached(), 10, 1);
    run(made, cached({ stored: false, answered: false }), 10, 1);
    expect(all(made)).toBe(11);
  });

  test("what the cache does not handle goes to the origin, and a change empties it", () => {
    const made = traffic(rules);
    run(made, cached(), 10, 1);
    const post = course({
      end: { cache: looksUp({ result: "bypass", key: null, url: null }), invalidates: "url" },
    });
    run(made, post, 10, 0.1);
    expect(all(made)).toBe(2);
    made.next = () => cached();
    made.send(cached());
    made.advance(made.now + 1);
    expect(all(made)).toBe(3);
  });

  test("a response that was on its way when its page changed is not stored", () => {
    const made = traffic(rules);
    made.put("a", "slow");
    made.send(cached());
    made.advance(0.01);
    made.send(course({ end: { invalidates: "url" } }));
    made.advance(4);
    expect([asked(made, "a"), asked(made, "b")]).toEqual([1, 1]);
    made.send(cached());
    made.advance(8);
    expect(all(made)).toBe(3);
  });

  test("a purge empties the cache, and one request fetches again for all", () => {
    const made = traffic(rules);
    run(made, cached(), 10, 1);
    expect(all(made)).toBe(1);
    made.purge();
    expect(made.emptied("proxy")).toBe(true);
    run(made, cached(), 10, 1);
    expect(all(made)).toBe(2);
    expect(made.emptied("proxy")).toBe(false);
  });

  test("a purge while every origin is down leaves nothing to answer with", () => {
    const made = traffic(rules);
    const day = kept(0, 86_400);
    run(made, day, 10, 1);
    down(made);
    run(made, day, 10, 6);
    expect([...made.statuses.keys()]).toEqual([200]);
    made.purge();
    const before = made.statuses.get(200);
    run(made, day, 10, 1);
    expect([made.statuses.get(200), made.statuses.get(502)]).toEqual([before, 10]);
  });

  test("a response that was on its way when the cache was purged is not stored", () => {
    const made = traffic(rules);
    made.put("a", "slow");
    made.send(cached());
    made.advance(0.2);
    made.purge();
    made.send(cached());
    made.advance(0.3);
    expect([asked(made, "a"), asked(made, "b")]).toEqual([1, 1]);
  });

  const long = cached({ fresh: { ttl: 600, staleWhileRevalidate: 0, staleIfError: 0 } });
  /** What the origins were asked in all, after one more request under each of the rules. */
  const reloaded = (first: Rules, ...then: Rules[]) => {
    const made = traffic(first);
    run(made, long, 10, 1);
    return then.map((next) => {
      made.load(next);
      made.send(long);
      made.advance(made.now + 10);
      return all(made);
    });
  };

  test("a reload keeps the responses of a store of the same size", () => {
    const of = (size: number) => ({ ...NOTHING, ...rules, cache: { ...SIZE, size } });
    expect(reloaded(of(1 << 28), of(1 << 28), of(1 << 27))).toEqual([1, 2]);
  });

  test("a reload keeps the responses of a store on disk while its path is the same", () => {
    const at = (path: string, size: number) => ({
      ...NOTHING,
      ...rules,
      cache: { ...SIZE, size, disk: { path, memory: 1 << 26 } },
    });
    const inMemory = { ...NOTHING, ...rules };
    const then = [at("/a", 1 << 29), at("/b", 1 << 29), inMemory];
    expect(reloaded(at("/a", 1 << 28), ...then)).toEqual([1, 2, 3]);
  });

  test("nothing stays in flight", () => {
    const made = traffic(rules);
    run(made, kept(2, 4), 60, 9);
    down(made);
    run(made, kept(2, 4), 60, 9);
    made.advance(made.now + 10);
    expect(made.flights.size).toBe(0);
    expect([made.origin("a")!.busy, made.origin("b")!.busy]).toEqual([0, 0]);
  });
});
