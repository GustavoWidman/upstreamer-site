/**
 * Runs `upstreamer check` over every TOML example of the docs, each completed to a whole config.
 * UPSTREAMER names the program, which needs Kubernetes support for the examples that use it.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Glob } from "bun";

import { examplesOf, wholeConfig } from "../src/lib/examples";

const program = process.env.UPSTREAMER ?? "upstreamer";
const work = mkdtempSync(join(tmpdir(), "examples-"));
// The one file that examples name and `check` reads.
const USERS = "/etc/upstreamer/users";
const users = join(work, "users");
const [, hash] = /alice = "([^"]+)"/.exec(readFileSync("docs/basic-auth.md", "utf8")) ?? [];
writeFileSync(users, `alice:${hash}\n`);
let checked = 0;
const failures: string[] = [];

const pages = [...new Glob("docs/**/*.md").scanSync(".")].sort();
for (const page of pages) {
  for (const example of examplesOf(readFileSync(page, "utf8"))) {
    const file = join(work, "upstreamer.toml");
    writeFileSync(file, wholeConfig(example.text).replaceAll(USERS, users));
    const run = Bun.spawnSync([program, "check", file], { stderr: "pipe", stdout: "pipe" });
    const said = run.stderr.toString().replaceAll(`${file}:`, "").trim();
    checked += 1;
    const ok = run.exitCode === 0 && said === "";
    if (ok !== (example.expect === "ok") || run.exitCode === null || run.exitCode > 1) {
      failures.push(
        `${page}:${example.line}: expected ${example.expect}, got exit ${run.exitCode}\n  ${said}`,
      );
    }
  }
}
rmSync(work, { recursive: true });

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`${checked} examples in ${pages.length} pages are what upstreamer check expects`);
