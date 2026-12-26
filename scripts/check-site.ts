/**
 * Serves the built site with the released upstreamer and checks what a client gets: the page or
 * the installer, compression, validation, caching, redirects and errors. Then follows every
 * link and anchor inside the site.
 *
 *     bun run build && bun run check:site
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dist = join(import.meta.dir, "..", process.env.SITE_DIST ?? "dist");
const work = await mkdtemp(join(tmpdir(), "upstreamer-site-"));
const failures: string[] = [];

function expect(ok: boolean, what: string): void {
  if (!ok) failures.push(what);
}

async function freePort(): Promise<number> {
  const listener = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = listener;
  listener.stop(true);
  return port;
}

const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const config = join(work, "config.json");
await Bun.write(
  config,
  JSON.stringify({
    version: 1,
    workers: 1,
    listen: { http: [`127.0.0.1:${port}`] },
    sites: [
      { name: "site", hosts: ["*"], routes: [{ include: join(dist, "upstreamer/main.json") }] },
    ],
  }),
);

const checked = Bun.spawnSync(["upstreamer", "check", "--config", config]);
if (checked.exitCode !== 0 || checked.stderr.length > 0) {
  console.error(`upstreamer check: ${checked.stderr}`);
  process.exit(1);
}

const server = Bun.spawn(["upstreamer", "run", "--config", config], { stderr: "pipe" });

interface Answer {
  status: number;
  headers: Headers;
  body: Buffer;
}

async function get(path: string, headers: Record<string, string> = {}): Promise<Answer> {
  const response = await fetch(origin + path, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept-Encoding": "identity", ...headers },
    redirect: "manual",
    decompress: false,
  });
  return {
    status: response.status,
    headers: response.headers,
    body: Buffer.from(await response.arrayBuffer()),
  };
}

async function waitUntilUp(): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      await fetch(origin);
      return;
    } catch {
      await Bun.sleep(20);
    }
  }
  throw new Error("upstreamer did not answer within 10 s");
}

const file = (path: string) => readFile(join(dist, "site", path));

async function checkAnswers(): Promise<void> {
  const page = await get("/");
  expect(page.body.equals(await file("index.html")), "/ is not the page for a browser");
  expect(page.headers.get("cache-control") === "private, no-cache", "/ may be cached for others");
  expect(page.headers.get("vary")?.includes("User-Agent") === true, "/ does not vary by client");
  expect(!page.headers.has("last-modified"), "/ has a Last-Modified");
  expect(page.headers.has("content-security-policy"), "/ has no content security policy");

  const installer = await file("install.sh");
  for (const agent of ["curl/8.7.1", "Wget/1.24.5", "wget2/2.1.0"]) {
    const answer = await get("/", { "User-Agent": agent });
    expect(answer.body.equals(installer), `/ is not the installer for ${agent}`);
    expect(
      answer.headers.get("content-type") === "text/plain; charset=utf-8",
      `the installer is ${answer.headers.get("content-type")} for ${agent}`,
    );
  }
  expect((await get("/install.sh")).body.equals(installer), "/install.sh is not the installer");

  const hello = await get("/hello?again");
  expect(
    /^hello, port \d+\. this is upstreamer\.\n$/.test(hello.body.toString()),
    "/hello is not answered",
  );
  expect(hello.headers.get("cache-control") === "no-store", "/hello may be cached");

  const etag = page.headers.get("etag") ?? "";
  expect(etag !== "", "/ has no ETag");
  expect((await get("/", { "If-None-Match": etag })).status === 304, "/ is sent twice");

  for (const [coding, suffix] of [
    ["br", ".br"],
    ["zstd", ".zst"],
    ["gzip", ".gz"],
  ] as const) {
    const answer = await get("/docs/config", { "Accept-Encoding": coding });
    expect(
      answer.headers.get("content-encoding") === coding,
      `/docs/config is not sent as ${coding}`,
    );
    expect(
      answer.body.equals(await file(`docs/config/index.html${suffix}`)),
      `/docs/config is not its ${suffix} file`,
    );
  }

  for (const [path, type] of [
    ["/docs/config.md", "text/markdown; charset=utf-8"],
    ["/llms.txt", "text/plain; charset=utf-8"],
    ["/favicon.svg", "image/svg+xml"],
  ] as const) {
    const answer = await get(path);
    expect(answer.status === 200, `${path} answers ${answer.status}`);
    expect(
      answer.headers.get("content-type") === type,
      `${path} is ${answer.headers.get("content-type")}`,
    );
  }

  for (const [from, to] of [
    ["/docs/", "/docs"],
    ["/docs/config/?a=b", "/docs/config?a=b"],
    ["/index.html", "/"],
    ["/docs/index.html", "/docs"],
    ["//example.com/", "/example.com"],
  ] as const) {
    const { status, headers } = await get(from);
    expect(
      status === 308 && headers.get("location") === to,
      `${from} answers ${status} to ${headers.get("location")}, not ${to}`,
    );
  }

  const notFound = await file("404.html");
  for (const path of [
    "/nothing",
    "/index.html.br",
    "/index.html.etag",
    "/%5Cexample.com/",
    "/../flake.nix",
  ]) {
    const answer = await get(path);
    expect(answer.status === 404, `${path} answers ${answer.status}`);
    expect(answer.body.equals(notFound), `${path} is not the 404 page`);
  }
}

/** Follows the links of every page, and the anchors into pages. */
async function checkLinks(): Promise<number> {
  const ids = new Map<string, Set<string> | undefined>();
  const idsOf = async (path: string) => {
    if (!ids.has(path)) {
      const { status, headers, body } = await get(path);
      const html = headers.get("content-type")?.startsWith("text/html") ?? false;
      const found = html ? body.toString().matchAll(/\sid="([^"]+)"/g) : [];
      ids.set(path, status === 200 ? new Set([...found].map(([, id = ""]) => id)) : undefined);
    }
    return ids.get(path);
  };

  const seen = new Set<string>(["/"]);
  const queue = ["/"];
  const missing = new Map<string, Set<string>>();
  let links = 0;
  for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
    const { body, headers } = await get(path);
    if (!headers.get("content-type")?.startsWith("text/html")) continue;
    // A block of json is data: no browser runs it, so the policy has nothing to refuse.
    expect(
      !/<script(?![^>]*\ssrc=)(?! type="application\/json")/.test(body.toString()),
      `${path} has a script the policy refuses`,
    );
    for (const [, raw = ""] of body.toString().matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const url = new URL(raw.replaceAll("&amp;", "&").replaceAll("&#38;", "&"), origin + path);
      if (url.origin !== origin) continue;
      links += 1;
      const target = await idsOf(url.pathname);
      if (target === undefined) {
        const from = missing.get(url.pathname) ?? new Set();
        missing.set(url.pathname, from.add(path));
        continue;
      }
      const anchor = decodeURIComponent(url.hash.slice(1));
      if (anchor && !anchor.includes("=")) {
        expect(target.has(anchor), `${path} links to ${raw}, whose anchor is not there`);
      }
      if (!seen.has(url.pathname)) {
        seen.add(url.pathname);
        queue.push(url.pathname);
      }
    }
  }
  for (const [target, from] of missing) {
    failures.push(`${target} is not there, and ${[...from].join(", ")} link to it`);
  }
  return links;
}

try {
  await waitUntilUp();
  await checkAnswers();
  const links = await checkLinks();
  if (failures.length === 0)
    console.log(`the site answers as it should, and its ${links} links lead somewhere`);
} finally {
  server.kill();
  await server.exited;
  await rm(work, { recursive: true });
}

for (const failure of new Set(failures)) console.error(failure);
process.exit(failures.length === 0 ? 0 : 1);
