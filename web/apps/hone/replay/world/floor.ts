import {
  type Box3,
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
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Scene as Stage3,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { ICE } from "../../../../../packages/ui/src/ice.js";
import type {
  SentHead,
  XY,
} from "../../../../../src/team/coaching/record/form";
import type { Camera as Lens } from "../lens";
import {
  CORNER,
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
import { type PlayerFigure, playerFigure, TEAL } from "./player";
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
  /** The film's own picture, to start from exactly. */
  film?: Lens;
  /** Seen from straight above, the sweaters flat. */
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
  kind: "speed" | "feet" | "net" | "team";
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
    new Color(ICE.red),
    new Color(ICE.blue),
    new Color(ICE.crease),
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
  g.setAttribute("tint", new Float32BufferAttribute(colors, 3));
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

// The hall's light on the ice: it falls off toward the ends, and six lamps
// shine back softly. No picture is loaded.
const LIT = `
attribute vec3 tint;
varying vec3 vTint;
varying vec3 vWorld;
void main() {
  vTint = tint;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const SHINE = `
varying vec3 vTint;
varying vec3 vWorld;
void main() {
  float far = length(vWorld.xz * vec2(0.75, 1.5));
  vec3 color = vTint * (1.0 - 0.22 * smoothstep(15.0, 120.0, far));
  vec3 back = reflect(normalize(vWorld - cameraPosition), vec3(0.0, 1.0, 0.0));
  float glint = 0.0;
  for (int i = 0; i < 6; i++) {
    vec3 lamp = vec3(float(i / 2 - 1) * 62.0, 34.0, mod(float(i), 2.0) * 56.0 - 28.0);
    glint += pow(max(dot(back, normalize(lamp - vWorld)), 0.0), 90.0);
  }
  gl_FragColor = vec4(color + glint * 0.16, 1.0);
  #include <colorspace_fragment>
}`;
// The boards in the ice, fading with the depth.
const GLASS = `
attribute vec3 tint;
varying vec3 vTint;
varying float vDeep;
void main() {
  vTint = tint;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDeep = -world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;
const FADE = `
varying vec3 vTint;
varying float vDeep;
void main() {
  gl_FragColor = vec4(vTint, 0.3 * (1.0 - clamp(vDeep / 6.0, 0.0, 1.0)));
  #include <colorspace_fragment>
}`;

const BOARDS = [
  [0, 0.45, "#e0a800", 1],
  [0.45, 3.5, "#d9e4ea", 1],
  [3.5, 4, "#263f54", 1],
  [4, 8, "#bcd6e6", 0.1],
] as const;

function tinted(g: BufferGeometry, color: string) {
  const c = new Color(color);
  const count = g.getAttribute("position").count;
  g.setAttribute(
    "tint",
    new Float32BufferAttribute(
      Array.from({ length: count }, () => [c.r, c.g, c.b]).flat(),
      3,
    ),
  );
  return g;
}

/** Everything under four feet of the boards, as one piece, for the ice. */
function reflected(points: XY[]) {
  const position: number[] = [];
  const tint: number[] = [];
  for (const [low, high, color] of BOARDS.slice(0, 3)) {
    const g = tinted(wall(points, low, high), color);
    position.push(...(g.getAttribute("position").array as Float32Array));
    tint.push(...(g.getAttribute("tint").array as Float32Array));
    g.dispose();
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setAttribute("tint", new Float32BufferAttribute(tint, 3));
  return g;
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
  // Depth is not written, so that what stands mirrored below shows.
  const lit = () =>
    new ShaderMaterial({
      vertexShader: LIT,
      fragmentShader: SHINE,
      side: DoubleSide,
      depthWrite: false,
    });
  const flat = new ShapeGeometry(shape);
  flat.rotateX(-Math.PI / 2);
  add(tinted(flat, ICE.sheet), lit()).renderOrder = -6;
  // Painted straight over the ice, in order, so that nothing flickers.
  const paintOver = lit();
  paintOver.depthTest = false;
  const painted = paint(rink);
  add(painted, paintOver).renderOrder = -5;
  const image = add(
    reflected(points),
    new ShaderMaterial({
      vertexShader: GLASS,
      fragmentShader: FADE,
      transparent: true,
      depthWrite: false,
    }),
  );
  image.name = "reflection";
  image.scale.y = -1;
  for (const [low, high, color, opacity] of BOARDS)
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
 * The lanes the record's rules give: open ones whole, closed ones dashed and
 * barred where the opponent stands. `px` is how many feet one pixel of the
 * picture is at the moved player. The trail lies under them.
 */
export function lanes(
  into: Group,
  found: Pick<Scene, "lanes" | "trail">,
  width: number,
  px = 0.1,
) {
  const { strip, into: done } = strips();
  const onRink = ([x, y]: XY): XY => [x, width - y];
  for (const piece of found.trail) {
    const color = `#${new Color(ICE.sheet)
      .lerp(new Color(ICE.blue), [0.15, 0.3, 0.55, 0.85][piece.age - 1] ?? 1)
      .getHexString()}`;
    piece.points.slice(1).forEach((p, i) => {
      strip(onRink(piece.points[i] as XY), onRink(p), px * 1.2, color, 0);
    });
  }
  for (const lane of found.lanes) {
    const [from, to] = [onRink(lane.from), onRink(lane.end)];
    const long = distance(from, to);
    if (long < 2.2) continue;
    const u: XY = [(to[0] - from[0]) / long, (to[1] - from[1]) / long];
    const at = (d: number): XY => [from[0] + u[0] * d, from[1] + u[1] * d];
    const start = 1.6;
    const stop = Math.max(start + 0.6, long - 1.6);
    if (lane.open) {
      strip(at(start), at(stop), px * 4, "#05080a", 1);
      strip(at(start), at(stop), px * 2.3, TEAL, 2);
      continue;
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
const NEARER = Array.from({ length: 11 }, (_, z) => z / 10)
  .flatMap((z) =>
    Array.from({ length: 17 * 17 }, (_, i) => ({
      k: 1 + z,
      dx: ((i % 17) - 8) / 20,
      dy: (Math.floor(i / 17) - 8) / 20,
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
  let safe: Safe = { x: 0, y: 0 };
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

  // The view turns about a player as the record has him, never as moved, so
  // nothing walks away under a finger.
  const recorded = (id: number) => placeAt(props.record, id, props.now)?.at;
  // The same people as the view from above holds.
  function wanted(found: Scene, aspect: number): View {
    const spots = [
      ...followed(found.skaters).map((one): XY => [one.x, one.y]),
      ...reached(found),
    ].map(([x, y]) => ofRink([x, rink.width - y], rink));
    const puck = puckAt(props.record, props.now)?.at;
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
    const puck = puckAt(props.record, props.now)?.at;
    const lost = !!puck && !!held && !shows(held, aspect, ofRink(puck, rink));
    const due =
      (lost && !(goal && shows(goal, aspect, ofRink(puck, rink)))) ||
      (props.now !== aimedAt &&
        (!calm || !props.playing || Math.abs(props.now - aimedAt) >= 1));
    // After a move it widens, once the finger has let go.
    const widened = props.moved !== aimedFor && drag?.as !== "player";
    if (!goal || resized || due || widened) {
      goal = wanted(found, aspect);
      aimedAt = props.now;
      aimedFor = props.moved;
      fitted = aspect;
    }
    const dt = clock === null ? 16 : clamp(at - clock, 16, 100);
    clock = at;
    if (!held) {
      held = goal;
      if (props.film && !calm)
        lifting = {
          from: filmView(props.head, props.film, aspect),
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

  // A sweater grows until its number reads: far off in the hall, and lying
  // under the whole rink's height. It is about 4.8 ft across.
  const grownAt = (depth: number, fov: number, across: number) =>
    clamp(across / (foot(depth, fov) * 4.8), 1, 4);

  function grow() {
    const above = top();
    const flat = grownAt(above.pos[1], above.fov, phone() ? 24 : 36);
    const all = [...figures.values(), ...ghosts.values()].map((f) => {
      const at = f.root.getWorldPosition(new Vector3());
      const v = at.clone().project(camera);
      return {
        f,
        depth: camera.position.distanceTo(at),
        x: ((v.x + 1) / 2) * size.w,
        y: ((1 - v.y) / 2) * size.h,
      };
    });
    for (const one of all) {
      // Standing, never so much that neighbours hide each other.
      const want = grownAt(one.depth, camera.fov, phone() ? 34 : 40);
      let up = Math.min(2, want);
      // A phone far off the rink draws them larger still, where there is room.
      if (phone() && want > up) {
        const room = Math.min(
          ...all
            .filter((other) => other !== one)
            .map((other) => Math.hypot(other.x - one.x, other.y - one.y)),
        );
        const across = foot(one.depth, camera.fov) * 4.8;
        up = clamp(room / (across * 1.15), up, Math.min(3, want));
      }
      one.f.root.scale.setScalar(up + (flat - up) * lie);
    }
  }

  function stand(found: Scene) {
    const { record, now } = props;
    const moving = new Map(props.moved.map((m) => [m.id, m.at]));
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
    // Who is drawn, how he is known and where he goes: the view from above's
    // own answer. Only the place between two moments is added here.
    for (const one of found.skaters) {
      const at = moving.get(one.id) ?? recorded(one.id);
      if (!at) continue;
      places.set(one.id, at);
      const f = figure(figures, one.id);
      f.set({
        at,
        as: one.known,
        heading: one.heading === undefined ? null : -one.heading,
        side: one.look.side,
        color: one.look.color,
        kit: one.look.kit,
        number: one.look.number,
        kind: one.look.kind,
        faint: one.look.sure < sureEnough,
        chosen: one.chosen,
        moved: one.moved,
      });
      f.lie(lie);
    }
    const ghosted = new Set<number>();
    for (const one of found.ghosts) {
      const at = placeAt(record, one.id, now)?.at;
      if (!at) continue;
      ghosted.add(one.id);
      const ghost = figure(ghosts, one.id);
      ghost.set({
        at,
        as: "hollow",
        heading: null,
        side: one.look.side,
        color: one.look.color,
        kit: one.look.kit,
        number: one.look.number,
        kind: one.look.kind,
        chosen: false,
        moved: true,
        ghost: true,
      });
      ghost.lie(lie);
    }
    for (const [map, keep] of [
      [figures, places],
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
  function lay(found: Scene) {
    empty(marks);
    if (lie) return;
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
    const found = puckAt(props.record, props.now, env.reduced());
    const at = found && screen(found.at, 0);
    if (!found || !at) return null;
    const eye = camera.position.clone().sub(world.position);
    const way = eye.sub(new Vector3(...ofRink(found.at, rink)));
    const depth = way.length();
    const point = (p: XY) => {
      const s = screen(p, 0);
      return s ? ([s.x, s.y] as XY) : undefined;
    };
    return {
      puck: {
        at: [at.x, at.y] as XY,
        solid: found.solid,
        tail: found.tail.map(point).filter((p) => !!p),
      },
      r: clamp(foot(depth, camera.fov) * 0.8, 6.5, 9),
      flat: clamp(Math.abs(way.y) / depth + lie, 0.5, 1),
    };
  }

  // A tag stands below, beside or above its place, clear of players and tags.
  function tags(found: Scene, dot: ReturnType<typeof puckSeen>): Tag[] {
    if (lie || rising) return [];
    const taken: [number, number, number, number][] = [];
    const big = (id: number) => figures.get(id)?.root.scale.x ?? 1;
    // Each sweater as it is drawn, so that no plate stands over one.
    scene.updateMatrixWorld(true);
    const corner = new Vector3();
    for (const f of [...figures.values(), ...ghosts.values()]) {
      f.hull.geometry.computeBoundingBox();
      const { min, max } = f.hull.geometry.boundingBox as Box3;
      let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
      for (const x of [min.x, max.x])
        for (const y of [min.y, max.y])
          for (const z of [min.z, max.z]) {
            corner.set(x, y, z).applyMatrix4(f.hull.matrixWorld);
            corner.project(camera);
            const px = ((corner.x + 1) / 2) * size.w;
            const py = ((1 - corner.y) / 2) * size.h;
            [l, t] = [Math.min(l, px), Math.min(t, py)];
            [r, b] = [Math.max(r, px), Math.max(b, py)];
          }
      taken.push([l, t, r, b]);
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
          `${tag.id}${tag.net ? "n" : ""}`,
          p,
          tag.net ? "net" : tag.mine ? "speed" : "feet",
          `${tag.text} ${tag.unit}`,
          undefined,
          big(tag.id),
        );
    }
    const asked = told === null ? undefined : places.get(told);
    if (asked && told !== null)
      put("team", asked, "team", NO_TEAM, 3.4, big(told));
    return list;
  }

  const top = () => topView(rink, size.w / size.h);

  function draw(at: number) {
    queued = 0;
    if (gone) return;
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
    const { record, head, now, playing, chosen, look, figures: may } = props;
    const found = sceneOf({
      record,
      head,
      now,
      playing,
      chosen,
      look,
      figures: may,
      moved: props.moved,
      ours: props.ours,
      mine: props.mine,
    });
    stand(found);
    const aspect = size.w / size.h;
    let view = base(found, at, aspect);
    if (lifting) {
      lifting.start ??= at;
      const t = clamp((at - lifting.start) / RISE, 0, 1);
      view = between(lifting.from, view, ease(t));
      if (t === 1) lifting = null;
    }
    if (lie >= 1) aim(camera, top(), aspect);
    else {
      const low = turnedAbout(view);
      aim(camera, lie > 0 ? between(low, top(), lie) : low, aspect);
    }
    grow();
    const eye = camera.position.clone().sub(world.position);
    for (const f of [...figures.values(), ...ghosts.values()]) f.face(eye);
    lay(found);
    renderer.render(scene, camera);
    const dot = puckSeen();
    out.tags(tags(found, dot));
    out.puck?.(dot);
    out.places?.(
      [...places].flatMap(([id, p]) => {
        const spot = screen(p, 2.4);
        return spot ? [{ id, ...spot }] : [];
      }),
    );
    if (rising || back || lifting || held !== goal) invalidate();
  }

  const resize = () => {
    size = {
      w: Math.max(1, box.clientWidth),
      h: Math.max(1, box.clientHeight),
    };
    safe = env.safe(box);
    // What is seen may have changed: the view is framed anew.
    fitted = 0;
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
  const pick = (id: number) =>
    props.choose(id === props.chosen ? undefined : id);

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
    const id = !props.playing && !lie ? under : undefined;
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
      const at = iceAt(p, 2.6);
      if (at) props.move({ id: drag.id, at });
      return;
    }
    turnBy(p.x - was.x, e.pointerType === "touch" ? 0 : p.y - was.y);
  });
  const lift = (e: PointerEvent, cancelled: boolean) => {
    const p = local(e);
    if (!fingers.delete(e.pointerId)) return;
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
    /** An arrow key's step, in feet as the picture lies, for one player. */
    nudge(id: number, [dx, dy]: XY) {
      const at = places.get(id);
      if (!at || props.playing || lie) return;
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
