/** Which page of the docs tells about the thing a line of a config is about. */
import { kindOf } from "./kinds";
import type { Row } from "./model";
import { type Page, PAGES } from "./pages";

/** Keys that have a page of their own, wherever they are written. */
const KEYS: [RegExp, Page][] = [
  [/\b(tls|acme|hsts|http3)\b/, PAGES.https],
  [/\btrustedProxies\b/, PAGES.cdn],
  [/\baccessLog\b/, PAGES.observe],
  [/\b(cache|ttl|staleWhileRevalidate|staleIfError|maxObject|slice|statusHeader)\b/, PAGES.cache],
  [/\b(forwardAuth|copyHeaders|denied)\b/, PAGES.auth],
  [/\b(basicAuth|usersFile|userHeader|forwardAuthorization|realm)\b/, PAGES.login],
  [/\b(balance|retries|failStatuses|health|weight)\b/, PAGES.balance],
  [/\bkubernetes\b/, PAGES.kubernetes],
  [/\[\[?sites\.errors/, PAGES.errors],
];

function ofRow({ step, error, wheels }: Row): Page {
  if (wheels.some((wheel) => wheel.name.startsWith("pod "))) return PAGES.kubernetes;
  const { page } = kindOf(step.action);
  if (wheels.length > 1 && page !== PAGES.cache) return PAGES.balance;
  return error && wheels.length === 0 ? PAGES.errors : page;
}

/** The page for a line, from the step it is in and the key it sets. */
export function guide(line: string, row: Row | undefined): Page {
  const written = line.replace(/#.*$/, "").replaceAll(/"[^"]*"/g, "");
  const key = KEYS.find(([pattern]) => pattern.test(written));
  if (key) return key[1];
  if (row) return ofRow(row);
  return /\[\[sites\]\]|\b(name|hosts)\b/.test(written) ? PAGES.routes : PAGES.config;
}
