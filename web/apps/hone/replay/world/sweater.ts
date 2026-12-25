import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  SRGBColorSpace,
} from "three";

// The sweater itself: its cloth and what is printed on it. It is the redesign
// drawing's: rounded shoulders, long bent sleeves, a neck and a hem, built of
// balls joined into one skin. In the drawing's feet, z is up and f is ahead.
export const SIZE = 1.16;
export type Shape = "skater" | "goalie";

/** The team colors by number, 1 to 16. */
export const CLOTH = [
  "#7d878c",
  "#ffffff",
  "#17181a",
  "#9ba2ac",
  "#ed3741",
  "#ff851e",
  "#ffe243",
  "#259553",
  "#1db7b0",
  "#276cea",
  "#1f345c",
  "#9b6ad7",
  "#ff8bad",
  "#8d243b",
  "#80d9ff",
  "#d8a335",
  "#b8ed39",
] as const;
const PALE = new Set([1, 3, 6, 12, 14, 15, 16]);
export const inkOn = (color: number) =>
  PALE.has(color) ? "#101820" : "#ffffff";
export const clothOf = (color: number | null) => CLOTH[color ?? 0] ?? CLOTH[0];

/** The second color, of the bands. The record has one color for a side. */
export const trimOf = (color: number | null) =>
  color === 11 ? "#8fd8f4" : color === 1 ? "#1c2127" : inkOn(color ?? 0);

type P = [number, number, number];
type Limb = { a: P; b: P; ra: number; rb: number; part: number; from: number };

// Sleeves from shoulder to elbow to hand, and a goalie's pads. [f, side, z].
function limbs(shape: Shape): Limb[] {
  const wide = shape === "goalie" ? 1.22 : 1;
  const list: Limb[] = [];
  for (const q of [1, -1]) {
    const a: P = [0, q * 0.98 * wide, 4.1];
    const e: P = [0.1, q * 1.62 * wide, 3.05];
    const h: P = [0.22, q * 1.78 * wide, 2.2];
    list.push({ a, b: e, ra: 0.42, rb: 0.36, part: 1, from: 0 });
    list.push({ a: e, b: h, ra: 0.36, rb: 0.31, part: 1, from: 1 });
    if (shape === "goalie")
      list.push({
        a: [0.12, q * 0.56, 0.78],
        b: [0.12, q * 0.46, 1.9],
        ra: 0.42,
        rb: 0.4,
        part: 2,
        from: 0,
      });
  }
  return list;
}

/** The distance to the skin, and which piece is nearest. */
function field(shape: Shape) {
  const all = limbs(shape);
  const half = shape === "goalie" ? 0.9 : 0.73;
  return (f: number, s: number, z: number) => {
    const cs = Math.max(-half, Math.min(half, s));
    const cz = Math.max(1.78, Math.min(4.12, z));
    let d = Math.hypot(f, s - cs, z - cz) - 0.5;
    let part = 0;
    let along = z;
    let near = d;
    for (const l of all) {
      const [x, y, w] = [l.b[0] - l.a[0], l.b[1] - l.a[1], l.b[2] - l.a[2]];
      const t = Math.max(
        0,
        Math.min(
          1,
          ((f - l.a[0]) * x + (s - l.a[1]) * y + (z - l.a[2]) * w) /
            (x * x + y * y + w * w),
        ),
      );
      const e =
        Math.hypot(f - l.a[0] - x * t, s - l.a[1] - y * t, z - l.a[2] - w * t) -
        (l.ra + (l.rb - l.ra) * t);
      if (e < near) {
        near = e;
        part = l.part;
        along = l.from + t;
      }
      const k = Math.max(0, 0.1 - Math.abs(d - e)) / 0.1;
      d = Math.min(d, e) - k * k * 0.025;
    }
    return { d, part, along };
  };
}

type Skin = {
  position: Float32Array;
  normal: Float32Array;
  zone: Float32Array;
  at: Float32Array;
  index: Uint16Array;
};
const skins = new Map<Shape, Skin>();
const STEP = 0.09;

