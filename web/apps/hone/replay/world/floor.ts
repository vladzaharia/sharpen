import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { Camera as Lens } from "../lens";
import {
  filmView,
  HOME,
  homeView,
  type Orbit,
  ofRink,
  onIce,
  orbit,
  topView,
  toRink,
  type V3,
  type View,
} from "./camera";
import { type PlayerFigure, playerFigure, TEAL } from "./player";
import type { ViewProps } from "./view";

export type Around = {
  net: number;
  near: { id: number; feet: number }[];
  lanes: { to: number; feet: number; open: boolean }[];
};
export type SpaceProps = ViewProps & {
  /** The film's own picture, for lying exactly on it. */
  film?: Lens;
  /** Seen from straight above, the sweaters flat. */
  high?: boolean;
  /** What lies around the player moved last. */
  around?: Around;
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
  kind: "speed" | "feet" | "net";
};
export type Out = {
  tags(tags: Tag[]): void;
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
  frame(run: (at: number) => void): number;
  cancel(id: number): void;
  clock(): number;
  observe(element: Element, changed: () => void): () => void;
  reduced(): boolean;
  ratio(): number;
};

const browser = (): Env => ({
  renderer: (canvas) => new WebGLRenderer({ canvas, antialias: true }),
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
});

const RISE = 620;
const BACK = 420;
/** Feet a second from which the way somebody goes is drawn. */
const GOING = 4;
const MPH = 0.681818;
const CORNER = 28;
const RED = "#c9495c";
const BLUE = "#3f78b8";
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const ease = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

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

/** Where somebody is at any time, between the record's ten moments a second. */
export function placeAt(
  record: ViewProps["record"],
  id: number,
  at: number,
): { at: XY; as: "seen" | "worked" | "hollow" } | null {
  const first = Math.floor(at * 10 + 1e-6);
  const part = clamp(at * 10 - first, 0, 1);
  const a = record.show(id, first / 10);
  const b = part > 0.01 ? record.show(id, (first + 1) / 10) : null;
  const near = part < 0.5 ? a : (b ?? a);
  if (!near) return null;
  const [from, to] = [a ?? near, b ?? a ?? near];
  return {
    at: [from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part],
    as: near.as,
  };
}

function heading(record: ViewProps["record"], id: number, at: number) {
  const a = placeAt(record, id, Math.max(0, at - 0.3)) ?? null;
  const b = placeAt(record, id, at + 0.3) ?? placeAt(record, id, at);
  const from = a ?? placeAt(record, id, at);
  if (!from || !b) return null;
  const [dx, dy] = [b.at[0] - from.at[0], b.at[1] - from.at[1]];
  return Math.hypot(dx, dy) / 0.6 < GOING
    ? null
    : (Math.atan2(dy, dx) * 180) / Math.PI;
}

/** The rink's edge, walked once round. */
function edge(length: number, width: number): XY[] {
  const points: XY[] = [];
  for (const [x, y, from] of [
    [length - CORNER, width - CORNER, 0],
    [CORNER, width - CORNER, 90],
    [CORNER, CORNER, 180],
    [length - CORNER, CORNER, 270],
  ] as const)
    for (let i = 0; i <= 10; i++) {
      const a = ((from + i * 9) * Math.PI) / 180;
      points.push([x + Math.cos(a) * CORNER, y + Math.sin(a) * CORNER]);
    }
  return points;
}

// Upright strips round the rink, seen from inside only, so that the near side
// never hides the ice.
function wall(points: XY[], low: number, high: number) {
  const at: number[] = [];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length] as XY;
    const corner = (p: XY, h: number) => [p[0], h, -p[1]];
    at.push(
      ...corner(a, low),
      ...corner(a, high),
      ...corner(b, low),
      ...corner(b, low),
      ...corner(a, high),
      ...corner(b, high),
    );
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(at, 3));
  return g;
}

