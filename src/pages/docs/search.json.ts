import type { APIRoute } from "astro";

import { allDocs, docPath } from "../../lib/docs";
import { entriesOf } from "../../lib/search";

/** What the search of the docs looks through. The browser loads it when the search opens. */
export const GET: APIRoute = async () => {
  const docs = await allDocs();
  const entries = docs.flatMap((doc) =>
    entriesOf(doc.rendered?.html ?? "", {
      url: docPath(doc.id),
      title: doc.data.title,
      summary: doc.data.summary,
    }),
  );
  return new Response(JSON.stringify(entries), {
    headers: { "Content-Type": "application/json" },
  });
};
