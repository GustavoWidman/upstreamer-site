/** Solids made in code, the way a workshop makes them: turned on a lathe, milled, bolted together. */

export type Vec3 = [x: number, y: number, z: number];

/**
 * Triangles. A vertex is seven numbers: its position, its normal, and how far along the cut it was
 * turned, which places the marks of the tool. Zero there means a surface no tool has turned.
 */
export interface Solid {
  vertices: number[];
  triangles: number[];
}

const solids = new WeakMap<() => Solid, Solid>();

/** The solid a function makes, made once for the page. */
export function solidOf(make: () => Solid): Solid {
  let solid = solids.get(make);
  if (!solid) solids.set(make, (solid = make()));
  return solid;
}

export const STRIDE = 7;
export const TAU = Math.PI * 2;

type Move = (x: number, y: number, z: number) => Vec3;

export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const unit = (a: Vec3): Vec3 => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

export function join(...solids: Solid[]): Solid {
  const vertices: number[] = [];
  const triangles: number[] = [];
  for (const solid of solids) {
    const first = vertices.length / STRIDE;
    for (const value of solid.vertices) vertices.push(value);
    for (const index of solid.triangles) triangles.push(index + first);
  }
  return { vertices, triangles };
}

function move({ vertices: from, triangles }: Solid, place: Move, turn: Move = place): Solid {
  const vertices: number[] = [];
  for (let k = 0; k < from.length; k += STRIDE) {
    vertices.push(
      ...place(from[k], from[k + 1], from[k + 2]),
      ...turn(from[k + 3], from[k + 4], from[k + 5]),
      from[k + 6],
    );
  }
  return { vertices, triangles };
}

export const shift = (solid: Solid, dx: number, dy: number, dz: number): Solid =>
  move(
    solid,
    (x, y, z) => [x + dx, y + dy, z + dz],
    (x, y, z) => [x, y, z],
  );

/** Stands a solid made along the shaft up along y. */
export const upright = (solid: Solid): Solid => move(solid, (x, y, z) => [x, z, -y]);

/** Turns a solid about the shaft. */
export function turned(solid: Solid, angle: number): Solid {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return move(solid, (x, y, z) => [c * x - s * y, s * x + c * y, z]);
}

/** Copies of a solid in a circle about the shaft, each pushed out by `radius`. */
export const around = (solid: Solid, count: number, radius: number, start = 0): Solid =>
  join(
    ...Array.from({ length: count }, (_, k) =>
      turned(shift(solid, radius, 0, 0), start + (k * TAU) / count),
    ),
  );

export type Profile = [radius: number, z: number][];

/** Points of a profile along an arc, in degrees. */
export const arc = (
  r: number,
  z: number,
  radius: number,
  from: number,
  to: number,
  steps: number,
): Profile =>
  Array.from({ length: steps + 1 }, (_, k) => {
    const angle = ((from + ((to - from) * k) / steps) * Math.PI) / 180;
    return [r + radius * Math.cos(angle), z + radius * Math.sin(angle)];
  });

interface Turning {
  /** Faces around the axis. */
  sides?: number;
  /** Corners sharper than this stay sharp, in degrees. */
  crease?: number;
  /** Flat faces with corners between them, as on the head of a bolt. */
  flat?: boolean;
}

/**
 * Turns a profile about the shaft. Seen with z to the right and the radius up, an outer face runs
 * from right to left and an inner face from left to right.
 */