/** Flat paint on the ice: triangles of one color each, in one piece. */
function paint(rink: SentHead["rink"]) {
  const position: number[] = [];
  const colors: number[] = [];
  const tri = (color: Color, ...points: XY[]) => {
    for (const [x, y] of points) {
      position.push(x, 0, -y);
      colors.push(color.r, color.g, color.b);
    }
  };
  const quad = (color: Color, a: XY, b: XY, c: XY, d: XY) => {
    tri(color, a, b, c);
    tri(color, a, c, d);
  };
  const box = (color: Color, x: number, y: number, w: number, h: number) =>
    quad(color, [x, y], [x + w, y], [x + w, y + h], [x, y + h]);
  // A ring, or with no inside a disc, from one degree to another.
  const arc = (
    color: Color,
    [x, y]: XY,
    inside: number,
    outside: number,
    from = 0,
    to = 360,
  ) => {
    const steps = Math.ceil(Math.abs(to - from) / 4);
    const at = (r: number, i: number): XY => {
      const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
      return [x + r * Math.cos(a), y + r * Math.sin(a)];
    };
    for (let i = 0; i < steps; i++)
      if (inside)
        quad(
          color,
          at(inside, i),
          at(outside, i),
          at(outside, i + 1),
          at(inside, i + 1),
        );
      else tri(color, [x, y], at(outside, i), at(outside, i + 1));
  };
  const [red, blue, pale] = [
    new Color(RED),
    new Color(BLUE),
    new Color("#a6d5ef"),
  ];
  for (const [i, goal] of rink.goals.entries()) {
    const [x, y] = goal;
    const [from, to] = i ? [90, 270] : [-90, 90];
    arc(pale, goal, 0, 6, from, to);
    arc(red, goal, 5.85, 6.15, from, to);
    // The goal line stops where the boards turn in.
    const end = Math.min(x, rink.length - x);
    const inset =
      end < CORNER ? CORNER - Math.sqrt(CORNER ** 2 - (CORNER - end) ** 2) : 0;
    box(red, x - 0.1, inset, 0.2, rink.width - 2 * inset);
    box(red, x - 0.1, y - 3, 0.2, 6);
  }
  for (const x of rink.blue) box(blue, x - 0.5, 0, 1, rink.width);
  box(red, rink.length / 2 - 0.5, 0, 1, rink.width);
  for (const dot of rink.dots) {
    const [x, y] = dot;
    const neutral = x > rink.blue[0] && x < rink.blue[1];
    if (neutral && Math.abs(x - rink.length / 2) < 1) {
      arc(blue, dot, 14.82, 15.18);
      arc(blue, dot, 0, 0.6);
      continue;
    }
    arc(red, dot, 0, 1);
    if (neutral) continue;
    arc(red, dot, 14.82, 15.18);
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        // The hash marks outside the circle, and the corners by the dot.
        box(
          red,
          x + sx * 2.9 - 0.12,
          y + sy * 14.9 - (sy < 0 ? 2 : 0),
          0.24,
          2,
        );
        const [cx, cy] = [x + sx * 2, y + sy * 0.9];
        box(red, sx < 0 ? cx - 4 : cx, cy - 0.12, 4, 0.24);
        box(red, cx - 0.12, sy < 0 ? cy - 3 : cy, 0.24, 3);
      }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return g;
}

