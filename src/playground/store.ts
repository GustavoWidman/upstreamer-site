/** Keeps what the visitor wrote, so that it is there after a reload, and reads shared links. */
import { playgroundLink, sharedConfig } from "../lib/share";

const NOW = "playground";
const BEFORE = "playground-before";

function read(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Keeps a text. Where the browser allows no storage, the text lives as long as the page. */
export function keep(text: string): void {
  try {
    localStorage.setItem(NOW, text);
  } catch {}
}

/** Sets a text aside that another one is about to replace. */
export function setAside(text: string): void {
  try {
    localStorage.setItem(BEFORE, text);
  } catch {}
}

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
  return shared;
}

export const linkTo = async (text: string): Promise<string> =>
  new URL(await playgroundLink(text), location.href).href;
