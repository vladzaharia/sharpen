import {
  Color,
  Group,
  Matrix4,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene as Stage3,
  Vector2,
  Vector3,
  type WebGLRenderer,
} from "three";
import type { XY } from "../../../../../src/team/coaching/record/form";
import { loadAssets } from "../../../../ice/assets";
import { type Actor, cast, type MotionRows } from "../../../../ice/cast";
import type { Laid, Shown } from "../trails";
import { clearLines, lanes } from "./lines";

export { lanes } from "./lines";

import { pixelRatio, rendererFor } from "../../../../ice/renderer";
import { sheet } from "../../../../ice/rink";
import type { Camera as Lens } from "../lens";
import {
  behind,
  camPlace,
  filmView,
  framed,
  HOME,
  type Orbit,
  ofRink,
  onIce,
  onSheet,
  orbit,
  project,
  shifted,
  topView,
  toRink,
  toward,
  type V3,
  type View,
} from "./camera";
import { placeAt, split } from "./place";
import { player } from "./player";

export { placeAt } from "./place";

import { type PuckNow, puckAt } from "./puck";
import { netOf, reached } from "./reached";
import {
  type Box,
  followed,
  type Scene,
  scene as sceneOf,
  sureEnough,
} from "./seen";
import type { ViewProps } from "./view";
import { keep, type Safe, whole } from "./visible";

export type SpaceProps = ViewProps & {
  tracks?: MotionRows;
  /** Read the same media clock, including between 30 Hz film frames. */
  sample?(): number | undefined;
  trails?: { laid: Laid; shown: Shown };
  /** The film's own picture, to start from exactly. */
  film?: Lens | (() => Lens | null | undefined);
  /** The camera rises before handing off to From above. */
  high?: boolean;
  /** The reader's own side: speed tags are kept to it. */
  ours?: "a" | "b" | null;
  /** The reader's own path: his speed is in teal. */
  mine?: number;
  /** "Outline: not seen" or "Only film until 0:37", for the switch row. */
  say?(line: string | undefined, gap: boolean): void;
  /** A tap on empty ice. */
  toggle?(): void;
  /** The first picture is drawn. */
  ready?(): void;
  /** There is no 3D here: no graphics, or they were lost. Said once. */
  failed?(): void;
  /** The sweaters are down, or up again. */
  settled?(high: boolean): void;
};
export type Tag = {
  key: string;
  /** Centre, in CSS pixels of the box. */
  x: number;
  y: number;
  text: string;
  kind: "speed" | "feet" | "net" | "team" | "number" | "unsure";
};
/** The puck in the picture's pixels, its size and how flat it lies. */
export type PuckSeen = { puck: PuckNow<XY>; r: number; flat: number };
export type Out = {
  puck?(seen: PuckSeen | null): void;
  tags(tags: Tag[]): void;
  /** Where each player is in the picture, for the keyboard's buttons. */
  places?(at: { id: number; x: number; y: number }[]): void;
  turned(turned: boolean): void;
  settled?(high: boolean): void;
  fail(): void;
};
type Renderer = Pick<
  WebGLRenderer,
  "render" | "setSize" | "setPixelRatio" | "dispose" | "forceContextLoss"
>;
export type Env = {
  renderer(canvas: HTMLCanvasElement): Renderer;
  players?(
    signal: AbortSignal,
    redraw: () => void,
  ): Promise<ReturnType<typeof cast>>;
  frame(run: (at: number) => void): number;
  cancel(id: number): void;
  clock(): number;
  observe(element: Element, changed: () => void): () => void;
  reduced(): boolean;
  ratio(): number;
  /** How much of the box the page covers. */
  safe(box: HTMLElement): Safe;
};

const browser = (): Env => ({
  renderer: rendererFor,
  async players(signal, redraw) {
    const models = await loadAssets("pro", "base", signal);
    signal.throwIfAborted();
    return cast("pro", models, redraw);
  },
  frame: (run) => requestAnimationFrame(run),
  cancel: (id) => cancelAnimationFrame(id),
  clock: () => performance.now(),
  observe(element, changed) {
    const seen = new ResizeObserver(changed);
    seen.observe(element);
    return () => seen.disconnect();
  },
  reduced: () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  ratio: () => Math.min(devicePixelRatio || 1, 2),
  safe(box) {
    const mark = box.querySelector<HTMLElement>(".hone-space__safe");
    return mark
      ? { x: box.clientWidth - mark.offsetLeft, y: mark.offsetTop }
      : { x: 0, y: 0 };
  },
});

const RISE = 620;
const BACK = 420;
/** How long the aim takes to come most of the way. */
const CALM = 600;
/** For the finger that rests on a sweater of no known team. */
const NO_TEAM = "Team not known";
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

