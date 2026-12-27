import type { Plot } from "./compare";

/** The scales of a plot as HTML, for the page and for its script. */
export function drawTicks({ x, y }: Plot): string {
  // Every other one is left out where there is no room for them all.
  const across = x.map(({ at, text }, index) => {
    const minor = (x.length - index) % 2 === 0;
    return `<span class="x${minor ? " minor" : ""}" style="--at:${at}">${text}</span>`;
  });
  const up = y.map(({ at, text }) => `<span class="y" style="--at:${at}">${text}</span>`);
  return [...up, ...across].join("");
}
