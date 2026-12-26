/**
 * The parts of the machine: a pump for requests. One unit is the radius of its bore. The shaft is
 * z and requests come in from +z, so a part further along the way has a smaller z.
 */
import {
  arc,
  around,
  blade,
  block,
  join,
  lathe,
  type Profile,
  ring,
  rod,
  shift,
  slab,
  type Solid,
  TAU,
  turned,
  upright,
} from "./geometry";

const bolts = (count: number, radius: number, z: number, start: number): Solid => {
  const head = lathe(
    [
      [0, 0.055],
      [0.032, 0.055],
      [0.04, 0.045],
      [0.04, 0],
    ],
    { sides: 6, flat: true },
  );
  return shift(around(head, count, radius, start), 0, 0, z);
};

/** A pipe standing up along y, open at the top, with a collar at its mouth. */
const pipe = (inner: number, outer: number, collar: number, foot: number, mouth: number): Solid => {
  const lip = (collar - outer) * 0.86;
  return upright(
    join(
      lathe(
        [
          [inner, mouth],
          [collar - 0.015, mouth],
          [collar, mouth - 0.015],
          [collar, mouth - lip],
          [collar - 0.015, mouth - lip - 0.015],
          [outer, mouth - lip - 0.015],
          [outer, foot],
        ],
        { sides: 36 },
      ),
      lathe(
        [
          [inner, foot],
          [inner, mouth],
        ],
        { sides: 36 },
      ),
    ),
  );
};

/** The intake: a rolled lip drawn down to the bore. */
export const bell = (): Solid =>
  join(
    lathe(
      [
        ...arc(1.37, 0.44, 0.085, 175, -90, 16),
        [1.28, 0.35],
        [1.19, 0.24],
        [1.13, 0.12],
        [1.13, 0.02],
        [1.3, 0.02],
        [1.3, -0.06],
        [1.02, -0.06],
        [1.02, 0.06],
        [1.035, 0.16],
        [1.08, 0.28],
        [1.17, 0.39],
        [1.285, 0.447],
      ],
      { crease: 40 },
    ),
    bolts(16, 1.215, 0.02, 0.1),
  );

/** A barrel between two flanges, open through the bore. */
const barrel = (front: number, waist: number, neck: number, back: number): Profile => [
  [1.28, front],
  [1.3, front - 0.02],
  [1.3, front - 0.07],
  [1.28, front - 0.09],
  [waist, front - 0.09],
  [waist, neck],
  [1.28, neck],
  [1.3, neck - 0.02],
  [1.3, back + 0.02],
  [1.28, back],
  [1.02, back],
  [1.02, front],
  [1.28, front],
];

/** The casing the rotor turns in, with milled ribs. */
export const housing = (): Solid =>
  join(
    lathe(barrel(-0.07, 1.13, -0.5, -0.6)),
    shift(around(block(0.11, 0.036, 0.46), 28, 1.17), 0, 0, -0.33),
  );

/** The guide vanes that take the swirl out. */
export const stator = (): Solid => {
  const vane = blade({
    radius: [0.3, 1.03],
    chord: [0.34, 0.4],
    pitch: [-0.42, -0.55],
    thickness: 0.1,
    sections: 6,
    points: 8,
  });
  return join(
    lathe(barrel(-0.61, 1.12, -1.08, -1.18)),
    lathe([
      [0.12, -0.62],
      [0.31, -0.62],
      [0.33, -0.64],
      [0.33, -1.14],
      [0.31, -1.16],
      [0.12, -1.16],
    ]),
    shift(around(vane, 11, 0, 0.2), 0, 0, -0.88),
  );
};

/** The chamber behind the vanes, with the discharge standing on it. */
export const volute = (): Solid =>
  join(
    lathe(
      [
        [1.28, -1.19],
        [1.3, -1.21],
        [1.3, -1.27],
        [1.28, -1.29],
        [1.17, -1.29],
        [1.22, -1.4],
        [1.24, -1.56],
        [1.2, -1.74],
        [1.08, -1.88],
        [0.88, -1.96],
        [0.64, -1.98],
        [0.2, -1.98],
        [0.2, -1.19],
        [1.28, -1.19],
      ],
      { crease: 36 },
    ),
    shift(join(pipe(0.32, 0.44, 0.58, 0.9, 2.02), upright(bolts(8, 0.51, 2.02, 0.2))), 0, 0, -1.56),
    bolts(16, 1.215, -1.21, 0.1),
  );

