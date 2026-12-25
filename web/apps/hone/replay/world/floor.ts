import {
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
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
  SRGBColorSpace,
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

function markings(rink: SentHead["rink"]): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  const px = 10;
  c.width = rink.length * px;
  c.height = rink.width * px;
  const g = c.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#e6f2f7";
  g.fillRect(0, 0, c.width, c.height);
  g.scale(px, -px);
  g.translate(0, -rink.width);
  const line = (x: number, width: number, color: string) => {
    g.fillStyle = color;
    g.fillRect(x - width / 2, 0, width, rink.width);
  };
  const ring = (x: number, y: number, r: number, color: string) => {
    g.strokeStyle = color;
    g.lineWidth = 0.35;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.stroke();
  };
  const disc = (x: number, y: number, r: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };
  for (const [i, [x, y]] of rink.goals.entries()) {
    g.fillStyle = "#9fd2ee";
    g.beginPath();
    g.arc(x, y, 6, -Math.PI / 2, Math.PI / 2, i === 1);
    g.fill();
    line(x, 0.3, RED);
  }
  for (const x of rink.blue) line(x, 1, BLUE);
  line(rink.length / 2, 1, RED);
  for (const [x, y] of rink.dots) {
    const neutral = x > rink.blue[0] && x < rink.blue[1];
    const middle = neutral && Math.abs(x - rink.length / 2) < 1;
    if (middle) ring(x, y, 15, BLUE);
    else if (!neutral) ring(x, y, 15, RED);
    disc(x, y, middle ? 0.6 : 1, middle ? BLUE : RED);
  }
  return c;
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
  const picture = markings(rink);
  let map: CanvasTexture | null = null;
  if (picture) {
    map = own(new CanvasTexture(picture));
    map.colorSpace = SRGBColorSpace;
    map.anisotropy = 8;
    // The shape's own coordinates are feet.
    map.repeat.set(1 / rink.length, 1 / rink.width);
  }
  const ice = add(
    new ShapeGeometry(shape),
    new MeshBasicMaterial({ color: map ? "#ffffff" : "#e6f2f7", map }),
  );
  ice.rotation.x = -Math.PI / 2;
  ice.renderOrder = -5;
  for (const [low, high, color, opacity] of [
    [0, 0.8, "#e0a800", 1],
    [0.8, 3.5, "#d9e4ea", 1],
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
  for (const [i, [x, y]] of rink.goals.entries()) {
    const back = x + (i ? 3.2 : -3.2);
    const bar = (a: V3, b: V3) => {
      const from = new Vector3(...a);
      const way = new Vector3(...b).sub(from);
      const post = add(
        new CylinderGeometry(0.14, 0.14, way.length(), 8),
        new MeshBasicMaterial({ color: "#d62c3f" }),
      );
      post.position.copy(from).addScaledVector(way, 0.5);
      post.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), way.normalize());
    };
    for (const side of [-3, 3]) {
      bar([x, 0, -(y + side)], [x, 4, -(y + side)]);
      bar([x, 4, -(y + side)], [back, 2.8, -(y + side)]);
      bar([back, 2.8, -(y + side)], [back, 0, -(y + side)]);
    }
    bar([x, 4, -(y - 3)], [x, 4, -(y + 3)]);
    bar([back, 2.8, -(y - 3)], [back, 2.8, -(y + 3)]);
    const net = new BufferGeometry();
    const corner = (bx: number, h: number, side: number) => [
      bx,
      h,
      -(y + side),
    ];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => [
      ...a,
      ...b,
      ...c,
      ...a,
      ...c,
      ...d,
    ];
    net.setAttribute(
      "position",
      new Float32BufferAttribute(
        [
          ...quad(
            corner(x, 4, -3),
            corner(x, 4, 3),
            corner(back, 2.8, 3),
            corner(back, 2.8, -3),
          ),
          ...quad(
            corner(back, 2.8, -3),
            corner(back, 2.8, 3),
            corner(back, 0, 3),
            corner(back, 0, -3),
          ),
        ],
        3,
      ),
    );
    add(
      net,
      new MeshBasicMaterial({
        color: "#ffffff",
        transparent: true,
        opacity: 0.55,
        side: DoubleSide,
        depthWrite: false,
      }),
    );
  }
  return {
    group,
    dispose() {
      for (const thing of owned) thing.dispose();
      group.clear();
    },
  };
}

