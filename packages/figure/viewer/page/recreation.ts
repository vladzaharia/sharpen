// The Recreation layer over the Replay page's stage. Time, play and the chosen
// player come from that page; the camera, the slider and the style are ours.
import fly from "icon:rotate-3d";
import back from "icon:video";
import { STYLES, type StyleName } from "../../src";
import { fit, ready } from "./files";
import "./lens";
import { openGame, type Raw } from "./people";
import { type Camera, CAMERAS, filmPicture, rebuild } from "./rebuild";
import { button, el, select, slider } from "./ui";
import { openWorld } from "./world";

type Page = { name: string; data: Raw; video: HTMLVideoElement; roster: HTMLElement; style: string };

async function openRecreation(layer: HTMLElement, page: Page) {
  const root = layer.attachShadow({ mode: "open" });
  const pane = el("div", { class: "pane" });
  const { video } = page;
  const picture = filmPicture(() => (video.error ? null : video));
  const stage = el("div", { class: "stage page" }, el("div", { class: "filmpane" }, picture.canvas), pane);
  await new Promise((done) => root.append(el("link", { rel: "stylesheet", href: page.style, onload: done, onerror: done }), stage));
  stage.classList.add("busy");
  // The page under this one has hands of its own.
  for (const kind of ["pointerdown", "pointermove", "pointerup", "pointercancel", "wheel", "click", "dblclick"]) layer.addEventListener(kind, (e) => e.stopPropagation());

  const world = await openWorld(pane, stage);
  const made = rebuild(world, pane, () => refresh());
  const state = { style: fit("playbook", "skater"), over: 1, on: false, t: 0 };
  const start = page.data.film?.start ?? 0;
  const game = await openGame(page.name, page.data);

  const cameras = select<Camera>("Camera", (Object.keys(CAMERAS) as Camera[]).map((value) => ({ value, name: CAMERAS[value] })), "film", (next) => made.go(next));
  const style = select("Style", (Object.keys(STYLES) as StyleName[]).map((one) => ({ value: one, name: STYLES[one].name, off: !ready(one, "skater") })), state.style, (next) => {
    state.style = next;
    void made.wear(next);
  });
  const mixing = slider("From film to recreation", [0, 1, 0.01], 1, (value) => blend(value));
  const over = el("div", { class: "mix" }, el("span", {}, "Film"), mixing.node, el("span", {}, "3D"));
  const leave = button("Fly in", () => made.go("free", 1.4), { sign: fly });
  const home = button("Back to film", () => made.go("film", 1.2), { sign: back });
  pane.append(el("div", { class: "tools" }, over, leave, home, el("div", { class: "picks" }, cameras.node, style.node)));
  function blend(value: number) {
    state.over = value;
    made.blend(value);
  }

  /** The page's own list of players, both ways. */
  const chips = () => [...page.roster.querySelectorAll<HTMLButtonElement>("button")];
  const same = (chip: HTMLButtonElement, one: { number: string | null; side: "a" | "b" | null }) => {
    const said = chip.getAttribute("aria-label") ?? "";
    return !!one.number && !!one.side && said.split(/\W+/).includes(one.number) && said.includes(game.teams[one.side].name);
  };
  let told: string | null = null;
  new MutationObserver(() => {
    if (!state.on) return;
    const chip = chips().find((one) => one.getAttribute("aria-pressed") === "true");
    const who = (chip && made.present().find((one) => same(chip, one))?.id) ?? null;
    if (who === told) return;
    told = who;
    if (told !== made.chosen) made.choose(told);
  }).observe(page.roster, { attributes: true, attributeFilter: ["aria-pressed"], subtree: true });
  function refresh() {
    const { camera, chosen } = made;
    cameras.set(camera);
    stage.dataset.way = camera === "film" ? "over" : video.error ? "none" : "small";
    over.hidden = leave.hidden = camera !== "film";
    home.hidden = camera === "film";
    if (chosen === told) return;
    const [was, now] = [told, chosen].map((id) => made.present().find((one) => one.id === id));
    told = chosen;
    const who = now ?? was;
    const chip = who && chips().find((one) => same(one, who));
    if (chip && (chip.getAttribute("aria-pressed") === "true") !== !!now) chip.click();
  }

  let shown = 0;
  world.update = (dt) => {
    if (!state.on) return;
    state.t = picture.time(made.camera !== "film", state.t + start, game.early) - start;
    // The first look goes from the film into its recreation.
    if (shown < 1 && made.count) {
      shown = Math.min(1, shown + dt / 2.6);
      const u = Math.max(0, (shown - 0.25) / 0.75);
      blend(u * u * (3 - 2 * u));
      mixing.set(state.over);
    }
    made.update(state.t, dt);
    picture.draw(made.crop);
  };
  world.after = made.after;
  mixing.node.addEventListener("pointerdown", () => (shown = 1));

  made.enter();
  made.open(game);
  made.go("film", 0);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) shown = 1;
  else blend(0);
  await made.wear(state.style);
  stage.classList.remove("busy");
  refresh();
  const view = {
    world, made, state,
    enter() {
      state.on = true;
      world.wake = 3;
    },
    leave() {
      state.on = false;
    },
  };
  Object.assign(window, { FIGURE_RECREATION: view });
  return view;
}
Object.assign(window, { openRecreation });
