import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineCollection } from "astro:content";
import type { Loader } from "astro/loaders";
import { z } from "astro/zod";

import { folded } from "./benchmarks/folded";
import { withKernelChart } from "./benchmarks/kernels";
import { DOC_ORDER, REFERENCE } from "./data/docs";
import { referenceMarkdown } from "./lib/reference";
import { readSource } from "./lib/upstreamer";

interface Source {
  slug: string;
  title: string;
  summary: string;
  /** The page as Markdown, without front matter. */
  markdown: string;
  /** What the page is rendered from, where that is more than the Markdown. */
  source?: string;
}

const guides = new URL("../docs/", import.meta.url);

function guide(file: string): Source {
  const text = readFileSync(new URL(file, guides), "utf8");
  const parts = /^---\ntitle: (.+)\nsummary: (.+)\n---\n+([\s\S]*)$/.exec(text);
  if (!parts) throw new Error(`docs/${file}: front matter must be a title and a summary`);
  const [, title = "", summary = "", markdown = ""] = parts;
  const slug = file.replace(/\.md$/, "");
  const source = markExamples(slug === "epitaph" ? withKernelChart(markdown) : markdown);
  return { slug, title, summary, markdown, source };
}

/** A page made from one of upstreamer's documents. */
function reference({ slug, source, title, summary }: (typeof REFERENCE)[number]): Source {
  const text = readSource(source);
  const page = { slug, title, summary, markdown: referenceMarkdown(text, source) };
  return slug === "benchmarks"
    ? { ...page, source: referenceMarkdown(folded(text), source) }
    : page;
}

function sources(): Source[] {
  const pages = [
    ...readdirSync(guides)
      .filter((file) => file.endsWith(".md"))
      .map(guide),
    ...REFERENCE.map(reference),
  ];
  const slugs = new Set(pages.map((page) => page.slug));
  const unlisted = [...slugs].filter((slug) => !DOC_ORDER.includes(slug));
  const missing = DOC_ORDER.filter((slug) => !slugs.has(slug));
  if (unlisted.length > 0) throw new Error(`src/data/docs.ts does not list ${unlisted.join(", ")}`);
  if (missing.length > 0) throw new Error(`docs/ has no page for ${missing.join(", ")}`);
  return pages.toSorted((a, b) => DOC_ORDER.indexOf(a.slug) - DOC_ORDER.indexOf(b.slug));
}

/** Marks the TOML examples of a guide, for `figures` to give each one its link. */
function markExamples(markdown: string): string {
  return markdown.replaceAll(/^( *)```toml(.*)$/gm, "$1```toml$2 playground");
}

const docsLoader: Loader = {
  name: "docs",
  async load({ store, parseData, renderMarkdown, generateDigest, watcher }) {
    const load = async () => {
      store.clear();
      for (const { slug, title, summary, markdown, source = markdown } of sources()) {
        store.set({
          id: slug,
          data: await parseData({ id: slug, data: { title, summary } }),
          body: markdown,
          rendered: await renderMarkdown(source),
          digest: generateDigest(`${title}\n${summary}\n${source}`),
        });
      }
    };
    await load();
    const directory = fileURLToPath(guides);
    watcher?.add(directory);
    watcher?.on("change", (path) => void (path.startsWith(directory) && load()));
  },
};

export const collections = {
  docs: defineCollection({
    loader: docsLoader,
    schema: z.object({ title: z.string(), summary: z.string() }),
  }),
};