/** Both nets' posts and mesh, each in one piece. */
function goals(rink: SentHead["rink"]) {
  const posts: number[] = [];
  const cords: number[] = [];
  for (const [i, [x, y]] of rink.goals.entries()) {
    const back = x + (i ? 3.2 : -3.2);
    const at = (bx: number, h: number, side: number): V3 => [
      bx,
      h,
      -(y + side),
    ];
    const bar = (a: V3, b: V3) => {
      const from = new Vector3(...a);
      const way = new Vector3(...b).sub(from);
      const post = new CylinderGeometry(0.16, 0.16, way.length(), 8);
      post.applyQuaternion(
        new Quaternion().setFromUnitVectors(
          new Vector3(0, 1, 0),
          way.clone().normalize(),
        ),
      );
      const middle = from.addScaledVector(way, 0.5);
      post.translate(middle.x, middle.y, middle.z);
      const flat = post.toNonIndexed();
      posts.push(...(flat.getAttribute("position").array as Float32Array));
      flat.dispose();
      post.dispose();
    };
    for (const side of [-3, 3]) {
      bar(at(x, 0, side), at(x, 4, side));
      bar(at(x, 4, side), at(back, 2.8, side));
      bar(at(back, 2.8, side), at(back, 0, side));
      bar(at(x, 0.1, side), at(back, 0.1, side));
    }
    bar(at(x, 4, -3), at(x, 4, 3));
    bar(at(back, 2.8, -3), at(back, 2.8, 3));
    bar(at(back, 0.1, -3), at(back, 0.1, 3));
    // Cords over the top, down the back and across both sides.
    const cord = (a: V3, b: V3) => cords.push(...a, ...b);
    for (let s = -3; s <= 3; s += 0.5) {
      cord(at(x, 4, s), at(back, 2.8, s));
      cord(at(back, 2.8, s), at(back, 0, s));
    }
    for (let t = 0.2; t < 1; t += 0.2) {
      const bx = x + (back - x) * t;
      cord(at(bx, 4 - 1.2 * t, -3), at(bx, 4 - 1.2 * t, 3));
      for (const s of [-3, 3]) cord(at(bx, 0, s), at(bx, 4 - 1.2 * t, s));
    }
    for (let h = 0.55; h < 2.8; h += 0.55) {
      cord(at(back, h, -3), at(back, h, 3));
      for (const s of [-3, 3]) cord(at(x, h, s), at(back, h, s));
    }
  }
  const of = (points: number[]) => {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(points, 3));
    return g;
  };
  return { posts: of(posts), cords: of(cords) };
}

/** The ice, the boards and the nets, in the rink's own feet. */
function sheet(rink: SentHead["rink"]) {
  const group = new Group();
  const owned: { dispose(): void }[] = [];
  const own = <T extends { dispose(): void }>(thing: T) => {
    owned.push(thing);
    return thing;
  };
  const add = (g: BufferGeometry, m: Material) => {
    const mesh = new Mesh(own(g), own(m));
    group.add(mesh);
    return mesh;
  };
  const points = edge(rink.length, rink.width);
  const shape = new Shape(points.map(([x, y]) => new Vector2(x, y)));
  const ice = add(
    new ShapeGeometry(shape),
    new MeshBasicMaterial({ color: "#e6f2f7" }),
  );
  ice.rotation.x = -Math.PI / 2;
  ice.renderOrder = -6;
  // Painted straight over the ice, in order, so that nothing flickers.
  const lines = add(
    paint(rink),
    new MeshBasicMaterial({
      vertexColors: true,
      side: DoubleSide,
      depthTest: false,
      depthWrite: false,
    }),
  );
  lines.renderOrder = -5;
  for (const [low, high, color, opacity] of [
    [0, 0.45, "#e0a800", 1],
    [0.45, 3.5, "#d9e4ea", 1],
    [3.5, 4, "#263f54", 1],
    [4, 8, "#bcd6e6", 0.1],
  ] as const)
    add(
      wall(points, low, high),
      new MeshBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity,
        depthWrite: opacity === 1,
      }),
    );
  const nets = goals(rink);
  add(nets.posts, new MeshBasicMaterial({ color: "#d62c3f" }));
  const cords = new LineSegments(
    own(nets.cords),
    own(new LineBasicMaterial({ color: "#8c9ca6" })),
  );
  group.add(cords);
  return {
    group,
    dispose() {
      for (const thing of owned) thing.dispose();
      group.clear();
    },
  };
}

/** Flat strips on the ice, gathered by color so that each is drawn once. */
function strips() {
  const all = new Map<string, { order: number; position: number[] }>();
  return {
    strip(a: XY, b: XY, half: number, color: string, order: number) {
      const long = distance(a, b);
      if (long < 0.05) return;
      const [nx, ny] = [
        (-(b[1] - a[1]) / long) * half,
        ((b[0] - a[0]) / long) * half,
      ];
      const at = (p: XY, side: number) => [
        p[0] + nx * side,
        0.08 + order * 0.01,
        -(p[1] + ny * side),
      ];
      const one = all.get(color) ?? { order, position: [] };
      all.set(color, one);
      one.position.push(
        ...at(a, 1),
        ...at(a, -1),
        ...at(b, -1),
        ...at(a, 1),
        ...at(b, -1),
        ...at(b, 1),
      );
    },
    into(group: Group) {
      for (const [color, { order, position }] of all) {
        const g = new BufferGeometry();
        g.setAttribute("position", new Float32BufferAttribute(position, 3));
        const m = new Mesh(
          g,
          new MeshBasicMaterial({
            color,
            side: DoubleSide,
            depthWrite: false,
          }),
        );
        m.name = "line";
        m.renderOrder = order - 4;
        group.add(m);
      }
    },
  };
}

