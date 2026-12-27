/** Where a chart of the page goes in the Markdown of `docs/benchmarks.md`. */
export const CHART = "<div data-chart></div>";

/** Markdown under a line that opens it. */
export const fold = (label: string, body: string) =>
  `<details class="fold">\n<summary>\n\n${label}\n\n</summary>\n\n${body}\n\n</details>\n\n`;

/**
 * The document with a place for each of its charts, its summary tables under the charts, and each
 * test's tables folded away under the test's name.
 */
export function folded(markdown: string): string {
  let charts = 0;
  const withCharts = markdown.replaceAll(
    /<picture>[\s\S]*?<\/picture>\n+((?:\|.*\n)+)\n*/g,
    (_, table: string) => {
      charts += 1;
      return `${CHART}\n\n${fold("the same as a table", table)}`;
    },
  );
  if (charts !== 2) throw new Error(`docs/benchmarks.md: ${charts} charts above a table, not 2`);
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
