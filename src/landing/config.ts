/**
 * The config of the front page in every state a visitor can bring it to, with what upstreamer says
 * to each. Its own compiler and router answer while the page is built, so no answer is written by
 * hand.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { RequestTrace, StepEvent } from "../../engine/pkg/engine";
import * as engine from "../../engine/pkg/engine";
import { playgroundLink } from "../lib/share";
import { ASKS, type Ask, type Answer, type ConfigState, STEPS, type Step, stateOf } from "./states";

const HEAD = `version = 1
acme.stateDirectory = "/var/lib/upstreamer"
[[sites]]
name = "shop"
hosts = ["shop.example.com"]
tls.acme.email = "ops@example.com"`;

const ROUTES: Record<Step, string> = {
  limit: `[[sites.routes]]
when.path = "/api/*"
limit = { rate = "50/s", key = "{remote_net}" }`,
  proxy: `[[sites.routes]]
when.path = "/api/*"
proxy.balance = "leastRequests"
proxy.to = ["http://app1", "http://app2"]`,
  files: `[[sites.routes]]
files.root = "/srv/shop"`,
};
export const MISSPELT = { right: "balance", wrong: "balence" };

interface Token {
  text: string;
  kind?: "section" | "key";
  /** The part the page can misspell. */
  spelt?: boolean;
}

/** A line in the pieces the page colours: section headings, keys, and the rest. */
function tokens(line: string): Token[] {
  if (line.startsWith("[[")) return [{ text: line, kind: "section" }];
  return line
    .split(/([\w.]+)(?= = )/)
    .filter(Boolean)
    .flatMap((text): Token[] => {
      if (!/^[\w.]+$/.test(text)) return [{ text }];
      if (!text.endsWith(MISSPELT.right)) return [{ text, kind: "key" }];
      const before = text.slice(0, -MISSPELT.right.length);
      return [
        { text: before, kind: "key" },
        { text: MISSPELT.right, kind: "key", spelt: true },
      ];
    });
}
const lines = (text: string): Token[][] => text.split("\n").map(tokens);

/** The whole config as the page prints it, each step a block of its own. */
export const printed = {
  head: lines(HEAD),
  steps: STEPS.map((step) => ({ step, lines: lines(ROUTES[step]) })),
};

const REQUESTS: Record<Exclude<Ask, "flood">, string> = {
  api: "/api/cart",
  file: "/logo.png",
};
const ROOT = "/srv/shop";
/** One more than the limit lets through at once. */
const FLOOD = 51;

function start(): void {
  // Beside the project and not beside this module, which the build moves.
  const module = readFileSync(join(process.cwd(), "engine/pkg/engine_bg.wasm"));
  engine.initSync({ module });
}

function answer(config: string, fitted: Step[], ask: Ask): Answer {
  const path = REQUESTS[ask === "flood" ? "api" : ask];
  const trace = engine.trace(config, "toml", {
    url: `https://shop.example.com${path}`,
    protocol: "h2",
    client: "203.0.113.7",
    files: [`${ROOT}/logo.png`],
  });
  if (!trace.ok) throw new Error(trace.diagnostics.map(({ text }) => text).join("\n"));
  const burst = ask === "flood" && fitted.includes("limit") ? burstOf(config) : undefined;
  if (burst !== undefined && burst !== FLOOD - 1) {
    throw new Error(
      `the page sends ${FLOOD} requests at once, but the limit lets ${burst} through`,
    );
  }
  let all = ask === "flood" ? FLOOD : undefined;
  const steps: Answer["steps"] = [];
  for (const [k, event] of trace.events.entries()) {
    const step = fitted[k];
    if (step === "limit" && burst !== undefined && event.matched) {
      steps.push({
        step,
        says: `${burst} pass, the ${FLOOD}st gets 429`,
        answers: true,
      });
      all = burst;
      continue;
    }
    steps.push({ step, ...told(step, event, trace, all) });
  }
  const answered = steps.some(({ step, answers }) => answers && step !== "limit");
  return {
    steps,
    nobody: answered ? undefined : `no step answers, so upstreamer does: ${statusOf(trace)}`,
  };
}

function told(
  step: Step,
  event: StepEvent,
  trace: RequestTrace,
  all?: number,
): { says: string; answers: boolean } {
  if (!event.matched) return { says: "path does not match, goes on", answers: false };
  const { outcome } = trace;
  if (event.did?.kind === "limit") return { says: "takes a token, goes on", answers: false };
  if (event.did?.kind !== "answer") throw new Error(`the page has no words for what ${step} did`);
  if (outcome.kind === "proxy" && outcome.policy === "leastRequests") {
    const hosts = outcome.candidates?.map(({ url }) => new URL(url).host) ?? [];
    const says = all
      ? `${hosts.join(" and ")} answer all ${all}`
      : `goes to ${hosts.join(" or ")}, the less busy`;
    return { says, answers: true };
  }
  if (outcome.kind === "files" && outcome.failed === null) {
    return { says: `${outcome.path} answers`, answers: true };
  }
  if (outcome.kind === "files" || outcome.kind === "bare") {
    return { says: `no such file in ${ROOT}, ${statusOf(trace)}`, answers: true };
  }
  throw new Error(`the page has no words for the outcome ${JSON.stringify(outcome)}`);
}

function statusOf({ response }: RequestTrace): number {
  if (!response?.status) throw new Error("a trace without a status");
  return response.status;
}

function burstOf(config: string): number {
  const report = engine.inspect(config, "toml");
  if (!report.ok) throw new Error("a config that does not compile has no limits");
  return report.map.limits[0].burst;
}

async function state(fitted: Step[], misspelt: boolean): Promise<ConfigState> {
  let text = [HEAD, ...fitted.map((step) => ROUTES[step])].join("\n");
  if (misspelt) text = text.replace(MISSPELT.right, MISSPELT.wrong);
  text += "\n";
  const report = engine.inspect(text, "toml");
  const link = await playgroundLink(text);
  if (report.ok) {
    if (misspelt) throw new Error("the misspelt config compiles");
    const answers = ASKS.map((ask) => [ask, answer(text, fitted, ask)] as const);
    return {
      text,
      link,
      says: report.summary,
      answers: Object.fromEntries(answers) as Record<Ask, Answer>,
    };
  }
  if (!misspelt) throw new Error(report.diagnostics[0].text);
  const [{ place, message, line, column }] = report.diagnostics;
  if (line === null) throw new Error("the error names no line");
  // The program goes on to list every field a proxy has. The first few make the point.
  const short = message.replace(/^((?:.*?`){8}).*/, "$1, …");
  return { text, link, line, says: `${place}: ${short} (line ${line}, column ${column})` };
}

/** Every state, at the place `stateOf` gives it. */
export async function configStates(): Promise<(ConfigState | null)[]> {
  start();
  const states: (ConfigState | null)[] = [];
  for (let bits = 0; bits < 2 ** STEPS.length; bits++) {
    const fitted = STEPS.filter((_, k) => bits & (1 << k));
    states[stateOf(fitted, false)] = await state(fitted, false);
    states[stateOf(fitted, true)] = fitted.includes("proxy") ? await state(fitted, true) : null;
  }
  return states;
}
