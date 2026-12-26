/**
 * What upstreamer knows of an origin's health (`src/upstream/health.rs`): failures counted on one
 * worker, the ejection they lead to, and the verdict of active probes.
 */
import type { Pool, Probe } from "./engine-types";

type Passive = NonNullable<Pool["passive"]>;

/** Ejections in a row past which the cooldown stops doubling. */
const MOST_DOUBLINGS = 3;

export class Health {
  probeDown = false;
  /** When the ejection ends. In the past when there is none. */
  ejectedUntil = 0;
  private fails = 0;
  private ejections = 0;
  private passes = 0;
  private misses = 0;
  private nextProbe: number;

  constructor(now: number, probe: Probe | null) {
    this.nextProbe = now + (probe ? probe.intervalMs / 1000 : Infinity);
  }

  ejected(now: number): boolean {
    return this.ejectedUntil > now;
  }

  answered(now: number): void {
    this.fails = 0;
    if (!this.ejected(now)) this.ejections = 0;
  }

  /** Counts a failed attempt, which ejects the origin when it is one too many in a row. */
  failed(now: number, passive: Passive | null): void {
    if (!passive || passive.maxFails === 0) return;
    this.fails += 1;
    if (this.fails < passive.maxFails) return;
    this.fails = 0;
    if (this.ejected(now)) return;
    const doublings = Math.min(this.ejections, MOST_DOUBLINGS);
    this.ejectedUntil = now + (passive.cooldownMs / 1000) * 2 ** doublings;
    this.ejections += 1;
  }

  /** Runs the probes that are due. `alive` is whether the origin would answer one. */
  probe(now: number, probe: Probe | null, alive: boolean): void {
    if (!probe) return;
    // A config can give an origin its first probe while it runs.
    if (this.nextProbe === Infinity) this.nextProbe = now + probe.intervalMs / 1000;
    for (; this.nextProbe <= now; this.nextProbe += probe.intervalMs / 1000) {
      this.passes = alive ? this.passes + 1 : 0;
      this.misses = alive ? 0 : this.misses + 1;
      if (this.probeDown && this.passes >= probe.healthyAfter) this.probeDown = false;
      else if (!this.probeDown && this.misses >= probe.unhealthyAfter) this.probeDown = true;
    }
  }
}
