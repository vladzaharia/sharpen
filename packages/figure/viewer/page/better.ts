// One stopped moment: what he did, solid, and what would be better, as a clear
// shape on the same spot. A topic sets it, a slider goes from the one to the
// other, and every joint can be taken by hand.
import { BoxGeometry, Mesh, MeshBasicMaterial, Plane, Raycaster, Vector2, Vector3 } from "three";
import reset from "icon:rotate-ccw";
import { ahead, better, between, copy, type Figure, measure, newStance, P, type Stance, STYLES, type StyleName, TOPICS, type Topic } from "../../src";
import { fit, ready, records } from "./files";
import { FOOT } from "./lens";
import { type Game, openGame, type Person } from "./people";
import { nameFor, wornBy } from "./rebuild";
import { SCENE } from "./scene";
import { button, clock, el, section, segmented, select, slider, tiles, toggle } from "./ui";
import type { World } from "./world";

export type Moment = { record: string; id: string; t: number };
/** Moments worth a look, one for each record. */
const GOOD: Record<string, Moment> = {
  ...SCENE?.good,
  drawn: { record: "drawn", id: "t1", t: 6 },
};

type Handle = "hips" | "head" | "rightKnee" | "leftKnee" | "rightHand" | "leftHand" | "rightFoot" | "leftFoot" | "blade";
const NAMES: Record<Handle, string> = {
  hips: "Hips", head: "Head", rightKnee: "Right knee", leftKnee: "Left knee", rightHand: "Right hand", leftHand: "Left hand", rightFoot: "Right foot", leftFoot: "Left foot", blade: "Blade",
};
const HANDLES = Object.keys(NAMES) as Handle[];
const UPPER = [P.neck, P.head, P.rWrist, P.rElbow, P.rShoulder, P.lShoulder, P.lElbow, P.lWrist, P.butt];
/** Which points go along with a handle, and how far. */
const ALONG: Record<Handle, [number, number][]> = {
  hips: [P.rHip, P.lHip, ...UPPER].map((n) => [n, 1]),
  head: [[P.head, 1], [P.neck, 0.6], [P.rShoulder, 0.35], [P.lShoulder, 0.35], [P.rElbow, 0.2], [P.lElbow, 0.2]],
  rightKnee: [[P.rKnee, 1]],
  leftKnee: [[P.lKnee, 1]],
  rightHand: [[P.rWrist, 1], [P.rElbow, 0.5]],
  leftHand: [[P.lWrist, 1], [P.lElbow, 0.5]],
  rightFoot: [[P.rAnkle, 1], [P.rKnee, 0.4]],
  leftFoot: [[P.lAnkle, 1], [P.lKnee, 0.4]],
  blade: [[P.heel, 1], [P.toe, 1]],
};
const BONE: Record<Exclude<Handle, "blade">, string> = {
  hips: "hips", head: "head", rightKnee: "rightLowerLeg", leftKnee: "leftLowerLeg", rightHand: "rightHand", leftHand: "leftHand", rightFoot: "rightFoot", leftFoot: "leftFoot",
};
const flat = ([x, y]: [number, number]): [number, number] => [(x - 100) * FOOT, (42.5 - y) * FOOT];

