/**
 * The rows of a site: what each step is, where its part of the drawing goes, and what it does with
 * the requests. They are the drawing in words, for everyone and for a screen reader.
 */
import type { Drawing, Layout, PartSlot, WheelSlot } from "./drawing";
import { button, element, write } from "./elements";
import { cacheOf, kindOf } from "./kinds";
import type { Row, Running, SiteView, Wheel } from "./model";
import { intake as bell } from "./solids";
import { listenerText, matcherText, rowText } from "./words";

export const INTAKE = "intake";

/** The most wheels of a step for each size they are drawn in, largest first. */
const SIZES = [3, 6, Infinity];

export type Standing = "ran" | "passed" | "ahead" | "";

interface Hung {
  item: HTMLElement;
  button: HTMLButtonElement;
  /** Where the wheel is drawn. */
  disc: HTMLElement;
  name: HTMLElement;
  live: HTMLElement;
}

interface Shown {
  item: HTMLElement;
  part: HTMLElement;
  main: HTMLButtonElement;
  live: HTMLElement;
  why: HTMLElement;
  /** What the cache of the step answers, or how its auth server decides. */
  kept: HTMLElement;
  numbers: HTMLElement;
  purge: HTMLButtonElement;
  row: Row;
  wheels: Map<string, Hung>;
}

interface Events {
  /** A row is pointed at, or none. */
  point(row: Row | undefined): void;
  press(row: Row): void;
  /** A wheel is pressed. */
  turn(wheel: Wheel): void;
  /** The cache is to be emptied. */
  purge(): void;
}

/** What tells wheels apart: their hosts, or their ports where they are on one host. */
function shortNames(wheels: Wheel[]): string[] {
  const parts = wheels.map(({ name }) => /^(.*?)(:\d+)?$/.exec(name)!);
  const same = (n: number) => parts.every((part) => part[n] === parts[0]![n]);
  if (wheels.length < 2) return wheels.map(({ name }) => name);
  if (same(2)) return parts.map((part) => part[1]!);
  return same(1) ? parts.map((part) => part[2] ?? part[1]!) : wheels.map(({ name }) => name);
}

export class Shaft {
  private readonly shown = new Map<string, Shown>();
  private readonly intake: HTMLElement;
  private readonly intakePart = element("span", "part");
  private site: SiteView | undefined;

  constructor(
    /** The scrolling box. */
    readonly box: HTMLElement,
    private readonly list: HTMLElement,
    private readonly drawing: Drawing,
    private readonly events: Events,
  ) {
    this.intake = element(
      "li",
      "row intake",
      this.intakePart,
      element("div", "words", element("div", "main")),
    );
    list.append(this.intake);
    new ResizeObserver(() => this.measure()).observe(list);
    list.addEventListener("pointerover", (event) => this.pointed(event));
    list.addEventListener("pointerleave", () => events.point(undefined));
    list.addEventListener("focusin", (event) => this.pointed(event));
    list.addEventListener("focusout", () => events.point(undefined));
  }

  private pointed(event: Event): void {
    if (event instanceof PointerEvent && event.pointerType === "touch") return;
    const item = event.target instanceof Element ? event.target.closest("[data-key]") : null;
    this.events.point(this.shown.get(item?.getAttribute("data-key") ?? "")?.row);
  }

  /** Shows a site. Rows that were there stay, with their focus. */
  render(running: Running, view: SiteView): void {
    this.site = view;
    const { site, rows } = view;
    const names = element("b", "", site.hosts[0] ?? "");
    const more = site.hosts.length - 1;
    const hosts = more > 0 ? [names, element("span", "label", ` +${more}`)] : [names];
    this.intake
      .querySelector(".main")!
      .replaceChildren(
        element("span", "name", ...hosts),
        element("span", "why", listenerText(site, running.map.listeners)),
      );
    this.list.style.setProperty("--count", String(rows.length + 1));
    const keys = new Set(rows.map((row) => row.key));
    for (const [key, { item }] of this.shown) {
      if (keys.has(key)) continue;
      item.remove();
      this.shown.delete(key);
    }
    let before: Element = this.intake;
    for (const row of rows) {
      const shown = this.shown.get(row.key) ?? this.make(row);
      this.update(shown, row);
      if (before.nextElementSibling !== shown.item) before.after(shown.item);
      before = shown.item;
    }
    this.measure();
  }

