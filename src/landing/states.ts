/** What the page and its script agree on about the config a visitor takes apart. */

/** In the order they stand on the shaft. */
export const STEPS = ["limit", "proxy", "files"] as const;
export type Step = (typeof STEPS)[number];

export const ASKS = ["api", "file", "flood"] as const;
export type Ask = (typeof ASKS)[number];

/** What becomes of a request. */
export interface Answer {
  /** The steps it came to, in order. The last one answers, unless `nobody` says who does. */
  steps: { step: Step; says: string; answers: boolean }[];
  nobody?: string;
}

export interface ConfigState {
  text: string;
  /** Opens it in the playground. */
  link: string;
  /** What `upstreamer check` prints. */
  says: string;
  /** Of the mistake, when there is one. */
  line?: number;
  /** Left out when the config does not compile. */
  answers?: Record<Ask, Answer>;
}

/** Where the state with these steps stands in the list of all of them. */
export const stateOf = (fitted: Step[], misspelt: boolean): number =>
  STEPS.reduce((sum, step, k) => sum + (fitted.includes(step) ? 1 << k : 0), 0) +
  (misspelt ? 1 << STEPS.length : 0);
