/** Colours a config or a request in the three tones the site has for code. */
import type { Format } from "./engine-types";

export type Language = Format | "http";

/** `head` for the lines that divide a file, `key` for names, `mark` for the rest of the syntax. */
type Tone = "head" | "key" | "mark" | "note" | "";

export interface Token {
  text: string;
  tone: Tone;
}

/** A string that goes on over several lines, by the quotes that end it. */
type Open = '"""' | "'''" | undefined;

const STRING = `"(?:[^"\\\\]|\\\\.)*"?|'[^']*'?`;
const RULES: Record<Format, [Tone, string][]> = {
  toml: [
    ["note", `#.*`],
    ["key", `(?:[\\w-]+|${STRING})(?=\\s*(?:\\.\\s*(?:[\\w-]+|"[^"]*"|'[^']*')\\s*)*=)`],
    ["", `${STRING}|[^\\s{}[\\],=.#"']+(?:\\.\\d+)?`],
    ["mark", `[{}[\\],=.]`],
  ],
  json: [
    ["key", `"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)`],
    ["", `${STRING}|[^\\s{}[\\],:"']+`],
    ["mark", `[{}[\\],:]`],
  ],
};
const PATTERNS = {
  toml: compile(RULES.toml),
  json: compile(RULES.json),
};
const HEADER = /^(\s*)(\[\[?[^\]]*\]?\]?)(.*)$/;

function compile(rules: [Tone, string][]) {
  return {
    tones: rules.map(([tone]) => tone),
    pattern: new RegExp(rules.map(([, rule]) => `(${rule})`).join("|"), "g"),
  };
}

function scan(text: string, language: Format): Token[] {
  const { tones, pattern } = PATTERNS[language];
  const tokens: Token[] = [];
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > at) tokens.push({ text: text.slice(at, match.index), tone: "" });
    const which = match.slice(1).findIndex((group) => group !== undefined);
    tokens.push({ text: match[0], tone: tones[which] ?? "" });
    at = match.index + match[0].length;
  }
  if (at < text.length) tokens.push({ text: text.slice(at), tone: "" });
  return tokens;
}

function http(text: string, first: boolean): Token[] {
  const [, name = "", between = "", rest = ""] = (
    first ? /^(\S*)(\s*)(.*)$/ : /^([^:]*:?)(\s*)(.*)$/
  ).exec(text)!;
  return [
    { text: name, tone: first ? "head" : "key" },
    { text: between + rest, tone: "" },
  ];
}

/** Whether a `[` at the start of a line opens a table, and is not inside an array. */
function depthAfter(tokens: Token[], depth: number): number {
  for (const { text, tone } of tokens) {
    if (tone !== "mark") continue;
    if (text === "[" || text === "{") depth += 1;
    if (text === "]" || text === "}") depth -= 1;
  }
  return Math.max(0, depth);
}

/** The tokens of each line. Together they are the text of the line. */
export function highlight(text: string, language: Language): Token[][] {
  let open: Open;
  let depth = 0;
  return text.split("\n").map((line, index) => {
    if (language === "http") return http(line, index === 0);
    let rest = line;
    const tokens: Token[] = [];
    if (open) {
      const end = rest.indexOf(open);
      if (end === -1) return [{ text: line, tone: "" }];
      tokens.push({ text: rest.slice(0, end + 3), tone: "" });
      rest = rest.slice(end + 3);
      open = undefined;
    } else if (language === "toml" && depth === 0) {
      const [, before = "", head, after = ""] = HEADER.exec(rest) ?? [];
      if (head) {
        const spaces: Token[] = before ? [{ text: before, tone: "" }] : [];
        return [...spaces, { text: head, tone: "head" }, ...scan(after, language)];
      }
    }
    if (language === "toml") {
      const start = /("""|''')(?!.*\1)/.exec(rest);
      if (start) {
        open = start[1] as Open;
        tokens.push(...scan(rest.slice(0, start.index), language));
        return [...tokens, { text: rest.slice(start.index), tone: "" }];
      }
    }
    tokens.push(...scan(rest, language));
    depth = depthAfter(tokens, depth);
    return tokens;
  });
}

export const formatOf = (text: string): Format => (/^\s*\{/.test(text) ? "json" : "toml");
