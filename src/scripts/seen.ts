/** A chart below the window waits there, and draws itself when half of it has come in. */

const seen = new IntersectionObserver(
  (entries) => {
    for (const { intersectionRatio, target } of entries) {
      if (intersectionRatio < 0.5) continue;
      target.classList.remove("waits");
      seen.unobserve(target);
    }
  },
  { threshold: 0.5 },
);
const below = [...document.querySelectorAll(".lane, .plot")].filter(
  (part) => part.getBoundingClientRect().top >= innerHeight,
);
for (const part of below) {
  part.classList.add("waits");
  seen.observe(part);
}

export {};
