/**
 * The course of a request: which steps it runs, which buckets it takes from, where it is sent,
 * and what the client gets when a step refuses it. All of it is the engine's answer. What one
 * trace cannot say, because it depends on other requests, is left open for the traffic model.
 */
import type {
  CacheOutcome,
  Format,
  Includes,
  Limit,
  RequestTrace,
  Step,
  StepEvent,
  Trace,
  TraceRequest,
} from "./engine-types";

import { kindOf } from "./kinds";

/** The part of the engine that follows requests. */
export interface Tracer {
  trace(text: string, format: Format, request: TraceRequest, includes?: Includes): Trace;
  convert(text: string, from: Format): { text: string } | { error: string };
}

export interface Config {
  text: string;
  format: Format;
  includes: Includes;
}

/** A response, and the steps of the error route that made it. */
export interface Answer {
  status: number;
  passes: string[];
}

/** What auth servers here answer: the request may go on, or one of two ways to say no. */
export const VERDICTS = [200, 401, 302];
/** What a client gets for a check that the server does not answer. */
export const UNANSWERED = 502;

/** An auth server that decides whether the request goes on. */
export interface Asking {
  origin: string;
  /** What the client gets when it does not, by the status that the check came to. */
  answers: Record<number, Answer>;
}

export interface Pass {
  step: string;
  check?: Asking;
  /** Whether it ends the request, whatever others do. */
  refuses?: true;
  /** The bucket it takes a token from, where the step has one and the request a key for it. */
  bucket?: { limit: string; key: string };
}

export type End =
  | {
      kind: "answer";
      answer: Answer;
      /** No step answered: the request ran through all of them. */
      unanswered: boolean;
    }
  | {
      kind: "proxy";
      step: string;
      /** Null when the step names one origin. */
      pool: string | null;
      origin: string | null;
      /** The origins a `hash` key prefers, best first. */
      preferred: string[];
      /** The last origin tried refused the connection. */
      unreachable: Answer;
      /** The pool had no origin to pick. */
      nobody: Answer;
      /** What the cache of the step makes of the request. Null without one. */
      cache: CacheOutcome | null;
      /** The {@link CacheOutcome.url} whose stored responses it removes. */
      invalidates: string | null;
    };

export interface Course {
  site: string;
  /** The steps that run, in order, without the one that ends the course. */
  passes: Pass[];
  /** By step with a bucket: what a client gets when there is no token for it. */
  refused: Record<string, Answer>;
  end: End;
  /** Whether a failed attempt may be made again: the method is idempotent. */
  replayable: boolean;
}

const IDEMPOTENT = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE", "TRACE"]);

const ran = (events: StepEvent[]) => events.filter((event) => event.matched);

/** The document with the action of one step replaced by `error`, as JSON. */
function failing(json: string, pointer: string, action: string, status: number): string {
  const document: unknown = JSON.parse(json);
  let at = document as Record<string, unknown>;
  for (const key of pointer.split("/").slice(1)) {
    at = at[key.replaceAll("~1", "/").replaceAll("~0", "~")] as Record<string, unknown>;
  }
  delete at[action];
  at.error = status;
  return JSON.stringify(document);
}

export class Courses {
  private json: string | undefined;

  constructor(
    private readonly engine: Tracer,
    private readonly config: Config,
    /** Where the steps are written, by id. */
    private readonly steps: ReadonlyMap<string, Step>,
    private readonly limits: readonly Limit[],
  ) {}

  private trace(request: TraceRequest): RequestTrace | undefined {
    const { text, format, includes } = this.config;
    const trace = this.engine.trace(text, format, request, includes);
    return trace.ok ? trace : undefined;
  }

  private toJson(text: string, from: Format): string {
    if (from === "json") return text;
    const converted = this.engine.convert(text, from);
    return "text" in converted ? converted.text : "{}";
  }

