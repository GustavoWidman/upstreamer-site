/** The pieces of the machine that can stand apart, by the names the page uses for them. */
interface Piece {
  /** Where its middle lies on the shaft when the machine is together. */
  middle: number;
  /** Only steps and spare parts are missing from the machine when it is together. */
  spare?: boolean;
}

/** All but the rotor, which has blades of its own number and is drawn by itself. */
export const CASING = {
  bell: { middle: 0.18 },
  housing: { middle: -0.33 },
  stator: { middle: -0.9 },
  volute: { middle: -1.6 },
  motor: { middle: -2.75 },
  foot: { middle: -2.1 },
  limit: { middle: 0, spare: true },
  proxy: { middle: 0, spare: true },
  files: { middle: 0, spare: true },
  manifold: { middle: 0, spare: true },
  accumulator: { middle: 0, spare: true },
  check: { middle: 0, spare: true },
  relief: { middle: 0, spare: true },
} satisfies Record<string, Piece>;

export type CasingName = keyof typeof CASING;
export type PieceName = CasingName | "rotor";
export const CASING_NAMES = Object.keys(CASING) as CasingName[];