export function betterView(world: World, pane: HTMLElement) {
  const state = { moment: null as Moment | null, topic: "knees" as Topic, amount: 1, beside: false, others: true, style: fit("playbook", "skater"), on: false };
  let game: Game | null = null;
  let who: Person | null = null;
  let solid: Figure | null = null;
  let clear: Figure | null = null;
  let around: { one: Person; figure: Figure }[] = [];
  let asked = 0;
  let stale = false;
  const was = newStance();
  let now: Stance = newStance();
  const edits = new Map<Handle, Vector3>();
  const spare = newStance();
  const aside = new Vector3();

  const line = new Mesh(new BoxGeometry(1, 0.004, 0.05), new MeshBasicMaterial({ transparent: true, opacity: 0.8, toneMapped: false, fog: false }));
  line.position.y = 0.006;

  // The handles lie over the picture as buttons, large enough for a finger.
  const dots = new Map(HANDLES.map((name) => [name, el("button", { type: "button", class: "dot", "aria-label": NAMES[name] })]));
  const board = el("div", { class: "dots", hidden: true }, ...dots.values());
  pane.append(board);
  const ray = new Raycaster();
  const place = (name: Handle) => {
    const at = name === "blade" ? new Vector3().fromArray(now.points, 3 * P.heel).lerp(new Vector3().fromArray(now.points, 3 * P.toe), 0.5) : (clear?.posed.at[BONE[name]] as Vector3).clone();
    return at.add(aside);
  };
  for (const [name, dot] of dots) {
    let grip: { plane: Plane; from: Vector3; was: Vector3 } | null = null;
    const hit = (e: PointerEvent) => {
      const box = pane.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), world.eye);
      return grip ? ray.ray.intersectPlane(grip.plane, new Vector3()) : null;
    };
    dot.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      dot.setPointerCapture(e.pointerId);
      const at = place(name);
      grip = { plane: new Plane().setFromNormalAndCoplanarPoint(world.eye.getWorldDirection(new Vector3()), at), from: at, was: edits.get(name)?.clone() ?? new Vector3() };
      grip.from.copy(hit(e) ?? at);
      dot.classList.add("held");
    });
    dot.addEventListener("pointermove", (e) => {
      const at = hit(e);
      if (!grip || !at) return;
      edits.set(name, grip.was.clone().add(at.sub(grip.from)).clampLength(0, 0.8));
      shape();
    });
    for (const end of ["pointerup", "pointercancel"] as const)
      dot.addEventListener(end, () => {
        grip = null;
        dot.classList.remove("held");
      });
    dot.addEventListener("keydown", (e) => {
      const by = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      const right = new Vector3(1, 0, 0).applyQuaternion(world.eye.quaternion);
      edits.set(name, (edits.get(name) ?? new Vector3()).clone().addScaledVector(right, 0.02 * (by[0] as number)).add(new Vector3(0, 0.02 * (by[1] as number), 0)));
      shape();
    });
  }

  /** Whom he plays against here, and the net he covers. */
  function carrier() {
    if (!game || !who || !state.moment) return null;
    const { t } = state.moment;
    const me = who;
    const mine = me.place(t);
    if (!mine) return null;
    const black = game.puck(t);
    let found: { at: [number, number]; off: number; one: Person } | null = null;
    for (const one of game.people) {
      if (one === me || one.kind !== "skater" || !one.side || one.side === me.side) continue;
      const at = t >= one.from && t <= one.to ? one.place(t) : null;
      if (!at) continue;
      const off = black ? Math.hypot(at[0] - black.x, at[1] - black.y) : Math.hypot(at[0] - mine[0], at[1] - mine[1]);
      if (off < (found?.off ?? 1e9)) found = { at, off, one };
    }
    if (!found) return null;
    // The net on his own side of the one with the puck.
    const net: [number, number] = mine[0] < found.at[0] ? [11, 42.5] : [189, 42.5];
    return { at: flat(found.at), net: flat(net) };
  }

  /** Works out the better stance and shows both. */
  function shape() {
    if (!solid || !clear || !state.moment) return;
    const against = carrier();
    const to = against ? between(against.at, against.net) : undefined;
    now = copy(state.amount > 0 ? better(was, state.topic, state.amount, to) : was, now);
    for (const [name, by] of edits)
      for (const [n, part] of ALONG[name])
        for (let k = 0; k < 3; k++) now.points[3 * n + k] = (now.points[3 * n + k] as number) + by.getComponent(k) * part;
    // Nothing goes under the ice; a lifted foot stands no more.
    for (const [n, low] of [[P.heel, 0.035], [P.toe, 0.03], [P.rAnkle, 0.13], [P.lAnkle, 0.13]] as const) now.points[3 * n + 1] = Math.max(low, now.points[3 * n + 1] as number);
    for (const [i, name] of (["rightFoot", "leftFoot"] as const).entries()) if (edits.has(name)) now.onIce[i] = Math.max(0, 1 - Math.max(0, (now.points[3 * (i ? P.lAnkle : P.rAnkle) + 1] as number) - 0.15) / 0.1);
    const front = ahead(was);
    aside.set(-front.z, 0, front.x).multiplyScalar(state.beside ? 1.7 : 0);
    solid.pose(was, 0);
    clear.pose(now, 0);
    clear.object.position.copy(aside);
    clear.object.visible = state.beside || state.amount > 0.01 || edits.size > 0;
    line.visible = state.topic === "gap" && !!against;
    if (against) {
      const [a, b] = [new Vector3(against.at[0], 0.006, against.at[1]), new Vector3(against.net[0], 0.006, against.net[1])];
      line.position.copy(a).add(b).multiplyScalar(0.5);
      line.scale.x = a.distanceTo(b);
      line.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
    }
    numbers(against);
    again.disabled = edits.size === 0;
    world.wake = 3;
  }

  const table = el("table", { class: "numbers" });
  function numbers(against: ReturnType<typeof carrier>) {
    const [a, b] = [measure(was), measure(now)];
    const inches = (m: number | null) => (m === null ? null : (m / FOOT) * 12);
    const feet = (spot: [number, number]) => (against ? Math.hypot(spot[0] - against.at[0], spot[1] - against.at[1]) / FOOT : null);
    /** How far from the straight way between the puck and the net. */
    const off = (spot: [number, number]) => {
      if (!against) return null;
      const [dx, dz] = [against.net[0] - against.at[0], against.net[1] - against.at[1]];
      return Math.abs((spot[0] - against.at[0]) * dz - (spot[1] - against.at[1]) * dx) / Math.hypot(dx, dz) / FOOT;
    };
    const rows: [string, number | null, number | null, string][] = [
      ["Right knee", a.knees[0], b.knees[0], "°"],
      ["Left knee", a.knees[1], b.knees[1], "°"],
      ["Hips above the ice", inches(a.hips), inches(b.hips), " in"],
      ["Blade above the ice", inches(a.blade), inches(b.blade), " in"],
      ["Lean of the trunk", a.trunk, b.trunk, "°"],
      ...(against ? ([["To the puck carrier", feet(a.spot), feet(b.spot), " ft"], ["Off the line to the net", off(a.spot), off(b.spot), " ft"]] as [string, number, number, string][]) : []),
    ];
    const say = (v: number | null, unit: string) => (v === null ? "Not seen" : `${Math.abs(v) < 0.5 ? 0 : Math.round(v)}${unit}`);
    table.replaceChildren(
      el("tr", {}, el("th", {}), el("th", {}, "Was"), el("th", {}, "Better")),
      ...rows.map(([name, x, y, unit]) => {
        const changed = say(x, unit) !== say(y, unit);
        return el("tr", {}, el("td", {}, name), el("td", {}, say(x, unit)), el("td", { class: changed ? "new" : "" }, say(y, unit)));
      }),
    );
  }

  /** Everybody else, as they stood. */
  function company() {
    for (const { figure } of around) figure.dispose();
    around = [];
    if (!game || !state.moment || !state.others) return;
    const { t } = state.moment;
    for (const one of game.people) {
      if (one === who || t < one.from || t > one.to) continue;
      const track = one.track();
      if (!track?.at(Math.min(track.to, Math.max(track.from, t)), spare)) continue;
      const kind = one.kind === "goalie" ? "goalie" : "skater";
      const figure = world.figures.make({ ...wornBy(game, one), kind, style: fit(state.style, kind) });
      figure.detail(1);
      figure.pose(spare, 0);
      world.scene.add(figure.object);
      around.push({ one, figure });
    }
  }

  function frame(seconds: number) {
    if (!who || !state.moment) return;
    const { wide, high } = world.size;
    const aspect = wide / high;
    const m = measure(was);
    const center = new Vector3(m.spot[0], 0.8, m.spot[1]);
    const against = state.topic === "gap" ? carrier() : null;
    const front = ahead(was);
    let way = front.clone().applyAxisAngle(new Vector3(0, 1, 0), 0.95);
    let across = 2.5;
    if (against) {
      const there = new Vector3(against.at[0], 0.85, against.at[1]);
      const to = new Vector3(...([between(against.at, against.net)[0], 0.85, between(against.at, against.net)[1]] as const));
      center.add(there).add(to).divideScalar(3);
      across = Math.max(center.distanceTo(there), center.distanceTo(to)) * 2 + 2.5;
      way = there.sub(to).setY(0).applyAxisAngle(new Vector3(0, 1, 0), 1.15).normalize();
    } else if (state.beside) {
      center.addScaledVector(aside, 0.5);
      across = 4;
      way = front.clone().applyAxisAngle(new Vector3(0, 1, 0), -0.35);
    }
    const tan = Math.tan((28 * Math.PI) / 360);
    const far = Math.max(2.7 / 2 / tan, across / 2 / (tan * aspect));
    way.setY(against ? 0.55 : 0.12).normalize();
    world.follow(null);
    world.look({ at: center.clone().addScaledVector(way, far), to: center, fov: 28 }, seconds);
    world.light.follow(center, Math.max(3, across));
  }

  async function open(moment: Moment, seconds = 0) {
    const mine = ++asked;
    const next = await openGame(moment.record);
    await Promise.all([...new Set<"skater" | "goalie">(["skater", ...next.people.flatMap((one) => (one.kind === "goalie" ? (["goalie"] as const) : []))])].map((kind) => world.figures.load(fit(state.style, kind), [kind])));
    if (mine !== asked || !state.on) return;
    game = next;
    const one = game.people.find((other) => other.id === moment.id) ?? (game.people[0] as Person);
    const fresh = who !== one || !solid || stale;
    who = one;
    stale = false;
    state.moment = { ...moment, id: one.id, t: Math.min(one.to, Math.max(one.from, moment.t)) };
    world.dress(state.style, !!game.film);
    line.material.color.set(world.theme.accent);
    if (fresh) {
      solid?.dispose();
      clear?.dispose();
      const kind = one.kind === "goalie" ? "goalie" : "skater";
      const look = { ...wornBy(game, one), kind, style: fit(state.style, kind) } as const;
      solid = world.figures.make(look);
      clear = world.figures.make(look);
      clear.ghost(world.theme.accent, 0.75);
      world.scene.add(solid.object, clear.object);
      time.limits(one.from, one.to);
    }
    at(state.moment.t);
    who_.fill(game.people.filter((other) => other.side && other.kind !== "goalie").map((other) => ({ value: other.id, name: `${nameFor(next, other)}, ${clock(other.from).slice(0, -2)}` })), one.id);
    time.set(state.moment.t);
    if (fresh || seconds) frame(seconds);
  }
  function at(t: number) {
    const track = who?.track();
    if (!track || !state.moment) return;
    state.moment.t = t;
    track.at(Math.min(track.to, Math.max(track.from, t)), was);
    stamp.textContent = clock(t);
    company();
    shape();
  }

  // Controls.
  const topic = tiles<Topic>("Topic", (Object.entries(TOPICS) as [Topic, string][]).map(([value, name]) => ({ value, name })), state.topic, (next) => {
    const wide = next === "gap" || state.topic === "gap";
    state.topic = next;
    edits.clear();
    shape();
    if (wide) frame(0.9);
  });
  topic.node.classList.add("one");
  const amount = slider("From was to better", [0, 1, 0.01], 1, (value) => {
    state.amount = value;
    shape();
  });
  const again = button("Reset", () => {
    edits.clear();
    shape();
  }, { sign: reset });
  const time = slider("Time", [0, 1, 0.02], 0, (t) => {
    at(t);
    frame(0);
  });
  const stamp = el("output", {}, "0:00.0");
  const record = select<string>("Record", [{ value: "drawn", name: "Drawn minute" }], "drawn", (next) => void open(GOOD[next] ?? (GOOD.drawn as Moment)));
  const who_ = select<string>("Player", [], "", (id) => state.moment && void open({ ...state.moment, id }));
  const style = select("Style", (Object.keys(STYLES) as StyleName[]).map((one) => ({ value: one, name: STYLES[one].name, off: !ready(one, "skater") })), state.style, (next) => {
    state.style = next;
    stale = true;
    if (state.moment) void open(state.moment);
  });
  const panel = el("div", { class: "panel" },
    section("What would be better", topic.node),
    section(null, el("div", { class: "scale" }, el("span", {}, "Was"), amount.node, el("span", {}, "Better")), table, again),
    section("Show", segmented("Show", [{ value: "over", name: "On one spot" }, { value: "beside", name: "Side by side" }], "over", (next) => {
      state.beside = next === "beside";
      shape();
      frame(0.7);
    }).node, toggle("Everybody else", true, (on) => {
      state.others = on;
      company();
      world.wake = 3;
    }).node),
    section("Moment", record.node, who_.node),
    section("Style", style.node),
  );
  const bar = el("div", { class: "bar" }, stamp, time.node);

  let begun = false;
  return {
    panel, bar, state, open,
    update() {},
    after() {
      board.hidden = !state.on || !clear?.object.visible;
      if (board.hidden) return;
      for (const [name, dot] of dots) {
        const spot = world.spot(place(name));
        dot.hidden = !spot;
        if (spot) dot.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px)`;
      }
    },
    enter() {
      state.on = true;
      world.film(null);
      world.solid(1);
      world.byHand(true);
      world.scene.add(line);
      if (begun) {
        stale = true;
        if (state.moment) void open(state.moment);
        return;
      }
      begun = true;
      void records().then((names) => {
        const has = names.includes("minute");
        record.fill([...(has ? [{ value: "minute", name: "Minute" }] : []), { value: "drawn", name: "Drawn minute" }], has ? "minute" : "drawn");
        if (!state.moment) return open(GOOD[has ? "minute" : "drawn"] as Moment).catch(() => open(GOOD.drawn as Moment));
      });
    },
    /** A moment picked in Game. */
    take(moment: Moment) {
      begun = true;
      state.moment = moment;
      edits.clear();
      void records().then((names) => {
        const all = [...["minute", "scrimmage", "five"].filter((one) => names.includes(one)), "drawn"];
        record.fill(all.filter((one) => GOOD[one] || one === moment.record).map((value) => ({ value, name: { minute: "Minute", scrimmage: "Scrimmage", five: "Five minutes", drawn: "Drawn minute" }[value] as string })), moment.record);
      });
    },
    leave() {
      state.on = false;
      board.hidden = true;
      line.removeFromParent();
      for (const { figure } of around) figure.dispose();
      around = [];
      solid?.dispose();
      clear?.dispose();
      solid = clear = null;
    },
    resize: () => frame(0),
    key(code: string) {
      if (!state.moment || !who || (code !== "ArrowLeft" && code !== "ArrowRight")) return;
      const t = Math.min(who.to, Math.max(who.from, state.moment.t + (code === "ArrowLeft" ? -0.1 : 0.1)));
      time.set(t);
      at(t);
      frame(0);
    },
  };
}
