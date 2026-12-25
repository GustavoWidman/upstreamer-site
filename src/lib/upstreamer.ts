import { readFileSync } from "node:fs";
import { join } from "node:path";

import release from "../../nix/release.json";

/** The upstreamer release the site describes and installs by default. */
export const VERSION: string = release.version;

export const REPOSITORY = "https://github.com/GustavoWidman/upstreamer";

/** A file of upstreamer's source at the release, on GitHub. */
export function sourceUrl(path: string): string {
  return `${REPOSITORY}/blob/v${VERSION}/${path}`;
}

/** Reads a file of upstreamer's source, which the flake pins and names in `UPSTREAMER_SRC`. */
export function readSource(path: string): string {
  const root = process.env.UPSTREAMER_SRC;
  if (!root) throw new Error("UPSTREAMER_SRC is not set: run this inside `nix develop`");
  return readFileSync(join(root, path), "utf8");
}
