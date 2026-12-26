/**
 * A small editor: a `textarea` whose letters are clear, over the same text in colours. Both wrap
 * alike and are as high as the text, and the box around them scrolls. So the browser does the
 * typing, the selection, the undoing and the phone's keyboard.
 */
import { highlight, type Language, type Token } from "./highlight";

/** Two spaces, the indent of the docs. */
const INDENT = "  ";

export interface Mark {
  line: number;
  /** From 1. The mark is on the token there. */
  column: number | null;
  severity: "error" | "warning";
}

interface Options {
  /** The box that scrolls. Holds the coloured text and the `textarea`. */
  box: HTMLElement;
  language(text: string): Language;
  changed?(text: string): void;
  /** The line of the caret. */
  moved?(line: number): void;
  /** Takes the return key, unless it is held with shift. */
  enter?(): void;
}

/**
 * The pixels a browser keeps at each side of a field, whatever its padding: three in many versions
 * of iOS, none elsewhere. A line of ten letters tells, which wraps where they are kept.
 */
function keptAside(): number {
  const probe = document.createElement("textarea");
  probe.value = "0123456789";
  probe.style.cssText =
    "position:absolute;visibility:hidden;height:0;padding:0;border:0;overflow:hidden;" +
    "font:16px/20px monospace;overflow-wrap:anywhere;width:calc(10ch + 2px)";
  document.body.append(probe);
  const wraps = probe.scrollHeight > 30;
  probe.remove();
  return wraps ? 3 : 0;
}

export class Editor {
  readonly field: HTMLTextAreaElement;
  private readonly paper: HTMLElement;
  private drawn: string[] = [];
  private marks: Mark[] = [];
  private lit: ReadonlySet<number> = new Set();
  private line = 0;

  constructor(private readonly options: Options) {
    this.field = options.box.querySelector("textarea")!;
    this.paper = options.box.querySelector("pre")!;
    options.box.style.setProperty("--kept", `${keptAside()}px`);
    this.field.addEventListener("input", () => this.edited());
    this.field.addEventListener("keydown", (event) => this.key(event));
    document.addEventListener("selectionchange", () => {
      if (document.activeElement === this.field) this.caret();
    });
    // Firefox tells of a caret in a field there and nowhere else.
    this.field.addEventListener("selectionchange", () => this.caret());
    new ResizeObserver(() => this.follow()).observe(options.box);
    this.draw();
  }

  get text(): string {
    return this.field.value;
  }

  /** The line of the caret, from 1. */
  get caretLine(): number {
    return this.text.slice(0, this.field.selectionStart).split("\n").length;
  }

  /** Puts another text in place, as something the visitor can undo. */
  replace(text: string): void {
    if (text === this.text) return;
    const focused = document.activeElement;
    this.field.focus({ preventScroll: true });
    this.field.setSelectionRange(0, this.text.length);
    this.insert(text);
    this.field.setSelectionRange(0, 0);
    if (focused instanceof HTMLElement && focused !== this.field) {
      focused.focus({ preventScroll: true });
    } else if (focused !== this.field) this.field.blur();
    this.options.box.scrollTop = 0;
  }

  /** Puts a text in place without a trace in the history. */
  start(text: string): void {
    this.field.value = text;
    this.draw();
  }

  /** Writes over `length` letters at a line and column. */
  write(line: number, column: number, length: number, text: string): void {
    const at = this.offset(line) + column - 1;
    this.field.focus({ preventScroll: true });
    this.field.setSelectionRange(at, at + length);
    this.insert(text);
  }

  mark(marks: Mark[]): void {
    this.marks = marks;
    this.draw();
  }

  /** Lights lines, and shows the first of them if none is in sight. */
  light(lines: Iterable<number>, show = false): void {
    const next = new Set(lines);
    for (const line of this.lit) if (!next.has(line)) this.row(line)?.classList.remove("lit");
    for (const line of next) this.row(line)?.classList.add("lit");
    this.lit = next;
    if (show && next.size > 0) this.show(Math.min(...next), Math.max(...next));
  }

  show(first: number, last = first): void {
    const [top, bottom] = [this.row(first), this.row(last)];
    if (!top || !bottom) return;
    const { box } = this.options;
    const view = box.getBoundingClientRect();
    const [from, to] = [top.getBoundingClientRect().top, bottom.getBoundingClientRect().bottom];
    if (from >= view.top && to <= view.bottom) return;
    const margin = Math.max(24, (view.height - (to - from)) / 2);
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    box.scrollTo({ top: box.scrollTop + from - view.top - margin, behavior });
  }

  /** Puts the caret at a place in the text. */
  goTo(line: number, column = 1): void {
    const at = this.offset(line) + column - 1;
    this.field.focus({ preventScroll: true });
    this.field.setSelectionRange(at, at);
    this.show(line);
  }

  private row(line: number): Element | undefined {
    return this.paper.children[line - 1];
  }

  private offset(line: number): number {
    const lines = this.text.split("\n").slice(0, line - 1);
    return lines.reduce((sum, one) => sum + one.length + 1, 0);
  }

  private insert(text: string): void {
    // The one way to change a field that its undo knows of. It writes where the focus is, and a
    // field that is not shown cannot have it.
    const focused = document.activeElement === this.field;
    const write = (): boolean =>
      text ? document.execCommand("insertText", false, text) : document.execCommand("delete");
    if (focused && write()) return;
    const { selectionStart, selectionEnd } = this.field;
    this.field.setRangeText(text, selectionStart, selectionEnd, "end");
    this.edited();
  }

