import { posix } from "node:path";

import { REFERENCE } from "../data/docs";
import { REPOSITORY, sourceUrl, VERSION } from "./upstreamer";

/** Where the site has its own page for one of upstreamer's documents. */
const PAGES = new Map<string, string>(REFERENCE.map((page) => [page.source, `/docs/${page.slug}`]));

/** A link of an upstreamer document, as a link of the site. */
function siteLink(target: string, source: string): string {
  if (/^(#|[a-z]+:)/.test(target)) return target;
  const [path = "", anchor] = target.split("#");
  const resolved = posix.join(posix.dirname(source), path);
  const hash = anchor === undefined ? "" : `#${anchor}`;
  return (PAGES.get(resolved) ?? sourceUrl(resolved)) + hash;
}

/**
 * One of upstreamer's documents as a page of the site: without its title and table of contents,
 * which the page has already, and without its charts, whose numbers are in the tables below them.
 */
export function referenceMarkdown(markdown: string, source: string): string {
  return markdown
    .replace(/^# .+\n+/, "")
    .replaceAll(/<picture>[\s\S]*?<\/picture>\n*/g, "")
    .replace(/^(- \[[^\]]+\]\(#[^)]+\)\n){3,}\n?/m, "")
    .replaceAll(/(?<!!)\]\(([^)\s]+)\)/g, (_, target: string) => `](${siteLink(target, source)})`)
    .concat(
      `\n*This page is [${source}](${sourceUrl(source)}) of [upstreamer ${VERSION}](${REPOSITORY}/releases/tag/v${VERSION}).*\n`,
    );
}
