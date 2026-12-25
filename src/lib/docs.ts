import { getCollection } from "astro:content";
import type { CollectionEntry } from "astro:content";

import { DOC_ORDER, DOCS } from "../data/docs";
import { SITE_URL } from "./site";

export type Doc = CollectionEntry<"docs">;

/** Path of a page: the index is `/docs` itself. */
export function docPath(slug: string): string {
  return slug === "index" ? "/docs" : `/docs/${slug}`;
}

/** Path of the same page as Markdown. */
export function docMarkdownPath(slug: string): string {
  return `/docs/${slug}.md`;
}

/** Every page in reading order. */
export async function allDocs(): Promise<Doc[]> {
  const docs = await getCollection("docs");
  return docs.toSorted((a, b) => DOC_ORDER.indexOf(a.id) - DOC_ORDER.indexOf(b.id));
}

export interface DocGroup {
  title: string;
  pages: Doc[];
}

export async function docGroups(): Promise<DocGroup[]> {
  const docs = await allDocs();
  return DOCS.map(({ title, pages }) => ({
    title,
    pages: docs.filter((doc) => (pages as readonly string[]).includes(doc.id)),
  }));
}

/** A page as Markdown that stands on its own: a title, and links that say which site they are of. */
export function standaloneMarkdown(doc: Doc): string {
  const body = (doc.body ?? "").replaceAll(/\]\(\/(?!\/)/g, `](${SITE_URL}/`);
  return `# ${doc.data.title}\n\n${doc.data.summary}\n\n${body.trim()}\n`;
}
