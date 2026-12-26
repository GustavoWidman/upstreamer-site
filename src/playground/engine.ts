/**
 * The engine, from the page's side. A trap leaves a WebAssembly module in no state to go on, so
 * the worker is replaced after any failure and the next call starts afresh.
 */
import type { Answered, Asked, Calls } from "./engine.worker";

type Settle = { resolve(value: unknown): void; reject(error: Error): void };

let worker: Worker | undefined;
let count = 0;
const waiting = new Map<number, Settle>();

function fail(message: string): void {
  worker?.terminate();
  worker = undefined;
  for (const { reject } of waiting.values()) reject(new Error(message));
  waiting.clear();
}

function start(): Worker {
  const made = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  made.addEventListener("message", ({ data }: MessageEvent<Answered>) => {
    if ("error" in data) return fail(data.error);
    waiting.get(data.id)?.resolve(data.value);
    waiting.delete(data.id);
  });
  made.addEventListener("error", (event) => fail(event.message || "the engine did not load"));
  return made;
}

/** Calls the engine. Fails when it could not be loaded, or broke on the way. */
export function ask<C extends keyof Calls>(
  call: C,
  ...args: Parameters<Calls[C]>
): Promise<ReturnType<Calls[C]>> {
  worker ??= start();
  const id = (count += 1);
  const asked: Asked = { id, call, args };
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as Settle["resolve"], reject });
    worker!.postMessage(asked);
  });
}
