import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants, gzip, zstdCompress } from "node:zlib";

import type { AstroIntegration } from "astro";

import { ETAG_SIDECAR, fragment, SIDECARS } from "../upstreamer/fragment";

const COMPRESSIBLE = new Set([
  ".html",
  ".css",
  ".js",
  ".json",
  ".svg",
  ".txt",
  ".md",
  ".sh",
  ".wasm",
  ".xml",
]);

const COMPRESS: Record<keyof typeof SIDECARS, (bytes: Buffer) => Promise<Buffer>> = {
  br: (bytes) =>
    promisify(brotliCompress)(bytes, {
      params: { [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length },
    }),
  zstd: (bytes) =>
    promisify(zstdCompress)(bytes, {
      params: { [constants.ZSTD_c_compressionLevel]: 19 },
    }),
  gzip: (bytes) => promisify(gzip)(bytes, { level: 9 }),
};

async function prepare(path: string): Promise<void> {
  const bytes = await readFile(path);
  const digest = createHash("sha256").update(bytes).digest("base64url").slice(0, 22);
  await writeFile(path + ETAG_SIDECAR, `"${digest}"`);
  if (!COMPRESSIBLE.has(extname(path))) return;
  await Promise.all(
    (Object.keys(SIDECARS) as (keyof typeof SIDECARS)[]).map(async (coding) => {
      const compressed = await COMPRESS[coding](bytes);
      if (compressed.length < bytes.length) await writeFile(path + SIDECARS[coding], compressed);
    }),
  );
}

/**
 * Readies the build for upstreamer: each file gets its ETag and its compressed copies beside it,
 * and `dist/upstreamer/main.json` gets the routes. The routes name files by absolute path, so a
 * build that is installed elsewhere says where in `SITE_SERVE_ROOT`.
 */
export function serve(): AstroIntegration {
  return {
    name: "serve",
    hooks: {
      "astro:build:done": async ({ dir, logger }) => {
        const site = fileURLToPath(dir);
        const files = await readdir(site, { recursive: true, withFileTypes: true });
        const paths = files
          .filter((file) => file.isFile())
          .map((file) => join(file.parentPath, file.name));
        await Promise.all(paths.map(prepare));

        const dist = resolve(site, "..");
        const root = join(process.env.SITE_SERVE_ROOT ?? dist, "site");
        await mkdir(join(dist, "upstreamer"), { recursive: true });
        await writeFile(
          join(dist, "upstreamer/main.json"),
          `${JSON.stringify(fragment(root), null, 2)}\n`,
        );
        logger.info(`${paths.length} files ready for upstreamer`);
      },
    },
  };
}
