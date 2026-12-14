import { play, resurface } from "./play";

function setup() {
  const list = document.querySelector<HTMLElement>(".setup-route");
  const button = document.querySelector<HTMLButtonElement>("[data-setup]");
  const puck = list?.querySelector<SVGSVGElement>(".puck");
  if (!list || !button || !puck) return;
  window.sharpenIce.transport(list, button, {
    threshold: 0.23,
    run: () => {
      list.classList.add("launched");
      const targets = [...list.querySelectorAll<HTMLElement>(".step-number")];
      const parent = list.getBoundingClientRect();
      const points = targets.map(
        (target) => target.getBoundingClientRect().top - parent.top,
      );
      const sequence: Animation[] = [];
      const frames: Keyframe[] = [];
      // The puck slides along the ice between the actual step positions.
      // Each number receives the pass before releasing it to the next step.
      const interval = 860;
      const hold = 325;
      const duration = interval * (targets.length - 1) + hold;
      for (const [i, target] of targets.entries()) {
        const delay = i * interval;
        const transform = `translateY(${points[i]}px) rotate(${i * 210}deg)`;
        frames.push(
          { transform, offset: delay / duration },
          {
            transform,
            offset: (delay + hold) / duration,
            easing: "cubic-bezier(.22,.1,.45,1)",
          },
        );
        sequence.push(
          target.animate(
            [
              { background: "var(--glass)", color: "var(--snow)" },
              {
                background: "var(--accent)",
                color: "var(--inverse)",
                transform: "scale(1.09)",
                offset: 0.36,
              },
              {
                background: "var(--accent)",
                color: "var(--inverse)",
                transform: "none",
              },
            ],
            { duration: hold, delay: Math.max(0, delay - 110), fill: "both" },
          ),
        );
      }
      sequence.push(puck.animate(frames, { duration, fill: "both" }));
      const clear = () => {
        for (const step of sequence) step.cancel();
        list.classList.remove("launched");
      };
      const size = new ResizeObserver(() => {
        if (
          list.offsetWidth !== Math.round(parent.width) ||
          list.offsetHeight !== Math.round(parent.height)
        )
          clear();
      });
      size.observe(list);
      return () => {
        size.disconnect();
        clear();
      };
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
