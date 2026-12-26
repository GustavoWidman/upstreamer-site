/** Finds what a misspelt name was meant to be, among those the compiler says it expected. */
import type { Diagnostic } from "./engine-types";

export interface Fix {
  /** Where in its line the wrong name is, from 1. */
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

/** `line` is the text the message is about. The compiler points at the value of a key it does not know. */
export function fixFor({ message, column }: Diagnostic, line: string): Fix | undefined {
  const [, wrong, rest] =
    /^unknown (?:field|variant|key) `([^`]+)`.*?expected (.*)$/s.exec(message) ?? [];
  if (!wrong || !rest) return undefined;
  // Names are in backticks, or in a list between parentheses.
  const [best] = [...rest.matchAll(/`([^`]+)`|(?<=[(,]\s*)(\w+)(?=[,)])/g)]
    .map(([, quoted, listed]) => quoted ?? listed ?? "")
    .map((right) => ({ right, far: distance(wrong.toLowerCase(), right.toLowerCase()) }))
    .sort((a, b) => a.far - b.far);
  if (!best || best.far > Math.max(1, Math.floor(wrong.length / 3))) return undefined;
  const before = line.lastIndexOf(wrong, (column ?? 1) - 1);
  const at = before === -1 ? line.indexOf(wrong) : before;
  return at === -1 ? undefined : { column: at + 1, wrong, right: best.right };
}
