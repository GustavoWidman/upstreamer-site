/** The pages of the docs, in reading order. The build fails when a page is missing here. */
export const DOCS = [
  { title: "Start", pages: ["index", "install", "first-site"] },
  {
    title: "Build a config",
    pages: [
      "routes",
      "proxy",
      "https",
      "static-files",
      "load-balancing",
      "grpc",
      "forwards",
      "caching",
      "forward-auth",
      "basic-auth",
      "rate-limits",
      "body-limits",
      "errors",
      "behind-a-cdn",
      "kubernetes",
    ],
  },
  { title: "Run it", pages: ["service", "upgrades", "observe", "nixos", "epitaph"] },
  { title: "Move to it", pages: ["from-nginx", "from-caddy"] },
  { title: "Reference", pages: ["config", "how-it-works", "benchmarks"] },
] as const;

export const DOC_ORDER: readonly string[] = DOCS.flatMap((group) => group.pages);

/** Pages made from upstreamer's own documents, so that they always match the release. */
export const REFERENCE = [
  {
    slug: "config",
    source: "docs/config.md",
    title: "Config reference",
    summary: "Every key, its default, and what it means.",
  },
  {
    slug: "benchmarks",
    source: "docs/benchmarks.md",
    title: "Benchmarks",
    summary: "Every server's numbers, the machine, and how to run them yourself.",
  },
] as const;
