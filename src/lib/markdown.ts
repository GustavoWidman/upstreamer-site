import { deflateRawSync } from "node:zlib";

import type { ShikiTransformer } from "shiki";

import { wholeConfig } from "./examples";
import { PLAYGROUND } from "./share";

/** `playgroundLink` of `share.ts` for a transformer, which has to answer at once. */
function linkTo(config: string): string {
  return `${PLAYGROUND}#config=${deflateRawSync(config).toString("base64url")}`;
}

/** Gives a TOML example marked `playground` a link that opens the whole config it stands for. */
export const playgroundExamples: ShikiTransformer = {
  name: "playground-examples",
  root(root) {
    const marks = this.options.meta?.__raw?.split(/\s+/) ?? [];
    if (!marks.includes("playground")) return;
    root.children = [
      {
        type: "element",
        tagName: "figure",
        properties: { class: "example", "data-mistake": marks.includes("error") || undefined },
        children: [
          ...root.children.filter((child) => child.type === "element"),
          {
            type: "element",
            tagName: "a",
            properties: { href: linkTo(wholeConfig(this.source)) },
            children: [{ type: "text", value: "Open in the playground" }],
          },
        ],
      },
    ];
  },
};
