/** The proxies on two kernels, from the tables of `docs/epitaph.md`. */
import { CHART, fold } from "./folded";

export interface Pair {
  name: string;
  /** Requests per second as the table has them, and as a number. Epitaph's own build has none on Linux. */
  linux?: Rate;
  epitaph: Rate;
}
export interface Rate {
  text: string;
  value: number;
}

const TABLES = /(?:\| .+ \| Linux \| Epitaph \|\n(?:\|.*\n)+\n)+/;

function rateOf(cell: string): Rate | undefined {
  if (!cell) return undefined;
  const value = Number(cell.replaceAll(/[^\d]/g, ""));
  if (!value) throw new Error(`docs/epitaph.md: no number in \`${cell}\``);
  const short = `${Number(value.toPrecision(3)) / 1000}k`;
  return { text: cell.startsWith("≥") ? `≥ ${short}` : short, value };
}

/** Each table as a group of lanes, under the first cell of its head. */
export function kernelGroups(markdown: string): { title: string; pairs: Pair[] }[] {
  const tables = TABLES.exec(markdown)?.[0];
  if (!tables) throw new Error("docs/epitaph.md: no table of Linux and Epitaph");
  return tables
    .trim()
    .split("\n\n")
    .map((table) => {
      const [head = [], , ...rows] = table.split("\n").map((line) =>
        line
          .split("|")
          .slice(1, -1)
          .map((cell) => cell.trim()),
      );
      const pairs = rows.map(([name = "", linux = "", own = ""]) => {
        const epitaph = rateOf(own);
        if (!epitaph) throw new Error(`docs/epitaph.md: ${name} has no number on Epitaph`);
        return { name, linux: rateOf(linux), epitaph };
      });
      return { title: head[0] ?? "", pairs };
    });
}

/** The page with a place for the chart, and the tables folded under it. */
export function withKernelChart(markdown: string): string {
  return markdown.replace(TABLES, (tables) => `${CHART}\n\n${fold("the same as a table", tables)}`);
}
