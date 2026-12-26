/**
 * How upstreamer serves this site: one route fragment, which a virtual host includes by path.
 *
 *     services.upstreamer.virtualHosts."upstreamer.r3dlust.com".routes = [
 *       { include = "${site}/upstreamer/main.json"; }
 *     ];
 *
 * `upstreamer check` validates it when the host's system is built.
 */

/** The part of upstreamer's step schema the site uses. */
interface Matcher {
  path?: string | string[];
  pathRegex?: string;
  header?: Record<string, string | string[]>;
}

type Step = { name?: string; when?: Matcher } & (
  | { rewrite: string }
  | { tryFiles: { root: string; paths: string[] } }
  | { headers: Record<string, string | false> }
  | { requestHeaders: Record<string, string | false> }
  | { routes: Step[] }
  | { firstOf: Step[] }
  | { files: { root: string; precompressed: string[]; etagSidecar?: string } }
  | { redirect: { to: string; status: number } }
  | { respond: { body: string } }
  | { error: number }
);

export interface Fragment {
  fragment: 1;
  headers: Record<string, string | false>;
  routes: Step[];
  errors: { status?: number[]; routes: Step[] }[];
}

/** Sidecars of a file, by the content coding upstreamer looks for. */
export const SIDECARS = { br: ".br", zstd: ".zst", gzip: ".gz" } as const;
export const ETAG_SIDECAR = ".etag";

/** The programs that ask for `/` to run it. Everyone else gets the page. */
const INSTALLERS = ["curl/*", "Wget/*", "wget*"];

const CACHE = {
  /** Named by a hash of their content. */
  immutable: "public, max-age=31536000, immutable",
  revalidate: "public, no-cache",
  /** `/` answers a shell and a browser differently, so no shared cache may keep it. */
  perClient: "private, no-cache",
} as const;

/** Everything a page loads comes from the site itself. The playground compiles WebAssembly. */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "worker-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** The fragment that serves the files under `root`, an absolute directory. */
export function fragment(root: string): Fragment {
  const precompressed = Object.keys(SIDECARS);
  const text = "text/plain; charset=utf-8";
  return {
    fragment: 1,
    headers: {
      Server: false,
      // Every file of a Nix store has the same time, so only ETags can validate one.
      "Last-Modified": false,
      "Content-Security-Policy": CONTENT_SECURITY_POLICY,
      "Cross-Origin-Opener-Policy": "same-origin",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Content-Type-Options": "nosniff",
    },
    routes: [
      { name: "no_times", requestHeaders: { "If-Modified-Since": false } },
      // Browsers read `/\host` in a redirect as `//host`, and drop control characters from it.
      { name: "unsafe", when: { pathRegex: "[\\\\\\x00-\\x1f\\x7f]" }, error: 404 },
      {
        name: "sidecars",
        when: { path: [...Object.values(SIDECARS), ETAG_SIDECAR].map((suffix) => `*${suffix}`) },
        error: 404,
      },
      // The front page asks this of the server that sent it, and shows the words it gets.
      {
        name: "hello",
        when: { path: "/hello" },
        routes: [
          { headers: { "Cache-Control": "no-store" } },
          { respond: { body: "hello, port {remote_port}. this is upstreamer.\n" } },
        ],
      },
      // One address per page: no trailing slash and no `index.html`.
      {
        name: "slash",
        when: { pathRegex: "^/(.+)/$" },
        redirect: { to: "/{re.1}{?query}", status: 308 },
      },
      {
        name: "index",
        when: { pathRegex: "^/(?:(.*)/)?index\\.html$" },
        redirect: { to: "/{re.1}{?query}", status: 308 },
      },
      {
        name: "front",
        when: { path: "/" },
        headers: { "Cache-Control": CACHE.perClient, Vary: "User-Agent" },
      },
      {
        name: "revalidate",
        when: { pathRegex: "^/." },
        headers: { "Cache-Control": CACHE.revalidate },
      },
      {
        name: "assets",
        when: { path: "/_astro/*" },
        headers: { "Cache-Control": CACHE.immutable },
      },
      {
        name: "find",
        firstOf: [
          {
            name: "installer",
            when: { path: "/", header: { "User-Agent": INSTALLERS } },
            rewrite: "/install.sh",
          },
          { tryFiles: { root, paths: ["{path}", "{path}/index.html"] } },
        ],
      },
      { when: { path: ["*.txt", "*.sh"] }, headers: { "Content-Type": text } },
      { when: { path: "*.md" }, headers: { "Content-Type": "text/markdown; charset=utf-8" } },
      { name: "files", files: { root, precompressed, etagSidecar: ETAG_SIDECAR } },
    ],
    errors: [
      {
        status: [404],
        routes: [
          { headers: { "Cache-Control": CACHE.revalidate } },
          { rewrite: "/404.html" },
          { files: { root, precompressed } },
        ],
      },
      {
        routes: [
          { headers: { "Cache-Control": "no-store" } },
          { respond: { body: "{err.status_code} {err.status_text}\n" } },
        ],
      },
    ],
  };
}
