/** The parts a site is put together from, beside those the machine has already. */
import {
  arc,
  around,
  block,
  join,
  lathe,
  ring,
  rod,
  shift,
  type Solid,
  turned,
  upright,
} from "../machine/geometry";
import * as machine from "../machine/parts";

/** One unit of the shaft that carries the steps. Laid end to end, it is as long as the site is. */
export const length = (): Solid =>
  join(rod(0.15, 0.5, -0.5, 0.001, 24), around(block(0.04, 0.03, 1), 10, 0.155));

/** One unit of the axle that carries the origins of a step. */
export const branch = (): Solid => rod(0.07, 0.5, -0.5, 0.001, 14);

/** A request on its way. */
export const bead = (): Solid =>
  lathe([[0, 0.5], ...arc(0, 0.18, 0.32, 80, 0, 5), ...arc(0, -0.18, 0.32, 0, -80, 5), [0, -0.5]], {
    sides: 12,
    crease: 60,
  });

/** A round body on the shaft with one way out, towards the side the origins are on. */
const outletSolid = (): Solid =>
  join(
    lathe(
      [
        [0.16, 0.24],
        [0.66, 0.24],
        [0.78, 0.17],
        [0.8, 0.06],
        [0.8, -0.06],
        [0.78, -0.17],
        [0.66, -0.24],
        [0.16, -0.24],
        [0.16, 0.24],
      ],
      { crease: 30 },
    ),
    turned(upright(rod(0.17, 1, 0.6, 0.02, 24)), -Math.PI / 2),
    turned(upright(rod(0.24, 1.02, 0.9, 0.02, 24)), -Math.PI / 2),
  );

/** A domed vessel with a bolted waist and the same way out: it feeds the line from what it holds. */
const vesselSolid = (): Solid =>
  join(
    lathe(
      [
        [0.16, 0.52],
        [0.3, 0.52],
        [0.32, 0.5],
        ...arc(0.42, 0.12, 0.32, 90, 0, 10),
        [0.74, 0.07],
        [0.88, 0.07],
        [0.9, 0.05],
        [0.9, -0.05],
        [0.88, -0.07],
        [0.74, -0.07],
        ...arc(0.42, -0.12, 0.32, 0, -90, 10),
        [0.32, -0.5],
        [0.3, -0.52],
        [0.16, -0.52],
        [0.16, 0.52],
      ],
      { crease: 40 },
    ),
    around(rod(0.045, 0.11, 0.07, 0.01, 6), 12, 0.82),
    turned(upright(rod(0.17, 1.06, 0.6, 0.02, 24)), -Math.PI / 2),
    turned(upright(rod(0.24, 1.08, 0.96, 0.02, 24)), -Math.PI / 2),
  );

/** The same as the first, with the way out on the other side: the client is sent elsewhere. */
const awaySolid = (): Solid => turned(outletSolid(), Math.PI);

/** A collar with set screws: something is written on the request or the response. */
const collarSolid = (): Solid =>
  join(ring(0.15, 0.6, 0.12, -0.12), around(block(0.12, 0.1, 0.12), 8, 0.62));

/** A gear: one address turns into another. */
const gearSolid = (): Solid =>
  join(ring(0.15, 0.68, 0.11, -0.11), around(block(0.18, 0.15, 0.2), 14, 0.74));

/** Two plates with a screw between them, which press a body small. */
const pressSolid = (): Solid =>
  join(
    ring(0.15, 0.82, 0.24, 0.13),
    ring(0.15, 0.82, -0.13, -0.24),
    ring(0.15, 0.36, 0.13, -0.13),
    around(rod(0.05, 0.13, -0.13, 0.01, 8), 6, 0.66),
  );

/** A solid plate with a boss: the way ends here, with an answer. */
const plateSolid = (): Solid =>
  lathe(
    [
      [0, 0.3],
      [0.24, 0.29],
      [0.4, 0.2],
      [0.5, 0.12],
      [0.8, 0.1],
      [0.84, 0.06],
      [0.84, -0.06],
      [0.8, -0.1],
      [0, -0.1],
    ],
    { crease: 28 },
  );

/** An open frame around the steps of a block. */
const frameSolid = (): Solid =>
  join(
    ring(0.82, 0.95, 0.07, -0.07),
    ring(0.15, 0.3, 0.07, -0.07),
    around(block(0.56, 0.07, 0.06), 4, 0.56, Math.PI / 4),
  );

/** A dial with its marks, to read the state of the machine from. */
const dialSolid = (): Solid =>
  join(
    lathe([
      [0.86, 0.02],
      [0.86, 0.12],
      [0.92, 0.15],
      [0.98, 0.1],
      [0.98, -0.14],
      [0, -0.14],
    ]),
    rod(0.86, 0.02, -0.02, 0.005, 40),
    around(block(0.16, 0.05, 0.05), 12, 0.72),
    turned(shift(block(0.7, 0.07, 0.05), 0.2, 0, 0.06), 0.9),
    rod(0.14, 0.12, 0, 0.02, 16),
  );

/** A ring with nothing on it. */
const band = (): Solid => join(ring(0.15, 0.78, 0.14, -0.14), ring(0.78, 0.84, 0.05, -0.05));

export interface Shape {
  make: () => Solid;
  /** Of the solid as it is made, so that all are about as wide. */
  scale: number;
  /** Whether it turns with the shaft. What has a side to it stands still. */
  turns: boolean;
}

const shape = (make: () => Solid, turns = true, scale = 1): Shape => ({ make, turns, scale });

export const intake = shape(machine.bell, false, 0.64);
export const collar = shape(collarSolid);
export const gear = shape(gearSolid);
export const press = shape(pressSolid);
export const limit = shape(machine.limit);
export const check = shape(machine.check, true, 0.78);
export const throat = shape(() => machine.throat(0.27), true, 0.92);
export const frame = shape(frameSolid);
export const outlet = shape(outletSolid, false);
export const vessel = shape(vesselSolid, false);
export const files = shape(machine.files);
export const plate = shape(plateSolid);
export const turnedAway = shape(awaySolid, false);
export const seal = shape(machine.seal, true, 0.74);
export const dial = shape(dialSolid, false, 0.88);
export const plain = shape(band);
