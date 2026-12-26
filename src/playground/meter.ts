/** Counts events, and says how many a second there were of late. */

const SLOTS = 8;

export class Meter {
  total = 0;
  /** When the last event was. */
  last = -Infinity;
  private readonly counts = Array.from({ length: SLOTS }, () => 0);
  private slot = 0;

  /** `window` is how many seconds "of late" means. */
  constructor(private readonly window = 2) {}

  private turn(now: number): void {
    const slot = Math.floor((now / this.window) * SLOTS);
    for (let n = Math.max(this.slot + 1, slot - SLOTS + 1); n <= slot; n += 1) {
      this.counts[n % SLOTS] = 0;
    }
    this.slot = Math.max(this.slot, slot);
  }

  add(now: number): void {
    this.turn(now);
    this.counts[this.slot % SLOTS]! += 1;
    this.total += 1;
    this.last = now;
  }

  rate(now: number): number {
    this.turn(now);
    return this.counts.reduce((a, b) => a + b, 0) / this.window;
  }
}