  /** What the client gets when `step` ends the request with `status`. */
  private whenFailing(step: string, status: number, request: TraceRequest): Answer {
    const bare = { status, passes: [] };
    const written = this.steps.get(step);
    if (!written?.pointer) return bare;
    const { text, includes } = this.config;
    this.json ??= this.toJson(text, this.config.format);
    let config: Config = { text: this.json, format: "json", includes };
    const { kind } = written.action;
    try {
      if (written.file) {
        const path = written.file;
        const from = path.endsWith(".json") ? "json" : "toml";
        const changed = failing(
          this.toJson(includes[path] ?? "", from),
          written.pointer,
          kind,
          status,
        );
        const back = from === "json" ? { text: changed } : this.engine.convert(changed, "json");
        if (!("text" in back)) return bare;
        config = { ...config, includes: { ...includes, [path]: back.text } };
      } else {
        config.text = failing(this.json, written.pointer, kind, status);
      }
    } catch {
      return bare;
    }
    const trace = this.engine.trace(config.text, "json", request, config.includes);
    return trace.ok ? answerOf(trace, status) : bare;
  }

  /** What the client gets when `step` asks an auth server that answers something else. */
  private whenAsked(step: string, origin: string, request: TraceRequest): Asking {
    const answer = (status: number, change: Partial<TraceRequest>): [number, Answer] => {
      const trace = this.trace({ ...request, ...change });
      const ended = trace && ran(trace.events).at(-1)?.step === step;
      return [status, ended ? answerOf(trace, status) : { status, passes: [] }];
    };
    const denied = VERDICTS.slice(1).map((status) =>
      answer(status, { auth: { [origin]: status } }),
    );
    const answers = Object.fromEntries([...denied, answer(UNANSWERED, { down: [origin] })]);
    return { origin, answers };
  }

  /** The origins a hashed key goes to, as each one before is taken away. */
  private preferred(request: TraceRequest): string[] {
    const order: string[] = [];
    for (;;) {
      const trace = this.trace({ ...request, down: order });
      const outcome = trace?.outcome;
      if (outcome?.kind !== "proxy" || outcome.key === "") return order;
      const next =
        outcome.attempts?.findLast((attempt) => !attempt.refused)?.origin ?? outcome.origin;
      if (!next || order.includes(next)) return order;
      order.push(next);
    }
  }

  /** The course of a request, or `undefined` when it never gets to a site. */
  of(request: TraceRequest): Course | undefined {
    const trace = this.trace({ ...request, down: [] });
    if (!trace?.site) return undefined;
    const refused: Course["refused"] = {};
    const passes = ran(trace.events).map((event): Pass => {
      const { step, did } = event;
      if (did?.kind === "forwardAuth") {
        return { step, check: this.whenAsked(step, did.origin, request) };
      }
      const { gate } = kindOf(this.steps.get(step)?.action);
      const stop =
        did &&
        gate?.(
          did,
          this.limits.find((one) => one.step === step),
        );
      if (!stop) return did?.refused === undefined ? { step } : { step, refuses: true };
      refused[step] = this.whenFailing(step, stop.status, request);
      return { step, bucket: stop.bucket };
    });
    const { outcome } = trace;
    const course = {
      site: trace.site.id,
      passes,
      refused,
      replayable: IDEMPOTENT.has(request.method ?? "GET"),
    };
    if (outcome.kind !== "proxy" || !outcome.upstream) {
      const unanswered = outcome.kind === "noStep";
      return { ...course, end: { kind: "answer", answer: answerOf(trace), unanswered } };
    }
    passes.pop();
    const { step } = outcome;
    return {
      ...course,
      end: {
        kind: "proxy",
        step,
        pool: outcome.pool ?? null,
        origin: outcome.pool ? null : (outcome.origin ?? null),
        preferred: outcome.policy === "hash" ? this.preferred(request) : [],
        unreachable: this.whenFailing(step, 502, request),
        nobody: this.whenFailing(step, 503, request),
        cache: outcome.cache,
        invalidates: outcome.invalidates,
      },
    };
  }
}

function answerOf(trace: RequestTrace, fallback = 200): Answer {
  return {
    status: trace.response?.status ?? fallback,
    passes: ran(trace.error?.events ?? []).map((event) => event.step),
  };
}
