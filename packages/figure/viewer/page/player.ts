// One figure, large: its style, kit and moves; or the same one in every style.
import { Vector3 } from "three";
import later from "icon:layout-grid";
import dice from "icon:dices";
import pause from "icon:pause";
import play from "icon:play";
import { ahead, type Figure, type Look, newStance, openTrack, P, type RawTrack, STYLES, type Stance, type StyleName, type Track } from "../../src";
import { after as gone, type Move as Written, MOVES } from "../../src/moves";
import { fit, ready, records } from "./files";
import { chance, dressed, KITS, PATTERNS } from "./kits";
import { FOOT } from "./lens";
import { filmSkater } from "./people";
import { SCENE } from "./scene";
import { skeleton } from "./skeleton";
import { stills } from "./stills";
import { button, clock, el, icon, section, segmented, select, slider, swatch, text, tiles, toggle } from "./ui";
import type { Box, World } from "./world";

type Kind = "skater" | "goalie";
type Move = Omit<Written, "track"> & { track(): RawTrack | Promise<RawTrack>; from?: number };
/** Seconds a move that does not repeat stands at its end. */
const HOLD = 0.7;
/** Meters of a picture's height that show all of him, stick and all. */
const TALL = 2.5;
const styles = Object.keys(STYLES) as StyleName[];
const usable = (kind: Kind) => styles.filter((one) => ready(one, kind));

