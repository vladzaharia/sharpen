import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  Vector3,
  type Vector3Tuple,
} from "three";
import type { Rink } from "./rink";
import { marks, paint } from "./rink-paint";

type Point = [x: number, z: number];
const height = 3.5;
const rail = 0x283b51;
const trim = 0x738ea0;
const radius = 28;

// One sheet of polyethylene per eight feet. Kick plate, fasteners, rail and
// scuffs share the same repeating texture across both straights and corners.
function dasher() {
  const texture = paint("Dasher panels", 1024, 256, (ctx) => {
    ctx.scale(1, 256 / 224);
    const random = marks();
    ctx.fillStyle = "#f5f7f8";
    ctx.fillRect(0, 0, 1024, 224);
    ctx.fillStyle = "#ffc532";
    ctx.fillRect(0, 176, 1024, 48);
    ctx.fillStyle = "#a07624";
    ctx.fillRect(0, 176, 1024, 2);
    ctx.fillStyle = "#94712a";
    ctx.fillRect(0, 220, 1024, 4);
    for (let i = 0; i < 1350; i++) {
      const x = random() * 1024;
      const y = 222 - random() ** 2 * 184;
      ctx.fillStyle = i % 2 ? "#263a5322" : "#ffffff55";
      ctx.fillRect(x, y, random() * 6 + 1, random() * 1.7 + 0.6);
    }
    for (let x = 0; x < 1024; x += 512) {
      ctx.fillStyle = "#7a899a";
      ctx.fillRect(x, 0, 1.6, 224);
      for (const dx of [8, 128, 256, 384, 504]) {
        for (const y of [23, 165, 190]) {
          ctx.beginPath();
          ctx.arc(x + dx, y, 1.65, 0, Math.PI * 2);
          ctx.fillStyle = "#596374";
          ctx.fill();
        }
      }
    }
    ctx.fillStyle = "#adb8c2";
    ctx.fillRect(0, 0, 1024, 16);
    ctx.fillStyle = "#2d455e";
    ctx.fillRect(0, 0, 1024, 12);
    ctx.fillStyle = "#68889c";
    ctx.fillRect(0, 1, 1024, 3);
  });
  texture.wrapS = RepeatWrapping;
  return texture;
}

function acrylic() {
  return paint("Safety glass", 256, 256, (ctx) => {
    // A faint, diffuse reflection of the ice and scuffs low on the panels.
    for (let y = 0; y < 256; y++) {
      ctx.fillStyle = `rgba(170,212,231,${0.1 + 0.2 * (y / 256) ** 3})`;
      ctx.fillRect(0, y, 256, 1);
    }
    const random = marks();
    ctx.strokeStyle = "#e8f7ff1a";
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    for (let i = 0; i < 80; i++) {
      const x = random() * 256;
      const y = 256 - random() ** 2 * 200;
      ctx.moveTo(x, y);
      ctx.lineTo(x + 2 + random() * 13, y + random() * 8 - 4);
    }
    ctx.stroke();
    ctx.fillStyle = "#7ca5a6bf";
    ctx.fillRect(0, 0, 256, 2.5);
    ctx.fillStyle = "#badbe5";
    ctx.fillRect(0, 0, 256, 0.8);
    ctx.fillStyle = "#445768";
    ctx.fillRect(0, 0, 6, 256);
    ctx.fillStyle = "#abc2cc";
    ctx.fillRect(1, 0, 3, 256);
    ctx.fillStyle = "#f1fcff";
    ctx.fillRect(1, 0, 0.8, 256);
    ctx.fillStyle = "#2d4759";
    ctx.fillRect(0, 220, 8, 36);
    ctx.fillRect(254, 220, 2, 36);
  });
}

