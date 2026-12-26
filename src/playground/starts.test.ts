import { beforeAll, expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import * as engine from "../../engine/pkg/engine";

const FOLDER = new URL("starts/", import.meta.url);

beforeAll(async () => {
  const module = Bun.file(new URL("../../engine/pkg/engine_bg.wasm", import.meta.url));
  await engine.default({ module_or_path: await module.arrayBuffer() });
});

test.each(readdirSync(FOLDER))("%s is a config without a warning", async (name) => {
  const report = engine.inspect(await Bun.file(new URL(name, FOLDER)).text(), "toml");
  expect(report).toMatchObject({ ok: true, warnings: [] });
});
