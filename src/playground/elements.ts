/** Small makers of elements. */

export function element<K extends keyof HTMLElementTagNameMap>(
  name: K,
  className = "",
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const made = document.createElement(name);
  if (className) made.className = className;
  made.append(...children);
  return made;
}

export const paragraph = (text: string, className = ""): HTMLElement =>
  element("p", className, text);

export function button(text: string, press: () => void): HTMLButtonElement {
  const made = element("button", "", text);
  made.type = "button";
  made.addEventListener("click", press);
  return made;
}

/** Writes a text where it is not already. */
export function write(node: Element, text: string): void {
  if (node.textContent !== text) node.textContent = text;
}
