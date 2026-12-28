/**
 * Traffic through a config: many requests at once, each on the course the engine gave for it.
 * This model adds what the engine leaves open because it depends on other requests: which origin
 * is picked, buckets that run empty, retries, ejections, probes and what the cache holds. It is
 * one worker, its clock is the page's, and the origins are made up: they answer 200 after a while,
 * or refuse.
 */
import { Balancer } from "./balance";
import { Buckets } from "./bucket";
import { type Fill, type Lookup, Store } from "./cache";
import { type Answer, type Course, UNANSWERED } from "./course";
import type { ConfigMap, Limit, Origin, Pool } from "./engine-types";
import { Health } from "./health";
import { Meter } from "./meter";

export type Condition = "up" | "slow" | "down";

/** Where a request comes from and its answer goes. */
export const CLIENT = "client";
/** Past the last step, where a request ends that no step answered. */
export const END = "end";

/** The parts of a config that keep a state while requests run. */
export interface Rules {
  pools: Pool[];
  origins: Origin[];
  limits: Limit[];
  cache: ConfigMap["cache"];
}

/** The most seconds a request waits for the response that another one fetches. */
const FOLLOWS = 5;

/** Seconds an origin takes to answer, and the part of it that varies. */
const ANSWERS_IN = { up: 0.3, slow: 1.5 } as const;
const VARIES = 0.5;

/** An origin as the worker sees it. Its identity is its URL, so it outlives a reload. */
export class OriginState {
  condition: Condition = "up";
  /** What it answers as an auth server: one of {@link VERDICTS}. */
  says = 200;
  busy = 0;
  readonly asked = new Meter();
  constructor(
    public facts: Origin,
    readonly health: Health,
  ) {}

  /** Whether no request is sent to it. */
  out(now: number): boolean {
    return this.health.probeDown || this.health.ejected(now);
  }
}

export interface StepMeters {
  ran: Meter;
  refused: Meter;
  /** Answered from the cache, with a fresh response and with a stale one. */
  hit: Meter;
  stale: Meter;
}

interface PoolState {
  facts: Pool;
  balancer: Balancer;
}

/** A config that takes requests. Requests under way keep the one they started with. */
interface Plan {
  origins: Map<string, OriginState>;
  pools: Map<string, PoolState>;
  buckets: Map<string, { identity: string; buckets: Buckets }>;
  store: Store<Ride> | null;
}

export interface Flight {
  readonly id: number;
  readonly course: Course;
  /** Ids of steps and origins, or {@link CLIENT}. The two are the same while an origin works. */
  from: string;
  to: string;
  leftAt: number;
  arrivesAt: number;
  /** The status it carries once it is an answer. */
  status: number | undefined;
  /** The step it is with an auth server for, until the step has the answer. */
  asks: string | undefined;
  /** That answer, on its way to the step. */
  verdict: number | undefined;
}

interface Ride extends Flight {
  plan: Plan;
  /** How many of the course's passes are behind it. */
  passed: number;
  tried: string[];
  /** The steps still ahead of the answer: a cached step, or those of an error route. */
  ahead: string[];
  /** The response it fetches for the cache. */
  fill: Fill<Ride> | undefined;
  /** The one it waits for, which another request fetches. */
  waits: Fill<Ride> | undefined;
  /** Sent by a cached step itself, so its answer goes no further than that. */
  background: boolean;
}

export interface Surroundings {
  /** Seconds a request takes from one place to the next in the drawing. */
  travel(from: string, to: string): number;
  random(): number;
}

export class Traffic {
  /** Requests a second. */
  rate = 0;
  /** The course of the next request. */
  next: () => Course | undefined = () => undefined;
  readonly statuses = new Map<number, number>();
  readonly steps = new Map<string, StepMeters>();
  private readonly rides = new Set<Ride>();
  private plan: Plan = {
    origins: new Map(),
    pools: new Map(),
    buckets: new Map(),
    store: null,
  };
  private clock = 0;
  private due = 0;
  private count = 0;

  constructor(private readonly around: Surroundings) {}

  get flights(): ReadonlySet<Flight> {
    return this.rides;
  }

  get now(): number {
    return this.clock;
  }

  origin(id: string): OriginState | undefined {
    return this.plan.origins.get(id);
  }

  /** The part of a step's emptiest bucket that is left. */
  left(limit: string): number {
    return this.plan.buckets.get(limit)?.buckets.left(this.clock) ?? 1;
  }

