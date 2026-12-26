/**
 * Draws solids as characters. A view is drawn small, at four by six samples for each character,
 * then every cell takes the character whose shape fits the light in it, and those are set at the
 * full resolution of the screen.
 */
import { cross, dot, type Solid, solidOf, STRIDE, unit, type Vec3 } from "./geometry";
import { COUNT, drawSheet } from "./glyphs";
import { CHOOSE, FULL, LAMP, LIT, MOST_WORDS, PIECE, SHADOW, TRAIL, TYPE } from "./shaders";

/** Column by column. */
export type Turn = Float32Array;

/** The way a view is turned: first about the upright axis, then nodding, then rolling. */
export function turnOf(yaw: number, pitch: number, roll = 0): Turn {
  const [ca, sa] = [Math.cos(yaw), Math.sin(yaw)];
  const [cb, sb] = [Math.cos(pitch), Math.sin(pitch)];
  const [cc, sc] = [Math.cos(roll), Math.sin(roll)];
  const turn = new Float32Array(9);
  [
    [ca, sa * sb, -sa * cb],
    [0, cb, sb],
    [sa, -ca * sb, ca * cb],
  ].forEach(([x, y, z], k) => turn.set([cc * x - sc * y, sc * x + cc * y, z], k * 3));
  return turn;
}

/** One copy of a solid. Angles are in radians and lengths in units of the machine. */
export interface Piece {
  /** About the shaft. */
  angle?: number;
  /** Along the shaft. */
  z?: number;
  /** Out from the shaft, before it is turned. */
  radius?: number;
  scale?: number;
  /** From 0, the colour of the metal, to 1, coral. */
  accent?: number;
  light?: number;
  /**
   * Makes the piece a measuring rim: lit from `from` counterclockwise over `reach` radians and dark
   * after that, with one bright mark at the angle of the piece.
   */
  rim?: { from: number; reach: number };
  tilt?: [x: number, y: number];
  x?: number;
  y?: number;
}

const PIECE_SIZE = 12;

interface Finish {
  /** Darkens a blade towards its hub, from 0 to 1. */
  hubward?: number;
  /** How deep the marks of the lathe are. */
  grain?: number;
}

/** All the copies of one solid in a view. Kept between pictures and filled again for each. */
export class Batch {
  count = 0;
  pieces: Float32Array;

  /** `make` names the solid, which is built once for a page however many batches use it. */
  constructor(
    readonly make: () => Solid,
    room = 1,
    readonly finish: Finish = {},
  ) {
    this.pieces = new Float32Array(room * PIECE_SIZE);
  }

  clear(): this {
    this.count = 0;
    return this;
  }

  add(piece: Piece): this {
    const at = this.count++ * PIECE_SIZE;
    if (at === this.pieces.length) {
      const wider = new Float32Array(Math.max(PIECE_SIZE, at * 2));
      wider.set(this.pieces);
      this.pieces = wider;
    }
    const { pieces } = this;
    pieces[at] = piece.angle ?? 0;
    pieces[at + 1] = piece.z ?? 0;
    pieces[at + 2] = piece.radius ?? 0;
    pieces[at + 3] = piece.scale ?? 1;
    pieces[at + 4] = piece.accent ?? 0;
    pieces[at + 5] = piece.light ?? 1;
    pieces[at + 6] = piece.rim ? piece.rim.reach : -1;
    pieces[at + 7] = piece.rim ? piece.rim.from : 0;
    pieces[at + 8] = piece.tilt ? piece.tilt[0] : 0;
    pieces[at + 9] = piece.tilt ? piece.tilt[1] : 0;
    pieces[at + 10] = piece.x ?? 0;
    pieces[at + 11] = piece.y ?? 0;
    return this;
  }
}

export interface View {
  turn: Turn;
  /** Where the origin of the machine stands and how long one unit is, in css pixels. */
  centre: [x: number, y: number];
  scale: number;
  /** How strongly nearer things grow: one over the distance of the eye in units. */
  depth?: number;
  batches: Batch[];
  /** The ball that casts and takes shadows, around a point of the machine. */
  shadow?: { middle: Vec3; radius: number; strength?: number };
  gain?: number;
  /** A light on the way along the shaft. */
  pulse?: { z: number; width: number; strength: number };
}

/** A place kept free for words: its corners in css pixels, and how much of the light it takes. */
export interface Words {
  box: [x0: number, y0: number, x1: number, y1: number];
  strength: number;
}

export interface Picture {
  words?: Words[];
  /** Over how many css pixels the machine fades towards the words. */
  edge?: number;
  /** How much of this picture shows over the ones before it. Below 1, fast parts leave a trail. */
  share?: number;
}

