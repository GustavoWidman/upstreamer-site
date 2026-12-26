/**
 * Copies the text a `data-copy` button names, or the text of the element whose id is in
 * `data-copy-from`. The button's parent carries the outcome as a class for the stylesheet:
 * `copied`, then `leaving`, or `failed` with the text selected for the reader to copy.
 */

const SHOWN = 1800;
const LEAVING = 320;
const timers = new WeakMap<Element, number>();

/** Writes to the clipboard, through the old way where the page may not use the new one. */
export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.cssText = "position:fixed;top:0;opacity:0";
    const focused = document.activeElement;
    document.body.append(field);
    field.select();
    const done = document.execCommand("copy");
    field.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    return done;
  }
}

/** Tells a screen reader what happened. */
export function say(text: string): void {
  let status = document.querySelector("#said");
  if (!status) {
    status = document.createElement("p");
    status.id = "said";
    status.className = "unseen";
    status.setAttribute("role", "status");
    document.body.append(status);
  }
  status.textContent = "";
  requestAnimationFrame(() => (status.textContent = text));
}

function show(holder: Element, state: string): void {
  window.clearTimeout(timers.get(holder));
  holder.classList.remove("copied", "leaving", "failed");
  holder.classList.add(state);
  if (state === "copied") {
    timers.set(
      holder,
      window.setTimeout(() => show(holder, "leaving"), SHOWN),
    );
  } else if (state === "leaving") {
    timers.set(
      holder,
      window.setTimeout(() => holder.classList.remove("leaving"), LEAVING),
    );
  }
}

document.addEventListener("click", async (event) => {
  const button = event.target instanceof Element ? event.target.closest("button") : null;
  if (!button || !button.matches("[data-copy], [data-copy-from]")) return;
  const holder = button.parentElement ?? button;
  const source = document.getElementById(button.dataset.copyFrom ?? "");
  const done = await copy(button.dataset.copy ?? source?.innerText ?? "");
  show(holder, done ? "copied" : "failed");
  say(done ? "copied" : "copying failed, select the text instead");
  if (done) {
    button.dispatchEvent(new CustomEvent("copied", { bubbles: true }));
  } else {
    const text = holder.querySelector("code");
    if (text) window.getSelection()?.selectAllChildren(text);
  }
});
