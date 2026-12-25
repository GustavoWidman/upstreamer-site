import type { APIRoute, GetStaticPaths } from "astro";

import { allDocs, standaloneMarkdown } from "../../lib/docs";
import type { Doc } from "../../lib/docs";

export const getStaticPaths = (async () => {
  const docs = await allDocs();
  return docs.map((doc) => ({ params: { slug: doc.id }, props: { doc } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute<{ doc: Doc }> = ({ props }) =>
  new Response(standaloneMarkdown(props.doc));
