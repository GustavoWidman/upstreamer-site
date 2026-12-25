import { readFile } from "node:fs/promises";

import type { APIRoute } from "astro";

export const GET: APIRoute = async () => new Response(await readFile("install/install.sh", "utf8"));
