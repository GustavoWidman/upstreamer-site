/**
 * What upstreamer does, each beside the part of the machine that stands for it. The page prints the
 * list and the machine comes apart into it, in this order, so a line added here gets its part.
 */
import type { PieceName } from "./pieces";

export interface Feature {
  part: PieceName;
  says: string;
  href: string;
}

export const FEATURES: Feature[] = [
  { part: "bell", says: "http/3 by default, beside http/1.1 and http/2", href: "/docs/https" },
  {
    part: "rotor",
    says: "websockets, grpc, streamed bodies, retries, health checks",
    href: "/docs/proxy",
  },
  {
    part: "manifold",
    says: "plain tcp and udp, for a database, ssh or a vpn",
    href: "/docs/forwards",
  },
  { part: "housing", says: "certificates it gets and renews itself", href: "/docs/https" },
  {
    part: "check",
    says: "a login in front of any app, by forward auth or password",
    href: "/docs/forward-auth",
  },
  {
    part: "stator",
    says: "balancing by round robin, least requests, two choices or hash",
    href: "/docs/load-balancing",
  },
  {
    part: "accumulator",
    says: "a cache, in memory or on disk, that goes on answering while your app is down",
    href: "/docs/caching",
  },
  { part: "limit", says: "rate limits, exact across cores", href: "/docs/rate-limits" },
  { part: "volute", says: "static files with precompressed copies", href: "/docs/static-files" },
  {
    part: "motor",
    says: "kubernetes discovery, prometheus metrics, json logs, the real client behind cloudflare",
    href: "/docs/observe",
  },
];
