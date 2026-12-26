/** Where the stages of the page and their words are, for the machine to stand between them. */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type StageName =
  | "hero"
  | "speed"
  | "threads"
  | "memory"
  | "upgrade"
  | "config"
  | "play"
  | "parts"
  | "here"
  | "end";

export interface Stage {
  name: StageName;
  element: HTMLElement;
  pin: HTMLElement;
  /** The place kept free for the machine, from the corner of the pin. */
  view: Box;
  /** On the page. */
  top: number;
  bottom: number;
  /** How much of the pin does not fit the window. */
  over: number;
  /** The scroll positions between which the stage rests. */
  from: number;
  to: number;
}

/** The place of a text in its stage. A label stands close to its part, which may come near it. */
interface Text extends Box {
  isLabel: boolean;
}

interface Words {
  boxes: Text[];
  top(scroll: number): number;
}

export interface Layout {
  width: number;
  height: number;
  /** The machine and the text stand side by side. */
  wide: boolean;
  stages: Stage[];
  words: Words[];
  stage(name: StageName): Stage;
}

export const all = <E extends HTMLElement = HTMLElement>(
  selector: string,
  within: ParentNode = document,
): E[] => [...within.querySelectorAll<E>(selector)];

export function one<E extends HTMLElement = HTMLElement>(
  selector: string,
  within: ParentNode = document,
): E {
  const found = within.querySelector<E>(selector);
  if (!found) throw new Error(`the page has no ${selector}`);
  return found;
}

/** Where a part of a pin lies in it, whatever the scroll position. */
export function boxIn(pin: HTMLElement, element: HTMLElement): Box {
  const [from, to] = [pin.getBoundingClientRect(), element.getBoundingClientRect()];
  return { x: to.left - from.left, y: to.top - from.top, width: to.width, height: to.height };
}

/** The boxes around the letters themselves, which are narrower than their paragraphs. */
function wordsIn(container: HTMLElement): Text[] {
  const from = container.getBoundingClientRect();
  const range = document.createRange();
  return all("[data-words], [data-label]", container)
    .map((element) => {
      range.selectNodeContents(element);
      const box = range.getBoundingClientRect();
      return {
        x: box.left - from.left,
        y: box.top - from.top,
        width: box.width,
        height: box.height,
        isLabel: element.dataset.label !== undefined,
      };
    })
    .filter(({ width }) => width > 0);
}

/** How far the top of a stage's pin is from the top of the window. */
export function pinTop({ top, bottom, over, pin }: Stage, scroll: number): number {
  return Math.max(top - scroll, Math.min(-over, bottom - pin.offsetHeight - scroll));
}

export function measure(): Layout {
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  // The same conditions as in the stylesheet.
  const wide = width >= 900 && width / height >= 1.15;
  const flowing = height <= 560 && width >= 600;
  const stages = all("[data-stage]").map((element): Stage => {
    const pin = one(".pin", element);
    const over = flowing ? 0 : Math.max(0, pin.offsetHeight - height);
    pin.style.setProperty("--top", `${-over}px`);
    const top = element.getBoundingClientRect().top + window.scrollY;
    const bottom = top + element.offsetHeight;
    return {
      name: element.dataset.stage as StageName,
      element,
      pin,
      view: boxIn(pin, one("[data-view]", pin)),
      top,
      bottom,
      over,
      from: top,
      to: Math.max(top, bottom - Math.max(height, pin.offsetHeight - over)),
    };
  });
  const words = [
    ...stages.map((stage) => ({
      boxes: wordsIn(stage.pin),
      top: (scroll: number) => pinTop(stage, scroll),
    })),
    ...all("[data-pass], .footer").map((element) => {
      const top = element.getBoundingClientRect().top + window.scrollY;
      return { boxes: wordsIn(element), top: (scroll: number) => top - scroll };
    }),
  ];
  return {
    width,
    height,
    wide,
    stages,
    words,
    stage(name) {
      const found = stages.find((stage) => stage.name === name);
      if (!found) throw new Error(`the page has no stage ${name}`);
      return found;
    },
  };
}

export interface Place {
  /** The stage the page rests at or leaves. */
  stage: Stage;
  /** The one it goes to, and how far it has come, from 0 to 1. */
  next?: Stage;
  way: number;
}

export function placeOf({ stages }: Layout, scroll: number): Place {
  let k = 0;
  while (k < stages.length - 1 && scroll >= stages[k + 1].from) k++;
  const [stage, next] = [stages[k], stages.at(k + 1)];
  if (!next || scroll <= stage.to) return { stage, next, way: 0 };
  return { stage, next, way: (scroll - stage.to) / Math.max(1, next.from - stage.to) };
}
