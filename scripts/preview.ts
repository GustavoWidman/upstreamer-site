/**
 * Serves the built site with the released upstreamer, as the real server does.
 *
 *     bun run build && bun run preview [port]
 */
import { join } from "node:path";

const dist = join(import.meta.dir, "..", process.env.SITE_DIST ?? "dist");
const address = `127.0.0.1:${process.argv[2] ?? 4321}`;
const config = join(dist, "preview.json");
await Bun.write(
  config,
  JSON.stringify({
    version: 1,
    workers: 1,
    listen: { http: [address] },
    sites: [
      { name: "site", hosts: ["*"], routes: [{ include: join(dist, "upstreamer/main.json") }] },
    ],
  }),
);
console.log(`http://${address}`);
const server = Bun.spawn(["upstreamer", "run", "--config", config], {
  stdio: ["ignore", "inherit", "inherit"],
});
process.on("SIGINT", () => server.kill());
process.on("SIGTERM", () => server.kill());
process.exit(await server.exited);