// Surface nets: one corner in every cell the skin crosses, a face between the
// four cells around every edge it crosses. Worked out once for each shape.
function skin(shape: Shape): Skin {
  const made = skins.get(shape);
  if (made) return made;
  const of = field(shape);
  const low = [-0.75, -2.75, 0.2] as const;
  const n = [18, 62, 53] as const;
  const [nf, ns, nz] = [n[0] + 1, n[1] + 1, n[2] + 1];
  const values = new Float32Array(nf * ns * nz);
  const id = (i: number, j: number, k: number) => i + nf * (j + ns * k);
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ns; j++)
      for (let i = 0; i < nf; i++)
        values[id(i, j, k)] = of(
          low[0] + i * STEP,
          low[1] + j * STEP,
          low[2] + k * STEP,
        ).d;
  const value = (i: number, j: number, k: number) =>
    values[id(i, j, k)] as number;
  const corner = new Int32Array(nf * ns * nz).fill(-1);
  const position: number[] = [];
  const normal: number[] = [];
  const zone: number[] = [];
  const at: number[] = [];
  const index: number[] = [];
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) {
        let [count, x, y, w] = [0, 0, 0, 0];
        for (let e = 0; e < 8; e++)
          for (const axis of [1, 2, 4]) {
            if (e & axis) continue;
            const o = e | axis;
            const a = value(i + (e & 1), j + ((e >> 1) & 1), k + (e >> 2));
            const b = value(i + (o & 1), j + ((o >> 1) & 1), k + (o >> 2));
            if (a < 0 === b < 0) continue;
            const t = a / (a - b);
            x += (e & 1) + (axis === 1 ? t : 0);
            y += ((e >> 1) & 1) + (axis === 2 ? t : 0);
            w += (e >> 2) + (axis === 4 ? t : 0);
            count++;
          }
        if (!count) continue;
        const f = low[0] + (i + x / count) * STEP;
        const s = low[1] + (j + y / count) * STEP;
        const z = low[2] + (k + w / count) * STEP;
        const h = 0.02;
        const gf = of(f + h, s, z).d - of(f - h, s, z).d;
        const gs = of(f, s + h, z).d - of(f, s - h, z).d;
        const gz = of(f, s, z + h).d - of(f, s, z - h).d;
        const g = Math.hypot(gf, gs, gz) || 1;
        const here = of(f, s, z);
        corner[id(i, j, k)] = position.length / 3;
        // The picture's own axes: the side, up, and ahead.
        position.push(s * SIZE, (z - 3) * SIZE, f * SIZE);
        normal.push(gs / g, gz / g, gf / g);
        zone.push(here.part, here.along);
        at.push(f, s, z);
      }
  const step = [1, nf, nf * ns];
  for (let k = 1; k < n[2]; k++)
    for (let j = 1; j < n[1]; j++)
      for (let i = 1; i < n[0]; i++)
        for (let axis = 0; axis < 3; axis++) {
          const here = id(i, j, k);
          const a = values[here] as number;
          const b = values[here + (step[axis] as number)] as number;
          if (a < 0 === b < 0) continue;
          const u = step[(axis + 1) % 3] as number;
          const v = step[(axis + 2) % 3] as number;
          const q = [here - u - v, here - v, here, here - u].map(
            (c) => corner[c] as number,
          ) as [number, number, number, number];
          // Wound to face out of the sweater.
          if (a < 0) index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
          else index.push(q[0], q[2], q[1], q[0], q[3], q[2]);
        }
  const done = {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    zone: new Float32Array(zone),
    at: new Float32Array(at),
    index: new Uint16Array(index),
  };
  skins.set(shape, done);
  return done;
}

/** The sweater's skin. Each call is its own to dispose of. */
export function body(shape: Shape): BufferGeometry {
  const s = skin(shape);
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(s.position, 3));
  g.setAttribute("normal", new BufferAttribute(s.normal, 3));
  g.setAttribute("zone", new BufferAttribute(s.zone, 2));
  g.setAttribute("at", new BufferAttribute(s.at, 3));
  g.setIndex(new BufferAttribute(s.index, 1));
  return g;
}

export type Print = {
  color: number;
  number: number;
  faint: boolean;
};

const canvas = () =>
  typeof document === "undefined" ? null : document.createElement("canvas");

function art(p: Print): HTMLCanvasElement | null {
  const c = canvas();
  if (!c) return null;
  c.width = 256;
  c.height = 256;
  const g = c.getContext("2d");
  if (!g) return null;
  g.fillStyle = inkOn(p.color);
  g.globalAlpha = p.faint ? 0.45 : 1;
  g.translate(128, 132);
  g.scale(0.82, 1);
  g.font = "900 210px Archivo, system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(String(p.number), 0, 8, 300);
  return c;
}

// The front and the back in one piece.
function sheets(): BufferGeometry {
  const half = 0.86 * SIZE;
  const [low, high] = [(2.02 - 3) * SIZE, (3.98 - 3) * SIZE];
  const out = 0.5 * SIZE + 0.008;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const side of [1, -1]) {
    const from = position.length / 3;
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      position.push(side * half * (2 * u - 1), v ? high : low, side * out);
      uv.push(u, v);
    }
    index.push(from, from + 1, from + 2, from, from + 2, from + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(position), 3),
  );
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(index);
  return g;
}

/** The number, front and back. Nothing where there is no canvas. */
export function print(p: Print): { mesh: Mesh; dispose(): void } | null {
  const picture = art(p);
  if (!picture) return null;
  const map = new CanvasTexture(picture);
  map.colorSpace = SRGBColorSpace;
  map.anisotropy = 8;
  const geometry = sheets();
  const material = new MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
  });
  const mesh = new Mesh(geometry, material);
  mesh.name = "print";
  mesh.renderOrder = 3;
  return {
    mesh,
    dispose() {
      geometry.dispose();
      material.dispose();
      map.dispose();
    },
  };
}
