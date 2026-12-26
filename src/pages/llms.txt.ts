import type { APIRoute } from "astro";

import { docGroups, docMarkdownPath } from "../lib/docs";
import { INSTALL_COMMAND, SITE_URL } from "../lib/site";
import { REPOSITORY, VERSION } from "../lib/upstreamer";

/** The docs for language models: https://llmstxt.org. */
export const GET: APIRoute = async () => {
  const groups = await docGroups();
  const sections = groups.map(({ title, pages }) => {
    const links = pages.map(
      (page) =>
        `- [${page.data.title}](${SITE_URL}${docMarkdownPath(page.id)}): ${page.data.summary}`,
    );
    return `## ${title}\n\n${links.join("\n")}\n`;
  });
  return new Response(
    `# upstreamer

> A reverse proxy and web server for Linux and macOS: HTTP/1.1, HTTP/2 and HTTP/3, automatic certificates, load balancing, a response cache, forward auth, rate limits and static files, set up with one TOML or JSON file. The current version is ${VERSION}.

Install it with \`${INSTALL_COMMAND}\`. The source is at ${REPOSITORY}.

A config is a list of sites, and a site is an ordered list of steps. Each step has at most one \`when\` and exactly one action. \`upstreamer check --config <file>\` reports every mistake with its line, so run it on every config you write.

${sections.join("\n")}
## Optional

- [Everything on one page](${SITE_URL}/llms-full.txt): all of the above in one file.
`,
  );
};