/** A flat strip on the ice from one place to another. */
function ribbon(
  into: Group,
  a: XY,
  b: XY,
  half: number,
  color: string,
  order: number,
) {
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
  const g = new BufferGeometry();
  g.setAttribute(
    "position",
    new Float32BufferAttribute(
      [
        ...at(a, 1),
        ...at(a, -1),
        ...at(b, -1),
        ...at(a, 1),
        ...at(b, -1),
        ...at(b, 1),
      ],
      3,
    ),
  );
  const m = new Mesh(
    g,
    new MeshBasicMaterial({ color, side: DoubleSide, depthWrite: false }),
  );
  m.name = "line";
  m.renderOrder = order - 4;
  into.add(m);
}

const empty = (group: Group) => {
  for (const child of group.children as Mesh[]) {
    child.geometry.dispose();
    (child.material as Material).dispose();
  }
  group.clear();
};

/**
 * The lanes from a moved player: open ones whole, closed ones dashed and barred
 * short of the opponent in the way.
 */
export function lanes(
  into: Group,
  from: XY,
  around: Around,
  where: (id: number) => XY | undefined,
  others: XY[],
) {
  for (const lane of around.lanes) {
    const to = where(lane.to);
    if (!to) continue;
    const long = distance(from, to);
    if (long < 5) continue;
    const u: XY = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const at = (d: number): XY => [from[0] + u[0] * d, from[1] + u[1] * d];
    const start = 2.4;
    if (lane.open) {
      ribbon(into, at(start), at(long - 2.4), 0.45, "#000000", 1);
      ribbon(into, at(start), at(long - 2.4), 0.26, TEAL, 2);
      continue;
    }
    let stop = long - 2.4;
    for (const p of others) {
      const [dx, dy] = [p[0] - from[0], p[1] - from[1]];
      const along = dx * u[0] + dy * u[1];
      if (along > start && Math.abs(dx * u[1] - dy * u[0]) <= 4)
        stop = Math.min(stop, Math.max(start + 1, along - 1.6));
    }
    for (let d = start; d < stop; d += 2.2)
      ribbon(into, at(d), at(Math.min(stop, d + 1.3)), 0.18, "#49555c", 1);
    const bar = (side: number): XY => {
      const [x, y] = at(stop);
      return [x - u[1] * side, y + u[0] * side];
    };
    ribbon(into, bar(-1.1), bar(1.1), 0.25, "#14191d", 2);
  }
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
    // Pixels wide; a shirt is about 3.2 ft across.
    const across = size.w < 700 ? 20 : 31;
    return 1 + (clamp(across / (perFoot * 3.2), 1, 4) - 1) * lie;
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
      const low = screen(p, 0.8);
      const high = screen(p, 4);
      if (low && high) {
        const h = Math.max(12, low.y - high.y);
        taken.push([low.x - h / 2, high.y, low.x + h / 2, low.y]);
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
      const c = screen(p, up);
      if (!c) return;
      const w = text.length * 8 + (kind === "net" ? 34 : 16);
      const h = 22;
      const tries: [number, number][] = [];
      for (const far of [34, 52, 74])
        tries.push(
          [c.x, c.y + far],
          [c.x + far + w / 2 - 10, c.y],
          [c.x - far - w / 2 + 10, c.y],
          [c.x, c.y - far],
        );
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
        put("speed", mine, "speed", `${Math.round(going.speed * MPH)} mph`, 0);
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
      const at = iceAt(p, 2.2);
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