  /**
   * Takes requests under new rules from here on. As in a reload, an origin keeps its health, a
   * `limit` step that did not change keeps its buckets, and a store of the same size, or on disk
   * at the same path, its responses. A key is of one step as it is written, so a step that
   * changed finds none of them.
   */
  load({ origins, pools, limits, cache }: Rules): void {
    const { plan } = this;
    const known = new Map([...plan.origins.values()].map((state) => [state.facts.url, state]));
    const carried = [...plan.buckets.values()];
    const place = cache && (cache.disk?.path ?? cache.size);
    this.plan = {
      origins: new Map(
        origins.map((facts) => {
          const state =
            known.get(facts.url) ?? new OriginState(facts, new Health(this.clock, facts.probe));
          state.facts = facts;
          return [facts.id, state];
        }),
      ),
      pools: new Map(
        pools.map((facts) => [facts.id, { facts, balancer: new Balancer(facts.members) }]),
      ),
      buckets: new Map(
        limits.map((limit) => {
          const identity = JSON.stringify([limit.step, limit.key, limit.rate, limit.burst]);
          const buckets =
            carried.find((one) => one.identity === identity)?.buckets ??
            new Buckets(limit.rate, limit.burst);
          return [limit.id, { identity, buckets }];
        }),
      ),
      store:
        place === null
          ? null
          : plan.store?.identity === place
            ? plan.store
            : new Store<Ride>(place),
    };
  }

  /** Lets the clock run to `now`, in seconds, with everything that happens on the way. */
  advance(now: number): void {
    for (;;) {
      const spawn = this.rate > 0 ? Math.max(this.due, this.clock) : Infinity;
      let first: Ride | undefined;
      for (const ride of this.rides) {
        if (!first || ride.arrivesAt < first.arrivesAt) first = ride;
      }
      const arrival = first?.arrivesAt ?? Infinity;
      if (Math.min(spawn, arrival) > now) break;
      this.clock = Math.max(this.clock, Math.min(spawn, arrival));
      this.probe();
      if (first && arrival <= spawn) this.arrive(first);
      else {
        this.due = this.clock + 1 / this.rate;
        const course = this.next();
        if (course) this.send(course);
      }
    }
    this.clock = Math.max(this.clock, now);
    this.probe();
  }

  /** Lets the next request come at the rate of now, however low the rate was before. */
  hurry(): void {
    this.due = Math.min(this.due, this.clock + 1 / Math.max(this.rate, 1e-3));
  }

  send(course: Course): Flight {
    const ride = this.start(course, this.plan, CLIENT);
    this.goOn(ride);
    return ride;
  }

  private start(course: Course, plan: Plan, from: string): Ride {
    const ride: Ride = {
      id: (this.count += 1),
      course,
      plan,
      from,
      to: from,
      leftAt: this.clock,
      arrivesAt: this.clock,
      status: undefined,
      asks: undefined,
      verdict: undefined,
      passed: 0,
      tried: [],
      ahead: [],
      fill: undefined,
      waits: undefined,
      background: false,
    };
    this.rides.add(ride);
    return ride;
  }

  /** Puts an origin in a condition. Requests it works on when it goes down fail at once. */
  put(id: string, condition: Condition): void {
    const origin = this.plan.origins.get(id);
    if (!origin) return;
    origin.condition = condition;
    if (condition !== "down") return;
    for (const ride of this.rides) {
      if (working(ride) && ride.plan.origins.get(ride.to) === origin) ride.arrivesAt = this.clock;
    }
  }

  /** Makes an auth server answer with a status from here on. */
  tell(id: string, says: number): void {
    const origin = this.plan.origins.get(id);
    if (origin) origin.says = says;
  }

  /** Empties the cache, as `upstreamer purge --all` does. */
  purge(): void {
    this.plan.store?.remove();
  }

  /** Whether a step that has answered from the cache finds nothing there. */
  emptied(step: string): boolean {
    const meters = this.steps.get(step);
    const answered = meters ? meters.hit.total + meters.stale.total : 0;
    return answered > 0 && Boolean(this.plan.store?.empty);
  }

  /** Forgets every request and count. Origins keep their state, and the cache its responses. */
  clear(): void {
    for (const { plan } of this.rides) {
      for (const state of plan.origins.values()) state.busy = 0;
      plan.store?.drop();
    }
    this.rides.clear();
    this.statuses.clear();
    this.steps.clear();
  }

  private meters(step: string): StepMeters {
    let meters = this.steps.get(step);
    if (!meters) {
      meters = { ran: new Meter(), refused: new Meter(), hit: new Meter(), stale: new Meter() };
      this.steps.set(step, meters);
    }
    return meters;
  }

  private probe(): void {
    for (const { facts, health, condition } of this.plan.origins.values()) {
      const inTime = condition === "up" || (facts.probe?.timeoutMs ?? 0) / 1000 > ANSWERS_IN.slow;
      health.probe(this.clock, facts.probe, condition !== "down" && inTime);
    }
  }

