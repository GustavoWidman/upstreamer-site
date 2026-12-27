/** Each chart draws itself when it is first seen. */

const seen = new IntersectionObserver(
  (entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      target.classList.add("seen");
      seen.unobserve(target);
    }
  },
  { rootMargin: "0px 0px -12% 0px" },
);
for (const part of document.querySelectorAll(".lanes section, .plot")) seen.observe(part);

export {};