export function lathe(
  profile: Profile,
  { sides = 64, crease = 32, flat = false }: Turning = {},
): Solid {
  const vertices: number[] = [];
  const triangles: number[] = [];
  const sharp = Math.cos((crease * Math.PI) / 180);
  const faces = profile.slice(1).map(([r, z], k): [number, number] => {
    const dr = r - profile[k][0];
    const dz = z - profile[k][1];
    const length = Math.hypot(dr, dz) || 1;
    return [-dz / length, dr / length];
  });
  const [first, last] = [profile[0], profile[profile.length - 1]];
  const closed = profile.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6;
  const between = (a: [number, number] | undefined, b: [number, number]): [number, number] => {
    if (!a || a[0] * b[0] + a[1] * b[1] < sharp) return b;
    const length = Math.hypot(a[0] + b[0], a[1] + b[1]);
    return [(a[0] + b[0]) / length, (a[1] + b[1]) / length];
  };

  let travelled = 1;
  faces.forEach((face, k) => {
    const [r0, z0] = profile[k];
    const [r1, z1] = profile[k + 1];
    if (flat) {
      for (let side = 0; side < sides; side++) {
        const a = (side * TAU) / sides;
        const b = ((side + 1) * TAU) / sides;
        const middle = (a + b) / 2;
        const o = vertices.length / STRIDE;
        const normal = [face[0] * Math.cos(middle), face[0] * Math.sin(middle), face[1], 0];
        for (const [r, z, angle] of [
          [r0, z0, a],
          [r0, z0, b],
          [r1, z1, a],
          [r1, z1, b],
        ]) {
          vertices.push(r * Math.cos(angle), r * Math.sin(angle), z, ...normal);
        }
        triangles.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
      return;
    }
    const start = travelled;
    travelled += Math.hypot(r1 - r0, z1 - z0);
    const n0 = between(faces[k - 1] ?? (closed ? faces[faces.length - 1] : undefined), face);
    const n1 = between(faces[k + 1] ?? (closed ? faces[0] : undefined), face);
    const o = vertices.length / STRIDE;
    for (let side = 0; side <= sides; side++) {
      const c = Math.cos((side * TAU) / sides);
      const s = Math.sin((side * TAU) / sides);
      vertices.push(r0 * c, r0 * s, z0, n0[0] * c, n0[0] * s, n0[1], start);
      vertices.push(r1 * c, r1 * s, z1, n1[0] * c, n1[0] * s, n1[1], travelled);
      if (side < sides) {
        const q = o + side * 2;
        triangles.push(q, q + 2, q + 1, q + 2, q + 3, q + 1);
      }
    }
  });
  return { vertices, triangles };
}

/** A ring from its front face `z0` back to `z1`, with the outer edges broken. */
export const ring = (r0: number, r1: number, z0: number, z1: number, edge = 0.02): Solid =>
  lathe([
    [r1 - edge, z0],
    [r1, z0 - edge],
    [r1, z1 + edge],
    [r1 - edge, z1],
    [r0, z1],
    [r0, z0],
    [r1 - edge, z0],
  ]);

export const rod = (r: number, z0: number, z1: number, edge = 0.02, sides = 32): Solid =>
  lathe(
    [
      [0, z0],
      [r - edge, z0],
      [r, z0 - edge],
      [r, z1 + edge],
      [r - edge, z1],
      [0, z1],
    ],
    { sides },
  );

function face(solid: Solid, corners: Vec3[], normal: Vec3): void {
  const o = solid.vertices.length / STRIDE;
  for (const corner of corners) solid.vertices.push(...corner, ...normal, 0);
  for (let k = 1; k < corners.length - 1; k++) solid.triangles.push(o, o + k, o + k + 1);
}

/** Pushes a convex outline from `z0` to `z1`. */
export function slab(outline: [x: number, y: number][], z0: number, z1: number): Solid {
  const solid: Solid = { vertices: [], triangles: [] };
  const front = Math.sign(z0 - z1);
  face(
    solid,
    outline.map(([x, y]) => [x, y, z0]),
    [0, 0, front],
  );
  face(
    solid,
    outline.map(([x, y]) => [x, y, z1]),
    [0, 0, -front],
  );
  outline.forEach((a, k) => {
    const b = outline[(k + 1) % outline.length];
    face(
      solid,
      [
        [...a, z0],
        [...b, z0],
        [...b, z1],
        [...a, z1],
      ],
      unit([b[1] - a[1], a[0] - b[0], 0]),
    );
  });
  return solid;
}

/** A block, centred on the shaft. */
export const block = (width: number, height: number, depth: number): Solid =>
  slab(
    [
      [-width / 2, -height / 2],
      [width / 2, -height / 2],
      [width / 2, height / 2],
      [-width / 2, height / 2],
    ],
    depth / 2,
    -depth / 2,
  );

interface Blade {
  /** Where it stands on the hub and where it ends. */
  radius: [root: number, tip: number];
  chord: [root: number, tip: number];
  /** The angle to the shaft, in radians. */
  pitch: [root: number, tip: number];
  /** How far the tip leans into the turn, in radians. */
  sweep?: number;
  thickness: number;
  /** Sections from root to tip, and points on one side of a section. */
  sections?: number;
  points?: number;
}

/**
 * A twisted aerofoil standing on the hub along +x. Each section is wrapped around the shaft at its
 * own radius, so that the tip follows the bore.
 */
export function blade({
  radius,
  chord,
  pitch,
  sweep = 0,
  thickness,
  sections = 16,
  points = 14,
}: Blade): Solid {
  const skin: Vec3[] = [];
  const loop = points * 2;
  for (let j = 0; j <= sections; j++) {
    const t = j / sections;
    const r = radius[0] + (radius[1] - radius[0]) * t;
    const beta = pitch[0] + (pitch[1] - pitch[0]) * t ** 0.8;
    const rounded = t > 0.86 ? Math.sqrt(1 - ((t - 0.86) / 0.14) ** 2 * 0.55) : 1;
    const c = (chord[0] + (chord[1] - chord[0]) * Math.sin((t * Math.PI) / 2)) * rounded;
    const thick = thickness * (1 - 0.55 * t);
    for (let k = 0; k < loop; k++) {
      const a = (k / loop) * TAU;
      const x = (1 - Math.cos(a)) / 2;
      // The thickness of a NACA four-digit section, over a slightly bent mean line.
      const half =
        5 *
        thick *
        (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4);
      const along = (x - 0.5) * c;
      const across = (a < Math.PI ? half : -half) + 0.06 * Math.sin(Math.PI * x);
      const w = across * c * 1.6;
      const angle = (along * Math.sin(beta) + w * Math.cos(beta)) / r + sweep * t * t;
      skin.push([
        r * Math.cos(angle),
        r * Math.sin(angle),
        w * Math.sin(beta) - along * Math.cos(beta),
      ]);
    }
  }
  const at = (j: number, k: number): Vec3 => skin[j * loop + ((k + loop) % loop)];
  const less = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  const vertices: number[] = [];
  const triangles: number[] = [];
  for (let j = 0; j <= sections; j++) {
    for (let k = 0; k < loop; k++) {
      const chordwise = less(at(j, k + 1), at(j, k - 1));
      const spanwise = less(at(Math.min(j + 1, sections), k), at(Math.max(j - 1, 0), k));
      vertices.push(...at(j, k), ...unit(cross(chordwise, spanwise)), 0);
      if (j < sections) {
        const a = j * loop + k;
        const b = j * loop + ((k + 1) % loop);
        triangles.push(a, b, a + loop, b, b + loop, a + loop);
      }
    }
  }
  const o = vertices.length / STRIDE;
  for (let k = 0; k < loop; k++) {
    const point = at(sections, k);
    vertices.push(...point, ...unit([point[0], point[1], 0]), 0);
  }
  for (let k = 0; k < points; k++) {
    const [a, b] = [o + k, o + k + 1];
    const [c, d] = [o + loop - k - 1, o + ((loop - k) % loop)];
    triangles.push(a, b, c, a, c, d);
  }
  return { vertices, triangles };
}
