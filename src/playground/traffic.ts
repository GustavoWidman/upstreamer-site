/**
 * Traffic through a config: many requests at once, each on the course the engine gave for it.
 * This model adds what the engine leaves open because it depends on other requests: which origin
 * is picked, buckets that run empty, retries, ejections and probes. It is one worker, its clock
 * is the page's, and the origins are made up: they answer 200 after a while, or refuse.
 */
import { Balancer } from "./balance";
import { Buckets } from "./bucket";
import type { Answer, Course } from "./course";
import type { Limit, Origin, Pool } from "./engine-types";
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
}

/** Seconds an origin takes to answer, and the part of it that varies. */
const ANSWERS_IN = { up: 0.3, slow: 1.5 } as const;
const VARIES = 0.5;

/** An origin as the worker sees it. Its identity is its URL, so it outlives a reload. */
export class OriginState {
  condition: Condition = "up";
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
}

interface Ride extends Flight {
  plan: Plan;
  /** How many of the course's passes are behind it. */
  passed: number;
  tried: string[];
  /** The steps of an error route still ahead of the answer. */
  ahead: string[];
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
  private plan: Plan = { origins: new Map(), pools: new Map(), buckets: new Map() };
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
   * Takes requests under new rules from here on. As in a reload, an origin keeps its health, and
   * a `limit` step that did not change keeps its buckets.
   */
  load({ origins, pools, limits }: Rules): void {
    const { plan } = this;
    const known = new Map([...plan.origins.values()].map((state) => [state.facts.url, state]));
    const carried = [...plan.buckets.values()];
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
    const ride: Ride = {
      id: (this.count += 1),
      course,
      plan: this.plan,
      from: CLIENT,
      to: CLIENT,
      leftAt: this.clock,
      arrivesAt: this.clock,
      status: undefined,
      passed: 0,
      tried: [],
      ahead: [],
    };
    this.rides.add(ride);
    this.goOn(ride);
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

  /** Forgets every request and count. Origins keep their state. */
  clear(): void {
    for (const { plan } of this.rides) for (const state of plan.origins.values()) state.busy = 0;
    this.rides.clear();
    this.statuses.clear();
    this.steps.clear();
  }

  private meters(step: string): StepMeters {
    let meters = this.steps.get(step);
    if (!meters) this.steps.set(step, (meters = { ran: new Meter(), refused: new Meter() }));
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
    const origin = ride.plan.origins.get(ride.to);
    if (origin) return this.atOrigin(ride, origin);
    const { course } = ride;
    const pass = course.passes[ride.passed];
    if (pass) {
      ride.passed += 1;
      if (this.refuses(ride, pass)) return;
      return this.goOn(ride);
    }
    if (course.end.kind === "proxy") {
      this.meters(course.end.step).ran.add(this.clock);
      this.attempt(ride);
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

  private refuses(ride: Ride, { step, bucket }: Course["passes"][number]): boolean {
    const meters = this.meters(step);
    const buckets = bucket && ride.plan.buckets.get(bucket.limit)?.buckets;
    if (!buckets || buckets.take(bucket.key, this.clock) === 0) {
      meters.ran.add(this.clock);
      return false;
    }
    meters.refused.add(this.clock);
    this.answer(ride, ride.course.refused[step] ?? { status: 429, passes: [] });
    return true;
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
      this.answer(ride, end.nobody);
      return;
    }
    ride.tried.push(picked);
    state.busy += 1;
    this.move(ride, picked);
  }

  private atOrigin(ride: Ride, origin: OriginState): void {
    if (!working(ride)) origin.asked.add(this.clock);
    if (origin.condition === "down") return this.failed(ride, origin);
    if (!working(ride)) {
      const varied = 1 - VARIES / 2 + VARIES * this.around.random();
      this.move(ride, ride.to, ANSWERS_IN[origin.condition] * varied);
      return;
    }
    origin.busy -= 1;
    origin.health.answered(this.clock);
    this.answer(ride, { status: 200, passes: [] });
  }

  private failed(ride: Ride, origin: OriginState): void {
    const { course, plan, tried } = ride;
    if (course.end.kind !== "proxy") return;
    const pool = course.end.pool === null ? undefined : plan.pools.get(course.end.pool)?.facts;
    origin.busy -= 1;
    origin.health.failed(this.clock, pool?.passive ?? null);
    if (course.replayable && tried.length <= (pool?.retries ?? 0)) this.attempt(ride);
    else this.answer(ride, course.end.unreachable);
  }

  private answer(ride: Ride, { status, passes }: Answer): void {
    ride.status = status;
    ride.ahead = [...passes];
    this.goBack(ride);
  }

  private goBack(ride: Ride): void {
    this.move(ride, ride.ahead.shift() ?? CLIENT);
  }

  private done(ride: Ride): void {
    this.statuses.set(ride.status!, (this.statuses.get(ride.status!) ?? 0) + 1);
    this.rides.delete(ride);
  }
}

/** Whether a request is at an origin that works on it. */
export function working({ from, to, status }: Flight): boolean {
  return from === to && to !== CLIENT && status === undefined;
}
