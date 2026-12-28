/**
 * The store of the response cache: which responses it has and how old they are, and which request
 * fetches one while others wait for it. A response is good for as long as `ttl` says, since the
 * origins here say nothing about that themselves.
 */
import type { CacheOutcome } from "./engine-types";

/** What the engine says of a request at a cached step that looks it up. */
export type Lookup = CacheOutcome & { key: string };

/**
 * What to do with a stored response: answer with it, answer with it while one request asks again,
 * or answer with it only if the origins fail.
 */
export type Standing = "fresh" | "revalidate" | "standIn" | undefined;

/** A request under way that will store its response, and the requests that wait for it. */
export interface Fill<R> {
  readonly key: string;
  readonly url: string | null;
  readonly waiting: Set<R>;
  /** Its URL was removed since the request was sent, so its response is not stored. */
  outdated: boolean;
}

export class Store<R> {
  private readonly kept = new Map<string, { url: string | null; at: number }>();
  private readonly fills = new Map<string, Fill<R>>();

  /** `identity` is the path of a store on disk, and the size of one in memory. */
  constructor(readonly identity: string | number) {}

  /** The two times after a response is stale both begin when it becomes so. */
  standing({ key, answered, fresh, stored }: Lookup, now: number): Standing {
    const one = this.kept.get(key);
    if (!one || !answered || !fresh) return undefined;
    const stale = now - one.at - fresh.ttl;
    if (stale < 0) return "fresh";
    // A request whose own response is not stored, such as a HEAD, asks the origin for itself.
    if (stale < fresh.staleWhileRevalidate) return stored ? "revalidate" : "standIn";
    return stale < fresh.staleIfError ? "standIn" : undefined;
  }

  filling(key: string): Fill<R> | undefined {
    return this.fills.get(key);
  }

  fill({ key, url }: Lookup): Fill<R> {
    const fill: Fill<R> = { key, url, waiting: new Set(), outdated: false };
    this.fills.set(key, fill);
    return fill;
  }

  /** Ends a fill, with its response unless it failed. Gives the requests that waited. */
  end(fill: Fill<R>, at?: number): R[] {
    if (this.fills.get(fill.key) === fill) this.fills.delete(fill.key);
    if (at !== undefined && !fill.outdated) this.kept.set(fill.key, { url: fill.url, at });
    const waited = [...fill.waiting];
    fill.waiting.clear();
    return waited;
  }

  get empty(): boolean {
    return this.kept.size === 0;
  }

  /** Removes the responses of a URL, or all of them. New requests wait for none under way. */
  remove(url?: string): void {
    const gone = (one: { url: string | null }) => url === undefined || one.url === url;
    for (const [key, one] of this.kept) if (gone(one)) this.kept.delete(key);
    for (const [key, fill] of this.fills) {
      if (!gone(fill)) continue;
      fill.outdated = true;
      this.fills.delete(key);
    }
  }

  /** Forgets the requests under way, and keeps the responses. */
  drop(): void {
    this.fills.clear();
  }
}
