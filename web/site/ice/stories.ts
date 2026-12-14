import { play, resurface } from "./play";

function setup() {
  const list = document.querySelector<HTMLElement>(".setup-route");
  const button = document.querySelector<HTMLButtonElement>("[data-setup]");
  if (!list || !button) return;
  const clear = () => list.classList.remove("prepared", "launched");
  window.sharpenIce.transport(list, button, {
    threshold: 0.23,
    prime: () => list.classList.add("prepared"),
    settle: clear,
    run: () => {
      list.getBoundingClientRect();
      list.classList.add("launched");
      return clear;
    },
  });
}

function entrances() {
  if (!("IntersectionObserver" in window)) return;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.1) continue;
        observer.unobserve(entry.target);
        entry.target.classList.add("skating");
      }
    },
    { threshold: 0.1 },
  );
  for (const el of document.querySelectorAll(
    ".channel,.feature.product,.plans-art,.positions-demo,.line-demo,.setup-route,.roles,.feature .copy>h2,.questions h2",
  ))
    observer.observe(el);
}

export function startStories() {
  setup();
  entrances();
  for (const stage of document.querySelectorAll<HTMLElement>(
    ".theatre[data-story]",
  )) {
    const name = stage.dataset.story;
    const surface = stage.querySelector<HTMLElement>(".picture");
    const button = stage.querySelector<HTMLButtonElement>(
      "button[data-replay]",
    );
    if (!surface || !button) continue;
    const { transport } = window.sharpenIce;
    if (name === "skate" || name === "rink" || name === "zam") {
      transport(surface, button, {
        run: () =>
          name === "zam" ? resurface(surface) : play(surface, name === "skate"),
        threshold: name === "rink" ? 0.25 : 0.74,
      });
    } else if (name === "napkin") {
      const art = surface.querySelector<HTMLElement>(".np-figure");
      if (!art) continue;
      const clear = () => art.classList.remove("np-on", "np-running");
      transport(surface, button, {
        prime: () => art.classList.add("np-on"),
        settle: clear,
        run: () => {
          art.getBoundingClientRect();
          art.classList.add("np-on", "np-running");
          return clear;
        },
      });
    }
  }
}