  private edited(): void {
    this.marks = [];
    this.draw();
    this.options.changed?.(this.text);
    this.caret();
  }

  /** Where the caret is on the screen, read from the same place in the coloured text. */
  private caretBox(): DOMRect | undefined {
    const row = this.row(this.caretLine);
    if (!row) return undefined;
    let left = this.field.selectionStart - this.offset(this.caretLine);
    const letters = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = letters.nextNode(); node; node = letters.nextNode()) {
      const { length } = node.textContent!;
      if (left <= length) {
        const range = document.createRange();
        range.setStart(node, Math.max(0, left - 1));
        range.setEnd(node, left);
        return range.getBoundingClientRect();
      }
      left -= length;
    }
    return row.getBoundingClientRect();
  }

  /** Keeps the caret in sight. Not every browser scrolls a box for the field in it. */
  private follow(): void {
    if (document.activeElement !== this.field) return;
    const caret = this.caretBox();
    if (!caret) return;
    const { box } = this.options;
    const view = box.getBoundingClientRect();
    const margin = Math.min(caret.height, (view.height - caret.height) / 2);
    const [over, under] = [view.top + margin - caret.top, caret.bottom + margin - view.bottom];
    if (over > 0) box.scrollTop -= over;
    else if (under > 0) box.scrollTop += under;
  }

  private caret(): void {
    this.follow();
    const line = this.caretLine;
    if (line === this.line) return;
    this.line = line;
    this.options.moved?.(line);
  }

  /** Draws the lines that are not what they were. */
  private draw(): void {
    const lines = highlight(this.text, this.options.language(this.text));
    lines.forEach((tokens, n) => {
      const mark = this.marks.find((one) => one.line === n + 1);
      const html = lineHtml(tokens, mark);
      if (this.drawn[n] === html) return;
      const row = this.paper.children[n] ?? this.paper.appendChild(document.createElement("div"));
      row.innerHTML = html;
      row.classList.toggle("bad", mark?.severity === "error");
      this.drawn[n] = html;
    });
    this.drawn.length = lines.length;
    while (this.paper.children.length > lines.length) this.paper.lastElementChild!.remove();
    this.light(this.lit);
  }

  private key(event: KeyboardEvent): void {
    const { field } = this;
    if (event.isComposing || event.altKey) return;
    const command = event.metaKey || event.ctrlKey;
    if (event.key === "Enter" && this.options.enter && !event.shiftKey) {
      event.preventDefault();
      this.options.enter();
    } else if (event.key === "Enter" && !command && !this.options.enter) {
      event.preventDefault();
      const before = this.text.slice(0, field.selectionStart).split("\n").at(-1)!;
      const [spaces] = /^\s*/.exec(before)!;
      this.insert(`\n${spaces}${/[[{(]\s*$/.test(before) ? INDENT : ""}`);
    } else if (event.key === "Tab" && !command && !this.options.enter && !this.leaving) {
      event.preventDefault();
      this.indent(event.shiftKey);
    } else if (event.key === "/" && command && !this.options.enter) {
      event.preventDefault();
      this.lines((lines) =>
        lines.every((line) => /^\s*(#|$)/.test(line))
          ? lines.map((line) => line.replace(/^(\s*)# ?/, "$1"))
          : lines.map((line) => line.replace(/^(\s*)(?=\S)/, "$1# ")),
      );
    }
    // Escape, then tab, leaves the field for those who move by keyboard.
    this.leaving = event.key === "Escape";
  }
  private leaving = false;

  private indent(back: boolean): void {
    const { selectionStart, selectionEnd } = this.field;
    if (!back && !this.text.slice(selectionStart, selectionEnd).includes("\n")) {
      this.insert(INDENT);
      return;
    }
    this.lines((lines) =>
      lines.map((line) => (back ? line.replace(/^ {1,2}/, "") : line && INDENT + line)),
    );
  }

  /** Changes the selected lines as a whole, and keeps them selected. */
  private lines(change: (lines: string[]) => string[]): void {
    const { field, text } = this;
    const { selectionStart, selectionEnd } = field;
    const from = text.lastIndexOf("\n", selectionStart - 1) + 1;
    const next = text.indexOf("\n", Math.max(from, selectionEnd - 1));
    const to = next === -1 ? text.length : next;
    const before = text.slice(from, to);
    const after = change(before.split("\n")).join("\n");
    if (after === before) return;
    field.setSelectionRange(from, to);
    this.insert(after);
    if (before.includes("\n")) field.setSelectionRange(from, from + after.length);
    else {
      const caret = Math.max(from, selectionStart + after.length - before.length);
      field.setSelectionRange(caret, caret);
    }
  }
}

const escape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const span = (text: string, names: string): string =>
  names ? `<span class="${names}">${escape(text)}</span>` : escape(text);

/** A line as HTML. An empty one holds a break, so that it is as high as the others. */
export function lineHtml(tokens: Token[], mark?: Mark): string {
  let column = 1;
  let html = "";
  for (const { text, tone } of tokens) {
    const holds =
      mark?.column != null && mark.column >= column && mark.column < column + text.length;
    html += span(text, [tone, holds ? `mark ${mark.severity}` : ""].filter(Boolean).join(" "));
    column += text.length;
  }
  return html || "<br>";
}
