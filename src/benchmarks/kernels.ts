/** The proxies on two kernels, from the tables of `docs/epitaph.md`. */
import type { Amount } from "./compare";
import { fold, placeFor } from "./folded";

/** Requests per second, and as the chart prints them. */
export interface Rate extends Amount {
  text: string;
}

/** One proxy: its Linux program on both kernels, and a build that makes Epitaph's own calls. */
export interface Proxy {
  name: string;
  linux: Rate;
  epitaph: Rate;
  own?: Rate;
}

const TABLES = /(?:\| .+ \| Linux \| Epitaph \| Epitaph's own calls \|\n(?:\|.*\n)+\n)+/;

function rateOf(cell: string): Rate {
  const value = Number(cell.replaceAll(/[^\d]/g, ""));
  if (!value) throw new Error(`docs/epitaph.md: no number in \`${cell}\``);
  const short = `${Number(value.toPrecision(3)) / 1000}k`;
  return cell.startsWith("≥")
    ? { text: `≥ ${short}`, value, bound: "atLeast" }
    : { text: short, value, bound: "exact" };
}

/** Each table as a group of lanes, under the first cell of its head. */
export function kernelGroups(markdown: string): { title: string; proxies: Proxy[] }[] {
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
      const proxies = rows.map(([name = "", linux = "", epitaph = "", own]) => ({
        name,
        linux: rateOf(linux),
        epitaph: rateOf(epitaph),
        ...(own && { own: rateOf(own) }),
      }));
      return { title: head[0] ?? "", proxies };
    });
}

/** The page with a place for the chart, and the tables folded under it. */
export function withKernelChart(markdown: string): string {
  return markdown.replace(
    TABLES,
    (tables) => `${placeFor("kernels")}\n\n${fold("the same as a table", tables)}`,
  );
}
