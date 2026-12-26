/** What came back for one request: the status, why, and the headers on both sides. */
import { element, paragraph } from "./elements";
import type { RequestTrace } from "./engine-types";
import type { Running } from "./model";
import { outcomeText, statusText } from "./words";

/** The parts the visitor has unfolded, which stay so for the next answer. */
const unfolded = new Set<string>();

function details(title: string, text: string): HTMLElement {
  const made = element("details", "", element("summary", "", title), element("pre", "", text));
  made.open = unfolded.has(title);
  made.addEventListener("toggle", () => {
    if (made.open) unfolded.add(title);
    else unfolded.delete(title);
  });
  return made;
}

/** The status the client gets, or null when it gets no answer. */
function statusOf({ response, outcome, error }: RequestTrace): number | null {
  if (response) return response.status ?? 200;
  const final = error?.outcome ?? outcome;
  return "status" in final && final.status ? final.status : null;
}

/** The answer as elements. The first of them is the status line. */
export function answerOf(trace: RequestTrace, running: Running): HTMLElement[] {
  const { response, outcome, error } = trace;
  const final = error?.outcome ?? outcome;
  const status = statusOf(trace);
  const bad = status === null || status >= 400;
  const number = element("b", bad ? "bad" : "", status === null ? "no answer" : String(status));
  let text = status === null ? "" : statusText(status);
  if (response?.from === "origin") {
    const tried = outcome.kind === "proxy" ? outcome.attempts : undefined;
    const origin = tried?.findLast((one) => !one.refused)?.origin;
    const name = running.urls.get(origin ?? "")?.replace(/^https?:\/\//, "");
    text += `, from ${name ?? "a pod"}`;
  }
  const parts: HTMLElement[] = [element("p", "status", number, " ", element("span", "", text))];

  const why = outcomeText(outcome);
  if (why) parts.push(paragraph(why, "why"));
  if (final.kind === "files") {
    const path = final.path ?? final.root;
    parts.push(paragraph(final.assumed ? `${path}, if it is there` : path, "why code"));
  }
  if ("body" in final && final.body) parts.push(paragraph(final.body, "why code"));
  if (response) {
    const headers = [
      ...response.headers.map(([header, value]) => `${header}: ${value}`),
      ...response.removes.map((header) => `${header}: removed`),
    ];
    if (headers.length > 0) parts.push(details("headers it adds", headers.join("\n")));
  }
  if (outcome.kind === "proxy" && outcome.upstream && !outcome.failed) {
    parts.push(details("what the origin gets", outcome.upstream.raw.trim()));
  }
  return parts;
}
