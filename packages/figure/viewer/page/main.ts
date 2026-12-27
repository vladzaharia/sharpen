import { el, segmented } from "./ui";
import { STYLES } from "../../src";
import { playerView } from "./player";
import { betterView } from "./better";
import { gameView } from "./game";
import { openWorld } from "./world";
import "./lens";

type View = { panel: HTMLElement; bar: HTMLElement | null; update(dt: number): void; after(): void; enter(): void; leave(): void; resize(): void; key(code: string): void };

type Name = "player" | "game" | "better";

async function begin() {
  const app = document.getElementById("app") as HTMLElement;
  const stage = el("div", { class: "stage" });
  const side = el("aside", { class: "side" });
  const foot = el("footer", { class: "foot" });
  const pane = el("div", { class: "pane" });
  stage.append(pane);
  const choice = segmented("View", [{ value: "player", name: "Player" }, { value: "game", name: "Game" }, { value: "better", name: "Better" }] as { value: Name; name: string }[], "player", (name) => show(name), false);
  app.append(el("header", { class: "head" }, choice.node), stage, side, foot);
  const world = await openWorld(pane, document.documentElement);
  const make: Record<Name, () => View> = {
    player: () => playerView(world, pane),
    game: () =>
      gameView(world, pane, (moment) => {
        const next = (views.better ??= make.better()) as ReturnType<typeof betterView>;
        next.take(moment);
        show("better");
      }),
    better: () => betterView(world, pane),
  };
  const views: Partial<Record<Name, View>> = {};
  let now: Name | null = null;

  function show(name: Name) {
    if (now) views[now]?.leave();
    now = name;
    const view = (views[name] ??= make[name]());
    side.replaceChildren(view.panel);
    foot.replaceChildren(...(view.bar ? [view.bar] : []));
    foot.hidden = !view.bar;
    app.dataset.view = name;
    world.update = view.update;
    world.after = view.after;
    view.enter();
    choice.set(name);
    try {
      history.replaceState(null, "", `#${name}`);
    } catch {
      // A page opened from disk may not write its address.
    }
  }
  new ResizeObserver(() => now && views[now]?.resize()).observe(pane);
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).closest("input:not([type=range]):not([type=radio]):not([type=checkbox]), select, button")) return;
    if (e.code === "Space") e.preventDefault();
    if (now) views[now]?.key(e.code);
  });
  const asked = location.hash.slice(1) as Name;
  show(asked in make ? asked : "player");
  Object.assign(window, { FIGURE_PAGE: { world, views, show, styles: STYLES } });
}
void begin();
