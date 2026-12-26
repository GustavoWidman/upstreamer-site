import { copy, say } from "./copy";
import "./part";

/* The list of the sections marks the one that is being read. */

const links = [...document.querySelectorAll<HTMLAnchorElement>(".sections a, .within a")];
const targets = [...new Set(links.map((link) => link.hash.slice(1)))]
  .map((id) => document.getElementById(id))
  .filter((heading) => heading !== null);

function markSection(): void {
  const line = innerHeight * 0.3;
  const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
  const read = targets.filter((heading) => heading.getBoundingClientRect().top <= line);
  const current = atEnd && scrollY > 0 ? targets.at(-1) : read.at(-1);
  for (const link of links) {
    if (current && link.hash === `#${current.id}`) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
}

let waiting = false;
addEventListener(
  "scroll",
  () => {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      markSection();
    });
  },
  { passive: true },
);
markSection();

/* On a phone the contents lie over the page, and a link into the page has to clear them. */

const contents = document.querySelector<HTMLElement>("#contents");
const here = contents?.querySelector<HTMLElement>('[aria-current="page"]');
if (contents && here && here.offsetTop > contents.clientHeight - 60) {
  contents.scrollTop = here.offsetTop - contents.clientHeight / 2;
}
contents?.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("a")) contents.hidePopover?.();
});

/* The page as Markdown, for a note or a language model. */

document.addEventListener("click", async (event) => {
  const button =
    event.target instanceof Element ? event.target.closest<HTMLElement>("[data-page]") : null;
  if (!button) return;
  const path = button.dataset.page ?? "";
  const label = button.textContent;
  const text = fetch(path).then((answer) => (answer.ok ? answer.text() : Promise.reject(answer)));
  let done = false;
  try {
    // Safari only lets a page write what it loads when the loading is inside the item.
    const item = text.then((body) => new Blob([body], { type: "text/plain" }));
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": item })]);
    done = true;
  } catch {
    done = await text.then(copy, () => false);
  }
  if (!done) {
    location.href = path;
    return;
  }
  button.textContent = "copied";
  say("copied");
  setTimeout(() => (button.textContent = label), 1600);
});

/* The search loads when it is wanted. */

const openers = document.querySelectorAll<HTMLElement>("[data-search]");
const openSearch = async () => (await import("./search")).open();
for (const opener of openers) {
  opener.addEventListener("click", openSearch);
  opener.addEventListener("pointerenter", () => void import("./search"), { once: true });
}
document.addEventListener("keydown", (event) => {
  const typing =
    event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]");
  const asked =
    (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey && !event.altKey) ||
    (event.key === "k" && (event.metaKey || event.ctrlKey));
  if (!asked) return;
  event.preventDefault();
  void openSearch();
});
