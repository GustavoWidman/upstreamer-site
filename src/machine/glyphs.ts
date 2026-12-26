/** The characters the machine is drawn with, and where in its cell each one has its ink. */

const CHARACTERS =
  " .'`,:;-_~^\"!|/\\()[]{}<>+=*?%#&@$iljtfrcvxzsnuoeawmkIJLTYVUCXZAHKNDOQGRBMW0123456789";
export const COUNT = CHARACTERS.length;

const FAMILY = "iosevka";
const WEIGHT = 500;

/** Waits for the font: a sheet made before it arrives would keep the characters of another one. */
export const loadFont = (): Promise<unknown> =>
  document.fonts.load(`${WEIGHT} 16px ${FAMILY}`, CHARACTERS);

export interface Sheet {
  width: number;
  height: number;
  /** One byte of ink for each pixel, the characters side by side. */
  ink: Uint8Array;
  /**
   * How much ink each character has in six places of its cell, two across and three up from the
   * bottom, as two rows of `COUNT` texels with three places each. One is the most any has.
   */
  shapes: Float32Array;
}

export function drawSheet(cellWidth: number, cellHeight: number): Sheet {
  const canvas = document.createElement("canvas");
  canvas.width = cellWidth * COUNT;
  canvas.height = cellHeight;
  const pen = canvas.getContext("2d", { willReadFrequently: true });
  if (!pen) throw new Error("no canvas to draw characters on");
  pen.fillRect(0, 0, canvas.width, cellHeight);
  pen.fillStyle = "#fff";
  pen.font = `${WEIGHT} 100px ${FAMILY}`;
  const size = (cellWidth * 100) / pen.measureText("M").width;
  pen.font = `${WEIGHT} ${size}px ${FAMILY}`;
  pen.textAlign = "center";
  const baseline = Math.round(cellHeight * 0.5 + size * 0.36);
  for (let k = 0; k < COUNT; k++) {
    pen.save();
    pen.beginPath();
    pen.rect(k * cellWidth, 0, cellWidth, cellHeight);
    pen.clip();
    pen.fillText(CHARACTERS[k], (k + 0.5) * cellWidth, baseline);
    pen.restore();
  }
  const pixels = pen.getImageData(0, 0, canvas.width, cellHeight).data;
  const ink = new Uint8Array(canvas.width * cellHeight);
  for (let k = 0; k < ink.length; k++) ink[k] = pixels[k * 4];

  const covered = new Float32Array(COUNT * 6);
  const most = new Float32Array(6);
  for (let k = 0; k < COUNT; k++) {
    const sum = new Float32Array(6);
    const area = new Float32Array(6);
    for (let y = 0; y < cellHeight; y++) {
      for (let x = 0; x < cellWidth; x++) {
        const across = Math.floor((x * 2) / cellWidth);
        const up = Math.floor(((cellHeight - 1 - y) * 3) / cellHeight);
        area[across + 2 * up] += 255;
        sum[across + 2 * up] += ink[y * canvas.width + k * cellWidth + x];
      }
    }
    for (let place = 0; place < 6; place++) {
      covered[k * 6 + place] = sum[place] / area[place];
      most[place] = Math.max(most[place], sum[place] / area[place]);
    }
  }
  // Ink is thin at the top and the bottom of a cell. Measuring each place partly against its own
  // best makes up for that.
  const best = Math.max(...most);
  const shapes = new Float32Array(COUNT * 2 * 4);
  for (let k = 0; k < COUNT; k++) {
    for (let place = 0; place < 6; place++) {
      const texel = (place < 3 ? 0 : COUNT) + k;
      shapes[texel * 4 + (place % 3)] = Math.min(
        1,
        covered[k * 6 + place] / (most[place] * 0.55 + best * 0.45),
      );
    }
  }
  return { width: canvas.width, height: cellHeight, ink, shapes };
}
