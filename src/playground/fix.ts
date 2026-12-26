/** Finds what a misspelt name was meant to be, among those the compiler says it expected. */
import type { Diagnostic } from "./engine-types";

export interface Fix {
  /** Where the wrong name is, both from 1. */
  line: number;
  column: number;
  wrong: string;
  right: string;
}

/** How many letters have to change, counting two swapped ones as one. */
function distance(a: string, b: string): number {
  const rows = [Array.from({ length: b.length + 1 }, (_, n) => n)];
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let least = Math.min(rows[i - 1]![j]! + 1, row[j - 1]! + 1, rows[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        least = Math.min(least, rows[i - 2]![j - 2]! + 1);
      }
      row.push(least);
    }
    rows.push(row);
  }
  return rows[a.length]![b.length]!;
}

/**
 * Where a name stands. The compiler points at the value of a key it does not know, and at the
 * heading of a TOML table for a key anywhere in it.
 */
function find(
  name: string,
  lines: string[],
  line: number,
  column: number,
): Pick<Fix, "line" | "column"> | undefined {
  const said = lines[line - 1] ?? "";
  const before = said.lastIndexOf(name, column - 1);
  const at = before === -1 ? said.indexOf(name) : before;
  if (at !== -1) return { line, column: at + 1 };
  for (let next = line; next < lines.length && !/^\s*\[/.test(lines[next]!); next += 1) {
    const key = lines[next]!.search(new RegExp(`(?<![\\w-])${name}(?![\\w-])`));
    if (key !== -1) return { line: next + 1, column: key + 1 };
  }
  return undefined;
}

/** `text` is the file the message is about. */
export function fixFor({ message, line, column }: Diagnostic, text: string): Fix | undefined {
  const [, wrong, rest] =
    /^unknown (?:field|variant|key) `([^`]+)`.*?expected (.*)$/s.exec(message) ?? [];
  if (line === null || !wrong || !rest) return undefined;
  // Names are in backticks, or in a list between parentheses.
  const [best] = [...rest.matchAll(/`([^`]+)`|(?<=[(,]\s*)(\w+)(?=[,)])/g)]
    .map(([, quoted, listed]) => quoted ?? listed ?? "")
    .map((right) => ({ right, far: distance(wrong.toLowerCase(), right.toLowerCase()) }))
    .sort((a, b) => a.far - b.far);
  if (!best || best.far > Math.max(1, Math.floor(wrong.length / 3))) return undefined;
  if (!/^[\w-]+$/.test(wrong)) return undefined;
  const place = find(wrong, text.split("\n"), line, column ?? 1);
  return place && { ...place, wrong, right: best.right };
}
