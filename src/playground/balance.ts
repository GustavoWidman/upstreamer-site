/**
 * Choosing an origin for one attempt, as one worker of upstreamer does it. A port of
 * `src/upstream/balance.rs` and `src/upstream/tables.rs`, except that the order a `hash` key
 * prefers is asked from the engine, which has the real table.
 */
import type { Policy } from "./engine-types";

export interface Member {
  origin: string;
  weight: number;
}

/** What a pick looks at for each member. */
export interface Standing {
  /** Requests in flight. */
  busy: number;
  /** Failing its active probe. */
  probeDown: boolean;
  /** Put out by passive checks. */
  ejected: boolean;
}

export interface Pick {
  policy: Policy;
  members: Member[];
  /** For `hash`: the origins the key prefers, best first. Empty for a request without a key. */
  preferred: readonly string[];
  /** Origins that earlier attempts of the request used. */
  tried: readonly string[];
  standing(origin: string): Standing;
  random(): number;
}

/**
 * Who a pass may pick. The later passes run only when the ones before found nobody: a retry may
 * reuse an origin, and ejections are ignored once they have left no origin at all.
 */
const PASSES = [
  { ejected: false, tried: false },
  { ejected: false, tried: true },
  { ejected: true, tried: false },
  { ejected: true, tried: true },
] as const;
type Pass = (typeof PASSES)[number];

const LONGEST_SEQUENCE = 4096;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * Smooth weighted round robin over one period: each member as often as its weight says, spread
 * out instead of in runs. Gives indexes into `weights`.
 */
export function sequence(weights: readonly number[]): number[] {
  const divisor = weights.reduce(gcd, 0);
  if (divisor === 0) return [];
  let scaled = weights.map((weight) => weight / divisor);
  const sum = scaled.reduce((a, b) => a + b, 0);
  if (sum > LONGEST_SEQUENCE) {
    scaled = scaled.map((w) => (w > 0 ? Math.max(1, Math.floor((w * LONGEST_SEQUENCE) / sum)) : 0));
  }
  const period = scaled.reduce((a, b) => a + b, 0);
  const current = scaled.map(() => 0);
  return Array.from({ length: period }, () => {
    let best = -1;
    scaled.forEach((weight, i) => {
      if (weight === 0) return;
      current[i]! += weight;
      if (best === -1 || current[i]! > current[best]!) best = i;
    });
    current[best]! -= period;
    return best;
  });
}

/** One pool's balancer. Keeps the worker's place in the pool's sequence between picks. */
export class Balancer {
  private cursor = 0;
  private readonly order: number[];

  constructor(readonly members: Member[]) {
    this.order = sequence(members.map((member) => member.weight));
  }

  /** The origin for the next attempt, or `undefined` when no member may be picked. */
  pick(pick: Omit<Pick, "members">): string | undefined {
    const index = this.index({ ...pick, members: this.members });
    return index === undefined ? undefined : this.members[index]!.origin;
  }

  private index(pick: Pick): number | undefined {
    switch (pick.policy) {
      case "leastRequests":
        return this.least(pick);
      case "p2c":
        return this.twoChoices(pick);
      case "hash":
        return this.hashed(pick) ?? this.inTurn(pick);
      case "roundRobin":
        return this.inTurn(pick);
    }
  }

  private may(pick: Pick, index: number, pass: Pass): boolean {
    const { origin } = this.members[index]!;
    const { probeDown, ejected } = pick.standing(origin);
    if (probeDown || (ejected && !pass.ejected)) return false;
    return pass.tried || !pick.tried.includes(origin);
  }

  private inTurn(pick: Pick): number | undefined {
    const { length } = this.order;
    for (const pass of PASSES) {
      for (let step = 0; step < length; step += 1) {
        const at = (this.cursor + step) % length;
        const index = this.order[at]!;
        if (this.may(pick, index, pass)) {
          this.cursor = (at + 1) % length;
          return index;
        }
      }
    }
    return undefined;
  }

  /** Whether `a` has fewer requests in flight than `b`, for its weight. */
  private lighter(pick: Pick, a: number, b: number): boolean {
    const [one, other] = [this.members[a]!, this.members[b]!];
    return (
      pick.standing(one.origin).busy * other.weight < pick.standing(other.origin).busy * one.weight
    );
  }

  private least(pick: Pick): number | undefined {
    const { length } = this.members;
    if (length === 0) return undefined;
    const start = this.cursor % length;
    this.cursor = (start + 1) % length;
    for (const pass of PASSES) {
      let best: number | undefined;
      for (let step = 0; step < length; step += 1) {
        const index = (start + step) % length;
        if (this.members[index]!.weight === 0 || !this.may(pick, index, pass)) continue;
        if (best === undefined || this.lighter(pick, index, best)) best = index;
      }
      if (best !== undefined) return best;
    }
    return undefined;
  }

  private twoChoices(pick: Pick): number | undefined {
    const { length } = this.order;
    if (length < 2) return this.inTurn(pick);
    const at = Math.floor(pick.random() * length);
    const a = this.order[at]!;
    // A heavy member has several entries, so the second draw looks on for another member.
    const from = at + 1 + Math.floor(pick.random() * (length - 1));
    let b = a;
    for (let step = 0; step < length - 1 && b === a; step += 1) {
      b = this.order[(from + step) % length]!;
    }
    const [mayA, mayB] = [this.may(pick, a, PASSES[0]), b !== a && this.may(pick, b, PASSES[0])];
    if (mayA && mayB) return this.lighter(pick, b, a) ? b : a;
    if (mayA) return a;
    if (mayB) return b;
    return this.inTurn(pick);
  }

  private hashed(pick: Pick): number | undefined {
    for (const origin of pick.preferred) {
      const index = this.members.findIndex((member) => member.origin === origin);
      if (index !== -1 && this.may(pick, index, PASSES[0])) return index;
    }
    return undefined;
  }
}
