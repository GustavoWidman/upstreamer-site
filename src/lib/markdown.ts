import { satteri, satteriHeadingIdsPlugin } from "@astrojs/markdown-satteri";
import type { HastPluginDefinition } from "satteri";

/** What a table holds says how it is laid out on a narrow screen. */
function kindOf(columns: string[], hasNumbers: boolean): string {
  if (columns.join(" ") === "key default meaning") return "keys";
  if (hasNumbers) return "figures";
  return columns.length > 2 ? "facts" : "pairs";
}

/**
 * Readies the tables and headings of a page. A table gets a box to scroll in and the kind of its
 * layout, and each key of a reference table gets an id, `<section>.<key>`, for links and the
 * search. A heading gets a link to itself.
 */
function structure(): HastPluginDefinition {
  let section = "";
  const ids = new Set<string>();
  const unique = (id: string): string => {
    let free = id;
    for (let n = 2; ids.has(free); n += 1) free = `${id}-${n}`;
    ids.add(free);
    return free;
  };
  return {
    name: "structure",
    element: [
      {
        filter: ["h2", "h3"],
        visit(heading, context) {
          section = String(heading.properties.id ?? "");
          if (!section) return;
          context.appendChild(heading, {
            type: "element",
            tagName: "a",
            properties: { class: "anchor", href: `#${section}`, ariaLabel: "link to this section" },
            children: [],
          });
        },
      },
      {
        filter: ["table"],
        visit(table, context) {
          const elements = (node: { children: readonly unknown[] }, name: string) =>
            node.children.filter(
              (child): child is typeof table =>
                (child as typeof table).type === "element" &&
                (child as typeof table).tagName === name,
            );
          const head = elements(table, "thead").flatMap((part) => elements(part, "tr"));
          const cells = head.flatMap((row) => elements(row, "th"));
          const kind = kindOf(
            cells.map((cell) => context.textContent(cell)),
            cells.some((cell) => /right/.test(JSON.stringify(cell.properties))),
          );
          if (kind === "keys") {
            const rows = elements(table, "tbody").flatMap((part) => elements(part, "tr"));
            for (const row of rows) {
              const [cell] = elements(row, "td");
              const [name] = cell ? elements(cell, "code") : [];
              if (!name) continue;
              context.setProperty(row, "id", unique(`${section}.${context.textContent(name)}`));
            }
          }
          context.wrapNode(table, {
            type: "element",
            tagName: "div",
            properties: { class: `table ${kind}` },
            children: [],
          });
        },
      },
    ],
  };
}

/** Astro's Markdown processor with the structure the docs' stylesheet and search rely on. */
export const processor = satteri({
  hastPlugins: [satteriHeadingIdsPlugin(), structure],
});
