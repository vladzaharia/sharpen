import {
  BufferGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  LineSegments,
  type Material,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  RedFormat,
  RepeatWrapping,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from "three";
import { ICE } from "../../packages/ui/src/ice";
import type { SentHead, XY } from "../../src/team/coaching/record/form";

type Rink = Pick<
  SentHead["rink"],
  "length" | "width" | "goals" | "blue" | "dots"
>;
type V3 = [number, number, number];
const CORNER = 28;
export const practiceRink: Rink = {
  length: 200,
  width: 85,
  goals: [
    [11, 42.5],
    [189, 42.5],
  ],
  blue: [75, 125],
  dots: [
    [31, 20.5],
    [31, 64.5],
    [80, 20.5],
    [80, 64.5],
    [100, 42.5],
    [120, 20.5],
    [120, 64.5],
    [169, 20.5],
    [169, 64.5],
  ],
};

/** The rink's edge, walked once round. */
function edge(length: number, width: number): XY[] {
  const points: XY[] = [];
  for (const [x, y, from] of [
    [length - CORNER, width - CORNER, 0],
    [CORNER, width - CORNER, 90],
    [CORNER, CORNER, 180],
    [length - CORNER, CORNER, 270],
  ] as const)
    for (let i = 0; i <= 16; i++) {
      const a = ((from + i * 5.625) * Math.PI) / 180;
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
function paint(rink: Rink) {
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
  const snow = new Color(ICE.sheet);
  for (let y = 1; y < rink.width - 1.6; y += 3)
    box(snow, rink.length / 2 - 0.24, y, 0.48, 1.46);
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
function goals(rink: Rink) {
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

// One small monochrome height field, independent of the rink or game.
// Paired curved strokes leave a faint groove and a brighter shaved edge.
// Mipmaps average these away at the wide camera, without a screen pattern.
const size = 448;
function cuts() {
  const data = new Uint8Array(size * size).fill(128);
  let seed = 18;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  function point(x: number, y: number, value: number) {
    const i =
      ((Math.floor(y) + size) % size) * size + ((Math.floor(x) + size) % size);
    data[i] = Math.min(255, Math.max(0, (data[i] ?? 128) + value));
  }
  for (let run = 0; run < 630; run++) {
    let x = rand() * size,
      y = rand() * size;
    const d = rand() * Math.PI * 2;
    let dx = Math.cos(d),
      dy = Math.sin(d);
    const turn = (rand() - 0.5) * 0.012,
      steps = 14 + Math.floor(rand() ** 2 * 144);
    const a = Math.cos(turn),
      b = Math.sin(turn),
      tone = 16 + rand() * 65;
    for (let j = 0; j < steps; j++) {
      const weight = Math.min(1, j / 9, (steps - j) / 9) * tone;
      point(x, y, weight);
      point(x + dy, y - dx, -weight * 0.6);
      x += dx;
      y += dy;
      const next = dx * a - dy * b;
      dy = dy * a + dx * b;
      dx = next;
    }
  }
  const wear = new DataTexture(data, size, size, RedFormat);
  wear.wrapS = wear.wrapT = RepeatWrapping;
  wear.magFilter = LinearFilter;
  wear.minFilter = LinearMipmapLinearFilter;
  wear.generateMipmaps = true;
  wear.needsUpdate = true;
  return wear;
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
uniform sampler2D wear;
varying vec3 vTint;
varying vec3 vWorld;
void main() {
  float far = length(vWorld.xz * vec2(0.75, 1.5));
  vec3 color = vTint * (1.0 - 0.22 * smoothstep(15.0, 120.0, far));
  vec3 back = reflect(normalize(vWorld - cameraPosition), vec3(0.0, 1.0, 0.0));
  // Nearest of the six overhead lights. Only one glint is visible at a point.
  vec2 lamp = clamp(floor((vWorld.xz + back.xz * 34.0 / max(0.01,back.y))/vec2(62.0,56.0)+vec2(0.5,1.0)),vec2(-1.0,0.0),vec2(1.0));
  vec3 toward = vec3(62.0*lamp.x,34.0,56.0*lamp.y-28.0)-vWorld;
  float glint = pow(max(dot(back,normalize(toward)),0.0),86.0);
  color=mix(color,vec3(.46,.63,.74),.19);
  // Skate cuts catch the light in a close view and disappear at distance.
  vec2 ice=vWorld.xz;
  float cut=texture2D(wear,ice/28.).r-.502;
  cut+=.64*(texture2D(wear,mat2(.61,.79,-.79,.61)*ice/19.).r-.502);
  gl_FragColor = vec4(color + glint*.095 + cut*(.12+.16*glint),1.);
  #include <colorspace_fragment>
}`;
const BOARDS = [
  [0, 0.57, "#efb739", 1],
  [0.57, 3.7, "#e9eef3", 1],
  [3.7, 3.97, "#253f58", 1],
  [3.97, 9, "#96bbd4", 0.22],
] as const;

function tinted(g: BufferGeometry, color: string) {
  const c = new Color(color);
  const count = g.getAttribute("position").count;
  const values = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) c.toArray(values, i * 3);
  g.setAttribute("tint", new Float32BufferAttribute(values, 3));
  return g;
}

/** The kickplate, dasher boards and cap in one draw. */
function boards(points: XY[], rink: Rink) {
  const position: number[] = [];
  const tint: number[] = [];
  for (const [low, high, color] of BOARDS.slice(0, 3)) {
    const g = tinted(wall(points, low, high), color);
    position.push(...(g.getAttribute("position").array as Float32Array));
    const rgb = g.getAttribute("tint").array;
    const p = g.getAttribute("position");
    for (let j = 0; j < p.count; j++) {
      const end = Math.abs(p.getX(j) / rink.length - 0.5) * 2;
      const shade = 1 - 0.16 * end ** 3 - (p.getY(j) === low ? 0.09 : 0);
      for (let k = 0; k < 3; k++) tint.push((rgb[j * 3 + k] ?? 0) * shade);
    }
    g.dispose();
  }
  // The seams and glass supports are strips in the same inside-facing mesh.
  // Each painted line turns up where the measured ice meets the wall.
  const light = new Color("#a5b5bf"),
    metal = new Color("#587280"),
    foot = new Color("#294356");
  const red = new Color(ICE.red),
    blue = new Color(ICE.blue);
  const marks: [number, number, Color][] = [
    [rink.length / 2, 0.95, red],
    ...rink.blue.map((x): [number, number, Color] => [x, 1, blue]),
    ...rink.goals.map(([x]): [number, number, Color] => [x, 0.24, red]),
  ];
  let along = 0;
  for (const [index, a] of points.entries()) {
    const b = points[(index + 1) % points.length] as XY;
    const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (distance < 0.001) continue;
    const dx = (b[0] - a[0]) / distance,
      dy = (b[1] - a[1]) / distance;
    const stripe = (
      d: number,
      width: number,
      low: number,
      high: number,
      c: Color,
      inset = 0.026,
    ) => {
      const x = a[0] + dx * d - dy * inset,
        y = a[1] + dy * d + dx * inset;
      for (const [i, side] of [-1, -1, 1, 1, -1, 1].entries()) {
        position.push(
          x + dx * side * width * 0.5,
          i === 1 || i >= 4 ? high : low,
          -y - dy * side * width * 0.5,
        );
        tint.push(c.r, c.g, c.b);
      }
    };
    for (let d = (6 - (along % 6)) % 6; d < distance; d += 6) {
      stripe(d, 0.036, 0.1, 3.7, light);
      stripe(d, 0.05, 3.97, 9, metal);
      stripe(d, 0.16, 3.97, 4.43, foot, 0.038);
    }
    for (const [x, width, ink] of marks) {
      if (dx === 0) continue;
      const d = (x - a[0]) / dx;
      if (d >= 0 && d < distance)
        stripe(d, width / Math.abs(dx), 0, 3.7, ink, 0.048);
    }
    along += distance;
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new Float32BufferAttribute(position, 3));
  g.setAttribute("tint", new Float32BufferAttribute(tint, 3));
  return g;
}

/** The ice, the boards and the nets, in the rink's own feet. */
export function sheet(rink: Rink) {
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

  const wear = own(cuts());
  const lit = () =>
    new ShaderMaterial({
      vertexShader: LIT,
      uniforms: { wear: { value: wear } },
      fragmentShader: SHINE,
      side: DoubleSide,
      depthWrite: false,
    });
  const flat = new ShapeGeometry(shape);
  flat.rotateX(-Math.PI / 2);
  flat.deleteAttribute("uv");
  flat.deleteAttribute("normal");
  add(tinted(flat, ICE.sheet), lit()).renderOrder = -6;
  // Painted straight over the ice, in order, so that nothing flickers.
  const paintOver = lit();
  paintOver.depthTest = false;
  const painted = paint(rink);
  add(painted, paintOver).renderOrder = -5;
  const sides = boards(points, rink);
  sides.setAttribute("color", sides.getAttribute("tint"));
  add(sides, new MeshBasicMaterial({ vertexColors: true }));
  const [low, high, color, opacity] = BOARDS[3];
  add(
    wall(points, low, high),
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
    }),
  );
  const nets = goals(rink);
  const posts = tinted(nets.posts, "#d62c3f");
  posts.setAttribute("color", posts.getAttribute("tint"));
  add(posts, new MeshBasicMaterial({ vertexColors: true }));
  const laces = tinted(nets.cords, "#8c9ca6");
  laces.setAttribute("color", laces.getAttribute("tint"));
  const cords = new LineSegments(
    own(laces),
    own(new MeshBasicMaterial({ vertexColors: true })),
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
