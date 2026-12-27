// The film's moment rebuilt: everybody of a record on our rink, seen through
// the film's own lens beside or over the film, or from anywhere else. The Game
// tab and the Replay page's Recreation both use it.
import { type BufferAttribute, CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, RingGeometry, ShadowMaterial, Vector3 } from "three";
import { type Figure, type Kit, kitFrom, newStance, STYLES, type StyleName, type Worn } from "../../src";
import { marked, newMark } from "../../src/ink";
import type { Style } from "../../src/styles";
import { fit } from "./files";
import { dressed } from "./kits";
import { SCENE } from "./scene";
import { type Crop, FOOT } from "./lens";
import type { Game, Person } from "./people";
import { skeleton } from "./skeleton";
import { el } from "./ui";
import type { Pose, World } from "./world";

export type Camera = "film" | "stands" | "follow" | "eyes" | "net" | "above" | "free";
export const CAMERAS: Record<Camera, string> = { film: "Film", stands: "Stands", follow: "Follow", eyes: "Eyes", net: "Net", above: "Above", free: "Free" };

/** Meters from the middle of the chosen one to the line around him. */
const RING = 0.64;
const meters = ([x, y]: [number, number], up = 0) => new Vector3((x - 100) * FOOT, up, (42.5 - y) * FOOT);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const OFFICIAL: Kit = { ...dressed({ main: "#f1f3f3", second: "#14171b", third: "#14171b", pattern: "stripes" }), gear: { sock: "#14161a", helmet: "#15171a" } };
const NOBODY: Kit = kitFrom("#8b959d");
/** What sits on the head: not drawn when one looks out of it. */
const HEAD = /helmet|cage|visor|strap|face|head|hair|mask|neck/i;

/** The colors of somebody of a record: as on the film, or the drawn minute's two sides. */
function kitFor(game: Game, one: Person): Kit {
  if (one.kind === "official") return OFFICIAL;
  if (!one.side) return NOBODY;
  if (game.film) {
    const kit = SCENE?.worn[one.side] ?? game.teams[one.side].color;
    const whole: Kit = typeof kit === "string" ? kitFrom(kit) : { ...kitFrom(kit.main, "plain"), ...kit };
    return { ...whole, gear: { ...whole.gear, ...SCENE?.own[`${one.side}${one.number}`] } };
  }
  return one.side === "a"
    ? dressed({ main: "#1d2b4a", second: "#f2f4f5", third: "#c9202e", pattern: "stripes" })
    : dressed({ main: "#f2f4f4", second: "#1d2b4a", third: "#c9202e", pattern: "stripes", gear: { helmet: "#f2f4f5" } });
}
/** All that is on his sweater. The drawn sides have a crest, a captain and two alternates. */
export function wornBy(game: Game, one: Person): Worn {
  const own = !game.film && one.side ? game.people.filter((other) => other.side === one.side && other.kind === "skater") : [];
  return {
    kit: kitFor(game, one),
    number: one.number ? Number(one.number) : null,
    crest: !game.film && one.side ? { a: "MD", b: "HK" }[one.side] : undefined,
    letter: one === own[0] ? "C" : one === own[1] || one === own[2] ? "A" : undefined,
  };
}
export const nameFor = (game: Game, one: Person) =>
  [one.kind === "official" ? "Official" : one.side ? game.teams[one.side].name : "Not known", one.number].filter(Boolean).join(" ");

type Somebody = { figure: Figure; who: Person | null; fresh: boolean; at: Vector3 };

