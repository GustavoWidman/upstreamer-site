/** What came back for one request: the status, why, and the headers on both sides. */
import { element, paragraph } from "./elements";
import type { Check, RequestTrace } from "./engine-types";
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

/** The auth servers that were asked, in turn. */
const checksOf = ({ events }: RequestTrace): Check[] =>
  events.flatMap(({ did }) => (did?.kind === "forwardAuth" ? did : []));

/** The answer as elements. The first of them is the status line. */
export function answerOf(trace: RequestTrace, running: Running): HTMLElement[] {
  const { response, outcome, error } = trace;
  const final = error?.outcome ?? outcome;
  const status = statusOf(trace);
  const bad = status === null || status >= 400;
  const number = element("b", bad ? "bad" : "", status === null ? "no answer" : String(status));
  let text = status === null ? "" : statusText(status);
  const checks = checksOf(trace);
  if (response && response.from !== "upstreamer") {
    const tried = outcome.kind === "proxy" ? outcome.attempts : undefined;
    const origin =
      response.from === "auth"
        ? checks.at(-1)?.origin
        : tried?.findLast((one) => !one.refused)?.origin;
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
    const title = response.from === "auth" ? "headers" : "headers it adds";
    if (headers.length > 0) parts.push(details(title, headers.join("\n")));
  }
  for (const { ask, answer } of checks) {
    parts.push(details("what the auth server gets", ask.raw.trim()));
    if (!answer) continue;
    const fields = answer.headers.map(([name, value]) => `${name}: ${value}`);
    parts.push(details("what it answers", [answer.status, ...fields].join("\n")));
  }
  if (outcome.kind === "proxy" && outcome.upstream && !outcome.failed) {
    parts.push(details("what the origin gets", outcome.upstream.raw.trim()));
  }
  return parts;
}
