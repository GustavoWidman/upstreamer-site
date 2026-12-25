/**
 * The TOML of the docs. A guide shows the lines it is about, and the site needs the whole config
 * they belong to: to check it, and to open it in the playground.
 */

/** The keys a config has beside `sites`, as they begin a line. */
const TOP_LEVEL =
  /^(version|workers|listen|http3|timeouts|limits|trustedProxies|acme)\b[\w.]*\s*=|^\[(listen|timeouts|limits|trustedProxies|acme)\]/m;

const SITE = `[[sites]]
name = "example"
hosts = ["example.com"]
`;

const ANY_SITE = /^\[\[sites\]\]/m;
const VERSION = /^version\s*=/m;

/**
 * The whole config an example stands for:
 *
 * - with a `version`, it is one already;
 * - with `[[sites]]` or a top-level key, only the version is missing, and a site if it has none;
 * - anything else is the inside of one site.
 */
export function wholeConfig(example: string): string {
  const text = `${example.trim()}\n`;
  if (VERSION.test(text)) return text;
  if (ANY_SITE.test(text)) return `version = 1\n\n${text}`;
  if (TOP_LEVEL.test(text)) {
    return `version = 1\n${text}\n${SITE}routes = [{ respond = { body = "hello\\n" } }]\n`;
  }
  const routed = /^routes\s*=|^\[\[sites\.routes\]\]/m.test(text);
  return `version = 1\n\n${SITE}${text}${routed ? "" : `routes = [{ proxy = "http://127.0.0.1:3000" }]\n`}`;
}

export interface Example {
  /** The line of the page the example starts on. */
  line: number;
  text: string;
  /** What `check` has to say about it: `error` for the examples that show a mistake. */
  expect: "ok" | "error";
}

/** The TOML examples of a Markdown page. ```` ```toml error ```` marks one that shows a mistake. */
export function examplesOf(markdown: string): Example[] {
  const examples: Example[] = [];
  for (const match of markdown.matchAll(/^```toml([^\n]*)\n([\s\S]*?)^```/gm)) {
    examples.push({
      line: markdown.slice(0, match.index).split("\n").length + 1,
      text: match[2] ?? "",
      expect: /\berror\b/.test(match[1] ?? "") ? "error" : "ok",
    });
  }
  return examples;
}
