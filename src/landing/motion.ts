/** Small sums of moving things. */

export const TAU = Math.PI * 2;

export const clamp = (value: number, least = 0, most = 1): number =>
  Math.min(most, Math.max(least, value));

export const mix = (a: number, b: number, share: number): number => a + (b - a) * share;

/** From 0 to 1 with a soft start and end. */
export const smooth = (way: number): number => {
  const t = clamp(way);
  return t * t * (3 - 2 * t);
};

/** The share of what is left that goes in `seconds`, for something that nears its goal. */
export const share = (seconds: number, time: number): number => 1 - Math.exp(-seconds / time);

/** The shortest way from one angle to another. */
export const turnTo = (from: number, to: number): number =>
  ((((to - from + Math.PI) % TAU) + TAU) % TAU) - Math.PI;
