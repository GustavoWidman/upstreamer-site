/** Where a chart goes in the Markdown of a page. */
export const placeFor = (chart: string) => `<div data-chart="${chart}"></div>`;

/** A rendered page as what comes before its first chart, and each chart with what follows it. */
export function charted(html: string): { opening: string; charts: [name: string, rest: string][] } {
  const [opening = "", ...parts] = html.split(/<div data-chart="([a-z-]+)"><\/div>/);
  const charts = parts.flatMap((part, index): [string, string][] =>
    index % 2 === 0 ? [[part, parts[index + 1] ?? ""]] : [],
  );
  return { opening, charts };
}

/** Markdown under a line that opens it. */
export const fold = (label: string, body: string) =>
  `<details class="fold">\n<summary>\n\n${label}\n\n</summary>\n\n${body}\n\n</details>\n\n`;

/**
 * The document with a place for a chart where it has a picture, named like the picture's file, the
 * tables under the picture folded, and each test's tables folded away under the test's name.
 */
export function folded(markdown: string): string {
  const withCharts = markdown.replaceAll(
    // Below it are tables, and the lines that end in a colon and say what the next one has.
    /<picture>[\s\S]*?src="img\/([a-z-]+)-light\.svg"[\s\S]*?<\/picture>\n+((?:(?:[^|\n#<].*:\n+)?(?:\|.*\n)+\n*)+)/g,
    (_, name: string, tables: string) =>
      `${placeFor(name)}\n\n${fold("the same as a table", tables.trim())}`,
  );
  if (withCharts.includes("<picture>")) {
    throw new Error("docs/benchmarks.md: a picture with no table under it");
  }
  // The rows of the chart are not those of the table, and it says itself how to read them.
  const about = " Requests per second, except the last row, which is memory.";
  // A test has a heading, sometimes a sentence that describes it, and its tables.
  return withCharts
    .replace(about, "")
    .replaceAll(
      /^(### .+)\n+((?:[^|\n#<].*\.\n+)?)([\s\S]*?)(?=^##|(?![\s\S]))/gm,
      (_, heading: string, what: string, body: string) =>
        fold([heading, what.trim()].filter(Boolean).join("\n\n"), body.trim()),
    );
}