// Batched, single-sided faces: on a camera orbit the wall nearest the viewer
// disappears by ordinary back-face culling.
class Panels {
  positions: number[] = [];
  colors: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];

  quad(
    a: Vector3Tuple,
    b: Vector3Tuple,
    c: Vector3Tuple,
    d: Vector3Tuple,
    tint: number,
    u = 0,
    v = 1,
  ) {
    const i = this.positions.length / 3;
    const { r, g, b: blue } = new Color(tint);
    this.positions.push(...a, ...b, ...c, ...d);
    this.indices.push(i, i + 1, i + 2, i + 2, i + 3, i);
    this.uvs.push(u, 0, v, 0, v, 1, u, 1);
    for (let j = 0; j < 4; j++) this.colors.push(r, g, blue);
  }
  wall(
    [x, z]: Point,
    [to, end]: Point,
    low: number,
    high: number,
    tint = 0xffffff,
    u = 0,
    v = 1,
  ) {
    this.quad(
      [x, low, z],
      [to, low, end],
      [to, high, end],
      [x, high, z],
      tint,
      u,
      v,
    );
  }
  geometry(tinted = false) {
    const out = new BufferGeometry();
    out.setIndex(this.indices);
    out.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    if (tinted)
      out.setAttribute("color", new Float32BufferAttribute(this.colors, 3));
    else out.setAttribute("uv", new Float32BufferAttribute(this.uvs, 2));
    out.computeVertexNormals();
    return out;
  }
}

function bench(panels: Panels, glass: Panels, left: number, z: number) {
  const right = left + 24;
  const rear = z - 5.2;
  const span = (at: number, low: number, high: number, tint: number) =>
    panels.wall([left, at], [right, at], low, high, tint);
  const ledge = (front: number, back: number, y: number, tint: number) =>
    panels.quad(
      [left, y, front],
      [right, y, front],
      [right, y, back],
      [left, y, back],
      tint,
    );
  ledge(z - 0.4, rear, 0, rail);
  span(rear, 0, height, 0xcbd7df);
  span(rear, height, height + 0.2, rail);
  for (let i = 0; i < 4; i++) {
    glass.wall([left + i * 6, rear], [left + i * 6 + 6, rear], height + 0.2, 8);
  }
  ledge(z - 2.9, z - 3.62, 1.85, trim);
  ledge(z - 3.68, z - 4.4, 1.85, trim);
  span(z - 2.9, 1.55, 1.85, rail);
  for (let x = left + 1; x < right; x += 4)
    panels.wall([x, z - 3.3], [x + 0.3, z - 3.3], 0, 1.6, trim);
  for (const x of [left, right]) {
    const outside: Point = [x, rear];
    const inside: Point = [x, z];
    const a = x === left ? inside : outside;
    const b = x === left ? outside : inside;
    panels.wall(a, b, 0, height, 0xcad5df);
    glass.wall(a, b, height, 8);
    // Door joints and rubber padding beside the two entries.
    for (const margin of [0.5, 3.5]) {
      const edge = x + (x === left ? margin : -margin);
      panels.wall(
        [edge - 0.022, z + 0.02],
        [edge + 0.022, z + 0.02],
        0,
        height,
        rail,
      );
    }
    panels.wall([x - 0.13, z + 0.08], [x + 0.13, z + 0.08], height, 9.5, rail);
  }
}

