// The whole rink with everybody of a record: beside the film, over it, or alone.
import fly from "icon:rotate-3d";
import locate from "icon:locate-fixed";
import pauseSign from "icon:pause";
import playSign from "icon:play";
import back from "icon:video";
import sparkle from "icon:trending-up";
import { STYLES, type StyleName } from "../../src";
import type { Moment } from "./better";
import { fit, ready, records } from "./files";
import { openGame, TITLES } from "./people";
import { type Camera, CAMERAS, filmPicture, rebuild } from "./rebuild";
import { button, clock, el, icon, section, segmented, select, slider, tiles, toggle } from "./ui";
import type { World } from "./world";

type Way = "beside" | "over" | "alone";

export function gameView(world: World, pane: HTMLElement, improve: (moment: Moment) => void) {
  const stage = pane.parentElement as HTMLElement;
  const video = el("video", { muted: true, playsInline: true, preload: "auto" });
  const picture = filmPicture(() => (filmed() ? video : null));
  stage.prepend(el("div", { class: "filmpane" }, picture.canvas));
  const made = rebuild(world, pane, () => refresh());
  made.touches(picture.canvas);
  const state = { way: "beside" as Way, t: 0, playing: false, speed: 1, style: fit("playbook", "skater"), over: 0.5 };
  let broken = false;
  let on = false;
  let asked = 0;
  /** Where the film still has to go: one step at a time, always to the last wish. */
  let aimed: number | null = null;
  const filmed = () => !!made.game?.film && !broken;
  video.addEventListener("error", () => {
    broken = true;
    refresh();
  });
  video.addEventListener("ended", () => run(false));

  async function open(name: string) {
    const mine = ++asked;
    stage.classList.add("busy");
    run(false);
    try {
      const game = await openGame(name);
      if (mine !== asked) return;
      broken = false;
      made.open(game);
      state.t = game.begin;
      scrub.limits(0, game.seconds);
      if (game.film) {
        if (video.src !== game.film.src) video.src = game.film.src;
        video.currentTime = game.film.start + state.t;
        made.go("film", 0);
      } else video.removeAttribute("src");
      await made.wear(state.style);
      if (mine !== asked) return;
      refresh();
      run(on);
    } finally {
      if (mine === asked) stage.classList.remove("busy");
    }
  }
  function run(next: boolean) {
    state.playing = next;
    playing.replaceChildren(icon(next ? pauseSign : playSign));
    playing.setAttribute("aria-label", next ? "Pause" : "Play");
    if (!filmed()) return;
    video.playbackRate = state.speed;
    if (next) void video.play().catch(() => {});
    else video.pause();
  }
  function seek(t: number) {
    state.t = t;
    if (filmed()) aimed = t;
  }

  function update(dt: number) {
    const { game } = made;
    if (!game || !on) return;
    if (filmed()) {
      const start = game.film?.start ?? 0;
      if (!video.seeking && aimed !== null) {
        video.currentTime = start + aimed;
        aimed = null;
      } else if (aimed === null) {
        // Under the figures the film leads frame by frame; beside them they move smoothly.
        state.t = picture.time(!(state.way === "over" && made.camera === "film"), state.t + start, game.early) - start;
      }
    } else if (state.playing) state.t = (state.t + dt * state.speed) % game.seconds;
    made.update(state.t, dt);
    picture.draw(made.crop);
    scrub.set(state.t);
    time.textContent = clock(state.t);
    const who = `${made.present().map((one) => one.id)}/${made.chosen}`;
    if (who !== listed) people(who);
  }

  const playing = el("button", { type: "button", class: "button only", onclick: () => run(!state.playing) });
  const scrub = slider("Time", [0, 60, 0.01], 0, (t) => {
    if (state.playing) run(false);
    seek(t);
  });
  const time = el("output", {}, "0:00.0");
  const speed = segmented("Speed", [{ value: "0.25", name: "¼×" }, { value: "0.5", name: "½×" }, { value: "1", name: "1×" }], "1", (v) => {
    state.speed = Number(v);
    video.playbackRate = state.speed;
  }, false);
  const bar = el("div", { class: "bar" }, playing, time, scrub.node, speed.node);

  const record = select<string>("Record", [{ value: "drawn", name: TITLES.drawn as string }], "drawn", (next) => void open(next));
  const way = segmented<Way>("Picture", [{ value: "beside", name: "Side by side" }, { value: "over", name: "Over" }, { value: "alone", name: "3D" }], "beside", (next) => {
    state.way = next;
    if (next !== "alone") made.go("film");
    refresh();
  });
  const cameras = tiles<Camera>("Camera", (Object.keys(CAMERAS) as Camera[]).map((value) => ({ value, name: CAMERAS[value] })), "film", (next) => made.go(next));
  cameras.node.classList.add("four");
  const style = select("Style", (Object.keys(STYLES) as StyleName[]).map((one) => ({ value: one, name: STYLES[one].name, off: !ready(one, "skater") })), state.style, (next) => {
    state.style = next;
    void made.wear(next);
  });
  const forward = button("Show him better", () => {
    if (made.chosen && made.game) improve({ record: made.game.name, id: made.chosen, t: state.t });
  }, { sign: sparkle, kind: "wide" });
  const roster = el("div", { class: "roster" });
  let listed = "";
  function people(key: string) {
    listed = key;
    const { game } = made;
    if (!game) return;
    const now = made.present();
    roster.replaceChildren(
      ...([["a", game.teams.a.name], ["b", game.teams.b.name], [null, "Others"]] as const).flatMap(([side, name]) => {
        const mine = now.filter((one) => one.side === side).sort((p, q) => Number(p.number ?? 999) - Number(q.number ?? 999));
        if (!mine.length) return [];
        const chips = mine.map((one) =>
          el("button", { type: "button", class: "chip", "aria-pressed": String(one.id === made.chosen), "aria-label": made.nameOf(one), onclick: () => made.choose(one.id === made.chosen ? null : one.id) }, one.number ?? (one.kind === "official" ? "Official" : "No number")),
        );
        return [el("h3", {}, name), el("div", { class: "chips" }, ...chips)];
      }),
    );
  }
  const mixing = slider("From film to 3D", [0, 1, 0.01], state.over, (value) => {
    state.over = value;
    made.blend(value);
  });
  const over = el("div", { class: "mix" }, el("span", {}, "Film"), mixing.node, el("span", {}, "3D"));
  const leave = button("Fly in", () => made.go("free", 1.4), { sign: fly });
  const home = button("Back to film", () => made.go("film", 1.2), { sign: back });
  const follow = button("Follow play", () => {
    Object.assign(made.view, { follow: true, zoom: 1 });
    refresh();
  }, { sign: locate });
  const tools = el("div", { class: "tools" }, over, leave, home, follow);
  pane.append(tools);

  function refresh() {
    const film = filmed();
    const { camera } = made;
    const now: Way = film ? state.way : "alone";
    way.set(now);
    // Away from the film's own place there is nothing to lay the film under.
    stage.dataset.way = !on || !film ? "none" : now === "beside" ? "beside" : now === "over" && camera === "film" ? "over" : "small";
    for (const input of way.node.querySelectorAll("input")) input.disabled = !film && input.value !== "alone";
    for (const input of cameras.node.querySelectorAll("input")) if (input.value === "film") input.disabled = !made.game?.lens;
    cameras.set(camera);
    over.hidden = !(now === "over" && camera === "film");
    made.blend(now === "over" ? state.over : 1);
    leave.hidden = camera !== "film";
    home.hidden = camera === "film" || !made.game?.lens;
    follow.hidden = made.view.follow || camera !== "film";
    forward.disabled = !made.chosen;
    tools.hidden = !on;
  }

  const panel = el("div", { class: "panel" },
    section("Record", record.node),
    section("Picture", way.node),
    section("Camera", cameras.node),
    section("Style", style.node),
    section("On the ice", roster, forward),
    section(null, toggle("Skeleton of the chosen one", false, made.bones).node, toggle("Pale where not seen", false, made.honest).node),
  );

  let begun = false;
  let resume = true;
  return {
    panel, bar, update, state, made, video, open,
    after: made.after,
    enter() {
      on = true;
      made.enter();
      refresh();
      if (begun) {
        void made.wear(state.style).then(() => run(resume));
        return;
      }
      begun = true;
      void records().then(async (names) => {
        const all = ["minute", "scrimmage", "five"].filter((one) => names.includes(one));
        const first = all[0] ?? "drawn";
        record.fill([...all, "drawn"].map((value) => ({ value, name: TITLES[value] as string })), first);
        await open(first).catch((why) => {
          console.error(why);
          record.set("drawn");
          return open("drawn");
        });
      });
    },
    leave() {
      on = false;
      resume = state.playing;
      run(false);
      made.leave();
      refresh();
    },
    resize() {
      world.wake = 3;
    },
    key(code: string) {
      if (code === "Space") run(!state.playing);
      if (code === "ArrowLeft" || code === "ArrowRight") {
        run(false);
        seek(Math.max(0, state.t + (code === "ArrowLeft" ? -0.1 : 0.1)));
      }
      if (code === "Escape") made.choose(null);
    },
  };
}
