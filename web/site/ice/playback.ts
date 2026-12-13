import { clockFeature } from "../../brand/clock-feature";
import { type Reply, result, seats } from "./game";

type Figure = HTMLElement;
const settings = matchMedia("(prefers-reduced-motion: reduce)");
const active = new WeakMap<Figure, () => void>();
const select = (figure: Figure) => figure.querySelector(".scene") ?? figure;
const isBench = (figure: Figure) => figure.dataset.scene === "bench";

function display(figure: Figure, reply: Reply, arrivals: number) {
  const board = result(reply, arrivals);
  const bench = figure.querySelector<HTMLElement>(".bench");
  if (!bench) return;
  bench.dataset.playing = String(board.joining);
  figure.dataset.answer = reply ?? "";
  figure.dataset.arrivals = String(arrivals);
  const write = (selector: string, value: string) => {
    const node = bench.querySelector(selector);
    if (node && node.textContent !== value) node.textContent = value;
  };
  write(".arena-digit", String(board.count));
  write(".arena-large", board.status);
  write(".arena-small", board.tally);
  for (const [i, tick] of bench.querySelectorAll(".arena-tick").entries())
    tick.setAttribute("fill", i < board.count ? "var(--clock)" : "#394349");
  figure.setAttribute("aria-label", board.description);
  figure.dispatchEvent(new Event("icechange"));
}

function reply(figure: Figure, answer: Reply) {
  if (!isBench(figure)) return;
  active.get(figure)?.();
  figure.classList.add("done");
  figure.classList.remove("run", "primed");
  display(figure, answer, seats);
}

function start(figure: Figure) {
  active.get(figure)?.();
  const stage = select(figure);
  stage.classList.remove("primed", "run");
  figure.classList.add("done");
  if (settings.matches) {
    if (isBench(figure)) display(figure, null, seats);
    return;
  }
  if (isBench(figure)) display(figure, null, 0);
  stage.getBoundingClientRect();
  stage.classList.add("run");
}

function play(figure: Figure) {
  if (!active.has(figure)) watch(figure, true);
  start(figure);
}

function watch(figure: Figure, manual = false) {
  if (active.has(figure)) return;
  let observer: IntersectionObserver | undefined;
  const stop = () => observer?.disconnect();
  active.set(figure, stop);
  const button = figure
    .closest("[data-replay-scene]")
    ?.querySelector<HTMLButtonElement>("button[data-replay]");
  button?.addEventListener("click", () => play(figure));
  if (isBench(figure)) {
    figure.addEventListener("animationstart", (event) => {
      if (
        event.animationName !== "sit-down" ||
        !(event.target instanceof SVGElement)
      )
        return;
      const position = Number(event.target.dataset.order);
      if (
        position > Number(figure.dataset.arrivals) &&
        position <= seats &&
        !figure.dataset.answer
      )
        display(figure, null, position);
    });
  }
  const prepare = () => {
    stop();
    const stage = select(figure);
    stage.classList.remove("primed", "run");
    if (button) button.disabled = settings.matches;
    if (settings.matches || figure.dataset.answer) {
      figure.classList.add("done");
      if (isBench(figure))
        display(figure, (figure.dataset.answer || null) as Reply, seats);
      return;
    }
    if (
      !("IntersectionObserver" in window) ||
      figure.closest("[data-opening]")
    ) {
      start(figure);
      return;
    }
    stage.classList.add("primed");
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (
          entry?.isIntersecting &&
          entry.intersectionRatio >= 0.29 &&
          !figure.dataset.answer
        )
          start(figure);
      },
      { threshold: 0.29 },
    );
    observer.observe(figure);
  };
  settings.addEventListener("change", prepare);
  if (!manual) prepare();
}

function mount(root: ParentNode = document) {
  const style = document.documentElement.style;
  if (
    !style.getPropertyValue("--clock-feature") &&
    root.querySelector(".ice-digits")
  )
    style.setProperty("--clock-feature", clockFeature(Math.random()));
  for (const figure of root.querySelectorAll<Figure>(
    "figure.ice-art[data-scene]",
  ))
    watch(figure);
}
declare global {
  interface Window {
    sharpenIce: { mount: typeof mount; play: typeof play; reply: typeof reply };
  }
}
window.sharpenIce = { mount, play, reply };