export function playerView(world: World, stage: HTMLElement) {
  const list: Record<string, Move> = { ...MOVES };
  const first = KITS[0] as (typeof KITS)[number];
  const state = {
    style: fit("playbook", "skater"),
    kind: "skater" as Kind,
    move: "stride",
    t: 0, playing: true, speed: 1, all: false, bones: false, wire: false, touched: false,
    look: { kit: dressedAs(first), number: first.number, name: first.back, letter: first.letter, crest: first.crest, face: "cage", catches: "left" } as Look,
  };
  let track: Track | null = null;
  let begin = 0;
  let made: { figure: Figure; style: StyleName; tile?: HTMLButtonElement }[] = [];
  let on = false;
  let asked = 0;
  let still = false;
  const stance = newStance();
  const bones = skeleton();
  const sheet = el("div", { class: "sheet", hidden: true });
  stage.append(sheet);

  function dressedAs(one: (typeof KITS)[number]) {
    return structuredClone(one.kit);
  }

  async function rebuild() {
    const mine = ++asked;
    const wanted = state.all ? usable(state.kind) : [state.style];
    await Promise.all(wanted.map((one) => world.figures.load(one, [state.kind])));
    if (mine !== asked || !on) return;
    clear();
    for (const style of wanted) {
      const figure = world.figures.make({ ...state.look, style, kind: state.kind });
      const tile = state.all ? el("button", { type: "button", onclick: () => pick(style) }, STYLES[style].name) : undefined;
      if (tile) {
        figure.detail(1);
        sheet.append(tile);
      }
      world.scene.add(figure.object);
      made.push({ figure, style, tile });
    }
    world.dress(state.style, false);
    bones.dress(world.theme);
    world.sheet = state.all ? all : null;
    sheet.hidden = !state.all;
    wires();
    still = false;
    lay();
    place(!state.touched);
  }
  function clear() {
    for (const one of made) one.figure.dispose();
    made = [];
    sheet.replaceChildren();
    world.sheet = null;
    bones.group.removeFromParent();
  }

  /** The tile that a style has in the picture of all of them: as many beside one another as show him largest. */
  let boxes: Box[] = [];
  const GAP = 6;
  /** Under each picture stands its name. */
  const NAME = 22;
  function lay() {
    if (!state.all) return;
    const { wide, high } = world.size;
    const many = made.length;
    const size = (n: number) => ({ wide: Math.floor((wide - GAP * (n + 1)) / n), high: Math.floor((high - GAP) / Math.ceil(many / n)) - GAP - NAME });
    const large = (n: number) => Math.min(size(n).wide / TALL, size(n).high / TALL);
    const columns = (wide < 480 ? [1, 2] : [1, 2, 3]).reduce((p, n) => (large(n) > large(p) ? n : p), 1);
    const one = size(columns);
    boxes = made.map((_, i) => {
      // The last one takes what is left of its row.
      const rest = i === many - 1 ? columns - 1 - (i % columns) : 0;
      return { x: GAP + (i % columns) * (one.wide + GAP), y: GAP + Math.floor(i / columns) * (one.high + NAME + GAP), wide: one.wide + rest * (one.wide + GAP), high: one.high };
    });
    for (const [i, { tile }] of made.entries()) {
      const { x, y, wide: w, high: h } = boxes[i] as Box;
      if (tile) Object.assign(tile.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h + NAME}px` });
    }
  }
  function all() {
    const { shadowMap } = world.renderer;
    shadowMap.autoUpdate = false;
    let shape = "";
    for (const [i, { style }] of made.entries()) {
      for (const [k, other] of made.entries()) other.figure.object.visible = i === k;
      // The same body throws the same shadow.
      const { model, shade } = STYLES[style];
      const body = `${model}${shade === "glass"}`;
      if (body !== shape) shadowMap.needsUpdate = true;
      shape = body;
      world.shot(style, boxes[i] as Box);
    }
    shadowMap.autoUpdate = true;
  }
  function pick(next: StyleName) {
    state.style = next;
    style.set(next);
    whole(false);
    void rebuild();
  }
  function whole(on: boolean) {
    state.all = on;
    every.setAttribute("aria-pressed", String(on));
    document.getElementById("app")?.classList.toggle("whole", on);
    world.hands.autoRotate = !state.touched;
  }
  const under = (e: PointerEvent) => {
    const box = world.canvas.getBoundingClientRect();
    const [x, y] = [e.clientX - box.left, e.clientY - box.top];
    return state.all ? made[boxes.findIndex((one) => x >= one.x && x < one.x + one.wide && y >= one.y && y < one.y + one.high + NAME)] : undefined;
  };
  const wires = () => {
    for (const { figure } of made) for (const part of figure.parts) (part.material as unknown as { wireframe: boolean }).wireframe = state.wire;
    if (state.bones && !state.all && on) world.scene.add(bones.group);
    else bones.group.removeFromParent();
    world.wake = 3;
  };
  const wear = () => {
    for (const { figure } of made) figure.wear({ ...state.look, style: undefined, kind: state.kind });
    still = false;
  };

  const seconds = () => (list[state.move] as Move).seconds;
  async function start(name: string) {
    state.move = name;
    const move = list[name] as Move;
    const raw = await move.track();
    if (state.move !== name) return;
    track = openTrack(raw);
    begin = move.from ?? 0;
    home();
    scrub.limits(0, seconds());
    place(true);
  }

  /** How far from the middle of the ice he may go, along it. */
  const REACH = 23;
  const base = new Vector3();
  /** A way over the ice begins so far back that most of the rink lies ahead. */
  function home() {
    const move = list[state.move] as Move;
    const [dx, dy] = move.travel;
    const far = Math.hypot(dx, dy) * FOOT;
    const back = move.from !== undefined || far < 1 || (move.loop && move.turn) ? 0 : move.loop ? REACH - 2 : far / 2;
    base.set((-dx * FOOT * back) / (far || 1), 0, (dy * FOOT * back) / (far || 1));
    state.t = 0;
  }
  /** The stance at second t since the start, wherever on the ice the rounds before have brought him. */
  function sample(t: number, into: Stance): boolean {
    const move = list[state.move] as Move;
    const rounds = move.loop ? Math.floor(t / move.seconds) : 0;
    const own = move.loop ? t - rounds * move.seconds : Math.min(move.seconds, Math.max(0, t));
    if (!track?.at(begin + own, into)) return false;
    const { dx, dy, turn } = rounds > 0 ? gone(move as Written, rounds) : { dx: 0, dy: 0, turn: 0 };
    const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    const [x, z] = [base.x + dx * FOOT, base.z - dy * FOOT];
    const turned = (list: Float32Array, wide: number, px: number, pz: number) => {
      for (let i = 0; i < list.length; i += wide) {
        const [p, q] = [list[i] as number, list[i + wide - 1] as number];
        list[i] = p * c + q * s + px;
        list[i + wide - 1] = q * c - p * s + pz;
      }
    };
    turned(into.points, 3, x, z);
    turned(into.skates, 2, 0, 0);
    turned(into.look, 3, 0, 0);
    turned(into.velocity, 3, 0, 0);
    return true;
  }
  /** The middle of the hips, without its small steps. */
  const hips = new Vector3();
  const around = newStance();
  function middle(t: number) {
    hips.set(0, 0, 0);
    let n = 0;
    for (const d of [-0.3, -0.15, 0, 0.15, 0.3]) {
      if (t + d < 0 || !sample(t + d, around)) continue;
      for (const p of [P.rHip, P.lHip]) hips.add(new Vector3(around.points[3 * p], 0, around.points[3 * p + 2]));
      n += 2;
    }
    return n ? hips.divideScalar(n) : hips;
  }

  /** A good first look: a little from the side, a little from above, everything in the picture. */
  function place(fresh: boolean) {
    if (!sample(state.t, stance)) return;
    const center = middle(state.t).clone();
    still = false;
    if (!fresh) return;
    const { wide, high } = state.all ? (boxes[0] as Box) : world.size;
    const way = ahead(stance).applyAxisAngle(new Vector3(0, 1, 0), state.kind === "goalie" ? 0.5 : 0.72);
    const fov = 27;
    const far = Math.max(state.all ? 2.1 : TALL, ((state.all ? 2 : 2.6) * high) / wide) / 2 / Math.tan((fov * Math.PI) / 360);
    // The stick reaches out ahead: the middle of the picture lies between him and its blade.
    const heel = new Vector3().fromArray(stance.points, 3 * P.heel);
    if (stance.stick) center.lerp(heel.setY(0), 0.3);
    const to = center.setY(state.all ? 0.78 : 0.8);
    world.look({ at: to.clone().add(way.setY(state.all ? 0.3 : 0.13).normalize().multiplyScalar(far)), to, fov }, 0);
    world.follow(() => middle(state.t).clone());
  }

  /** Lays the picture as it was over the next one and lets it go. */
  const past = el("canvas", { class: "past" });
  function melt() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    world.draw();
    [past.width, past.height] = [world.canvas.width, world.canvas.height];
    past.getContext("2d")?.drawImage(world.canvas, 0, 0);
    world.canvas.after(past);
    past.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: "ease-in-out" }).finished.then(() => past.remove(), () => {});
  }

  function update(dt: number) {
    if (!track) return;
    const move = list[state.move] as Move;
    let step = state.playing ? dt * state.speed : 0;
    state.t += step;
    if (step) {
      const { x, z } = middle(state.t);
      const over = move.loop ? Math.abs(x) > REACH || Math.abs(z) > 10.5 : state.t > move.seconds + HOLD;
      if (over) {
        // Again from the start, in the same step of the same stride: only the rink around him melts into its other end.
        melt();
        state.t = move.loop ? state.t % move.seconds : 0;
        step = 0;
      }
    }
    if (state.playing || !still) {
      if (sample(state.t, stance)) {
        for (const { figure } of made) figure.pose(stance, step);
        if (state.bones && made[0]) bones.show(made[0].figure);
      }
      still = !state.playing;
      world.wake = 3;
      const shown = move.loop ? state.t % move.seconds : Math.min(state.t, move.seconds);
      scrub.set(shown);
      time.textContent = clock(shown);
    }
    world.light.follow(middle(state.t), 2.6);
  }
  const touch = () => {
    state.touched = true;
    world.hands.autoRotate = false;
  };
  let down: PointerEvent | null = null;
  world.canvas.addEventListener("pointerdown", (e) => {
    down = e;
  });
  world.canvas.addEventListener("pointermove", (e) => {
    if (on && e.buttons && down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 6) touch();
    if (!on || !state.all) return;
    const over = e.pointerType === "mouse" && !e.buttons ? under(e) : undefined;
    for (const one of made) one.tile?.classList.toggle("over", one === over);
    world.canvas.style.cursor = over ? "pointer" : "";
  });
  world.canvas.addEventListener("pointerup", (e) => {
    if (!on || !down || Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 6) return;
    const one = under(e);
    world.canvas.style.cursor = "";
    if (one) pick(one.style);
  });
  world.canvas.addEventListener("wheel", () => on && touch(), { passive: true });

  // Controls.
  const playing = el("button", { type: "button", class: "button only", onclick: () => run(!state.playing) });
  function run(next: boolean) {
    state.playing = next;
    playing.replaceChildren(icon(next ? pause : play));
    playing.setAttribute("aria-label", next ? "Pause" : "Play");
  }
  const scrub = slider("Time", [0, 1, 0.01], 0, (t) => {
    run(false);
    const long = seconds();
    state.t = (list[state.move] as Move).loop ? Math.floor(state.t / long) * long + Math.min(t, long - 1e-3) : t;
    still = false;
  });
  const time = el("output", {}, "0:00.0");
  const speed = segmented("Speed", [{ value: "0.25", name: "¼×" }, { value: "0.5", name: "½×" }, { value: "1", name: "1×" }], "1", (v) => (state.speed = Number(v)), false);
  const bar = el("div", { class: "bar" }, playing, time, scrub.node, speed.node);

  const style = tiles("Style", styles.map((one) => ({ value: one, name: STYLES[one].name, off: !ready(one, "skater") })), state.style, pick);
  style.node.classList.add("three", "stills");
  const options = () => Object.entries(list).filter(([, one]) => one.kind === state.kind).map(([value, one]) => ({ value, name: one.name }));
  const move = select("Move", options(), state.move, (next) => void start(next));
  const kind = segmented<Kind>("Player", [{ value: "skater", name: "Skater" }, { value: "goalie", name: "Goalie" }], "skater", (next) => {
    state.kind = next;
    const now = options();
    move.fill(now, now[0]?.value as string);
    face.node.hidden = next === "goalie";
    hand.node.hidden = next !== "goalie";
    for (const input of style.node.querySelectorAll("input")) input.disabled = !ready(input.value as StyleName, next);
    if (!ready(state.style, next)) style.set((state.style = fit(state.style, next)));
    void start(now[0]?.value as string).then(rebuild);
  });
  const every = button("All styles", () => {
    whole(!state.all);
    void rebuild();
  }, { sign: later, kind: "wide main" });
  every.setAttribute("aria-pressed", "false");

  const colors = {} as Record<string, ReturnType<typeof swatch>>;
  const GEAR = { helmet: "Helmet", glove: "Gloves", pants: "Pants" } as const;
  const usual = { helmet: "#15171a", glove: "#181a1d", pants: "#14161a" };
  function repaint() {
    const { kit } = state.look;
    for (const name of ["main", "second", "third"] as const) colors[name]?.set(kit[name]);
    for (const name of Object.keys(GEAR) as (keyof typeof GEAR)[]) colors[name]?.set(kit.gear?.[name] ?? usual[name]);
    pattern.set(kit.pattern);
    number.set(String(state.look.number ?? ""));
    name.set(state.look.name ?? "");
    crest.set(String(state.look.crest ?? ""));
    letter.set(state.look.letter ?? "none");
    wear();
  }
  for (const [key, label] of [["main", "Main"], ["second", "Second"], ["third", "Third"]] as const)
    colors[key] = swatch(label, state.look.kit[key], (value) => {
      state.look.kit = dressed({ ...state.look.kit, [key]: value, gear: { ...state.look.kit.gear, sock: undefined } });
      if (state.look.kit.gear) delete state.look.kit.gear.sock;
      wear();
    });
  for (const [key, label] of Object.entries(GEAR) as [keyof typeof GEAR, string][])
    colors[key] = swatch(label, state.look.kit.gear?.[key] ?? usual[key], (value) => {
      state.look.kit = { ...state.look.kit, gear: { ...state.look.kit.gear, [key]: value } };
      wear();
    });
  const SKIN = ["#f0cdb4", "#dcae8e", "#c9977a", "#96664a", "#5d3d2c"];
  const skin = el("div", { class: "kits skin", role: "group", "aria-label": "Skin" }, ...SKIN.map((tone, i) =>
    el("button", { type: "button", class: "kit", "aria-label": `Skin ${i + 1}`, style: `--a:${tone};--b:${tone}`, onclick: () => {
      state.look.kit = { ...state.look.kit, skin: tone };
      wear();
    } })));
  const pattern = tiles("Pattern", PATTERNS, state.look.kit.pattern, (next) => {
    state.look.kit = { ...state.look.kit, pattern: next };
    wear();
  });
  pattern.node.classList.add("three");
  const number = text("Number", String(state.look.number), 2, (value) => {
    state.look.number = value === "" ? null : Number(value);
    wear();
  }, true);
  const crest = text("Crest", first.crest, 3, (value) => {
    state.look.crest = value.toUpperCase();
    wear();
  });
  const name = text("Name", state.look.name ?? "", 14, (value) => {
    state.look.name = value;
    wear();
  });
  const letter = segmented("Letter", [{ value: "none", name: "None" }, { value: "C", name: "C" }, { value: "A", name: "A" }], state.look.letter ?? "none", (next) => {
    state.look.letter = next === "none" ? undefined : (next as "C" | "A");
    wear();
  });
  const face = segmented("Face", [{ value: "cage", name: "Cage" }, { value: "visor", name: "Visor" }], "cage", (next) => {
    state.look.face = next as "cage" | "visor";
    wear();
  });
  const hand = segmented("Catches", [{ value: "left", name: "Catches left" }, { value: "right", name: "Catches right" }], "left", (next) => {
    state.look.catches = next as "left" | "right";
    wear();
  });
  hand.node.hidden = true;
  const kits = el("div", { class: "kits" }, ...KITS.map((one) =>
    el("button", { type: "button", class: "kit", "aria-label": one.name, title: one.name, style: `--a:${one.kit.main};--b:${one.kit.second === one.kit.main ? one.kit.third : one.kit.second}`, onclick: () => {
      Object.assign(state.look, { kit: dressedAs(one), number: one.number, name: one.back, letter: one.letter, crest: one.crest });
      repaint();
    } }),
  ), button("Random", () => {
    const next = chance();
    Object.assign(state.look, { kit: next.kit, number: next.number, name: next.back });
    repaint();
  }, { sign: dice, only: true }));

  const panel = el("div", { class: "panel" },
    section("Style", style.node, every),
    section("Move", kind.node, move.node),
    section("Kit", kits, el("div", { class: "swatches" }, ...Object.values(colors).map((one) => one.node)), pattern.node, el("div", { class: "row worn" }, number.node, crest.node, name.node), letter.node, face.node, hand.node, skin),
    section(null, toggle("Skeleton", false, (value) => {
      state.bones = value;
      still = false;
      wires();
    }).node, toggle("Wireframe", false, (value) => {
      state.wire = value;
      wires();
    }).node),
  );
  run(true);

  // The one real skater, when his film is on this Mac.
  void records().then((names) => {
    if (!SCENE || !names.includes(SCENE.best.record)) return;
    const { from, to } = SCENE.best;
    list.film = { name: "From the film", kind: "skater", seconds: to - from, loop: false, travel: [0, 0], turn: 0, from, track: filmSkater };
    if (state.kind === "skater") move.fill(options(), state.move);
  });

  return {
    panel, bar, update, after() {},
    enter() {
      on = true;
      world.film(null);
      world.solid(1);
      world.byHand(true);
      world.hands.autoRotate = !state.touched;
      world.hands.autoRotateSpeed = 0.7;
      void start(state.move).then(rebuild).then(() => stills(world, style.node, state.look, () => on));
    },
    leave() {
      on = false;
      whole(false);
      world.hands.autoRotate = false;
      world.follow(null);
      clear();
    },
    resize() {
      lay();
      place(!state.touched);
    },
    key(code: string) {
      if (code === "Space") run(!state.playing);
      if (code === "Escape" && state.all) pick(state.style);
    },
    state,
  };
}
export type { Stance };