export interface Colours {
  /** Behind the characters, or null to leave the canvas transparent there. */
  ground: string | null;
  dark: string;
  bright: string;
  accentDark: string;
  accentBright: string;
}

export const COLOURS: Colours = {
  ground: "#0f2622",
  dark: "#3f5f54",
  bright: "#fbf3e2",
  accentDark: "#7d2d20",
  accentBright: "#ff9e84",
};

/** How strongly a cell keeps to its brightest place, which makes edges read as strokes. */
const CONTRAST = 1.45;
const GRAIN = 0.4;
const SHADOW_SIZE = 1024;
const NO_PULSE = { z: 0, width: 1, strength: 0 };

export interface Renderer {
  /** Sizes are in css pixels. Cheap when nothing changed. */
  resize(width: number, height: number, ratio: number, cell: [width: number, height: number]): void;
  draw(views: View[], picture?: Picture): void;
  /** Builds a solid and sends it to the graphics card ahead of its first use. */
  prepare(make: () => Solid): void;
}

interface Program {
  use(): Record<string, WebGLUniformLocation>;
}

interface Mesh {
  array: WebGLVertexArrayObject;
  indices: number;
}

const rgb = (hex: string): number[] =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);

/**
 * Starts a renderer on a canvas nothing has drawn on. Null where the browser has no WebGL 2, and
 * when the context is lost before the programs are ready.
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  colours: Colours = COLOURS,
): Promise<Renderer | null> {
  const context = canvas.getContext("webgl2", {
    alpha: colours.ground === null,
    antialias: false,
    depth: false,
    powerPreference: "high-performance",
  });
  if (!context) return null;
  const gl = context;

  const sources = {
    shadow: [PIECE, SHADOW],
    lit: [PIECE, LIT],
    trail: [FULL, TRAIL],
    choose: [FULL, CHOOSE],
    type: [FULL, TYPE],
  };
  const linked = Object.values(sources).map((pair) => {
    const program = gl.createProgram();
    pair.forEach((source, k) => {
      const shader = gl.createShader(k ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
      if (!shader) return;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    });
    gl.linkProgram(program);
    return program;
  });
  // Asking a program anything before it is ready stops the page until it is.
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  while (
    parallel &&
    !gl.isContextLost() &&
    !linked.every((program) => gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR))
  ) {
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  if (gl.isContextLost()) return null;
  const [shadowing, lighting, trailing, choosing, typing] = linked.map((program): Program => {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const logs = (gl.getAttachedShaders(program) ?? []).map((one) => gl.getShaderInfoLog(one));
      throw new Error([gl.getProgramInfoLog(program), ...logs].join("\n"));
    }
    const uniforms: Record<string, WebGLUniformLocation> = {};
    const count: number = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
    for (let k = 0; k < count; k++) {
      const name = gl.getActiveUniform(program, k)?.name.replace("[0]", "") ?? "";
      const place = gl.getUniformLocation(program, name);
      if (place) uniforms[name] = place;
    }
    return {
      use() {
        gl.useProgram(program);
        return uniforms;
      },
    };
  });

  function texture(
    [width, height]: [number, number],
    [inside, format, type]: [number, number, number],
    filter: number,
    data: ArrayBufferView | null = null,
  ): WebGLTexture {
    const made = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texImage2D(gl.TEXTURE_2D, 0, inside, width, height, 0, format, type, data);
    for (const [name, value] of [
      [gl.TEXTURE_MIN_FILTER, filter],
      [gl.TEXTURE_MAG_FILTER, filter],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
    ]) {
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    }
    return made;
  }
  function target(size: [number, number], filter: number) {
    const picture = texture(size, [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE], filter);
    const buffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 0);
    return { picture, buffer };
  }

  const shadowMap = texture(
    [SHADOW_SIZE, SHADOW_SIZE],
    [gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT],
    gl.LINEAR,
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  const shadowBuffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowMap, 0);
  gl.drawBuffers([gl.NONE]);
  gl.readBuffer(gl.NONE);

  const everywhere = gl.createVertexArray();
  const pieces = gl.createBuffer();
  const meshes = new Map<() => Solid, Mesh>();

  function meshOf(make: () => Solid): Mesh {
    const known = meshes.get(make);
    if (known) return known;
    const { vertices, triangles } = solidOf(make);
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    [3, 3, 1].forEach((size, place) => {
      gl.enableVertexAttribArray(place);
      gl.vertexAttribPointer(place, size, gl.FLOAT, false, STRIDE * 4, place * 12);
    });
    for (let place = 3; place < 6; place++) {
      gl.enableVertexAttribArray(place);
      gl.vertexAttribDivisor(place, 1);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(triangles), gl.STATIC_DRAW);
    const mesh = { array, indices: triangles.length };
    meshes.set(make, mesh);
    return mesh;
  }

  function drawBatches(batches: Batch[], uniforms?: Record<string, WebGLUniformLocation>): void {
    for (const batch of batches) {
      if (!batch.count) continue;
      const mesh = meshOf(batch.make);
      if (uniforms) {
        gl.uniform1f(uniforms.hubward, batch.finish.hubward ?? 0);
        gl.uniform1f(uniforms.grain, batch.finish.grain ?? GRAIN);
      }
      gl.bindVertexArray(mesh.array);
      gl.bindBuffer(gl.ARRAY_BUFFER, pieces);
      const used = batch.pieces.subarray(0, batch.count * PIECE_SIZE);
      gl.bufferData(gl.ARRAY_BUFFER, used, gl.STREAM_DRAW);
      for (let k = 0; k < 3; k++) {
        gl.vertexAttribPointer(3 + k, 4, gl.FLOAT, false, PIECE_SIZE * 4, k * 16);
      }
      gl.drawElementsInstanced(gl.TRIANGLES, mesh.indices, gl.UNSIGNED_SHORT, 0, batch.count);
    }
  }

  /** From the machine to the shadow map, looking along the lamp. */
  function lampMatrix(turn: Turn, middle: Vec3, radius: number): Float32Array {
    const column = (k: number): Vec3 => [turn[k * 3], turn[k * 3 + 1], turn[k * 3 + 2]];
    const lamp: Vec3 = [dot(column(0), LAMP), dot(column(1), LAMP), dot(column(2), LAMP)];
    const across = unit(cross(Math.abs(lamp[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], lamp));
    const up = cross(lamp, across);
    const matrix = new Float32Array(16);
    for (let k = 0; k < 3; k++) {
      matrix.set([across[k] / radius, up[k] / radius, -lamp[k] / radius], k * 4);
    }
    matrix.set(
      [-dot(across, middle) / radius, -dot(up, middle) / radius, dot(lamp, middle) / radius, 1],
      12,
    );
    return matrix;
  }

  let key = "";
  let sheetKey = "";
  /** Of a cell, in pixels of the screen, and of the grid of cells. */
  let [cellWidth, cellHeight, columns, rows, pixels] = [0, 0, 0, 0, 1];
  let sheet: WebGLTexture | null = null;
  let shapes: WebGLTexture | null = null;
  let targets: ReturnType<typeof makeTargets> | null = null;
  /** Nothing has been drawn at this size, so there is nothing to leave a trail of. */
  let blank = true;

  function makeTargets() {
    const samples: [number, number] = [columns * 4, rows * 6];
    const smooth = gl.createFramebuffer();
    const buffers = [gl.RGBA8, gl.DEPTH_COMPONENT24].map((format, k) => {
      const buffer = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, 4, format, ...samples);
      gl.framebufferRenderbuffer(
        gl.FRAMEBUFFER,
        k ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0,
        gl.RENDERBUFFER,
        buffer,
      );
      return buffer;
    });
    const flat = target(samples, gl.NEAREST);
    const trail = target(samples, gl.LINEAR);
    const cells = target([columns, rows], gl.NEAREST);
    return {
      samples,
      smooth,
      flat,
      trail,
      cells,
      drop() {
        for (const buffer of buffers) gl.deleteRenderbuffer(buffer);
        gl.deleteFramebuffer(smooth);
        for (const { picture, buffer } of [flat, trail, cells]) {
          gl.deleteTexture(picture);
          gl.deleteFramebuffer(buffer);
        }
      },
    };
  }

  function show(uniform: WebGLUniformLocation, unit: number, picture: WebGLTexture | null): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.uniform1i(uniform, unit);
  }

  function drawView(view: View): void {
    if (!targets) return;
    const { depth = 0, gain = 1, pulse = NO_PULSE, shadow } = view;
    const lamp = shadow
      ? lampMatrix(view.turn, shadow.middle, shadow.radius)
      : new Float32Array(16);
    if (shadow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowBuffer);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      const uniforms = shadowing.use();
      gl.uniformMatrix4fv(uniforms.toLight, false, lamp);
      gl.uniform1i(uniforms.shadow, 1);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1.5, 3);
      drawBatches(view.batches);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, targets.smooth);
    gl.viewport(0, 0, ...targets.samples);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const uniforms = lighting.use();
    gl.uniform1i(uniforms.shadow, 0);
    gl.uniformMatrix3fv(uniforms.turn, false, view.turn);
    gl.uniformMatrix4fv(uniforms.toLight, false, lamp);
    gl.uniform2f(uniforms.centre, ...view.centre);
    gl.uniform2f(uniforms.box, (columns * cellWidth) / pixels, (rows * cellHeight) / pixels);
    gl.uniform1f(uniforms.scale, view.scale);
    gl.uniform1f(uniforms.depth, depth);
    gl.uniform1f(uniforms.shade, shadow ? (shadow.strength ?? 1) : 0);
    gl.uniform1f(uniforms.gain, gain);
    gl.uniform4f(uniforms.pulse, pulse.z, pulse.width, pulse.strength, 0);
    show(uniforms.shadows, 0, shadowMap);
    drawBatches(view.batches, uniforms);
  }

  return {
    resize(width, height, ratio, cell) {
      const now = [width, height, ratio, ...cell].join();
      if (now === key) return;
      key = now;
      pixels = ratio;
      cellWidth = Math.round(cell[0] * ratio);
      cellHeight = Math.round(cell[1] * ratio);
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      columns = Math.ceil(canvas.width / cellWidth);
      rows = Math.ceil(canvas.height / cellHeight);
      if (sheetKey !== `${cellWidth},${cellHeight}`) {
        sheetKey = `${cellWidth},${cellHeight}`;
        const drawn = drawSheet(cellWidth, cellHeight);
        gl.deleteTexture(sheet);
        gl.deleteTexture(shapes);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        sheet = texture(
          [drawn.width, drawn.height],
          [gl.R8, gl.RED, gl.UNSIGNED_BYTE],
          gl.NEAREST,
          drawn.ink,
        );
        shapes = texture([COUNT, 2], [gl.RGBA32F, gl.RGBA, gl.FLOAT], gl.NEAREST, drawn.shapes);
      }
      targets?.drop();
      targets = makeTargets();
      blank = true;
    },

    prepare: meshOf,

    draw(views, { words = [], edge = 40, share = 1 } = {}) {
      if (!targets) return;
      const { samples, smooth, flat, trail, cells } = targets;
      gl.disable(gl.BLEND);
      gl.enable(gl.DEPTH_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, smooth);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      views.forEach(drawView);

      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, smooth);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, flat.buffer);
      gl.blitFramebuffer(0, 0, ...samples, 0, 0, ...samples, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(everywhere);

      gl.bindFramebuffer(gl.FRAMEBUFFER, trail.buffer);
      gl.viewport(0, 0, ...samples);
      if (share < 1 && !blank) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
      const trails = trailing.use();
      show(trails.picture, 0, flat.picture);
      gl.uniform1f(trails.share, blank ? 1 : share);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
      blank = false;

      gl.bindFramebuffer(gl.FRAMEBUFFER, cells.buffer);
      gl.viewport(0, 0, columns, rows);
      const choice = choosing.use();
      show(choice.picture, 0, trail.picture);
      show(choice.shapes, 1, shapes);
      gl.uniform1i(choice.characters, COUNT);
      gl.uniform2f(choice.grid, columns, rows);
      gl.uniform2f(choice.cell, cellWidth / pixels, cellHeight / pixels);
      gl.uniform1f(choice.contrast, CONTRAST);
      gl.uniform1f(choice.edge, edge);
      const boxes = new Float32Array(MOST_WORDS * 4);
      const clearing = new Float32Array(MOST_WORDS);
      words.slice(0, MOST_WORDS).forEach(({ box, strength }, k) => {
        boxes.set(box, k * 4);
        clearing[k] = strength;
      });
      gl.uniform4fv(choice.words, boxes);
      gl.uniform1fv(choice.clearing, clearing);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, canvas.width, canvas.height);
      const type = typing.use();
      show(type.cells, 0, cells.picture);
      show(type.sheet, 1, sheet);
      gl.uniform2f(type.size, canvas.width, canvas.height);
      gl.uniform2f(type.cell, cellWidth, cellHeight);
      gl.uniform1f(type.rows, rows);
      gl.uniform1f(type.solid, colours.ground === null ? 0 : 1);
      gl.uniform3fv(type.ground, rgb(colours.ground ?? "#000000"));
      gl.uniform3fv(type.dark, rgb(colours.dark));
      gl.uniform3fv(type.bright, rgb(colours.bright));
      gl.uniform3fv(type.accentDark, rgb(colours.accentDark));
      gl.uniform3fv(type.accentBright, rgb(colours.accentBright));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