export function aim(camera: PerspectiveCamera, view: View, aspect: number) {
  camera.position.set(...view.pos);
  camera.quaternion.setFromRotationMatrix(
    new Matrix4().makeBasis(
      new Vector3(...view.right),
      new Vector3(...view.up),
      new Vector3(...view.back),
    ),
  );
  camera.fov = view.fov;
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

type Drag = { as: "turn"; x: number; y: number } | { as: "player"; id: number };

/** Where a picture is looked at for the hall: under and beside the play, and
 * over it. */
const UNDER: XY[] = [
  [0, 1],
  [0.5, 1],
  [1, 1],
  [0, 0.7],
  [1, 0.7],
];
const OVER: XY[] = [
  [0, 0.02],
  [0.5, 0.02],
  [1, 0.02],
];

/** Ways to bring a view nearer and aside, the smallest change first. */
const NEARER = Array.from({ length: 5 }, (_, z) => z / 4)
  .flatMap((z) =>
    Array.from({ length: 7 * 7 }, (_, i) => ({
      k: 1 + z,
      dx: ((i % 7) - 3) / 9,
      dy: (Math.floor(i / 7) - 3) / 9,
    })),
  )
  .sort(
    (a, b) =>
      a.k +
      Math.abs(a.dx) +
      Math.abs(a.dy) -
      (b.k + Math.abs(b.dx) + Math.abs(b.dy)),
  );

export function open3d(
  box: HTMLElement,
  canvas: HTMLCanvasElement,
  first: SpaceProps,
  out: Out,
  env: Env = browser(),
) {
  let input = first;
  let props = first;
  let renderer: Renderer;
  try {
    renderer = env.renderer(canvas);
  } catch {
    out.fail();
    return null;
  }
  const { rink } = first.head;
  const scene = new Stage3();
  scene.background = new Color("#cfdee6");
  const camera = new PerspectiveCamera(40, 1, 0.5, 2000);
  const ground = sheet(rink);
  const world = new Group();
  const marks = new Group();

  world.position.set(-rink.length / 2, 0, rink.width / 2);
  world.add(ground.group, marks);
  scene.add(world);

  let team: ReturnType<typeof cast> | undefined;
  let ready = false;
  let current: Scene | undefined;
  const places = new Map<number, XY>();
  const listening = new AbortController();
  const fingers = new Map<number, { x: number; y: number }>();
  let size = { w: 1, h: 1 };
  let safe: Safe = { x: 0, y: 0 };
  let turned: Orbit = { ...HOME };
  let lie = first.high ? 1 : 0;
  let rising: { from: number; start: number | null } | null = null;
  let back: { from: Orbit; start: number | null } | null = null;
  let drag: Drag | null = null;
  let following: { id: number; bearing: number; at: number } | undefined;
  let fixed: View | undefined;
  let framedAt: View | undefined;
  let glide: { from: View; start: number | null } | undefined;
  let moved = false;
  let queued = 0;
  let gone = false;

  const invalidate = () => {
    if (!gone && !queued)
      queued = env.frame((at) => {
        try {
          draw(at);
        } catch (error) {
          if (!env.players) throw error;
          fail();
        }
      });
  };

  const fail = () => {
    if (gone) return;
    close();
    out.fail();
  };
  env.players?.(listening.signal, invalidate).then((result) => {
    if (gone) {
      result.dispose();
      return;
    }
    team = result;
    world.add(team.group);
    invalidate();
  }, fail);

  // The view turns about a player as the record has him, never as moved, so
  // nothing walks away under a finger.
  const recorded = (id: number) =>
    current?.skaters.find((one) => one.id === id)?.recorded ??
    placeAt(props.record, id, props.now, props.cuts)?.at;
  // The same people as the view from above holds.
  function wanted(found: Scene, aspect: number): View {
    const spots = [
      ...followed(found.skaters).map((one): XY => [one.x, one.y]),
      ...reached(found),
    ].map(([x, y]) => ofRink([x, rink.width - y], rink));
    const puck = dotOnIce?.at;
    if (puck) spots.push(ofRink(puck, rink));
    if (!spots.length)
      spots.push(ofRink([rink.length / 2, rink.width / 2], rink));
    const view = framed(camPlace(props.head), spots, rink, aspect);
    const { out, held } = clear(view, aspect, spots, found);
    if (held) return phone() ? indoors(out, aspect, spots, found) : out;
    // Someone a line goes to cannot be brought in: the whole rink is shown.
    const corners = [0, rink.length].flatMap((x) =>
      [0, rink.width].map((y) => ofRink([x, y], rink)),
    );
    return clear(
      framed(camPlace(props.head), corners, rink, aspect),
      aspect,
      [...spots, ...corners],
      found,
    ).out;
  }

  /** Which of these places of the picture, in what the page lets be seen,
   * are ice or boards and not the hall. Across by down, each from 0 to 1. */
  function surfaceAt(view: View, aspect: number, places: XY[]) {
    const half = Math.tan((view.fov * Math.PI) / 360);
    const low = (size.h - safe.y) / size.h;
    return places.filter(([x, y]) => {
      const u = (x * 2 - 1) * half * aspect;
      const v = (1 - y * low * 2) * half;
      const way = [0, 1, 2].map(
        (i) =>
          (view.right[i] ?? 0) * u +
          (view.up[i] ?? 0) * v -
          (view.back[i] ?? 0),
      ) as V3;
      return onSheet(view.pos, way, rink);
    });
  }

  /** A view that shows the hall beside or under the play is turned and brought
   * nearer, as little as does it, with everybody still held. If it can, it
   * shows no more hall over the play than before. As it was if none can. */
  function indoors(view: View, aspect: number, spots: V3[], found: Scene) {
    const floored = (v: View) =>
      surfaceAt(v, aspect, UNDER).length === UNDER.length;
    if (floored(view)) return view;
    const over = surfaceAt(view, aspect, OVER);
    for (const top of [over, []]) {
      let left = 24;
      const good = (v: View) =>
        floored(v) && surfaceAt(v, aspect, top).length === top.length;
      for (const by of NEARER) {
        const next = shifted(view, aspect, by);
        if (!good(next)) continue;
        const { out, held } = clear(next, aspect, spots, found);
        if (held && good(out)) return out;
        if (!--left) break;
      }
    }
    return view;
  }

  /** How many pixels a foot takes at this depth. */
  const foot = (depth: number, fov: number) =>
    size.h / (2 * depth * Math.tan((fov * Math.PI) / 360));
  const phone = () => size.w < 700;

  /** The framed view, moved and if need be opened until every sweater, and
   * the net a distance is to, are wholly in what the page lets be seen.
   * Somebody else the edge would cut in half is brought in too, if that costs
   * little. */
  function clear(view: View, aspect: number, spots: V3[], found: Scene) {
    const last = props.moved.at(-1);
    const net =
      last && found.tags.some((tag) => tag.net)
        ? netOf(rink.goals, last.at)
        : undefined;
    let out = view;
    let all = true;
    const linked = new Set(found.lanes.map((lane) => lane.to));
    for (let pass = 0; pass <= 4; pass++) {
      const around = (places: V3[]): Box | undefined => {
        const at = places.flatMap((place) => {
          const p = project(out, aspect, place);
          return p ? [[p[0] * size.w, p[1] * size.h] as const] : [];
        });
        if (!at.length) return;
        const xs = at.map((p) => p[0]);
        const ys = at.map((p) => p[1]);
        const [x, y] = [Math.min(...xs), Math.min(...ys)];
        return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
      };
      // `wide`: a goalie, or somebody at the end of a line, is given the room
      // the largest drawing of him takes.
      const sweater = (p: V3, wide = false) => {
        const depth = Math.hypot(...p.map((n, i) => n - (out.pos[i] ?? 0)));
        const k = clamp(
          (phone() ? 34 : 40) / (foot(depth, out.fov) * 4.8),
          1,
          wide && phone() ? 3 : 2,
        );
        const half = (wide ? 3 : 2.4) * k;
        return around(
          [-half, half].flatMap((side) =>
            [wide ? 0 : 0.6, (wide ? 5.2 : 4.5) * k].map(
              (up): V3 => [
                p[0] + out.right[0] * side,
                up,
                p[2] + out.right[2] * side,
              ],
            ),
          ),
        );
      };
      const boxes = spots.map((spot) => sweater(spot));
      if (net)
        boxes.push(
          around(
            [-4, 4].flatMap((dx) =>
              [-3, 3].flatMap((dy) =>
                [0, 4].map((up) =>
                  ofRink([net[0] + dx, net[1] + dy], rink, up),
                ),
              ),
            ),
          ),
        );
      const onScreen = (box: Box) =>
        box.x < size.w - safe.x &&
        box.x + box.w > 0 &&
        box.y < size.h &&
        box.y + box.h > 0;
      const drawn = (one: Scene["skaters"][number], wide?: boolean) =>
        sweater(ofRink([one.x, rink.width - one.y], rink), wide);
      // A goalie in the picture at all is wholly in it, as is who a line goes
      // to.
      const must = found.skaters.flatMap((one) => {
        const goalie = one.look.kind === "goalie";
        if (!goalie && !linked.has(one.id)) return [];
        const box = drawn(one, true);
        return box && (!goalie || onScreen(box)) ? [box] : [];
      });
      const held = [...boxes.filter((box): box is Box => !!box), ...must];
      const halved = found.skaters
        .map((one) => drawn(one))
        .filter(
          (box): box is Box =>
            !!box && !whole(box, size, safe) && onScreen(box),
        );
      // A pixel over is not out.
      all = held.every((box) =>
        whole(
          { x: box.x + 1, y: box.y + 1, w: box.w - 2, h: box.h - 2 },
          size,
          safe,
        ),
      );
      if (pass === 4) break;
      let by = keep([...held, ...halved], size, safe);
      if (by.k < 0.85) by = keep(held, size, safe);
      if (by.k === 1 && Math.abs(by.dx) < 1 && Math.abs(by.dy) < 1) break;
      out = shifted(out, aspect, {
        k: by.k,
        dx: by.dx / size.w,
        dy: by.dy / size.h,
      });
    }
    return { out, held: all };
  }

  let goal: View | null = null;
  let held: View | null = null;
  let aimedAt = Number.NaN;
  let aimedFor: SpaceProps["moved"] | null = null;
  let clock: number | null = null;
  // From the film's own picture to the framed one.
  let lifting: { from: View; start: number | null } | null = null;
  let fitted = 0;

  const shows = (view: View, aspect: number, place: V3) => {
    const p = project(view, aspect, place);
    return (
      !!p &&
      p[0] > 0.02 &&
      p[0] < 0.98 - safe.x / size.w &&
      p[1] > 0.02 &&
      p[1] < 0.98 - safe.y / size.h
    );
  };

  /** The camera's own view this frame: it follows calmly, or in steps. */
  function base(found: Scene, at: number, aspect: number): View {
    const calm = env.reduced();
    const resized = aspect !== fitted;
    // With reduced motion, a playing film is re-aimed once a second of it.
    // The puck out of the picture is gone after, faster than the play is.
    const puck = dotOnIce?.at;
    const lost = !!puck && !!held && !shows(held, aspect, ofRink(puck, rink));
    const due =
      (lost && !(goal && shows(goal, aspect, ofRink(puck, rink)))) ||
      (props.now !== aimedAt &&
        (!props.playing || Math.abs(props.now - aimedAt) >= (calm ? 1 : 0.14)));
    // A manual comparison keeps the camera locked though both versions.
    const widened =
      !props.comparing &&
      (props.moved !== aimedFor || found.passer?.id !== aimedPasser) &&
      drag?.as !== "player";
    if (!goal || resized || due || widened) {
      goal = wanted(found, aspect);
      aimedAt = props.now;
      aimedFor = props.moved;
      aimedPasser = found.passer?.id;
      fitted = aspect;
    }
    const dt = clock === null ? 16 : clamp(at - clock, 16, 100);
    clock = at;
    if (!held) {
      held = goal;
      const film = typeof props.film === "function" ? props.film() : props.film;
      if (film && !calm)
        lifting = {
          from: filmView(props.head, film, aspect),
          start: null,
        };
    } else if (resized || calm) held = goal;
    else {
      const next = toward(
        held,
        goal,
        1 - Math.exp((-dt / CALM) * (lost ? 4 : 1)),
      );
      const near =
        Math.abs(next.fov - goal.fov) < 0.1 &&
        Math.hypot(
          next.back[0] - goal.back[0],
          next.back[1] - goal.back[1],
          next.back[2] - goal.back[2],
        ) < 0.002 &&
        Math.hypot(
          next.pos[0] - goal.pos[0],
          next.pos[1] - goal.pos[1],
          next.pos[2] - goal.pos[2],
        ) < 0.2;
      held = near ? goal : next;
    }
    return held;
  }

  /** Straight from one view to another, both given whole. */
  function between(from: View, to: View, part: number): View {
    const q = (v: View) =>
      new Quaternion().setFromRotationMatrix(
        new Matrix4().makeBasis(
          new Vector3(...v.right),
          new Vector3(...v.up),
          new Vector3(...v.back),
        ),
      );
    const way = q(from).slerp(q(to), part);
    const axis = (x: number, y: number, z: number) =>
      new Vector3(x, y, z).applyQuaternion(way).toArray() as V3;
    return {
      pos: new Vector3(...from.pos)
        .lerp(new Vector3(...to.pos), part)
        .toArray() as V3,
      right: axis(1, 0, 0),
      up: axis(0, 1, 0),
      back: axis(0, 0, 1),
      fov: from.fov + (to.fov - from.fov) * part,
    };
  }

  const turnedAbout = (from: View): View => {
    const pivot =
      (props.chosen === undefined ? undefined : recorded(props.chosen)) ??
      onIce(from, rink);
    return orbit(from, ofRink(pivot, rink, 2), turned);
  };

  let aimedPasser: number | undefined;
  let dotOnIce: PuckNow | null = null;
  function leaveFollow(animate: boolean) {
    following = undefined;
    fixed = undefined;
    if (animate && !env.reduced() && framedAt)
      glide = { from: framedAt, start: null };
    out.turned(false);
    fitted = 0;
  }

  function trackCamera(found: Scene, at: number, aspect: number) {
    if (fixed) return fixed;
    const target = following;
    if (target) {
      const one = found.skaters.find((s) => s.id === target.id);
      if (
        !one ||
        target.id !== props.chosen ||
        one.known === "hollow" ||
        props.review ||
        split(
          props.cuts,
          target.id,
          Math.round(10 * Math.min(target.at, props.now)),
          Math.round(10 * Math.max(target.at, props.now)),
        ) ||
        Math.abs(props.now - target.at) > 0.7
      ) {
        leaveFollow(false);
        turned = { ...HOME };
        held = null;
      } else {
        const dt = props.now - target.at;
        const direction =
          one.heading === undefined ? undefined : (one.heading * Math.PI) / 180;
        if (direction !== undefined && dt > 0 && !props.comparing) {
          const delta = direction - target.bearing;
          // Bound the pan on a stop or a reversal. Reduced motion retains the
          // initial angle while still following the selected skater's travel.
          if (!env.reduced())
            target.bearing += clamp(
              Math.atan2(Math.sin(delta), Math.cos(delta)) *
                (1 - Math.exp(-dt * 4)),
              -dt * 1.8,
              dt * 1.8,
            );
        }
        target.at = props.now;
        return behind(
          rink,
          one.recorded ?? [one.x, rink.width - one.y],
          target.bearing,
          aspect,
        );
      }
    }
    return base(found, at, aspect);
  }

  const actors: Actor[] = [];
  function stand(found: Scene) {
    places.clear();
    actors.length = 0;
    const inspected = found.lanes.find((lane) => lane.inspected);
    for (const one of found.skaters) {
      const xy: XY = [one.x, rink.width - one.y];
      places.set(one.id, xy);
      const actor = player(one, xy, one.recorded ?? xy, rink.length / 2);
      actor.chosen =
        actor.chosen || found.passer?.id === one.id || inspected?.to === one.id;
      actor.blocked = inspected?.blocker === one.id;
      actors.push(actor);
    }
    // A turnover can include both lineups while old tracks fade. Keep the
    // inspection and present players first in the detail and instance budget.
    const priority = (a: Actor) =>
      a.chosen || a.moved || a.blocked ? 2 : a.hollow ? 0 : 1;
    actors.sort((a, b) => priority(b) - priority(a));
    const submitted = team?.draw(
      {
        actors,
        ghosts: found.ghosts.map((g) => [g.x, rink.width - g.y]),
        puck: dotOnIce?.at,
        time: props.now,
        tracks: props.tracks,
      },
      camera,
      size.h,
    );
    if (submitted)
      for (const id of places.keys()) if (!submitted.has(id)) places.delete(id);
  }

  // The lanes are as wide in the picture as the drawing's, so they are laid
  // once the camera stands.
  function lay(found: Scene) {
    if (lie) {
      marks.visible = false;
      return;
    }
    marks.visible = true;
    const last = props.moved.at(-1);
    const chosen =
      props.chosen === undefined ? undefined : recorded(props.chosen);
    const near = last?.at ?? chosen ?? onIce(held as View, rink);
    lanes(
      marks,
      found,
      rink.width,
      (2 *
        camera.position.distanceTo(new Vector3(...ofRink(near, rink))) *
        Math.tan((camera.fov * Math.PI) / 360)) /
        size.h,
      props.trails,
      props.now,
      env.reduced(),
      !!props.moved.length,
    );
  }

  const screen = (p: XY, up: number) => {
    const v = new Vector3(...ofRink(p, rink, up)).project(camera);
    return v.z > 1
      ? null
      : { x: ((v.x + 1) / 2) * size.w, y: ((1 - v.y) / 2) * size.h };
  };

  /** The puck as the camera sees it: flat on the ice, never under anybody. */
  function puckSeen() {
    const found = dotOnIce;
    const at = found && screen(found.at, 0);
    if (!found || !at) return null;
    const way = camera.position
      .clone()
      .sub(new Vector3(...ofRink(found.at, rink)));
    const depth = way.length();
    if (found.solid === 1 && foot(depth, camera.fov) * 0.125 >= 7) return null;
    return {
      puck: {
        at: [at.x, at.y] as XY,
        solid: found.solid,
        tail: [],
      },
      r: clamp(foot(depth, camera.fov) * 0.8, 6.5, 9),
      flat: clamp(Math.abs(way.y) / depth + lie, 0.5, 1),
    };
  }

  // A tag stands below, beside or above its place, clear of players and tags.
  function tags(found: Scene, dot: ReturnType<typeof puckSeen>): Tag[] {
    if (lie || rising) return [];
    const taken: [number, number, number, number][] = [];
    // Body-sized exclusions stay fixed in rink space. Never enlarge a body
    // to fit a number or force its shoulders to turn towards the camera.
    for (const p of places.values()) {
      const low = screen(p, 0),
        high = screen(p, 6.4);
      if (!low || !high) continue;
      const half = Math.max(6, Math.abs(low.y - high.y) * 0.33);
      taken.push([
        Math.min(low.x, high.x) - half,
        Math.min(low.y, high.y) - 3,
        Math.max(low.x, high.x) + half,
        Math.max(low.y, high.y) + 3,
      ]);
    }
    if (dot) {
      const [x, y] = dot.puck.at;
      const r = dot.r + 3;
      taken.push([x - r, y - r, x + r, y + r]);
    }
    // The corner of the hidden count.
    if (found.hidden) taken.push([size.w - 110, 0, size.w, safe.y + 44]);
    // The corner of the button that goes back, once it is there.
    if (turned.yaw || turned.tilt || turned.zoom !== 1)
      taken.push([0, size.h - safe.y - 60, 150, size.h]);
    const list: Tag[] = [];
    const put = (
      key: string,
      p: XY,
      kind: Tag["kind"],
      text: string,
      up = 2.4,
      k = 1,
    ) => {
      const [at, low, high] = [
        screen(p, up * k),
        screen(p, 0.6),
        screen(p, 4.5 * k),
      ];
      if (!at || !low || !high) return;
      // Nobody outside the picture is written about at its edge.
      if (at.x < 0 || at.x > size.w || at.y < 0 || at.y > size.h) return;
      const tall = Math.max(12, low.y - high.y);
      const c = { ...at, tall, half: tall * 0.62 };
      const w = text.length * 7.5 + (kind === "net" ? 34 : 16);
      const h = 22;
      const tries: [number, number][] = [];
      // Beside the sweater first, so that a tag stands over nobody.
      const beside = c.half + w / 2 + 4;
      for (const far of [0, 26, 52, 80, 110]) {
        const [below, above] = [
          c.y + c.tall / 2 + 16 + far,
          c.y - c.tall / 2 - 16 - far,
        ];
        tries.push(
          [c.x + beside + far, c.y],
          [c.x - beside - far, c.y],
          [c.x, below],
          [c.x, above],
          // Then the corners, which keep it close in a crowd.
          [c.x - w / 2, below],
          [c.x + w / 2, below],
          [c.x - w / 2, above],
          [c.x + w / 2, above],
        );
      }
      const inside = ([x, y]: [number, number]): [number, number] => [
        clamp(x, w / 2 + 2, size.w - w / 2 - 2),
        clamp(y, h / 2 + 2, size.h - h / 2 - 2),
      ];
      const free = ([x, y]: [number, number]) =>
        whole({ x: x - w / 2, y: y - h / 2, w, h }, size, safe) &&
        taken.every(
          ([l, t, r, btm]) =>
            x + w / 2 <= l ||
            x - w / 2 >= r ||
            y + h / 2 <= t ||
            y - h / 2 >= btm,
        );
      // What a finger asks about hangs on that sweater, over whatever is there:
      // put beside it, it would read as another player's.
      const spot =
        kind === "team"
          ? inside([c.x, c.y + c.tall / 2])
          : tries.map(inside).find(free);
      // With no place of its own a plate is left out, never laid over anybody.
      if (!spot) return;
      const [x, y] = spot;
      taken.push([x - w / 2, y - h / 2, x + w / 2, y + h / 2]);
      list.push({ key, x, y, text, kind });
    };
    for (const tag of found.tags) {
      const p = places.get(tag.id);
      if (p)
        put(
          `${tag.id}-${tag.net ? "net" : tag.unit}`,
          p,
          tag.net ? "net" : tag.mine ? "speed" : "feet",
          `${tag.text} ${tag.unit}`,
        );
    }
    const asked = told === null ? undefined : places.get(told);
    if (asked && told !== null) put("team", asked, "team", NO_TEAM, 3.4);
    // Prioritise the passer and inspected pair. The jersey carries its
    // own number at close range, and players never move to clear a label.
    if (team) {
      const target = found.lanes.find((lane) => lane.inspected);
      const priority = (id: number) =>
        id === found.passer?.id ||
        id === props.chosen ||
        id === target?.to ||
        id === target?.blocker;
      for (const one of [...found.skaters].sort(
        (a, b) => +priority(b.id) - +priority(a.id),
      )) {
        if (one.look.number === null || one.look.kind === "official") continue;
        const p = places.get(one.id);
        if (!p) continue;
        const low = screen(p, 0),
          high = screen(p, 6.1);
        if (!low || !high) continue;
        const tall = Math.abs(low.y - high.y);
        if (tall > 108 && (!priority(one.id) || following?.id === one.id))
          continue;
        if (props.playing && !priority(one.id) && tall >= 55) continue;
        const text = String(one.look.number);
        const width = 12 + text.length * 8;
        for (const sign of [-1, 1]) {
          const x = Math.round(high.x),
            y = Math.round(sign < 0 ? high.y - 14 : low.y + 14);
          const l = x - width / 2,
            r = x + width / 2;
          if (!whole({ x: l, y: y - 9, w: width, h: 18 }, size, safe)) continue;
          if (
            taken.some(
              ([left, top, right, bottom]) =>
                l < right && r > left && y + 9 > top && y - 9 < bottom,
            )
          )
            continue;
          list.push({
            key: "id" + one.id,
            x,
            y,
            kind: one.look.sure < sureEnough ? "unsure" : "number",
            text,
          });
          taken.push([l, y - 9, r, y + 9]);
          break;
        }
      }
    }
    return list;
  }

  const top = () => topView(rink, size.w / size.h);

  function draw(at: number) {
    queued = 0;
    if (gone || (env.players && !team)) return;
    // Use the actual playhead, never a second wall clock. The component
    // supplies every paused snapshot. When a display refresh falls between
    // decoder frames we sample the same continuous tracks on the render side.
    const time = input.playing ? input.sample?.() : undefined;
    const interpolate =
      time !== undefined &&
      time > input.now &&
      time - input.now < 0.12 &&
      (input.chosen === undefined ||
        !split(
          input.cuts,
          input.chosen,
          Math.round(input.now * 10),
          Math.round(time * 10),
        ));
    const advance = interpolate && time !== props.now;
    props = interpolate ? { ...input, now: time, found: undefined } : input;
    const up = props.high ? 1 : 0;
    if (rising) {
      rising.start ??= at;
      const t = clamp((at - rising.start) / RISE, 0, 1);
      lie = rising.from + (up - rising.from) * ease(t);
      if (t === 1) {
        rising = null;
        lie = up;
        out.settled?.(!!props.high);
      }
    }
    if (back) {
      back.start ??= at;
      const t = clamp((at - back.start) / BACK, 0, 1);
      const rest = 1 - ease(t);
      turned = {
        yaw: back.from.yaw * rest,
        tilt: back.from.tilt * rest,
        zoom: 1 + (back.from.zoom - 1) * rest,
      };
      if (t === 1) {
        back = null;
        turned = { ...HOME };
      }
    }
    const found =
      props.found ?? (interpolate ? undefined : current) ?? sceneOf(props);
    current = found;
    const dotAt = puckAt(props.record, props.now, true);
    dotOnIce = dotAt?.solid === 1 ? dotAt : null;
    const aspect = size.w / size.h;
    let view = trackCamera(found, at, aspect);
    if (glide) {
      glide.start ??= at;
      const amount = clamp((at - glide.start) / BACK, 0, 1);
      view = between(glide.from, view, ease(amount));
      if (amount === 1) glide = undefined;
    }
    if (lifting) {
      lifting.start ??= at;
      const t = clamp((at - lifting.start) / RISE, 0, 1);
      view = between(lifting.from, view, ease(t));
      if (t === 1) lifting = null;
    }
    framedAt = view;
    if (lie >= 1) aim(camera, top(), aspect);
    else {
      const low = turnedAbout(view);
      aim(camera, lie > 0 ? between(low, top(), lie) : low, aspect);
    }
    stand(found);
    lay(found);
    renderer.render(scene, camera);
    if (!ready) {
      ready = true;
      props.ready?.();
    }
    const dot = puckSeen();
    out.tags(tags(found, dot));
    out.puck?.(dot);
    out.places?.(
      props.playing || props.readOnly
        ? []
        : [...places].flatMap(([id, p]) => {
            const spot = screen(p, 2.4);
            return spot ? [{ id, ...spot }] : [];
          }),
    );
    if (
      advance ||
      rising ||
      back ||
      lifting ||
      glide ||
      (!following && !fixed && held !== goal)
    )
      invalidate();
  }

  const resize = () => {
    size = {
      w: Math.max(1, box.clientWidth),
      h: Math.max(1, box.clientHeight),
    };
    safe = env.safe(box);
    // What is seen may have changed: the view is framed anew.
    fitted = 0;
    renderer.setPixelRatio(pixelRatio(size.w, size.h, env.ratio()));
    renderer.setSize(size.w, size.h, false);
    invalidate();
  };

  const ray = new Raycaster();
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pointAt = (p: { x: number; y: number }) =>
    ray.setFromCamera(
      new Vector2((p.x / size.w) * 2 - 1, 1 - (p.y / size.h) * 2),
      camera,
    );
  // A finger is wider than a far sweater, so near misses count too.
  function hit(p: { x: number; y: number }, slack = 0): number | undefined {
    // Projected capsules give small bodies a touch target without
    // changing the position or extent of any body in the simulation.
    let best: { id: number; near: number } | undefined;
    for (const [id, xy] of places) {
      const low = screen(xy, 0.7),
        high = screen(xy, 5.3);
      if (!low || !high) continue;
      const dx = high.x - low.x,
        dy = high.y - low.y;
      const t = clamp(
        ((p.x - low.x) * dx + (p.y - low.y) * dy) /
          Math.max(1, dx * dx + dy * dy),
        0,
        1,
      );
      const near = Math.hypot(low.x + t * dx - p.x, low.y + t * dy - p.y);
      const radius = Math.max(12 + slack, Math.hypot(dx, dy) * 0.34 + slack);
      if (near <= radius && (!best || near < best.near)) best = { id, near };
    }
    return best?.id;
  }
  const iceAt = (p: { x: number; y: number }, up: number): XY | null => {
    pointAt(p);
    const { origin, direction } = ray.ray;
    const t = (up - origin.y) / direction.y;
    if (!(t > 0)) return null;
    const [x, y] = toRink(
      origin.clone().addScaledVector(direction, t).toArray() as V3,
      rink,
    );
    return [clamp(x, 1, rink.length - 1), clamp(y, 1, rink.width - 1)];
  };

  const turnBy = (dx: number, dy: number, dz = 1) => {
    back = null;
    if (following && (dx || dy)) {
      fixed = framedAt;
      following = undefined;
    }
    lifting = null;
    glide = undefined;
    turned = {
      yaw: turned.yaw - dx * 0.007,
      tilt: clamp(turned.tilt + dy * 0.006, -1.2, 1.2),
      zoom: clamp(turned.zoom * dz, 0.6, 6),
    };
    out.turned(true);
    invalidate();
  };

  let told: number | null = null;
  /** The sweater under this point, if no team is known for it. */
  const tell = (id: number | undefined) => {
    const who = id === undefined ? undefined : props.look(id, props.now);
    const next =
      who && who.side === null && who.kind !== "official"
        ? (id as number)
        : null;
    if (next === told) return;
    told = next;
    invalidate();
  };
  const pick = (id: number) => {
    if (!props.readOnly) props.choose(id === props.chosen ? undefined : id);
  };

  const listen = <K extends keyof HTMLElementEventMap>(
    type: K,
    run: (e: HTMLElementEventMap[K]) => void,
    passive = true,
  ) =>
    canvas.addEventListener(type, run as EventListener, {
      signal: listening.signal,
      passive,
    });

  listen("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const p = local(e);
    fingers.set(e.pointerId, p);
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size > 1) {
      drag = null;
      moved = true;
      return;
    }
    moved = false;
    const under = hit(p, 10);
    tell(under);
    const id = !props.readOnly && !props.playing && !lie ? under : undefined;
    drag = id === undefined ? { as: "turn", ...p } : { as: "player", id };
  });
  listen("pointermove", (e) => {
    const p = local(e);
    const was = fingers.get(e.pointerId);
    if (!was) {
      const under = hit(p);
      canvas.style.cursor = under === undefined ? "grab" : "pointer";
      tell(under);
      return;
    }
    if (fingers.size === 2) {
      const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1] ?? was;
      const gap = (a: { x: number; y: number }) =>
        Math.hypot(a.x - other.x, a.y - other.y);
      fingers.set(e.pointerId, p);
      turnBy(0, (p.y - was.y) / 2, gap(was) > 1 ? gap(p) / gap(was) : 1);
      return;
    }
    if (!drag) return;
    if (!moved) {
      const from = drag.as === "turn" ? drag : was;
      // Until it has gone a little way it may still be a tap.
      if (Math.hypot(p.x - from.x, p.y - from.y) < 6) return;
      moved = true;
      tell(undefined);
    }
    fingers.set(e.pointerId, p);
    if (drag.as === "player") {
      if (props.playing || props.readOnly) return;
      const at = iceAt(p, 2.6);
      if (at) props.move({ id: drag.id, at });
      return;
    }
    turnBy(p.x - was.x, e.pointerType === "touch" ? 0 : p.y - was.y);
  });
  const lift = (e: PointerEvent, cancelled: boolean) => {
    const p = local(e);
    if (!fingers.delete(e.pointerId)) return;
    if (canvas.hasPointerCapture?.(e.pointerId))
      canvas.releasePointerCapture(e.pointerId);
    if (!cancelled && !moved && !fingers.size && drag) {
      const id = drag.as === "player" ? drag.id : hit(p, 10);
      if (id === undefined) props.toggle?.();
      else pick(id);
    }
    // The view may widen to a player now that he is put down.
    if (drag?.as === "player") invalidate();
    drag = null;
  };
  listen("pointerup", (e) => lift(e, false));
  listen("pointercancel", (e) => lift(e, true));
  listen("lostpointercapture", (e) => lift(e, true));
  listen("pointerleave", (e) => {
    if (e.pointerType === "mouse") tell(undefined);
  });
  // Up and down scrolls the page, except from a player who can be moved.
  listen(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      if (
        t &&
        e.touches.length === 1 &&
        !props.playing &&
        !props.readOnly &&
        hit(local(t), 10) !== undefined
      )
        e.preventDefault();
    },
    false,
  );
  listen(
    "wheel",
    (e) => {
      // A pinch on a trackpad arrives as a wheel with control held.
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      turnBy(0, 0, Math.exp(-e.deltaY * 0.01));
    },
    false,
  );
  // With no graphics left there is nothing to draw: say so once and stop.
  canvas.addEventListener("webglcontextlost", fail, {
    signal: listening.signal,
  });

  const unobserve = env.observe(box, resize);
  resize();

  function close() {
    if (gone) return;
    gone = true;
    if (queued) env.cancel(queued);
    queued = 0;
    listening.abort();
    unobserve();
    team?.dispose();
    actors.length = 0;
    places.clear();
    fingers.clear();
    clearLines(marks);
    ground.dispose();
    world.clear();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return {
    update(next: SpaceProps) {
      if (gone) return;
      const rose = !!next.high !== !!input.high;
      const same =
        next.found &&
        input.found === next.found &&
        next.tracks === input.tracks &&
        next.trails === input.trails &&
        next.readOnly === input.readOnly;
      input = next;
      props = next;
      if (same && !rose) return;
      current = undefined;
      if (rose) {
        if (env.reduced()) {
          rising = null;
          lie = next.high ? 1 : 0;
          out.settled?.(!!next.high);
        } else rising = { from: lie, start: null };
      }
      invalidate();
    },
    /** An arrow key's step, in feet as the picture lies, for one player. */
    nudge(id: number, [dx, dy]: XY) {
      const at = places.get(id);
      if (!at || props.readOnly || props.playing || lie) return;
      // The arrows follow the picture, snapped to the rink's own axes.
      const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const along: XY =
        Math.abs(right.x) >= Math.abs(right.z)
          ? [Math.sign(right.x), 0]
          : [0, -Math.sign(right.z)];
      const away: XY = [-along[1], along[0]];
      props.move({
        id,
        at: [
          clamp(at[0] + dx * along[0] - dy * away[0], 0, rink.length),
          clamp(at[1] + dx * along[1] - dy * away[1], 0, rink.width),
        ],
      });
    },
    follow(id: number) {
      const one = current?.skaters.find((s) => s.id === id);
      if (!one || one.known === "hollow" || props.comparing || props.review)
        return;
      following = {
        id,
        at: props.now,
        bearing:
          one.heading === undefined
            ? one.x > rink.length / 2
              ? Math.PI
              : 0
            : (one.heading * Math.PI) / 180,
      };
      lifting = null;
      back = null;
      fixed = undefined;
      turned = { ...HOME };
      if (!env.reduced() && framedAt) glide = { from: framedAt, start: null };
      out.turned(true);
      invalidate();
    },
    turn: turnBy,
    /** Back to the camera's own place. */
    home() {
      if (following || fixed) leaveFollow(true);
      if (env.reduced()) turned = { ...HOME };
      else back = { from: turned, start: null };
      out.turned(false);
      invalidate();
    },
    close,
    /** As last drawn, for tests. */
    camera,
  };
}

export type Stage = NonNullable<ReturnType<typeof open3d>>;