  private make(row: Row): Shown {
    const part = element("span", "part");
    const why = element("span", "why");
    const numbers = element("span", "numbers");
    const purge = button("purge", () => this.events.purge());
    purge.className = "purge";
    purge.title = "upstreamer purge --all";
    const kept = element("div", "kept", numbers, purge);
    const main = element("button", "main", element("span", "name"), why);
    main.type = "button";
    const live = element("span", "live");
    const item = element("li", "row", part, element("div", "words", main, kept), live);
    item.dataset.key = row.key;
    const wheels = new Map<string, Hung>();
    const shown: Shown = { item, part, main, live, why, kept, numbers, purge, row, wheels };
    main.addEventListener("click", () => this.events.press(shown.row));
    this.shown.set(row.key, shown);
    return shown;
  }

  private update(shown: Shown, row: Row): void {
    shown.row = row;
    const { item, main, why, kept, purge } = shown;
    const cache = cacheOf(row.step.action);
    kept.hidden = !cache && row.step.action.kind !== "forwardAuth";
    // The origins here answer 200, so without a time for it there is never anything to remove.
    purge.hidden = !cache?.ttl[200];
    const { name: called, label } = rowText(row);
    const codes = row.error?.statuses.join(", ") || "any error";
    item.style.setProperty("--depth", String(row.depth));
    item.classList.toggle("opens", row.opens);
    item.classList.toggle("never", row.step.never);
    if (row.opens) item.dataset.on = `on ${codes}`;
    else delete item.dataset.on;
    const name = element("span", "name", element("b", "", called));
    if (label) name.append(" ", element("span", "label", label));
    if (main.firstElementChild!.innerHTML !== name.innerHTML)
      main.firstElementChild!.replaceWith(name);
    why.dataset.when = row.step.when ? matcherText(row.step.when) : "";
    if (!item.dataset.standing) write(why, why.dataset.when);
    this.wheels(shown, row);
  }

  private wheels(shown: Shown, row: Row): void {
    const { item, wheels } = shown;
    let list = item.querySelector<HTMLElement>(".wheels");
    if (row.wheels.length === 0) {
      list?.remove();
      wheels.clear();
      return;
    }
    if (!list) item.append((list = element("ul", "wheels")));
    list.setAttribute("role", "list");
    const size = SIZES.findIndex((most) => row.wheels.length <= most);
    list.dataset.size = String(size);
    const keys = new Set(row.wheels.map((wheel) => wheel.key));
    for (const [key, wheel] of wheels) {
      if (keys.has(key)) continue;
      wheel.item.remove();
      wheels.delete(key);
    }
    const names = shortNames(row.wheels);
    row.wheels.forEach((wheel, n) => {
      let one = wheels.get(wheel.key);
      if (!one) {
        const [disc, name, live] = [
          element("span", "disc"),
          element("code"),
          element("span", "live"),
        ];
        const button = element("button", "", disc, name, live);
        button.type = "button";
        one = { item: element("li", "wheel", button), button, disc, name, live };
        wheels.set(wheel.key, one);
      }
      one.button.onclick = () => this.events.turn(wheel);
      const weight = wheel.weight === 1 ? "" : ` ×${wheel.weight}`;
      write(one.name, names[n]! + weight);
      one.button.title = wheel.name;
      if (list.children[n] !== one.item) list.insertBefore(one.item, list.children[n] ?? null);
    });
  }

