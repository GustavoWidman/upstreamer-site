/**
 * The buckets of one `limit` step, counted as upstreamer counts them (`src/limit.rs`): a key
 * holds the time at which its bucket would be full again, and a refusal changes nothing.
 */

const SECONDS = { s: 1, m: 60, h: 3600 } as const;

/** Requests a second of a rate such as `50/s` or `5/m`. */
export function perSecond(rate: string): number {
  const [, count, unit] = /^(\d+)\/([smh])$/.exec(rate) ?? [];
  if (!count) throw new Error(`not a rate: ${rate}`);
  return Number(count) / SECONDS[unit as keyof typeof SECONDS];
}

/** Rounding of the clock, far below the time between two requests. */
const ROUNDING = 1e-9;

export class Buckets {
  private readonly fullAt = new Map<string, number>();
  private readonly interval: number;
  private readonly tolerance: number;

  constructor(rate: string, burst: number) {
    this.interval = 1 / perSecond(rate);
    this.tolerance = burst * this.interval;
  }

  /** Takes a token. Gives 0, or the seconds a refused client is told to wait. */
  take(key: string, now: number): number {
    const next = Math.max(this.fullAt.get(key) ?? 0, now) + this.interval;
    const wait = next - now - this.tolerance;
    if (wait > ROUNDING) return Math.max(1, Math.ceil(wait - ROUNDING));
    this.fullAt.set(key, next);
    return 0;
  }

  /** The part of the emptiest bucket that is left, from 0 to 1. */
  left(now: number): number {
    let latest = now;
    for (const [key, at] of this.fullAt) {
      if (at <= now) this.fullAt.delete(key);
      else latest = Math.max(latest, at);
    }
    return Math.max(0, 1 - (latest - now) / this.tolerance);
  }
}