const empty = (group: Group) => {
  for (const child of group.children as Mesh[]) {
    child.geometry.dispose();
    (child.material as Material).dispose();
  }
  group.clear();
};

/**
 * The lanes from a moved player to the other's feet: open ones whole, closed
 * ones dashed and barred short of the opponent in the way. `px` is how many
 * feet one pixel of the picture is at the moved player.
 */
export function lanes(
  into: Group,
  from: XY,
  around: Around,
  where: (id: number) => XY | undefined,
  others: XY[],
  px = 0.1,
) {
  const { strip, into: done } = strips();
  for (const lane of around.lanes) {
    const to = where(lane.to);
    if (!to) continue;
    const long = distance(from, to);
    if (long < 4) continue;
    const u: XY = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const at = (d: number): XY => [from[0] + u[0] * d, from[1] + u[1] * d];
    const start = 1.6;
    let stop = long - 1.6;
    if (lane.open) {
      strip(at(start), at(stop), px * 4, "#05080a", 1);
      strip(at(start), at(stop), px * 2.3, TEAL, 2);
      continue;
    }
    for (const p of others) {
      const [dx, dy] = [p[0] - from[0], p[1] - from[1]];
      const along = dx * u[0] + dy * u[1];
      if (along > start && Math.abs(dx * u[1] - dy * u[0]) <= 4)
        stop = Math.min(stop, Math.max(start + 1, along - 1.6));
    }
    for (let d = start; d < stop; d += px * 13)
      strip(at(d), at(Math.min(stop, d + px * 7)), px * 1.5, "#333f46", 1);
    const bar = (side: number): XY => {
      const [x, y] = at(stop);
      return [x - u[1] * side, y + u[0] * side];
    };
    strip(bar(-px * 9), bar(px * 9), px * 1.6, "#14191d", 3);
  }
  done(into);
}

type Drag = { as: "turn"; x: number; y: number } | { as: "player"; id: number };

