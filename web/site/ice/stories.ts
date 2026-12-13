import { play } from "./play";

const settings = matchMedia("(prefers-reduced-motion: reduce)");
type Reset = () => void;
type Run = () => Reset | undefined;

// Each story runs once on arrival. Replays cancel their previous animation,
// including plays paused when the user scrolled away.
function story(
  surface: HTMLElement,
  button: HTMLButtonElement,
  run: Run,
  threshold: number,
  prime?: () => void,
) {
  let stop: Reset | undefined;
  let observer: IntersectionObserver | undefined;
  const reset = () => {
    observer?.disconnect();
    stop?.();
    stop = undefined;
    delete surface.dataset.started;
  };
  const start = () => {
    reset();
    if (settings.matches) return;
    surface.dataset.started = "true";
    stop = run();
  };
  const prepare = () => {
    reset();
    button.disabled = settings.matches;
    if (settings.matches) return;
    if (!("IntersectionObserver" in window)) return;
    prime?.();
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (
          entry?.isIntersecting &&
          entry.intersectionRatio + 0.001 >= threshold
        )
          start();
      },
      { threshold },
    );
    observer.observe(surface);
  };
  settings.addEventListener("change", prepare);
  button.addEventListener("click", start);
  prepare();
}

function setup() {
  const list = document.querySelector<HTMLElement>(".setup-route");
  const button = document.querySelector<HTMLButtonElement>("[data-setup]");
  const puck = list?.querySelector<SVGSVGElement>(".puck");
  if (!list || !button || !puck) return;
  story(
    list,
    button,
    () => {
      list.classList.add("launched");
      const targets = [...list.querySelectorAll<HTMLElement>(".step-number")];
      const parent = list.getBoundingClientRect();
      const points = targets.map((mark) => {
        const box = mark.getBoundingClientRect();
        return { x: box.right - parent.left - 10, y: box.top - parent.top - 4 };
      });
      const frames: Keyframe[] = [];
      const sequence: Animation[] = [];
      const interval = 710,
        last = (targets.length - 1) * interval + 370;
      for (const [i, target] of targets.entries()) {
        const point = points[i];
        if (!point) continue;
        const { x, y } = point;
        const delay = i * interval,
          transform = `translate(${x}px,${y}px)`;
        frames.push(
          { transform, offset: delay / last },
          { transform, offset: (delay + 225) / last },
        );
        const next = points[i + 1];
        if (next)
          frames.push({
            transform: `translate(${x - 9}px,${(next.y + y) / 2 - 6}px) rotate(10deg)`,
            offset: (delay + 455) / last,
          });
        sequence.push(
          target.animate(
            [
              { background: "var(--glass)", color: "var(--snow)" },
              {
                background: "var(--accent)",
                color: "var(--inverse)",
                transform: "scale(1.12)",
              },
              {
                background: "var(--accent)",
                color: "var(--inverse)",
                transform: "none",
              },
            ],
            { duration: 260, delay, fill: "both" },
          ),
        );
      }
      frames.push({ ...frames.at(-1), offset: 1 });
      sequence.push(puck.animate(frames, { duration: last, fill: "both" }));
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
    0.23,
  );
}

function goalie() {
  const box = document.getElementById("goalie");
  const next = box?.querySelector<HTMLButtonElement>("[data-next]");
  const invite = box?.querySelector<HTMLElement>("[data-invitation]");
  if (!box || !next || !invite) return;
  const net = box.querySelector<HTMLElement>('[data-scene="net"]');
  const start = net?.getAttribute("aria-label");
  if (!net || !start) return;
  const stages = [...box.querySelectorAll<HTMLElement>("[data-status]")];
  const labels = [...next.querySelectorAll("span")];
  const poses = [
    { spot: "", description: start },
    {
      spot: "bench",
      description: "Remy accepts. The spot in the lineup is still empty.",
    },
    { spot: "goal", description: "The Captain places number 30 Remy in goal." },
  ];
  let index = 0;
  const show = (at: number) => {
    const selected = stages[at];
    const pose = poses[at];
    if (!selected || !pose) return;
    index = at;
    for (const item of stages) item.dataset.active = String(item === selected);
    invite.textContent = selected.dataset.status ?? "";
    net.dataset.cover = pose.spot;
    net.setAttribute("aria-label", pose.description);
    for (const [i, label] of labels.entries())
      label.setAttribute("aria-hidden", String(i !== index));
  };
  next.addEventListener("click", () => {
    show((index + 1) % stages.length);
    if (!index) window.sharpenIce.play(net);
  });
  box.querySelector("[data-replay]")?.addEventListener("click", () => show(0));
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
  goalie();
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
    if (name === "rink" || name === "skate") {
      story(
        surface,
        button,
        () => play(surface, name === "skate"),
        name === "rink" ? 0.25 : 0.74,
      );
    } else if (name === "zam" || name === "napkin") {
      const art = surface.querySelector<HTMLElement>(".zam,.np-figure");
      if (!art) continue;
      const clear = () =>
        art.classList.remove("np-on", "np-running", "crossed");
      const prime = () => {
        if (name === "napkin") art.classList.add("np-on");
      };
      settings.addEventListener("change", clear);
      story(
        surface,
        button,
        () => {
          clear();
          art.getBoundingClientRect();
          prime();
          art.classList.add(name === "napkin" ? "np-running" : "crossed");
          return clear;
        },
        name === "zam" ? 0.74 : 0.29,
        prime,
      );
    }
  }
}