  /** Reads where the rows are and tells the drawing. */
  measure(): void {
    if (!this.site) return;
    const { list } = this;
    const from = list.getBoundingClientRect();
    if (from.width === 0) return;
    const middle = (node: Element) => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return { x: left - from.left + width / 2, y: top - from.top + height / 2, width, height };
    };
    const intake = middle(this.intakePart);
    const { x } = intake;
    const parts: PartSlot[] = [{ key: INTAKE, shape: bell, depth: 0, x, y: intake.y }];
    const wheels: WheelSlot[] = [];
    let pitch = Infinity;
    for (const row of this.site.rows) {
      const shown = this.shown.get(row.key)!;
      const hung = [...shown.wheels].map(([key, { disc }]): WheelSlot => {
        const at = middle(disc);
        return { key, x: at.x, y: at.y, radius: at.height / 2 };
      });
      wheels.push(...hung);
      // The axle of the wheels comes out of the part.
      const y = hung[0]?.y ?? middle(shown.part).y;
      pitch = Math.min(pitch, y - parts.at(-1)!.y);
      const { shape } = kindOf(row.step.action);
      parts.push({ key: row.key, shape, depth: row.depth, x, y });
    }
    const layout: Layout = {
      parts,
      wheels,
      bottom: Math.max(from.height - 14, parts.at(-1)!.y),
      pitch: Number.isFinite(pitch) ? pitch : 90,
      width: intake.width,
    };
    this.drawing.place(layout);
  }

  /** Lights the row of a step and dims the others, or lights all of them. */
  light(key: string | undefined, show = false): void {
    this.list.classList.toggle("choosing", key !== undefined);
    for (const [name, { item }] of this.shown) item.classList.toggle("lit", name === key);
    const lit = key === undefined ? undefined : this.shown.get(key);
    if (lit && show) this.show(lit.item);
  }

  private show(item: HTMLElement): void {
    const { box } = this;
    const [view, at] = [box.getBoundingClientRect(), item.getBoundingClientRect()];
    if (at.top >= view.top && at.bottom <= view.bottom) return;
    // A row that does not fit shows its end, where its origins are.
    const middle = Math.max(at.top + at.height / 2, at.bottom - view.height / 2);
    const top = box.scrollTop + middle - view.top - view.height / 2;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo({ top, behavior: still ? "instant" : "smooth" });
  }

  /** Marks the row the caret is in, and shows it. */
  mark(key: string | undefined): void {
    for (const [name, { item }] of this.shown) item.classList.toggle("here", name === key);
    const marked = this.shown.get(key ?? "");
    if (marked) this.show(marked.item);
  }

  /** Says what a request met at each step. */
  tell(key: string, standing: Standing, why: string): void {
    const shown = this.shown.get(key);
    if (!shown) return;
    shown.item.dataset.standing = standing;
    write(shown.why, why || shown.why.dataset.when || "");
    if (standing === "ran") this.show(shown.item);
  }

  /** Says how many requests a step takes and refuses. */
  count(key: string, text: string, refused: string): void {
    const shown = this.shown.get(key);
    if (!shown) return;
    delete shown.item.dataset.standing;
    write(shown.why, shown.why.dataset.when ?? "");
    const html = refused ? `<span>${text}</span><em>${refused}</em>` : `<span>${text}</span>`;
    if (shown.live.innerHTML !== html) shown.live.innerHTML = html;
  }

  /** Says a second line of numbers under the words of a step, the second of them in coral. */
  countKept(key: string, hit: string, stale: string): void {
    const shown = this.shown.get(key);
    if (!shown) return;
    const html = `${hit && `<span>${hit}</span>`}${stale && `<em>${stale}</em>`}`;
    if (shown.numbers.innerHTML !== html) shown.numbers.innerHTML = html;
  }

  countWheel(row: string, wheel: string, text: string, state: string): void {
    const shown = this.shown.get(row)?.wheels.get(wheel);
    if (!shown) return;
    write(shown.live, text);
    shown.item.dataset.state = state;
    shown.button.setAttribute("aria-label", `${shown.button.title}, ${state}`);
  }
}