export function open3d(
  box: HTMLElement,
  canvas: HTMLCanvasElement,
  first: SpaceProps,
  out: Out,
  env: Env = browser(),
) {
  let props = first;
  let renderer: Renderer;
  try {
    renderer = env.renderer(canvas);
  } catch {
    out.fail();
    return null;
  }
  const { rink } = first.head;
  const scene = new Scene();
  scene.background = new Color("#0d1011");
  const camera = new PerspectiveCamera(40, 1, 0.5, 2000);
  const ground = sheet(rink);
  const world = new Group();
  const marks = new Group();
  const sky = new HemisphereLight("#ffffff", "#8fa3b0", 2.2);
  const sun = new DirectionalLight("#ffffff", 1.1);
  sun.position.set(-40, 80, 60);
  world.position.set(-rink.length / 2, 0, rink.width / 2);
  world.add(ground.group, marks);
  scene.add(world, sky, sun);

  const figures = new Map<number, PlayerFigure>();
  const ghosts = new Map<number, PlayerFigure>();
  const places = new Map<number, XY>();
  const listening = new AbortController();
  const fingers = new Map<number, { x: number; y: number }>();
  let size = { w: 1, h: 1 };
  let turned: Orbit = { ...HOME };
  let lie = first.high ? 1 : 0;
  let rising: { from: number; start: number | null } | null = null;
  let back: { from: Orbit; start: number | null } | null = null;
  let drag: Drag | null = null;
  let moved = false;
  let queued = 0;
  let gone = false;

  const invalidate = () => {
    if (!gone && !queued) queued = env.frame(draw);
  };

  const chosenPlace = () =>
    props.chosen === undefined ? undefined : places.get(props.chosen);

  function view(): View {
    const aspect = size.w / size.h;
    const base = props.film
      ? filmView(props.head, props.film, aspect)
      : homeView(
          props.head,
          // Without the film's picture it looks toward the chosen player as
          // they were when it opened, then holds still.
          looked,
          aspect,
        );
    const pivot = chosenPlace() ?? onIce(base, rink);
    return orbit(base, ofRink(pivot, rink, 2), turned);
  }

  const looked: XY = (() => {
    const ids =
      first.chosen === undefined
        ? first.record.present(first.now).ids
        : [first.chosen];
    const spots = ids
      .map((id) => placeAt(first.record, id, first.now)?.at)
      .filter((p): p is XY => !!p);
    if (!spots.length) return [rink.length / 2, rink.width / 2];
    return [
      spots.reduce((n, p) => n + p[0], 0) / spots.length,
      spots.reduce((n, p) => n + p[1], 0) / spots.length,
    ];
  })();

  // Lying, a sweater grows until its number reads from the whole rink's height.
  function grown() {
    const view = top();
    const perFoot =
      size.h / (2 * view.pos[1] * Math.tan((view.fov * Math.PI) / 360));
    // Pixels wide; a sweater is about 4.8 ft across.
    const across = size.w < 700 ? 24 : 36;
    return 1 + (clamp(across / (perFoot * 4.8), 1, 4) - 1) * lie;
  }

  function stand() {
    const { record, now } = props;
    const grow = grown();
    const moving = new Map(props.moved.map((m) => [m.id, m.at]));
    const shown = new Set([...record.present(now).ids, ...moving.keys()]);
    places.clear();
    const figure = (map: Map<number, PlayerFigure>, id: number) => {
      let f = map.get(id);
      if (!f) {
        f = playerFigure();
        map.set(id, f);
        world.add(f.root);
      }
      return f;
    };
    const ghosted = new Set<number>();
    for (const id of shown) {
      const spot = placeAt(record, id, now);
      const at = moving.get(id);
      if (!spot && !at) {
        shown.delete(id);
        continue;
      }
      const who = props.look(id, now);
      const base = {
        heading: at ? null : heading(record, id, now),
        side: who.side,
        color: who.color,
        number: who.number,
        kind: who.kind,
        faint: who.sure < 95,
      };
      const place = (at ?? spot?.at) as XY;
      places.set(id, place);
      const f = figure(figures, id);
      f.set({
        ...base,
        at: place,
        as: at ? "seen" : (spot?.as ?? "seen"),
        mark: at ? "moved" : props.chosen === id ? "chosen" : "none",
      });
      f.lie(lie);
      f.root.scale.setScalar(grow);
      if (at && spot) {
        ghosted.add(id);
        const ghost = figure(ghosts, id);
        ghost.set({
          ...base,
          heading: null,
          at: spot.at,
          as: "hollow",
          mark: "moved",
        });
        ghost.lie(lie);
        ghost.root.scale.setScalar(grow);
      }
    }
    for (const [map, keep] of [
      [figures, shown],
      [ghosts, ghosted],
    ] as const)
      for (const [id, f] of map)
        if (!keep.has(id)) {
          f.dispose();
          map.delete(id);
        }
  }

  // The lanes are as wide in the picture as the drawing's, so they are laid
  // once the camera stands.
  function lay() {
    const { now } = props;
    empty(marks);
    const last = props.moved.at(-1);
    if (last && props.around && !lie) {
      const me = props.look(last.id, now).side;
      lanes(
        marks,
        last.at,
        props.around,
        (id) => places.get(id),
        [...places]
          .filter(([id]) => {
            const side = props.look(id, now).side;
            return side !== null && side !== me;
          })
          .map(([, p]) => p),
        (2 *
          camera.position.distanceTo(new Vector3(...ofRink(last.at, rink, 0))) *
          Math.tan((camera.fov * Math.PI) / 360)) /
          size.h,
      );
    }
  }

  // A tag stands below, beside or above its place, clear of players and tags.
  function tags(): Tag[] {
    if (lie || rising) return [];
    const taken: [number, number, number, number][] = [];
    const screen = (p: XY, up: number) => {
      const v = new Vector3(...ofRink(p, rink, up)).project(camera);
      return v.z > 1
        ? null
        : { x: ((v.x + 1) / 2) * size.w, y: ((1 - v.y) / 2) * size.h };
    };
    for (const p of places.values()) {
      const low = screen(p, 0.6);
      const high = screen(p, 4.5);
      if (low && high) {
        const h = Math.max(12, low.y - high.y);
        taken.push([low.x - h * 0.62, high.y, low.x + h * 0.62, low.y]);
      }
    }
    // The corner of the button that goes back, once it is there.
    if (turned.yaw || turned.tilt || turned.zoom !== 1)
      taken.push([0, size.h - 60, 150, size.h]);
    const list: Tag[] = [];
    const put = (
      key: string,
      p: XY,
      kind: Tag["kind"],
      text: string,
      up = 2.4,
    ) => {
      const [at, low, high] = [screen(p, up), screen(p, 0.6), screen(p, 4.5)];
      if (!at || !low || !high) return;
      const tall = Math.max(12, low.y - high.y);
      const c = { ...at, tall, half: tall * 0.62 };
      const w = text.length * 8 + (kind === "net" ? 34 : 16);
      const h = 22;
      const tries: [number, number][] = [];
      // Beside the sweater first, so that a tag stands over nobody.
      const beside = c.half + w / 2 + 4;
      for (const far of [0, 26, 52]) {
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
        taken.every(
          ([l, t, r, btm]) =>
            x + w / 2 <= l ||
            x - w / 2 >= r ||
            y + h / 2 <= t ||
            y - h / 2 >= btm,
        );
      const [x, y] =
        tries.map(inside).find(free) ?? inside(tries[0] as [number, number]);
      taken.push([x - w / 2, y - h / 2, x + w / 2, y + h / 2]);
      list.push({ key, x, y, text, kind });
    };
    const mine = chosenPlace();
    if (!props.playing && props.chosen !== undefined && mine) {
      const going = props.record.movement(props.chosen, props.now);
      if (going && !props.moved.some((m) => m.id === props.chosen))
        put("speed", mine, "speed", `${Math.round(going.speed * MPH)} mph`);
    }
    const last = props.moved.at(-1);
    if (last && props.around) {
      for (const near of props.around.near) {
        const p = places.get(near.id);
        if (p) put(`near${near.id}`, p, "feet", `${Math.round(near.feet)} ft`);
      }
      const want = props.around.net;
      const goal = [...rink.goals].sort(
        (a, b) =>
          Math.abs(distance(last.at, a) - want) -
          Math.abs(distance(last.at, b) - want),
      )[0] as XY;
      put("net", goal, "net", `${Math.round(want)} ft`, 4);
    }
    return list;
  }

  const top = () => topView(rink, size.w / size.h);

  function draw(at: number) {
    queued = 0;
    if (gone) return;
    const goal = props.high ? 1 : 0;
    if (rising) {
      rising.start ??= at;
      const t = clamp((at - rising.start) / RISE, 0, 1);
      lie = rising.from + (goal - rising.from) * ease(t);
      if (t === 1) {
        rising = null;
        lie = goal;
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
    stand();
    const aspect = size.w / size.h;
    if (lie <= 0) aim(camera, view(), aspect);
    else if (lie >= 1) aim(camera, top(), aspect);
    else {
      const [from, to] = [view(), top()];
      const q = (v: View) => {
        aim(camera, v, aspect);
        return camera.quaternion.clone();
      };
      const way = new Quaternion().slerpQuaternions(q(from), q(to), lie);
      camera.position.lerpVectors(
        new Vector3(...from.pos),
        new Vector3(...to.pos),
        lie,
      );
      camera.quaternion.copy(way);
      camera.fov = from.fov + (to.fov - from.fov) * lie;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);
    }
    lay();
    renderer.render(scene, camera);
    out.tags(tags());
    if (rising || back) invalidate();
  }

  const resize = () => {
    size = {
      w: Math.max(1, box.clientWidth),
      h: Math.max(1, box.clientHeight),
    };
    renderer.setPixelRatio(env.ratio());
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
    scene.updateMatrixWorld(true);
    for (const [dx, dy] of [
      [0, 0],
      [-slack, 0],
      [slack, 0],
      [0, -slack],
      [0, slack],
    ] as const) {
      pointAt({ x: p.x + dx, y: p.y + dy });
      let best: { id: number; far: number } | undefined;
      for (const [id, f] of figures) {
        const found = ray.intersectObject(f.hull as Object3D, false)[0];
        if (found && (!best || found.distance < best.far))
          best = { id, far: found.distance };
      }
      if (best) return best.id;
      if (!slack) break;
    }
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
    turned = {
      yaw: turned.yaw - dx * 0.007,
      tilt: clamp(turned.tilt + dy * 0.006, -1.2, 1.2),
      zoom: clamp(turned.zoom * dz, 0.6, 6),
    };
    out.turned(true);
    invalidate();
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
    const p = local(e);
    fingers.set(e.pointerId, p);
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size > 1) {
      drag = null;
      moved = true;
      return;
    }
    moved = false;
    const id = !props.playing && !lie ? hit(p, 10) : undefined;
    drag = id === undefined ? { as: "turn", ...p } : { as: "player", id };
  });
  listen("pointermove", (e) => {
    const p = local(e);
    const was = fingers.get(e.pointerId);
    if (!was) {
      canvas.style.cursor = hit(p) === undefined ? "grab" : "pointer";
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
    }
    fingers.set(e.pointerId, p);
    if (drag.as === "player") {
      const at = iceAt(p, 2.6);
      if (at) props.move({ id: drag.id, at });
      return;
    }
    turnBy(p.x - was.x, e.pointerType === "touch" ? 0 : p.y - was.y);
  });
  const lift = (e: PointerEvent, cancelled: boolean) => {
    const p = local(e);
    if (!fingers.delete(e.pointerId)) return;
    if (!cancelled && !moved && !fingers.size && drag)
      props.choose(drag.as === "player" ? drag.id : hit(p, 10));
    drag = null;
  };
  listen("pointerup", (e) => lift(e, false));
  listen("pointercancel", (e) => lift(e, true));
  // Up and down scrolls the page, except from a player who can be moved.
  listen(
    "touchstart",
    (e) => {
      const t = e.touches[0];
      if (
        t &&
        e.touches.length === 1 &&
        !props.playing &&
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
  listen(
    "keydown",
    (e) => {
      const way = (
        {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, 1],
          ArrowDown: [0, -1],
        } as const
      )[e.key as "ArrowUp"];
      if (!way || props.playing || props.chosen === undefined) return;
      const at = chosenPlace();
      if (!at) return;
      e.preventDefault();
      // The arrows follow the picture, snapped to the rink's own axes.
      const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const along: XY =
        Math.abs(right.x) >= Math.abs(right.z)
          ? [Math.sign(right.x), 0]
          : [0, -Math.sign(right.z)];
      const away: XY = [-along[1], along[0]];
      const step = e.shiftKey ? 5 : 1;
      props.move({
        id: props.chosen,
        at: [
          clamp(
            at[0] + step * (way[0] * along[0] + way[1] * away[0]),
            0,
            rink.length,
          ),
          clamp(
            at[1] + step * (way[0] * along[1] + way[1] * away[1]),
            0,
            rink.width,
          ),
        ],
      });
    },
    false,
  );
  // With no graphics left there is nothing to draw: say so once and stop.
  canvas.addEventListener(
    "webglcontextlost",
    () => {
      close();
      out.fail();
    },
    { signal: listening.signal },
  );

  const unobserve = env.observe(box, resize);
  resize();

  function close() {
    if (gone) return;
    gone = true;
    if (queued) env.cancel(queued);
    queued = 0;
    listening.abort();
    unobserve();
    for (const map of [figures, ghosts]) {
      for (const f of map.values()) f.dispose();
      map.clear();
    }
    empty(marks);
    ground.dispose();
    sky.dispose();
    sun.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }

  return {
    update(next: SpaceProps) {
      if (gone) return;
      const rose = !!next.high !== !!props.high;
      props = next;
      if (rose) {
        if (env.reduced()) {
          rising = null;
          lie = next.high ? 1 : 0;
          out.settled?.(!!next.high);
        } else rising = { from: lie, start: null };
      }
      invalidate();
    },
    /** Back to the camera's own place. */
    home() {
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
