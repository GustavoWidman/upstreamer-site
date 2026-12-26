import { search } from "../lib/search";
import type { Entry, Hit } from "../lib/search";

const dialog = document.querySelector<HTMLDialogElement>("#search")!;
const input = dialog.querySelector("input")!;
const list = dialog.querySelector("ol")!;

let entries: Promise<Entry[]> | undefined;
const load = () =>
  (entries ??= fetch("/docs/search.json")
    .then((answer) => (answer.ok ? answer.json() : Promise.reject(new Error(answer.statusText))))
    .catch((error: unknown) => {
      entries = undefined;
      throw error;
    }));
void load().catch(() => {});

/** The text with the words of the question marked. */
function marked(text: string, words: string[]): (Node | string)[] {
  const escaped = words.map((word) => word.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`));
  if (escaped.length === 0) return [text];
  return text.split(new RegExp(`(${escaped.join("|")})`, "gi")).map((piece, index) => {
    if (index % 2 === 0) return piece;
    const mark = document.createElement("mark");
    mark.textContent = piece;
    return mark;
  });
}

function row({ entry, excerpt }: Hit, words: string[]): HTMLLIElement {
  const item = document.createElement("li");
  const link = document.createElement("a");
  link.href = entry.url;
  const name = document.createElement(entry.isKey ? "code" : "b");
  name.append(...marked(entry.name, words));
  const page = document.createElement("span");
  page.textContent = entry.page === entry.name ? "" : entry.page;
  const text = document.createElement("p");
  text.append(...marked(excerpt, words));
  link.append(name, page, text);
  item.append(link);
  return item;
}

function note(text: string): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "note";
  item.textContent = text;
  return item;
}

async function answer(): Promise<void> {
  const question = input.value.trim();
  if (question === "") {
    list.replaceChildren();
    return;
  }
  try {
    const hits = search(await load(), question);
    if (question !== input.value.trim()) return;
    const words = question.toLowerCase().split(/\s+/);
    list.replaceChildren(
      ...(hits.length > 0 ? hits.map((hit) => row(hit, words)) : [note("nothing found")]),
    );
    list.scrollTop = 0;
  } catch {
    list.replaceChildren(note("the search did not load. check the connection and try again"));
  }
}

const rows = () => [...list.querySelectorAll("a")];

input.addEventListener("input", () => void answer());
dialog.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  const all = rows();
  const at = all.indexOf(document.activeElement as HTMLAnchorElement);
  if (event.key === "ArrowDown") (all[at + 1] ?? all[0])?.focus();
  else if (event.key === "ArrowUp") (at > 0 ? all[at - 1] : input)?.focus();
  else if (event.key === "Enter" && document.activeElement === input) all[0]?.click();
  else return;
  event.preventDefault();
});
dialog.addEventListener("click", (event) => {
  const target = event.target as Element;
  // The dialog itself is only hit beside its content, and a link may lead into this very page.
  if (target === dialog || target.closest("a")) dialog.close();
});

export function open(): void {
  if (dialog.open) return;
  dialog.showModal();
  input.select();
}