/** The motor and its bearings behind cooling fins. */
export const motor = (): Solid =>
  join(
    lathe(
      [
        [0.2, -1.99],
        [0.72, -1.99],
        [0.74, -2.01],
        [0.74, -2.09],
        [0.7, -2.11],
        [0.62, -2.13],
        [0.62, -3.22],
        [0.72, -3.24],
        [0.74, -3.26],
        [0.74, -3.34],
        [0.7, -3.4],
        [0.56, -3.46],
        [0.2, -3.46],
      ],
      { crease: 36 },
    ),
    shift(around(block(0.24, 0.026, 1.04), 26, 0.69), 0, 0, -2.68),
  );

/** The cast foot the machine stands on. */
export const foot = (): Solid =>
  join(
    slab(
      [
        [-0.62, -1.05],
        [-0.92, -1.62],
        [0.92, -1.62],
        [0.62, -1.05],
      ],
      -1.24,
      -1.44,
    ),
    slab(
      [
        [-0.36, -0.55],
        [-0.62, -1.62],
        [0.62, -1.62],
        [0.36, -0.55],
      ],
      -2.92,
      -3.08,
    ),
    shift(block(2.2, 0.16, 2.32), 0, -1.68, -2.14),
  );

/** The nose of the rotor, which carries its blades. */
export const hub = (): Solid =>
  lathe(
    [
      [0, 0.6],
      [0.045, 0.592],
      [0.1, 0.565],
      [0.165, 0.505],
      [0.22, 0.42],
      [0.262, 0.31],
      [0.285, 0.19],
      [0.29, 0.1],
      [0.275, 0.092],
      [0.275, 0.072],
      [0.3, 0.064],
      [0.3, -0.36],
      [0.28, -0.38],
      [0.12, -0.38],
    ],
    { crease: 30 },
  );

/** One blade of a rotor that has `count` of them: fewer blades are wider. */
export const rotorBlade = (count: number): Solid => {
  const width = Math.min(1.35, 9 / count);
  return blade({
    radius: [0.27, 0.985],
    chord: [0.46 * (0.55 + 0.45 * Math.min(1, width)), 0.84 * width],
    pitch: [0.62, 1.13],
    sweep: 0.34,
    thickness: 0.085,
  });
};

/** The rim around the blades of a rotor that stands alone. */
export const shroud = (): Solid => ring(0.985, 1.075, 0.17, -0.17, 0.03);

/** The short shaft inside the machine. */
export const shaft = (): Solid =>
  join(
    rod(0.115, -0.3, -3.95, 0.02, 28),
    rod(0.15, -1.24, -1.62, 0.02, 28),
    rod(0.17, -3.52, -3.86, 0.03, 28),
    shift(around(block(0.028, 0.024, 0.48), 14, 0.118), 0, 0, -0.62),
  );

/** The shaft that carries the steps of a site. */
export const axle = (): Solid =>
  join(
    rod(0.16, 2.9, -3.1, 0.03, 28),
    shift(around(block(0.04, 0.032, 4.8), 12, 0.165), 0, 0, -0.2),
  );

/** The long shaft that is changed while the machine turns. */
export const spindle = (): Solid =>
  join(
    rod(0.23, 7.42, -7.42, 0.06),
    ...[6.85, -6.85].map((z) => rod(0.31, z + 0.25, z - 0.25, 0.04)),
    ...[1.95, -1.95].map((z) => rod(0.28, z + 0.15, z - 0.15, 0.03)),
    ...[4.4, -4.4].map((z) => shift(around(block(0.06, 0.044, 3.2), 12, 0.235), 0, 0, z)),
  );

/** A short piece of shaft with a spline at each end. */
export const stub = (): Solid =>
  join(
    rod(0.36, 2.2, -2.2, 0.06),
    rod(0.56, 0.6, 0.3, 0.05),
    rod(0.48, -0.5, -1.0, 0.04),
    ...[1.5, -1.65].map((z) => shift(around(block(0.09, 0.075, 1), 12, 0.37), 0, 0, z)),
  );

/** A step that lets only so many through: narrow slots between two rings. */
export const limit = (): Solid =>
  join(
    ring(0.8, 0.92, 0.13, -0.13),
    ring(0.18, 0.3, 0.13, -0.13),
    around(block(0.54, 0.07, 0.2), 20, 0.55),
  );

/** A pipe that narrows in the middle and widens again, `half` its length to each flange. */
export const throat = (half: number): Solid =>
  join(
    lathe(
      [
        [0.74, half],
        [0.94, half],
        [0.94, half - 0.1],
        [0.79, half - 0.1],
        [0.56, half * 0.36],
        [0.43, half * 0.12],
        [0.43, -half * 0.12],
        [0.56, -half * 0.36],
        [0.79, 0.1 - half],
        [0.94, 0.1 - half],
        [0.94, -half],
        [0.74, -half],
        [0.5, -half * 0.36],
        [0.36, 0],
        [0.5, half * 0.36],
        [0.74, half],
      ],
      { crease: 40 },
    ),
    bolts(12, 0.865, half, 0.05),
  );

