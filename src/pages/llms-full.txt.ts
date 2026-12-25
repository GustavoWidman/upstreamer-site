import type { APIRoute } from "astro";

import { allDocs, standaloneMarkdown } from "../lib/docs";

export const GET: APIRoute = async () => {
  const docs = await allDocs();
  return new Response(docs.map(standaloneMarkdown).join("\n---\n\n"));
};
