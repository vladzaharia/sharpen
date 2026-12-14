import { clockFeature } from "../../brand/clock-feature";
import { type Reply, result, seats } from "./game";
import { goalie, save } from "./goalie";
import { transport } from "./transport";

type Figure = HTMLElement;
const active = new WeakMap<Figure, ReturnType<typeof transport>>();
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
  active.get(figure)?.reset();
  display(figure, answer, seats);
}

function watch(figure: Figure) {
  const current = active.get(figure);
  if (current) return current;
  const stage = figure.querySelector<HTMLElement>(".scene") ?? figure;
  const button =
    figure
      .closest("[data-replay-scene]")
      ?.querySelector<HTMLButtonElement>("[data-replay]") ?? null;
  const bench = isBench(figure);
  if (bench) {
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
  const controls = transport(figure, button, {
    opening: Boolean(figure.closest("[data-opening]")),
    canStart: () => !figure.dataset.answer && !figure.dataset.cover,
    prime: () => {
      stage.classList.add("primed");
      // Pause the actual timelines before the browser paints. This also
      // covers animation shorthands nested inside individual drawings.
      for (const track of stage.getAnimations({ subtree: true })) track.pause();
    },
    settle: () => {
      stage.classList.remove("primed", "run");
      figure.classList.add("done");
      if (bench)
        display(figure, (figure.dataset.answer || null) as Reply, seats);
    },
    run: () => {
      if (figure.dataset.cover === "goal") return save(figure);
      if (bench) display(figure, null, 0);
      stage.getBoundingClientRect();
      stage.classList.add("run");
      return () => stage.classList.remove("run");
    },
  });
  if (figure.dataset.scene === "net") goalie(figure, controls);
  active.set(figure, controls);
  return controls;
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
const api = { mount, reply, transport };
declare global {
  interface Window {
    sharpenIce: typeof api;
  }
}
window.sharpenIce = api;