  private move(ride: Ride, to: string, seconds = this.around.travel(ride.to, to)): void {
    ride.from = ride.to;
    ride.to = to;
    ride.leftAt = this.clock;
    ride.arrivesAt = this.clock + seconds;
  }

  private arrive(ride: Ride): void {
    if (ride.status !== undefined) return ride.to === CLIENT ? this.done(ride) : this.goBack(ride);
    if (ride.verdict !== undefined) return this.told(ride, ride.verdict);
    const origin = ride.plan.origins.get(ride.to);
    if (origin) return ride.asks ? this.atServer(ride, origin) : this.atOrigin(ride, origin);
    if (ride.waits) {
      ride.waits.waiting.delete(ride);
      ride.waits = undefined;
      return this.attempt(ride);
    }
    const { course } = ride;
    const pass = course.passes[ride.passed];
    if (pass) {
      ride.passed += 1;
      if (pass.check) return this.ask(ride, pass.step, pass.check.origin);
      if (this.refuses(ride, pass)) return;
      return this.goOn(ride);
    }
    if (course.end.kind === "proxy") {
      this.meters(course.end.step).ran.add(this.clock);
      this.lookUp(ride);
    } else {
      this.answer(ride, course.end.answer);
    }
  }

  /** Sends a request on to the next step of its course. */
  private goOn(ride: Ride): void {
    const { passes, end } = ride.course;
    const pass = passes[ride.passed];
    if (pass) this.move(ride, pass.step);
    else if (end.kind === "proxy") this.move(ride, end.step);
    else if (end.unanswered) this.move(ride, END);
    else this.answer(ride, end.answer);
  }

  private ask(ride: Ride, step: string, server: string): void {
    const state = ride.plan.origins.get(server);
    if (!state) return this.goOn(ride);
    state.busy += 1;
    ride.asks = step;
    this.move(ride, server);
  }

  private atServer(ride: Ride, server: OriginState): void {
    if (!working(ride)) server.asked.add(this.clock);
    if (server.condition !== "down" && !working(ride)) return this.work(ride, server.condition);
    server.busy -= 1;
    ride.verdict = server.condition === "down" ? UNANSWERED : server.says;
    this.move(ride, ride.asks!);
  }

  /** The step has the auth server's answer. */
  private told(ride: Ride, verdict: number): void {
    const [meters, pass] = [this.meters(ride.to), ride.course.passes[ride.passed - 1]];
    ride.asks = undefined;
    ride.verdict = undefined;
    if (verdict === 200) {
      meters.ran.add(this.clock);
      return this.goOn(ride);
    }
    meters.refused.add(this.clock);
    this.answer(ride, pass?.check?.answers[verdict] ?? { status: verdict, passes: [] });
  }

  private refuses(ride: Ride, { step, bucket, refuses }: Course["passes"][number]): boolean {
    const meters = this.meters(step);
    if (refuses) {
      meters.refused.add(this.clock);
      return false;
    }
    const buckets = bucket && ride.plan.buckets.get(bucket.limit)?.buckets;
    if (!buckets || buckets.take(bucket.key, this.clock) === 0) {
      meters.ran.add(this.clock);
      return false;
    }
    meters.refused.add(this.clock);
    this.answer(ride, ride.course.refused[step] ?? { status: 429, passes: [] });
    return true;
  }

  /** Answers from the cache, waits for a response that is on its way there, or asks an origin. */
  private lookUp(ride: Ride): void {
    const { plan } = ride;
    const lookup = lookupOf(ride);
    if (!plan.store || !lookup) return this.attempt(ride);
    const standing = plan.store.standing(lookup, this.clock);
    if (standing === "fresh") return this.serve(ride, "hit");
    if (standing === "revalidate") {
      if (!plan.store.filling(lookup.key)) this.revalidate(ride, plan.store.fill(lookup));
      return this.serve(ride, "stale");
    }
    if (!lookup.stored) return this.attempt(ride);
    const fill = plan.store.filling(lookup.key);
    if (fill) {
      fill.waiting.add(ride);
      ride.waits = fill;
      return this.move(ride, ride.to, FOLLOWS);
    }
    ride.fill = plan.store.fill(lookup);
    this.attempt(ride);
  }

  /** Answers with a stored response, which a request that is past the step comes back to. */
  private serve(ride: Ride, as: "hit" | "stale", passes: string[] = []): void {
    if (ride.course.end.kind !== "proxy") return;
    this.meters(ride.course.end.step)[as].add(this.clock);
    this.answer(ride, { status: 200, passes });
  }

  /** Asks an origin again, for a response that is served meanwhile. */
  private revalidate({ course, plan, to }: Ride, fill: Fill<Ride>): void {
    const ride = this.start(course, plan, to);
    ride.background = true;
    ride.fill = fill;
    this.attempt(ride);
  }

