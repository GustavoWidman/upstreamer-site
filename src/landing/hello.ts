/** A real request to the server of this page, with a light through the machine while it is away. */
import { send } from "./asking";
import { one } from "./layout";
import { still } from "./pump";

/** Answered by upstreamer itself and by no file. See `src/upstreamer/fragment.ts`. */
const ADDRESS = "/hello";

const PROTOCOLS: Record<string, string> = { h3: "http/3", h2: "http/2", "http/1.1": "http/1.1" };

interface Reply {
  milliseconds: number;
  /** Empty where the browser keeps it to itself. */
  protocol: string;
  /** What the server wrote, when it is upstreamer. */
  words?: string;
}

async function ask(): Promise<Reply> {
  const address = new URL(`${ADDRESS}?${Math.random().toString(36).slice(2)}`, location.href).href;
  const began = performance.now();
  const response = await fetch(address, { cache: "no-store" });
  const text = await response.text();
  const took = performance.now() - began;
  // The browser may file its own timing a moment later.
  await new Promise((resolve) => setTimeout(resolve, 30));
  const entry = performance.getEntriesByName(address).at(-1) as
    | PerformanceResourceTiming
    | undefined;
  return {
    milliseconds: entry?.duration || took,
    protocol: PROTOCOLS[entry?.nextHopProtocol ?? ""] ?? "",
    words: response.ok && text.startsWith("hello") ? text.trim() : undefined,
  };
}

function tell({ milliseconds, protocol, words }: Reply): string {
  const time = `${milliseconds < 10 ? milliseconds.toFixed(1) : Math.round(milliseconds)} ms`;
  const how = [protocol, time].filter(Boolean).join(", ");
  return words
    ? `“${words}” ${how}.`
    : `answered in ${how}, but not by upstreamer: you see a copy.`;
}

export function setUpHello(changed: () => void): void {
  const button = one("[data-hello]");
  const answer = one("[data-answer]");
  let asking = false;
  button.addEventListener("click", async () => {
    if (asking) return;
    asking = true;
    const reply = ask().then(tell, () => "no answer. is your connection up?");
    if (!still()) {
      await new Promise<void>((resolve) => {
        send(1.6, -3.6, 7, { arrives: resolve });
        changed();
        // Without the machine nothing carries the light.
        setTimeout(resolve, 1000);
      });
    }
    answer.textContent = await reply;
    asking = false;
    changed();
  });
}
