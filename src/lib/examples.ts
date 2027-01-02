/**
 * The TOML of the docs. A guide shows the lines it is about, and the site needs the whole config
 * they belong to: to check it, and to open it in the playground.
 */

/** The keys a config has beside `sites`. */
const TOP_LEVEL = "version|workers|listen|http3|timeouts|limits|trustedProxies|acme";
const TOP_LEVEL_KEY = new RegExp(`^(${TOP_LEVEL})\\b[\\w.]*\\s*=`, "m");
const TOP_LEVEL_TABLE = new RegExp(`^\\[(${TOP_LEVEL})\\]`, "m");

/** Whether an example sets a top-level key. A bare key is one only before the first table header. */
function setsTopLevel(text: string): boolean {
  const header = text.search(/^\[/m);
  const bare = header === -1 ? text : text.slice(0, header);
  return TOP_LEVEL_KEY.test(bare) || TOP_LEVEL_TABLE.test(text);
}

const SITE = `[[sites]]
name = "example"
hosts = ["example.com"]
`;

const SITE_OR_FORWARD = /^\[\[(sites|forwards)\]\]/m;
const VERSION = /^version\s*=/m;

/**
 * The whole config an example stands for:
 *
 * - with a `version`, it is one already;
 * - with `[[sites]]` or `[[forwards]]`, only the version is missing;
 * - with a top-level key, the version and a site are;
 * - anything else is the inside of one site.
 */
export function wholeConfig(example: string): string {
  const text = `${example.trim()}\n`;
  if (VERSION.test(text)) return text;
  if (SITE_OR_FORWARD.test(text)) return `version = 1\n\n${text}`;
  if (setsTopLevel(text)) {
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
  for (const match of markdown.matchAll(/^( *)```toml([^\n]*)\n([\s\S]*?)^\1```/gm)) {
    const [, indent = "", meta = "", text = ""] = match;
    examples.push({
      line: markdown.slice(0, match.index).split("\n").length + 1,
      text: text.replaceAll(new RegExp(`^${indent}`, "gm"), ""),
      expect: /\berror\b/.test(meta) ? "error" : "ok",
    });
  }
  return examples;
}