export function rebuild(world: World, pane: HTMLElement, changed: () => void) {
  let game: Game | null = null;
  let style: StyleName = "playbook";
  /** The figures of this style are here. */
  let worn = false;
  let camera: Camera = "stands";
  let chosen: string | null = null;
  let t = 0;
  let before = Number.NaN;
  let returning = 0;
  let blend = 1;
  let shownBones = false;
  let honest = false;
  let active = false;
  let count = 0;
  /** In the film: what is in the middle, and how near. */
  const view = { follow: true, at: new Vector3(), zoom: 1 };
  const cast = new Map<string, Somebody>();
  const rest: Somebody[] = [];
  const opened = new Set<string>();
  const stance = newStance();
  const eyes = { side: 1, to: new Vector3(), look: new Vector3(), set: false };

  const extras = new Group();
  const rubber = new MeshStandardMaterial({ color: "#0c0d0f", roughness: 0.55, transparent: true });
  const black = new MeshBasicMaterial({ color: "#0b0c0e", transparent: true, toneMapped: false, fog: false });
  const puck = new Mesh<CylinderGeometry, MeshBasicMaterial | MeshStandardMaterial>(new CylinderGeometry(0.0381, 0.0381, 0.0254, 28), rubber);
  puck.castShadow = true;
  marked(puck, { figure: newMark(), group: 1 });
  const ring = new Mesh(new RingGeometry(RING, RING + 0.02, 72).rotateX(-Math.PI / 2), new MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, fog: false }));
  /** The ring is drawn like a line: two pixels wide from anywhere, never thinner than on the ice. */
  function thick(wide: number) {
    const { position } = ring.geometry.attributes as { position: BufferAttribute };
    const half = position.count / 2;
    if (Math.abs((position.getX(half) - RING) / wide - 1) < 0.08) return;
    for (let i = half; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      const k = (RING + wide) / Math.hypot(x, z);
      position.setX(i, x * k).setZ(i, z * k);
    }
    position.needsUpdate = true;
  }
  // Over the film only the shadows of the figures lie on the real ice.
  const shade = new Mesh(new PlaneGeometry(64, 28, 64, 28).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.32, depthWrite: false }));
  shade.position.y = 0.004;
  shade.receiveShadow = true;
  // Under our own ice when that comes: it may not keep it away.
  shade.renderOrder = -1;
  shade.visible = false;
  extras.add(puck, ring, shade);
  for (const one of extras.children) one.frustumCulled = false;
  const bones = skeleton();
  const tag = el("div", { class: "tag", hidden: true });
  const hint = el("div", { class: "tag hint", hidden: true });
  pane.append(tag, hint);

  const nameOf = (one: Person) => (game ? nameFor(game, one) : "");
  const find = (id: string | null) => game?.people.find((one) => one.id === id) ?? null;
  const him = () => (chosen ? cast.get(chosen) : undefined);
  const present = () => (game?.people ?? []).filter((one) => t >= one.from && t <= one.to && one.place(t));
  const play = (up = 0) => meters(game?.play(t) ?? [100, 42.5], up);
  const kindOf = (one: Person) => (one.kind === "goalie" ? "goalie" : "skater") as "goalie" | "skater";

  function figureFor(one: Person): Somebody {
    const kind = kindOf(one);
    const look = { ...wornBy(game as Game, one), kind, style: fit(style, kind) };
    const free = rest.findIndex((other) => other.figure.kind === kind);
    let has: Somebody;
    if (free >= 0) {
      has = rest.splice(free, 1)[0] as Somebody;
      has.figure.wear(look);
      Object.assign(has, { who: one, fresh: true });
    } else {
      has = { figure: world.figures.make(look), who: one, fresh: true, at: new Vector3() };
      world.scene.add(has.figure.object);
    }
    has.figure.honest = honest;
    cast.set(one.id, has);
    return has;
  }
  function release(id: string) {
    const has = cast.get(id);
    if (!has) return;
    cast.delete(id);
    has.who = null;
    has.figure.object.visible = false;
    rest.push(has);
  }
  function empty() {
    for (const { figure } of [...cast.values(), ...rest]) figure.dispose();
    cast.clear();
    rest.length = 0;
  }

  /** The part of the film that a pane of this size shows. */
  function crop(wide: number, high: number): Crop {
    if (!game?.lens) return { x: 1920, y: 960, wide: 3840 };
    const { lens } = game;
    const far = Math.max(6, view.at.distanceTo(lens.at));
    const tall = Math.max(5.6, (6.6 * high) / wide) / (far * 0.000817);
    const k = clamp(tall * view.zoom, 110, Math.max(1920, (3840 * high) / wide));
    const w = (k * wide) / high;
    const [x, y] = lens.pixel(view.at);
    const inside = (v: number, half: number, size: number) => (half * 2 >= size ? size / 2 : clamp(v, half, size - half));
    return { x: inside(x, w / 2, 3840), y: inside(y, k / 2, 1920), wide: w };
  }

  /** Where the eye of a camera wants to be now. */
  function pose(dt: number): Pose {
    const { wide, high } = world.size;
    const tall = Math.max(1, 1.35 / (wide / high));
    const middle = play();
    const one = find(chosen);
    const place = one?.place(t);
    if ((camera === "follow" || camera === "eyes") && one && place) {
      const has = him();
      const at = has ? has.at.clone().setY(0) : meters(place);
      const [a, b] = [one.place(Math.max(one.from, t - 0.9)), one.place(Math.min(one.to, t + 0.9))];
      const go = a && b ? meters(b).sub(meters(a)) : new Vector3();
      if (go.length() > 0.8 || !eyes.set) {
        if (go.length() < 0.3) go.copy(middle).sub(at);
        eyes.look.lerp(go.setY(0).normalize(), eyes.set ? 1 - Math.exp(-dt * 2.6) : 1).normalize();
      }
      eyes.set = true;
      if (camera === "follow")
        return { at: at.clone().addScaledVector(eyes.look, -4.3 * tall).setY(2.2 * tall), to: at.clone().addScaledVector(eyes.look, 2.4).setY(0.95), fov: 40 };
      const head = has?.figure.posed.at.head ?? at.clone().setY(1.6);
      const from = head.clone().addScaledVector(eyes.look, 0.1).add(new Vector3(0, 0.09, 0));
      const black = game?.puck(t);
      // Toward the puck as far as a head turns.
      const way = (black ? meters([black.x, black.y], 0.1) : middle.setY(0.8)).sub(from).normalize().multiplyScalar(0.75).addScaledVector(eyes.look, 1).normalize();
      if (eyes.to.lengthSq() < 0.1) eyes.to.copy(way);
      eyes.to.lerp(way, 1 - Math.exp(-dt * 4)).normalize();
      return { at: from, to: from.clone().add(eyes.to), fov: 68 };
    }
    if (camera === "net") {
      if (Math.abs(middle.x) > 3 || !eyes.set) eyes.side = middle.x < 0 ? -1 : 1;
      eyes.set = true;
      return {
        at: new Vector3(eyes.side * (89 * FOOT + 3.2), 3 * Math.min(1.4, tall), -middle.z * 0.12),
        to: middle.multiplyScalar(0.5).add(new Vector3(eyes.side * 10, 0.3, 0)),
        fov: 52,
      };
    }
    if (camera === "above") {
      const spot = new Vector3(middle.x * 0.9, 0, middle.z * 0.45);
      return { at: spot.clone().add(new Vector3(0, 25 * tall, 0.02)), to: spot, fov: 42 };
    }
    return { at: new Vector3(middle.x * 0.72, 7.3, 21.5), to: new Vector3(middle.x * 0.94, 0.6, middle.z * 0.55), fov: clamp(26 * tall, 20, 46) };
  }

  /** Everybody, the puck and the light at second t. dt: seconds since the picture before, 0 after a jump. */
  function stand(dt: number) {
    if (!game) return;
    const now = present();
    for (const id of [...cast.keys()]) if (!now.some((one) => one.id === id)) release(id);
    const { wide, high } = world.size;
    count = 0;
    for (const one of now) {
      const track = one.track();
      const has = cast.get(one.id) ?? figureFor(one);
      const place = meters(one.place(t) as [number, number], 1);
      const spot = world.spot(place);
      const size = world.scale(place);
      const edge = size * 2.4;
      const inside = !!spot && spot.x > -edge && spot.x < wide + edge && spot.y > -edge && spot.y < high + edge;
      const here = !!track?.at(clamp(t, track.from, track.to), stance);
      has.figure.object.visible = here && inside;
      if (!here) continue;
      const p = stance.points;
      has.at.set(((p[6] as number) + (p[9] as number)) / 2, 0.9, ((p[8] as number) + (p[11] as number)) / 2);
      if (!inside && one.id !== chosen) {
        has.fresh = true;
        continue;
      }
      has.figure.detail(size * 1.8 > 380 ? 0 : size * 1.8 > 130 ? 1 : 2);
      has.figure.pose(stance, has.fresh ? 0 : dt);
      has.fresh = false;
      count++;
    }
    // Whoever comes next is opened a little ahead, so that nobody comes late.
    const soon = game.people.find((one) => one.from > t && one.from < t + 5 && !opened.has(one.id));
    if (soon) {
      opened.add(soon.id);
      soon.track();
    }
    const spot = game.puck(t);
    puck.visible = !!spot;
    if (spot) {
      puck.position.copy(meters([spot.x, spot.y], 0.0127));
      // Never smaller than a few pixels: it is what everybody looks for.
      puck.scale.setScalar(clamp(5 / (0.076 * world.scale(puck.position)), 1, 5));
      puck.position.y = 0.0127 * puck.scale.y;
      puck.material.opacity = spot.sure ? 1 : 0.45;
    }
    const has = him();
    ring.visible = !!has && camera !== "eyes";
    for (const { figure } of cast.values())
      for (const part of figure.parts)
        if (figure === has?.figure && camera === "eyes" && HEAD.test(part.name)) part.layers.disableAll();
        else part.layers.enable(0);
    if (has) {
      ring.position.set(has.at.x, 0.008, has.at.z);
      thick(clamp(3 / world.scale(ring.position), 0.022, 0.16));
    }
    if (shownBones && has) {
      bones.show(has.figure);
      if (!bones.group.parent) world.scene.add(bones.group);
    } else bones.group.removeFromParent();
  }

  function aim(dt: number) {
    if (!game) return;
    const { wide, high } = world.size;
    if (view.follow) {
      const want = him()?.at.clone() ?? play(0.9);
      // On the way from one to the other, not at once.
      if (view.at.lengthSq() === 0 || view.at.distanceTo(want) > 25) view.at.copy(want);
      else view.at.lerp(want, 1 - Math.exp(-dt * 6));
    }
    if (camera === "film" && game.lens) {
      const part = crop(wide, high);
      if (returning > 0) {
        returning -= dt;
        const { at } = game.lens;
        world.aim({ at: at.clone(), to: at.clone().add(game.lens.ray(part.x, part.y).multiplyScalar(8)), fov: Math.min(100, game.lens.angle(part, wide / high)) });
        if (!world.moving()) returning = 0;
      }
      if (returning <= 0) {
        // First the figures come over the film, then our rink under them.
        const rink = clamp((blend - 0.5) * 2, 0, 1);
        world.film(game.lens, part);
        world.solid(rink);
        shade.visible = rink < 0.999;
        shade.material.opacity = 0.32 * (1 - rink);
        pane.style.setProperty("--film", String(clamp(blend * 2, 0, 1)));
      }
    } else if (camera !== "free") world.aim(pose(dt));
    const wideView = camera === "above" || camera === "stands";
    world.light.follow(camera === "film" ? view.at : wideView ? play() : (him()?.at ?? play()), wideView ? 17 : 11);
  }

  function tags() {
    const has = him();
    // Over his head; seen from above, beyond the line around him.
    const head = has && (camera === "above" ? has.at.clone().setY(0).add(new Vector3(0, 0, -RING - 0.5)) : (has.figure.posed.at.head as Vector3).clone().add(new Vector3(0, 0.36, 0)));
    const at = head && camera !== "eyes" ? world.spot(head) : null;
    tag.hidden = !at;
    if (at) tag.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, -100%)`;
  }

  /** Who stands at this place in the picture. */
  function hit(x: number, y: number): Person | null {
    let best: { who: Person; off: number } | null = null;
    for (const { who, at, figure } of cast.values()) {
      const spot = who && figure.object.visible && world.spot(at);
      if (!spot) continue;
      const size = Math.max(16, world.scale(at));
      const off = Math.hypot((spot.x - x) / (0.55 * size), (spot.y - y) / (1.05 * size));
      if (off < 1 && off < (best?.off ?? 9)) best = { who, off };
    }
    return best?.who ?? null;
  }

  // Hands: in the film one moves and zooms the picture, elsewhere one takes the eye along.
  const fingers = new Map<number, { x: number; y: number }>();
  let gone = 0;
  const inPane = (e: PointerEvent) => {
    const box = pane.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  function drag(dx: number, dy: number) {
    if (!game?.lens) return;
    const part = crop(world.size.wide, world.size.high);
    const k = part.wide / world.size.wide;
    const ray = game.lens.ray(part.x - dx * k, part.y - dy * k);
    // Where this line comes to the height one looks at.
    const far = ray.y < -0.02 ? (0.9 - game.lens.at.y) / ray.y : 60;
    view.at.copy(game.lens.at).addScaledVector(ray, Math.min(far, 60));
    if (!view.follow) return;
    view.follow = false;
    changed();
  }
  const zoom = (by: number) => (view.zoom = clamp(view.zoom * by, 0.18, 6));
  function touches(node: HTMLElement) {
    const flat = () => camera === "film" || node !== world.canvas;
    node.addEventListener("pointerdown", (e) => {
      if (!active) return;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      gone = 0;
      if (flat()) node.setPointerCapture(e.pointerId);
    });
    node.addEventListener("pointermove", (e) => {
      if (!active) return;
      const was = fingers.get(e.pointerId);
      if (!was) {
        if (node === world.canvas && e.pointerType === "mouse") hover(inPane(e));
        return;
      }
      const [dx, dy] = [e.clientX - was.x, e.clientY - was.y];
      const other = [...fingers.entries()].find(([id]) => id !== e.pointerId)?.[1];
      gone += Math.hypot(dx, dy);
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (gone < 5) return;
      if (!flat()) {
        if (camera !== "free") free();
      } else if (other) zoom(Math.hypot(was.x - other.x, was.y - other.y) / Math.max(20, Math.hypot(e.clientX - other.x, e.clientY - other.y)));
      else drag(dx, dy);
    });
    for (const end of ["pointerup", "pointercancel"] as const)
      node.addEventListener(end, (e) => {
        if (!active || !fingers.delete(e.pointerId) || end === "pointercancel") return;
        if (gone > 6 || fingers.size || node !== world.canvas) return;
        const { x, y } = inPane(e);
        const who = hit(x, y);
        choose(who && who.id !== chosen ? who.id : null);
      });
    node.addEventListener(
      "wheel",
      (e) => {
        if (!active) return;
        if (flat()) {
          e.preventDefault();
          zoom(Math.exp(clamp(e.deltaY, -80, 80) * 0.0032));
        } else if (camera !== "free") free();
      },
      { passive: false },
    );
  }
  function hover(at: { x: number; y: number }) {
    const who = hit(at.x, at.y);
    world.canvas.style.cursor = who ? "pointer" : "";
    const has = who && who.id !== chosen ? cast.get(who.id) : undefined;
    const spot = has ? world.spot(has.at.clone().setY(2.1)) : null;
    hint.hidden = !spot;
    if (!spot || !who) return;
    hint.textContent = nameOf(who);
    hint.style.transform = `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(-50%, -100%)`;
  }

  const anchor = () => world.follow(chosen ? () => him()?.at.clone() ?? null : null);
  function choose(id: string | null) {
    chosen = id;
    const one = find(id);
    if (one) tag.textContent = nameOf(one);
    hint.hidden = true;
    view.follow = true;
    eyes.set = false;
    eyes.to.set(0, 0, 0);
    if (!one && (camera === "follow" || camera === "eyes")) go("stands");
    if (camera === "free") anchor();
    before = Number.NaN;
    changed();
  }
  /** From here on the hand leads the eye. */
  function free() {
    const { eye } = world;
    const way = new Vector3(0, 0, -1).applyQuaternion(eye.quaternion);
    const has = him();
    const far = has ? has.at.distanceTo(eye.position) : way.y < -0.05 ? Math.min(40, (eye.position.y - 0.9) / -way.y) : 8;
    world.look({ at: eye.position.clone(), to: eye.position.clone().addScaledVector(way, far), fov: eye.fov });
    camera = "free";
    world.byHand(true);
    anchor();
    changed();
  }
  function go(next: Camera, seconds = 1.1) {
    if (next === camera) return;
    const from = camera;
    const near = chosen ?? nearest();
    camera = next;
    eyes.set = false;
    eyes.to.set(0, 0, 0);
    returning = 0;
    world.follow(null);
    if (from === "film") {
      world.film(null);
      world.solid(1);
      shade.visible = false;
      pane.style.setProperty("--film", "1");
    }
    if ((next === "follow" || next === "eyes") && !chosen) {
      chosen = near;
      tag.textContent = near ? nameOf(find(near) as Person) : "";
    }
    world.byHand(next === "free");
    if (next === "film" && game?.lens) {
      const part = crop(world.size.wide, world.size.high);
      const { at } = game.lens;
      returning = seconds ? seconds + 0.3 : 0;
      if (seconds) world.look({ at: at.clone(), to: at.clone().add(game.lens.ray(part.x, part.y)), fov: 30 }, seconds);
    } else if (next === "free") {
      // Into the moment: low and near, from the side one came from.
      const middle = (near && cast.get(near)?.at.clone()) || view.at.clone();
      middle.setY(1);
      const way = world.eye.position.clone().sub(middle).setY(0).normalize().applyAxisAngle(new Vector3(0, 1, 0), 0.55);
      const spot = middle.clone().addScaledVector(way, 7.5 * Math.max(1, (1.2 * world.size.high) / world.size.wide)).setY(2.3);
      spot.x = clamp(spot.x, -29, 29);
      spot.z = clamp(spot.z, -12, 12);
      world.look({ at: spot, to: middle, fov: 38 }, seconds);
      anchor();
    } else world.look(pose(0), seconds);
    before = Number.NaN;
    changed();
  }
  /** Whoever is next to the play. */
  function nearest() {
    if (!game) return null;
    const black = game.puck(t);
    const [x, y] = black ? [black.x, black.y] : game.play(t);
    let best: { id: string; off: number } | null = null;
    for (const one of present()) {
      const at = one.place(t);
      if (!at || one.kind !== "skater" || !one.side) continue;
      const off = Math.hypot(at[0] - x, at[1] - y);
      if (off < (best?.off ?? 999)) best = { id: one.id, off };
    }
    return best?.id ?? null;
  }

  touches(world.canvas);
  return {
    touches, choose, go, crop, present, nameOf, nearest, view,
    after: tags,
    get camera() { return camera; },
    get chosen() { return chosen; },
    get game() { return game; },
    get count() { return count; },
    /** Another record; its people come with the next picture. */
    open(next: Game) {
      empty();
      opened.clear();
      worn = false;
      game = next;
      chosen = null;
      view.at.set(0, 0, 0);
      view.follow = true;
      view.zoom = 1;
      before = Number.NaN;
      if (camera === "film" && !next.lens) go("stands", 0);
    },
    async wear(next: StyleName) {
      style = next;
      worn = false;
      const kinds = [...new Set((game?.people ?? []).map(kindOf))];
      await Promise.all(kinds.map((kind) => world.figures.load(fit(next, kind), [kind])));
      if (style !== next) return;
      worn = true;
      empty();
      world.dress(next, !!game?.film);
      puck.material = (STYLES[next] as Style).drawing ? black : rubber;
      ring.material.color.set(world.theme.accent);
      bones.dress(world.theme);
      before = Number.NaN;
    },
    /** 0 the film alone, 1 ours alone. */
    blend(value: number) {
      blend = value;
      world.wake = 3;
    },
    bones(on: boolean) {
      shownBones = on;
      before = Number.NaN;
    },
    honest(on: boolean) {
      honest = on;
      for (const { figure } of cast.values()) figure.honest = on;
      before = Number.NaN;
    },
    /** One picture, of second `at`. */
    update(at: number, dt: number) {
      if (!game || !active || !worn) return;
      t = clamp(at, 0, game.seconds);
      const step = t - before;
      const moved = !(Math.abs(step) < 1e-5);
      aim(dt);
      if (moved || camera === "film" || world.moving() || world.wake > 0) {
        stand(step > 0 && step < 0.25 ? step : 0);
        world.wake = Math.max(world.wake, 1);
      }
      before = t;
    },
    enter() {
      active = true;
      world.scene.add(extras);
      world.byHand(camera === "free");
      before = Number.NaN;
    },
    leave() {
      active = false;
      extras.removeFromParent();
      bones.group.removeFromParent();
      tag.hidden = hint.hidden = true;
      shade.visible = false;
      world.film(null);
      world.solid(1);
      world.follow(null);
      pane.style.setProperty("--film", "1");
      empty();
    },
  };
}
export type Rebuild = ReturnType<typeof rebuild>;

/** The film as a picture: a video's frame, the same part of it that the figures show. */
export function filmPicture(source: () => HTMLVideoElement | null) {
  const canvas = el("canvas", { class: "film" });
  const ctx = canvas.getContext("2d", { alpha: false }) as CanvasRenderingContext2D;
  /** The frame that is shown, by its own time. */
  const frame = { time: -1, when: 0 };
  let of: HTMLVideoElement | null = null;
  let last = "";
  let fresh = true;
  const each = (now: number, about: VideoFrameCallbackMetadata) => {
    frame.time = about.mediaTime;
    frame.when = about.expectedDisplayTime || now;
    fresh = true;
    of?.requestVideoFrameCallback(each);
  };
  return {
    canvas,
    /**
     * Second of the film for the figures: of the frame on the screen, or `smooth`, going on between two frames.
     * `early`: how much earlier than its record says a film's pictures are.
     */
    time(smooth: boolean, before: number, early: number) {
      const video = source();
      if (!video || video.readyState < 2 || video.seeking) return before;
      // A new video has shown no frame yet.
      if (frame.time < 0 || Math.abs(frame.time - video.currentTime) > 0.4) return Math.floor(video.currentTime * 30 + 0.01) / 30 - early;
      if (!smooth || video.paused) return frame.time - early;
      const next = frame.time - early + Math.min(0.036, Math.max(0, (performance.now() - frame.when) / 1000)) * video.playbackRate;
      return Math.abs(before - next) < 0.05 ? Math.max(before, next) : next;
    },
    draw(crop: (wide: number, high: number) => Crop) {
      const video = source();
      if (video && video !== of) {
        of = video;
        frame.time = -1;
        video.requestVideoFrameCallback(each);
      }
      const box = canvas.getBoundingClientRect();
      if (!video || video.readyState < 2 || !box.width) return;
      const ratio = Math.min(2, devicePixelRatio || 1);
      const [w, h] = [Math.round(box.width * ratio), Math.round(box.height * ratio)];
      const part = crop(box.width, box.height);
      const state = [w, h, part.x.toFixed(2), part.y.toFixed(2), part.wide.toFixed(2)].join();
      if (!fresh && state === last) return;
      if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
      last = state;
      fresh = false;
      const k = w / part.wide;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#05080a";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(video, w / 2 - part.x * k, h / 2 - part.y * k, 3840 * k, 1920 * k);
    },
  };
}