/** A body on the shaft with a way out at each angle, measured from the top. */
const outlets = (angles: number[]): Solid =>
  join(
    lathe(
      [
        [0.18, 0.26],
        [0.7, 0.26],
        [0.8, 0.2],
        [0.84, 0.08],
        [0.84, -0.08],
        [0.8, -0.2],
        [0.7, -0.26],
        [0.18, -0.26],
        [0.18, 0.26],
      ],
      { crease: 30 },
    ),
    ...angles.map((angle) => turned(pipe(0.1, 0.15, 0.21, 0.7, 1.36), angle)),
    bolts(10, 0.62, 0.26, 0),
  );

/** A step that sends requests on to two origins. */
export const proxy = (): Solid => outlets([0.62, -0.62]);

/** The same with five of them, one in each direction. */
export const manifold = (): Solid => outlets(Array.from({ length: 5 }, (_, k) => (k * TAU) / 5));

/** A vessel in the line, which fills as the pump runs and feeds the line when it stops. */
export const accumulator = (): Solid =>
  join(
    lathe(
      [
        [0.2, 0.86],
        [0.34, 0.86],
        [0.36, 0.84],
        [0.36, 0.76],
        [0.27, 0.74],
        [0.27, 0.62],
        ...arc(0.46, 0.18, 0.44, 90, 0, 12),
        [0.9, 0.09],
        [1.1, 0.09],
        [1.12, 0.07],
        [1.12, -0.07],
        [1.1, -0.09],
        [0.9, -0.09],
        ...arc(0.46, -0.18, 0.44, 0, -90, 12),
        [0.27, -0.62],
        [0.27, -0.74],
        [0.36, -0.76],
        [0.36, -0.84],
        [0.34, -0.86],
        [0.2, -0.86],
        [0.2, 0.86],
      ],
      { crease: 40 },
    ),
    shift(bigBolts(14, 1.01), 0, 0, 0.09),
  );

/** Turns a solid by `angle` about the upright axis. */
const leaning = (solid: Solid, angle: number): Solid =>
  upright(upright(upright(turned(upright(solid), angle))));

/** An iris in a bolted ring, whose leaves let a request through or do not. */
export const check = (): Solid => {
  const count = 7;
  const bore = 0.3;
  const rim = 0.86;
  // A leaf lies between two sides of the opening, both drawn on to the rim. The leaf that starts
  // at (bore, 0) stands along y.
  const side = (toward: number): number => {
    const angle = TAU / 4 + toward * (TAU / count / 2 - 0.05);
    const along = bore * Math.cos(angle);
    const length = Math.sqrt(along * along + rim * rim - bore * bore) - along;
    return Math.atan2(length * Math.sin(angle), bore + length * Math.cos(angle));
  };
  const [from, to] = [side(-1), side(1)];
  const edge = Array.from({ length: 5 }, (_, k): [number, number] => {
    const angle = from + ((to - from) * k) / 4;
    return [rim * Math.cos(angle) - bore, rim * Math.sin(angle)];
  });
  const leaf = shift(leaning(slab([[0, 0.02], ...edge], 0.025, -0.025), 0.26), bore, 0, 0);
  return join(
    ring(0.84, 1.12, 0.17, -0.17),
    shift(bigBolts(12, 0.98), 0, 0, 0.17),
    around(leaf, count, 0),
  );
};

/** A step that answers from a directory: a stack of plates. */
export const files = (): Solid =>
  join(
    ...Array.from({ length: 5 }, (_, k) => {
      const front = 0.26 - k * 0.115;
      return ring(0.18, k % 2 ? 0.76 : 0.86, front, front - 0.062, 0.012);
    }),
  );

/** A washer, `thickness` units high. */
export const washer = (thickness: number): Solid =>
  ring(0.4, 1, thickness / 2, -thickness / 2, thickness * 0.14);

/** A handwheel with seven spokes. */
export const wheel = (): Solid => {
  const spoke = turned(upright(rod(0.06, 1.28, 0.2, 0.03, 14)), -TAU / 4);
  const grip = turned(upright(rod(0.095, 1.34, 1.14, 0.04, 14)), -TAU / 4);
  return join(
    lathe(arc(0.98, 0, 0.1, 360, 0, 20), { crease: 60 }),
    around(join(spoke, grip), 7, 0, TAU / 4),
    lathe([
      [0, 0.2],
      [0.16, 0.2],
      [0.26, 0.14],
      [0.3, 0.05],
      [0.3, -0.12],
      [0, -0.12],
    ]),
  );
};

