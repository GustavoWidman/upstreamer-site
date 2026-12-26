/** What the page and its script agree on about the measured rates. */

export const PROTOCOLS = ["http/1.1", "http/2", "http/3"] as const;
export type Protocol = (typeof PROTOCOLS)[number];

export interface Ranked {
  server: string;
  /** Requests per second. */
  rate: number;
  /** Something other than its CPU set the number. */
  heldBack: boolean;
}

export const count = (value: number): string => value.toLocaleString("en-US");

/** Seconds, with the three digits a reader can use. */
export const seconds = (value: number): string => `${value.toFixed(value < 9.995 ? 2 : 1)} s`;

const SPARE = new Set(["envoy", "traefik"]);
/** Whether a narrow window leaves the server to the benchmarks, for the others to be large. */
export const isSpare = ({ server }: Ranked): boolean => SPARE.has(server);