export function boards({ length, width, blue, goals }: Rink) {
  const walls = new Panels();
  const glass = new Panels();
  const details = new Panels();
  const group = new Group();
  const edge: Point[] = [];
  const xEnd = length / 2 - radius;
  const zEnd = width / 2 - radius;
  const lip = ([x, z]: Point, t: number): Vector3Tuple => [
    x + (t * (x - Math.max(-xEnd, Math.min(xEnd, x)))) / radius,
    0,
    z + (t * (z - Math.max(-zEnd, Math.min(zEnd, z)))) / radius,
  ];
  const lines = [
    ...blue.map((x) => ({ x: x - length / 2, w: 1, color: 0x2254a1 })),
    ...goals.map(([x]) => ({ x: x - length / 2, w: 1 / 6, color: 0xc52a3e })),
    { x: 0, w: 1, color: 0xc52a3e },
  ];
  let travelled = 0;
  function panel(a: Point, b: Point, high: number, start = 0, end = 1) {
    edge.push(a);
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const d = Math.hypot(dx, dz);
    walls.wall(a, b, 0, height, 0xffffff, travelled / 16, (travelled + d) / 16);
    travelled += d;
    if (high) glass.wall(a, b, height, height + high, 0xffffff, start, end);
    // Keep a readable edge at ice level, even where the tall boards vanish.
    details.quad(lip(a, 0), lip(b, 0), lip(b, 0.18), lip(a, 0.18), 0xe2ae45);
    details.quad(lip(a, 0.18), lip(b, 0.18), lip(b, 0.4), lip(a, 0.4), trim);
    const [ax, , az] = lip(a, 0.4);
    const [bx, , bz] = lip(b, 0.4);
    details.wall([bx, bz], [ax, az], -0.46, 0, rail);
    if (!dx) return;
    // Continue each line up the boards, including the curved end sections.
    const inset = (t: number): Point => [
      a[0] + dx * t - (0.025 * dz) / d,
      a[1] + dz * t + (0.025 * dx) / d,
    ];
    for (const { x, w, color } of lines) {
      const u = (x - a[0]) / dx;
      const range = w / (2 * Math.abs(dx));
      const lo = Math.max(0, u - range);
      const hi = Math.min(1, u + range);
      if (hi > lo) details.wall(inset(lo), inset(hi), 0, height - 0.23, color);
    }
  }
  for (let corner = 0; corner < 4; corner++) {
    const sign = corner < 2 ? 1 : -1;
    const cx = corner === 0 || corner === 3 ? xEnd : -xEnd;
    const turn = (i: number): Point => {
      const angle = ((corner + i / 24) * Math.PI) / 2;
      return [
        cx + radius * Math.cos(angle),
        sign * zEnd + radius * Math.sin(angle),
      ];
    };
    for (let i = 0; i < 24; i++)
      panel(turn(i), turn(i + 1), 8, (i % 3) / 3, ((i % 3) + 1) / 3);
    if (corner % 2) {
      const x = corner === 1 ? -length / 2 : length / 2;
      const n = Math.ceil(zEnd / 3);
      const at = (i: number): Point => [x, sign * zEnd * (1 - (2 * i) / n)];
      for (let i = 0; i < n; i++) panel(at(i), at(i + 1), 8);
    } else {
      const z = (sign * width) / 2;
      const cuts = sign === 1 ? [xEnd, -xEnd] : [-xEnd, -27, -3, 3, 27, xEnd];
      cuts.slice(1).forEach((end, i) => {
        const start = cuts[i] as number;
        const n = Math.ceil(Math.abs(end - start) / 6);
        const at = (k: number): Point => [start + ((end - start) * k) / n, z];
        const open = sign === -1 && (start === -27 || start === 3);
        for (let j = 0; j < n; j++) panel(at(j), at(j + 1), open ? 0 : 6);
      });
    }
  }
  const beforeSeats = details.indices.length;
  const beforeBox = glass.indices.length;
  for (const left of [-27, 3]) bench(details, glass, left, -width / 2);
  const face = new Mesh(
    walls.geometry(),
    new MeshStandardMaterial({ map: dasher(), roughness: 0.52 }),
  );
  face.name = "Boards and kick plate";
  const safety = new Mesh(
    glass.geometry(),
    new MeshBasicMaterial({
      map: acrylic(),
      transparent: true,
      depthWrite: false,
    }),
  );
  safety.name = "Glass and supports";
  const seats = new Mesh(
    details.geometry(true),
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }),
  );
  seats.name = "Benches, gates and lines";
  // The side partitions and seat planks are perpendicular to the boards.
  // Omit just the bench end of each batch when looking through it from behind.
  const eye = new Vector3();
  for (const [mesh, limit] of [
    [safety, beforeBox],
    [seats, beforeSeats],
  ] as const) {
    mesh.onBeforeRender = (_renderer, _scene, camera, geometry) => {
      eye.setFromMatrixPosition(camera.matrixWorld);
      mesh.worldToLocal(eye);
      geometry.setDrawRange(0, eye.z < -width / 2 ? limit : Infinity);
    };
  }
  group.name = "Surround";
  group.add(face, safety, seats);
  return { group, edge };
}