/** The case of a pressure gauge, with its scale. */
export const gauge = (): Solid => {
  const marks = Array.from({ length: 11 }, (_, k) => {
    const long = k % 5 === 0;
    const mark = shift(block(long ? 0.24 : 0.14, 0.07, 0.05), long ? 0.74 : 0.79, 0, 0.03);
    return turned(mark, GAUGE_FROM - (k / 10) * GAUGE_SWEEP);
  });
  return join(
    lathe(
      [
        [0.94, 0],
        [0.94, 0.2],
        [1.0, 0.24],
        [1.09, 0.2],
        [1.12, 0.1],
        [1.12, -0.3],
        [1.04, -0.38],
        [0, -0.38],
      ],
      { crease: 50 },
    ),
    ...marks,
    turned(shift(pipe(0.09, 0.17, 0.26, 1.05, 1.5), 0, 0, -0.12), TAU / 2),
  );
};

/** The face behind the needle. */
export const dial = (): Solid => rod(0.94, 0, -0.1, 0.01, 48);

/** Where the scale of the gauge begins, and how far around it goes. */
export const GAUGE_FROM = TAU * 0.625;
export const GAUGE_SWEEP = TAU * 0.75;

/** The needle of the gauge, pointing along +x. */
export const needle = (): Solid =>
  join(
    slab(
      [
        [-0.3, -0.1],
        [0.8, -0.03],
        [0.8, 0.03],
        [-0.3, 0.1],
      ],
      0.13,
      0.07,
    ),
    rod(0.17, 0.18, 0.02, 0.04, 20),
  );

/** A blind flange: a way in, closed and bolted down. */
export const seal = (): Solid =>
  join(
    lathe([
      [0, 0.24],
      [0.3, 0.23],
      [0.52, 0.17],
      [0.62, 0.08],
      [0.7, 0.05],
      [1.12, 0.05],
      [1.15, 0.02],
      [1.15, -0.1],
      [1.12, -0.13],
      [0, -0.13],
    ]),
    lathe([
      [1.0, -0.17],
      [1.12, -0.17],
      [1.15, -0.2],
      [1.15, -0.32],
      [1.12, -0.35],
      [0.78, -0.35],
      [0.78, -0.75],
    ]),
    shift(bigBolts(10, 0.92), 0, 0, 0.05),
  );

const bigBolts = (count: number, radius: number): Solid =>
  around(
    lathe(
      [
        [0, 0.12],
        [0.075, 0.12],
        [0.095, 0.1],
        [0.095, 0],
      ],
      { sides: 6, flat: true },
    ),
    count,
    radius,
  );

/** Two flanges of different make, bolted to each other. */
export const coupling = (): Solid =>
  join(
    lathe([
      [0.3, 1.15],
      [0.42, 1.15],
      [0.42, 0.42],
      [0.52, 0.3],
      [0.95, 0.3],
      [0.98, 0.27],
      [0.98, 0.08],
      [0.95, 0.05],
      [0.3, 0.05],
      [0.3, 1.15],
    ]),
    lathe([
      [0.95, -0.05],
      [0.98, -0.08],
      [0.98, -0.27],
      [0.95, -0.3],
      [0.7, -0.3],
      [0.6, -0.42],
      [0.6, -1.15],
      [0.3, -1.15],
      [0.3, -0.05],
      [0.95, -0.05],
    ]),
    shift(bigBolts(8, 0.76), 0, 0, 0.3),
    around(rod(0.05, 0.3, -0.42, 0.02, 10), 8, 0.76),
  );

/** A valve held shut by a spring, which gives way when something behind it fails. */
export const relief = (): Solid => {
  const [turns, steps, sides] = [5, 26, 10];
  const [front, back, radius, wire] = [0.62, -0.72, 0.56, 0.085];
  const spring: Solid = { vertices: [], triangles: [] };
  for (let k = 0; k <= turns * steps; k++) {
    const angle = (k / steps) * TAU;
    const z = front + ((back - front) * k) / (turns * steps);
    for (let side = 0; side <= sides; side++) {
      const a = (side / sides) * TAU;
      const out = Math.cos(a);
      const r = radius + wire * out;
      spring.vertices.push(r * Math.cos(angle), r * Math.sin(angle), z + wire * Math.sin(a));
      spring.vertices.push(out * Math.cos(angle), out * Math.sin(angle), Math.sin(a), 0);
      if (k > 0 && side > 0) {
        const o = k * (sides + 1) + side;
        const before = o - sides - 1;
        spring.triangles.push(before - 1, before, o - 1, before, o, o - 1);
      }
    }
  }
  return join(
    spring,
    rod(0.17, 1.1, -1.1, 0.03, 24),
    rod(0.82, 0.86, 0.7, 0.03),
    rod(0.82, -0.8, -0.96, 0.03),
    rod(0.3, 1.24, 1.02, 0.05, 6),
  );
};
