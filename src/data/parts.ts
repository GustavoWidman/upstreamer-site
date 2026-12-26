import type { PartName } from "../machine/part";

/** The part of the machine that stands beside each page of the docs. */
export const PARTS: Record<string, PartName> = {
  index: "machine",
  install: "motor",
  "first-site": "rotor",
  routes: "axle",
  proxy: "proxy",
  https: "seal",
  "static-files": "files",
  "load-balancing": "manifold",
  caching: "accumulator",
  "forward-auth": "check",
  "rate-limits": "limit",
  "body-limits": "throat",
  errors: "relief",
  "behind-a-cdn": "bell",
  kubernetes: "wheel",
  service: "housing",
  upgrades: "shaft",
  observe: "gauge",
  nixos: "stator",
  "from-nginx": "coupling",
  "from-caddy": "coupling",
  config: "axle",
  "how-it-works": "exploded",
  benchmarks: "rank",
};