  /** The response a request fetched is at the step that stores it. */
  private stored(ride: Ride): void {
    const waited = ride.fill ? (ride.plan.store?.end(ride.fill, this.clock) ?? []) : [];
    ride.fill = undefined;
    for (const other of waited) {
      other.waits = undefined;
      this.lookUp(other);
    }
  }

  /** The origins failed a request. A stored response may stand in for theirs. */
  private fails(ride: Ride, failure: Answer): void {
    const { plan, course } = ride;
    if (course.end.kind !== "proxy") return;
    const waited = ride.fill ? (plan.store?.end(ride.fill) ?? []) : [];
    ride.fill = undefined;
    const passes = atStep(ride) ? [] : [course.end.step];
    if (ride.background) this.answer(ride, { status: failure.status, passes });
    else if (this.stale(ride)) this.serve(ride, "stale", passes);
    else this.answer(ride, failure);
    for (const other of waited) {
      other.waits = undefined;
      if (this.stale(other)) this.serve(other, "stale");
      else this.attempt(other);
    }
  }

  private stale(ride: Ride): boolean {
    const lookup = lookupOf(ride);
    return Boolean(lookup && ride.plan.store?.standing(lookup, this.clock));
  }

  private attempt(ride: Ride): void {
    const { end } = ride.course;
    if (end.kind !== "proxy") return;
    const { origins, pools } = ride.plan;
    const pool = end.pool === null ? undefined : pools.get(end.pool);
    const picked = pool
      ? pool.balancer.pick({
          policy: pool.facts.policy,
          preferred: end.preferred,
          tried: ride.tried,
          random: this.around.random,
          standing: (id) => {
            const state = origins.get(id)!;
            const { probeDown } = state.health;
            return { busy: state.busy, probeDown, ejected: state.health.ejected(this.clock) };
          },
        })
      : (end.origin ?? undefined);
    const state = picked === undefined ? undefined : origins.get(picked);
    if (!picked || !state || (!pool && state.health.probeDown)) {
      this.fails(ride, end.nobody);
      return;
    }
    ride.tried.push(picked);
    state.busy += 1;
    this.move(ride, picked);
  }

  /** Keeps a request where it is for as long as an answer takes. */
  private work(ride: Ride, condition: "up" | "slow"): void {
    const varied = 1 - VARIES / 2 + VARIES * this.around.random();
    this.move(ride, ride.to, ANSWERS_IN[condition] * varied);
  }

  private atOrigin(ride: Ride, origin: OriginState): void {
    if (!working(ride)) origin.asked.add(this.clock);
    if (origin.condition === "down") return this.failed(ride, origin);
    if (!working(ride)) return this.work(ride, origin.condition);
    origin.busy -= 1;
    origin.health.answered(this.clock);
    const { end } = ride.course;
    if (end.kind !== "proxy") return;
    if (end.invalidates !== null) ride.plan.store?.remove(end.invalidates);
    this.answer(ride, { status: 200, passes: [end.step] });
  }

  private failed(ride: Ride, origin: OriginState): void {
    const { course, plan, tried } = ride;
    if (course.end.kind !== "proxy") return;
    const pool = course.end.pool === null ? undefined : plan.pools.get(course.end.pool)?.facts;
    origin.busy -= 1;
    origin.health.failed(this.clock, pool?.passive ?? null);
    if (course.replayable && tried.length <= (pool?.retries ?? 0)) this.attempt(ride);
    else this.fails(ride, course.end.unreachable);
  }

  private answer(ride: Ride, { status, passes }: Answer): void {
    ride.status = status;
    ride.ahead = [...passes];
    this.goBack(ride);
  }

  private goBack(ride: Ride): void {
    if (ride.fill && atStep(ride)) this.stored(ride);
    if (ride.background && atStep(ride)) this.rides.delete(ride);
    else this.move(ride, ride.ahead.shift() ?? CLIENT);
  }

  private done(ride: Ride): void {
    this.statuses.set(ride.status!, (this.statuses.get(ride.status!) ?? 0) + 1);
    this.rides.delete(ride);
  }
}

/** What the engine says of a request that the cache handles. */
function lookupOf({ course: { end } }: Ride): Lookup | undefined {
  if (end.kind !== "proxy" || !end.cache) return undefined;
  const { key } = end.cache;
  return key === null ? undefined : { ...end.cache, key };
}

const atStep = ({ to, course: { end } }: Ride): boolean => end.kind === "proxy" && to === end.step;

/** Whether a request stands still: an origin works on it, or it waits for another one's answer. */
export function working({ from, to, status }: Flight): boolean {
  return from === to && to !== CLIENT && status === undefined;
}
