/** Keeps what the visitor wrote, so that it is there after a reload, and reads shared links. */
import { playgroundLink, sharedConfig } from "../lib/share";

const NOW = "playground";
const BEFORE = "playground-before";
const GOOD = "playground-good";
const FILES = "playground-files";

function read(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Where the browser allows no storage, a text lives as long as the page. */
function write(key: string, text: string): void {
  try {
    localStorage.setItem(key, text);
  } catch {}
}

export const keep = (text: string): void => write(NOW, text);

/** Keeps the last text that compiled, to run while the one that is written does not. */
export const keepGood = (text: string): void => write(GOOD, text);
export const good = (): string | undefined => read(GOOD);

/** Keeps the files a config includes, by path. */
export const keepFiles = (files: Record<string, string>): void =>
  write(FILES, JSON.stringify(files));

export function keptFiles(): Record<string, string> {
  try {
    return JSON.parse(read(FILES) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/** Sets a text aside that another one is about to replace. */
export const setAside = (text: string): void => write(BEFORE, text);
export const aside = (): string | undefined => read(BEFORE);

/**
 * The config to open: the one in the address, else the one kept. The address is cleared then, so
 * that a reload shows what the visitor made of it since.
 */
export async function opened(): Promise<string | undefined> {
  const kept = read(NOW);
  const shared = await sharedConfig(location.hash);
  if (shared === undefined) return kept;
  history.replaceState(history.state, "", location.pathname + location.search);
  if (kept !== undefined && kept !== shared) setAside(kept);
  keep(shared);
  keepFiles({});
  return shared;
}

export const linkTo = async (text: string): Promise<string> =>
  new URL(await playgroundLink(text), location.href).href;
