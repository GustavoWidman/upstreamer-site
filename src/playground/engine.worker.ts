/** Runs upstreamer's compiler and router beside the page, so that typing never waits for them. */
import init, { convert, inspect, trace } from "../../engine/pkg/engine";
import module from "../../engine/pkg/engine_bg.wasm?url";
import { Courses, type Config, type Course } from "./course";
import type { Format, Report, Step, Trace, TraceRequest } from "./engine-types";

/** What the page may ask for. */
export interface Calls {
  inspect(config: Config): Report;
  trace(config: Config, request: TraceRequest): Trace;
  /** The course of each request, or null for one that no site takes. */
  courses(config: Config, requests: TraceRequest[]): (Course | null)[];
  convert(text: string, from: Format): { text: string } | { error: string };
}

export interface Asked {
  id: number;
  call: keyof Calls;
  args: unknown[];
}
export type Answered = { id: number; value: unknown } | { id: number; error: string };

const calls: Calls = {
  inspect: ({ text, format, includes }) => inspect(text, format, includes),
  trace: ({ text, format, includes }, request) => trace(text, format, request, includes),
  convert,
  courses(config, requests) {
    const report = inspect(config.text, config.format, config.includes);
    if (!report.ok) return requests.map(() => null);
    const steps = new Map<string, Step>();
    const add = (step: Step): void => {
      steps.set(step.id, step);
      step.steps.forEach(add);
    };
    for (const site of report.map.sites) {
      site.steps.forEach(add);
      for (const error of site.errors) error.steps.forEach(add);
    }
    const courses = new Courses({ trace, convert }, config, steps, report.map.limits);
    return requests.map((request) => courses.of(request) ?? null);
  },
};

const ready = init({ module_or_path: module });

self.addEventListener("message", async ({ data }: MessageEvent<Asked>) => {
  const { id, call, args } = data;
  let answer: Answered;
  try {
    await ready;
    const value = (calls[call] as (...args: unknown[]) => unknown)(...args);
    answer = { id, value };
  } catch (error) {
    answer = { id, error: String(error) };
  }
  self.postMessage(answer);
});
