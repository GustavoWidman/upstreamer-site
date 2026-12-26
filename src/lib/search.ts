/** The search of the docs: what the index holds, and how it is looked through in the browser. */

/** A stretch of a page: a section, or one key of a reference table. */
export interface Entry {
  url: string;
  /** The title of the page. */
  page: string;
  /** The heading of the section, or the key. */
  name: string;
  isKey: boolean;
  text: string;
}

export interface Hit {
  entry: Entry;
  /** The piece of the text around the first match. */
  excerpt: string;
}

const ENTITIES: Record<string, string> = {
  "&#x26;": "&",
  "&amp;": "&",
  "&#x3C;": "<",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function plain(html: string): string {
  return html
    .replaceAll(/<svg[\s\S]*?<\/svg>|<figcaption>[\s\S]*?<\/figcaption>/g, " ")
    .replaceAll(/<\/(?:p|li|td|th|tr|pre|h\d)>/g, " ")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll(/&(?:#x?[0-9a-f]+|[a-z]+);/gi, (entity) => ENTITIES[entity] ?? entity)
    .replaceAll(/\s+/g, " ")
    .trim();
}

/** The words of a stretch of a page, its code after its prose. Nobody searches for a measurement. */
function wordsOf(html: string): string {
  const code: string[] = [];
  const prose = html
    .replaceAll(/<div class="table figures">[\s\S]*?<\/div>/g, " ")
    .replaceAll(/<pre[\s\S]*?<\/pre>/g, (block) => {
      code.push(plain(block));
      return " ";
    });
  return [plain(prose), ...code].filter(Boolean).join(" ");
}

/** Cuts a rendered page into entries, at its headings and at the keys of its tables. */
export function entriesOf(html: string, page: { url: string; title: string; summary: string }) {
  const entries: Entry[] = [];
  const parts = html.split(/(?=<h[23] id=")|(?=<tr id=")/);
  const [opening = "", ...rest] = parts;
  const add = (url: string, name: string, isKey: boolean, text: string) =>
    entries.push({ url, page: page.title, name, isKey, text });
  add(page.url, page.title, false, `${page.summary} ${wordsOf(opening)}`);
  for (const part of rest) {
    const id = /^<\w+ id="([^"]+)"/.exec(part)?.[1] ?? "";
    if (part.startsWith("<tr")) {
      const [row = ""] = part.split("</tr>");
      const [name = "", ...cells] = row.split("</td>").map(plain);
      add(`${page.url}#${id}`, name, true, cells.filter(Boolean).join(". "));
    } else {
      const [heading = "", text = ""] = part.split(/<\/h[23]>/);
      const words = wordsOf(text);
      if (words) add(`${page.url}#${id}`, plain(heading), false, words);
    }
  }
  return entries;
}

/** How well an entry answers a word, or 0 when the word is not in it. */
function worth({ name, page, isKey, text }: Entry, word: string): number {
  const title = name.toLowerCase();
  const last = title.split(".").at(-1);
  if (title === word || last === word) return isKey ? 100 : 90;
  if (title.startsWith(word) || last?.startsWith(word)) return 60;
  if (title.includes(word)) return 40;
  if (page.toLowerCase().includes(word)) return 20;
  const at = text.toLowerCase().indexOf(word);
  if (at === -1) return 0;
  return /[\p{L}\p{N}]/u.test(text[at - 1] ?? " ") ? 4 : 10;
}

function excerptOf(text: string, words: string[]): string {
  const lower = text.toLowerCase();
  const found = words.map((word) => lower.indexOf(word)).filter((at) => at !== -1);
  const at = found.length > 0 ? Math.min(...found) : 0;
  if (at < 60) return text.slice(0, 170);
  const start = text.indexOf(" ", at - 50) + 1;
  return `… ${text.slice(start, start + 170)}`;
}

/** The entries that have every word of the question, the best first. */
export function search(entries: readonly Entry[], question: string, most = 12): Hit[] {
  const words = question.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .map((entry) => {
      const worths = words.map((word) => worth(entry, word));
      return { entry, score: worths.includes(0) ? 0 : worths.reduce((sum, one) => sum + one, 0) };
    })
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, most)
    .map(({ entry }) => ({ entry, excerpt: excerptOf(entry.text, words) }));
}
