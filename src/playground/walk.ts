/** One request on its way through a site, slowly enough to read what happens at each step. */
import type { Mover } from "./drawing";
import type { RequestTrace, StepEvent } from "./engine-types";
import type { Running } from "./model";
import type { Standing } from "./shaft";
import { CLIENT, END } from "./traffic";
import { askText, eventText } from "./words";

interface Stop {
  /** A row, a wheel, or one of the ends. */
  place: string;
  answer: boolean;
  /** What the row says once the request is there. */
  told?: { standing: Standing; why: string };
  /** Seconds from the start, when the request is there and when it goes on. */
  at: number;
  until: number;
}

/** No walk takes longer, however many steps there are. */
const LONGEST = 2.6;
const PAUSE = 0.16;

export class Walk {
  readonly stops: Stop[] = [];
  private time = 0;
  private reached = 0;

  constructor(
    trace: RequestTrace,
    running: Running,
    travel: (from: string, to: string) => number,
    private readonly tell: (place: string, standing: Standing, why: string) => void,
    private readonly done: () => void,
  ) {
    const places: Omit<Stop, "at" | "until">[] = [{ place: CLIENT, answer: false }];
    const steps = (events: StepEvent[], answer: boolean): void => {
      for (const event of events) {
        const row = running.rows.get(event.step);
        if (!row) continue;
        const standing = event.matched ? "ran" : "passed";
        const [wheel] = row.wheels;
        if (event.did?.kind === "forwardAuth" && wheel) {
          const why = askText(event, event.did);
          places.push({ place: row.key, answer, told: { standing, why } });
          places.push({ place: wheel.key, answer });
          places.push({
            place: row.key,
            answer: true,
            told: { standing, why: eventText(event, row) },
          });
          continue;
        }
        places.push({ place: row.key, answer, told: { standing, why: eventText(event, row) } });
      }
    };
    steps(trace.events, false);
    const { outcome, error } = trace;
    if (outcome.kind === "proxy") {
      const row = running.rows.get(outcome.step);
      for (const { origin } of outcome.attempts ?? []) {
        const url = running.urls.get(origin);
        const wheel = row?.wheels.find((one) => one.origin === url);
        if (wheel) places.push({ place: wheel.key, answer: false });
      }
      // Which pod answers is not known here, so the first of them stands for all.
      if (outcome.source && row?.wheels[0]) {
        places.push({ place: row.wheels[0].key, answer: false });
      }
    } else if (outcome.kind === "noStep") places.push({ place: END, answer: false });
    if (error) steps(error.events, true);
    places.push({ place: CLIENT, answer: true });

    let at = 0;
    for (const [n, stop] of places.entries()) {
      at += n === 0 ? 0 : travel(places[n - 1]!.place, stop.place);
      const until = at + (stop.told?.standing === "ran" ? PAUSE : 0);
      this.stops.push({ ...stop, at, until });
      at = until;
    }
    const pace = Math.min(1, LONGEST / at);
    for (const stop of this.stops) {
      stop.at *= pace;
      stop.until *= pace;
    }
  }

  get over(): boolean {
    return this.reached >= this.stops.length;
  }

  advance(seconds: number): void {
    if (this.over) return;
    this.time += seconds;
    while (!this.over && this.stops[this.reached]!.at <= this.time) {
      const { place, told } = this.stops[this.reached]!;
      if (told) this.tell(place, told.standing, told.why);
      this.reached += 1;
    }
    if (this.over) this.done();
  }

  /** Jumps to the end. */
  finish(): void {
    this.advance(Infinity);
  }

  /** The places the request has been to. */
  *been(): Iterable<string> {
    for (const { place } of this.stops.slice(0, this.reached)) yield place;
  }

  mover(): Mover | undefined {
    const [from, to] = [this.stops[this.reached - 1], this.stops[this.reached]];
    if (!from || !to) return undefined;
    const part = Math.max(0, (this.time - from.until) / (to.at - from.until || 1));
    return { from: from.place, to: to.place, part, answer: to.answer, large: true };
  }
}
