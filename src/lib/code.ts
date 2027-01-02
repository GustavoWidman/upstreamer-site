import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";

import type { Element, ElementContent } from "hast";
import type { ShikiTransformer, ThemeRegistration } from "shiki";

import { wholeConfig } from "./examples";
import { PLAYGROUND } from "./share";

/** Stands for a colour of the stylesheet while Shiki works. `examples` turns it into a class. */
const DIM = "#000001";
const HOT = "#000002";

/** Three tones: what a reader wrote in ink, the names of keys dim, the tables of a config hot. */
export const theme: ThemeRegistration = {
  name: "site",
  type: "dark",
  fg: "#ffffff",
  bg: "#000000",
  settings: [
    {
      scope: [
        "comment",
        "variable.other.key",
        "entity.other.attribute-name",
        "entity.name.tag",
        "support.type.property-name",
        "keyword.other.definition",
        "keyword.directive",
        "constant.other.option",
        "constant.other.option.dash",
        "keyword.operator.pipe",
      ],
      settings: { foreground: DIM },
    },
    {
      scope: ["meta.group", "entity.name.section", "keyword.directive.context"],
      settings: { foreground: HOT },
    },
  ],
};

const CLASSES: Record<string, string> = { [DIM]: "dim", [HOT]: "hot" };

/** `playgroundLink` of `share.ts` for a transformer, which has to answer at once. */
function linkTo(config: string): string {
  return `${PLAYGROUND}#config=${deflateRawSync(config).toString("base64url")}`;
}

interface Mistake {
  /** What `upstreamer check` prints. */
  message: string;
  /** The first character of the word it is about, and the one after its last. */
  start: number;
  end: number;
}

/** Asks the released program about a config with a mistake, for the page to show its own words. */
function mistakeIn(config: string): Mistake {
  const program = process.env.UPSTREAMER_BIN;
  if (!program) throw new Error("UPSTREAMER_BIN is not set: run this inside `nix develop`");
  const folder = mkdtempSync(join(tmpdir(), "mistake-"));
  const file = join(folder, "upstreamer.toml");
  writeFileSync(file, config);
  const { stderr } = spawnSync(program, ["check", file], { encoding: "utf8" });
  rmSync(folder, { recursive: true });
  const message = stderr.trim().replaceAll(`${folder}/`, "");
  const place = /\(line (\d+), column (\d+)\)$/.exec(message);
  if (!place) throw new Error(`upstreamer check names no place in:\n${config}\n${message}`);
  const lines = config.split("\n").slice(0, Number(place[1]) - 1);
  const from = lines.reduce((sum, line) => sum + line.length + 1, 0) + Number(place[2]) - 1;
  // An unknown key is reported at the table it is in, so the word itself comes later.
  const named = /unknown key `([^`]+)`/.exec(message)?.[1];
  const word = named ?? /^[\w.-]+/.exec(config.slice(from))?.[0] ?? config[from] ?? "";
  const start = config.indexOf(word, from);
  return { message, start, end: start + word.length };
}

function element(
  tagName: string,
  properties: Element["properties"],
  ...children: (ElementContent | string)[]
): Element {
  return {
    type: "element",
    tagName,
    properties,
    children: children.map((child) =>
      typeof child === "string" ? { type: "text", value: child } : child,
    ),
  };
}

const copyButton = () =>
  element(
    "button",
    { type: "button", dataCopy: "", ariaLabel: "copy" },
    element(
      "svg",
      { viewBox: "0 0 20 20", ariaHidden: "true" },
      element("path", { class: "sheets", d: "M7 7V3.5h9.5V13H13M3.5 7H13v9.5H3.5z" }),
      element("path", { class: "tick", d: "M3.5 10.5l4.2 4.2L16.5 5.5" }),
    ),
  );

/**
 * Puts each block of code in a figure with a button that copies it. A TOML example marked
 * `playground` gets a link that opens the whole config it stands for, if that has a site whose
 * requests the playground can draw. One marked `error` gets the message upstreamer has for it, with
 * the wrong word marked.
 */
export const figures: ShikiTransformer = {
  name: "figures",
  preprocess(code, options) {
    const marks = this.options.meta?.__raw?.split(/\s+/) ?? [];
    if (!marks.includes("error")) return;
    if (wholeConfig(code) !== `${code.trim()}\n`) {
      throw new Error(`an example with a mistake has to be a whole config:\n${code}`);
    }
    const mistake = mistakeIn(code);
    Object.assign(this.meta, { mistake });
    options.decorations = [
      { start: mistake.start, end: mistake.end, properties: { class: "wrong" } },
    ];
  },
  span(span) {
    const style = String(span.properties.style ?? "");
    delete span.properties.style;
    const name = CLASSES[/#[0-9a-f]{6}/i.exec(style)?.[0] ?? ""];
    if (name) span.properties.class = name;
  },
  line(line) {
    // A span without a class says nothing, and a page of the reference would have thousands.
    line.children = line.children.flatMap((child) =>
      child.type === "element" && !child.properties.class ? child.children : [child],
    );
  },
  pre(pre) {
    delete pre.properties.style;
    delete pre.properties.class;
  },
  root(root) {
    const marks = this.options.meta?.__raw?.split(/\s+/) ?? [];
    const { mistake } = this.meta as { mistake?: Mistake };
    const caption: Element[] = [];
    if (mistake) caption.push(element("p", { class: "verdict" }, mistake.message));
    const whole = wholeConfig(this.source);
    if (marks.includes("playground") && /^\[\[sites\]\]/m.test(whole)) {
      const open = mistake ? "fix it in the playground" : "open in the playground";
      caption.push(element("a", { href: linkTo(whole) }, open));
    }
    root.children = [
      element(
        "figure",
        { class: "code" },
        ...root.children.filter((child) => child.type === "element"),
        ...(caption.length > 0 ? [element("figcaption", {}, ...caption)] : []),
        copyButton(),
      ),
    ];
  },
};
