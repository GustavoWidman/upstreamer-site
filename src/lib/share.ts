/**
 * The link that opens the playground on a config: the TOML, deflated, in the fragment of the URL.
 * A fragment never reaches a server, so a shared config stays between the people who have the link.
 */

export const PLAYGROUND = "/playground";
const KEY = "config=";

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function through(
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(
    await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer(),
  );
}

export async function playgroundLink(config: string): Promise<string> {
  const deflated = await through(
    new TextEncoder().encode(config),
    new CompressionStream("deflate-raw"),
  );
  return `${PLAYGROUND}#${KEY}${toBase64Url(deflated)}`;
}

/** The config a fragment holds, or `undefined` when it holds none or was cut short. */
export async function sharedConfig(hash: string): Promise<string | undefined> {
  const value = hash.replace(/^#/, "");
  if (!value.startsWith(KEY)) return undefined;
  try {
    const inflated = await through(
      fromBase64Url(value.slice(KEY.length)),
      new DecompressionStream("deflate-raw"),
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(inflated);
  } catch {
    return undefined;
  }
}
