import {
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineCurve3,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { paint } from "./rink-paint";

// The six-by-four opening is measured between the inside edges of the pipes.
// The goal line runs along local Z, with play on the +X side of it.
const post = 2.375 / 24;
const half = 3 + post;
const bar = 4 + post;

function rim(u: number, top: boolean) {
  return new Vector3(
    -(top ? 1.68 : 3.36) * Math.sin(Math.PI * u),
    top ? bar - 0.05 : 0.14,
    (top ? half - 0.05 : half) * Math.cos(Math.PI * u),
  );
}

function frame() {
  const rails: BufferGeometry[] = [];
  const coat = (geometry: BufferGeometry, tone: number) => {
    const { r, g, b } = new Color(tone);
    const colors = [];
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      const shade = 0.7 + Math.min(0.3, p.getY(i) / 3);
      colors.push(r * shade, g * shade, b * shade);
    }
    geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    geometry.deleteAttribute("uv");
    rails.push(geometry);
  };
  const red = 0xd31528;
  const bend = 0.17;
  const span = half - bend;
  const tall = bar - bend;
  const crossbar = new CylinderGeometry(post, post, span * 2, 16, 1, true);
  coat(crossbar.rotateX(Math.PI / 2).translate(0, bar, 0), red);
  for (const side of [-1, 1]) {
    const upright = new CylinderGeometry(post, post, tall - 0.04, 16, 1, true);
    coat(upright.translate(0, (tall + 0.04) * 0.5, side * half), red);
    const joint = new TorusGeometry(bend, post, 16, 8, Math.PI / 2);
    coat(
      joint.rotateY((-side * Math.PI) / 2).translate(0, tall, side * span),
      red,
    );
    const socket = new CylinderGeometry(post * 1.08, post * 1.14, 0.042, 12);
    coat(socket.translate(0, 0.021, side * half), 0xe0a528);
  }
  for (const top of [false, true]) {
    const curve = new CatmullRomCurve3(
      Array.from({ length: 17 }, (_, i) => rim(i / 16, top)),
    );
    coat(
      new TubeGeometry(curve, 32, top ? 0.073 : 0.14, 10),
      top ? 0xe5e9ed : 0xf1f3f5,
    );
    if (!top) {
      // Retaining bands and the nylon skirt around the bottom rail.
      for (let i = 1; i < 20; i++) {
        const center = curve.getPointAt(i / 20);
        const band = new TorusGeometry(0.14, 0.009, 4, 10);
        band.lookAt(curve.getTangentAt(i / 20));
        coat(band.translate(center.x, center.y, center.z), 0xc3cfd7);
      }
    }
  }
  const hinge = rim(0.5, true);
  coat(
    new TubeGeometry(new LineCurve3(hinge, rim(0.5, false)), 1, 0.1, 10),
    0xd5dfe8,
  );
  coat(
    new TubeGeometry(
      new LineCurve3(hinge, new Vector3(0, bar, 0)),
      1,
      0.054,
      8,
    ),
    0xe5edf3,
  );
  const body = new Mesh(
    mergeGeometries(rails),
    new MeshStandardMaterial({
      name: "Painted steel and base padding",
      vertexColors: true,
      roughness: 0.36,
      metalness: 0.1,
    }),
  );
  body.name = "Posts and frame";
  body.castShadow = true;
  return body;
}

/** The knot spacing is in feet. Mipmapped cords stay visible in a wide shot
 * without needing thousands of separately modelled strands per goal. */
function netting() {
  const map = paint("Nylon mesh", 128, 128, (ctx) => {
    ctx.scale(128 / 96, 128 / 96);
    for (const [width, tint] of [
      [13, "#33465ace"],
      [8, "#edf4fa"],
      [3, "#fff"],
    ] as const) {
      ctx.beginPath();
      for (const x of [-96, 0, 96]) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 96, 96);
        ctx.moveTo(x + 96, 0);
        ctx.lineTo(x, 96);
      }
      ctx.lineWidth = width;
      ctx.strokeStyle = tint;
      ctx.stroke();
    }
    ctx.fillStyle = "#fcfdff";
    ctx.beginPath();
    ctx.arc(48, 48, 6, 0, 2 * Math.PI);
    ctx.fill();
  });
  map.wrapS = map.wrapT = RepeatWrapping;
  const positions = [];
  const colors = [];
  const uvs = [];
  const indices = [];
  const cell = 2.5 / 12;
  for (const top of [false, true]) {
    const rows = top ? 4 : 8;
    for (let i = 0; i <= 32; i++) {
      const u = i / 32;
      const high = rim(u, true);
      const low = top ? new Vector3(0, bar, high.z) : rim(u, false);
      for (let j = 0; j <= rows; j++) {
        const v = j / rows;
        const p = low.clone().lerp(high, v);
        const sag = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        if (!top) p.x -= Math.sin(Math.PI * u) * (0.11 - 0.06 * v) + sag * 0.18;
        p.y -= sag * 0.082;
        const index = positions.length / 3;
        positions.push(p.x, p.y, p.z);
        const shade = top ? 1 : 0.48 + 0.42 * v;
        colors.push(shade * 0.91, shade * 0.97, shade);
        if (top) uvs.push(p.z / cell, p.x / cell);
        else uvs.push(44 * u, p.y / cell);
        if (i && j) {
          const a = index - rows - 2;
          indices.push(a, a + 1, index, index, index - 1, a);
        }
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const material = new MeshBasicMaterial({
    name: "Nylon",
    map,
    vertexColors: true,
    side: DoubleSide,
    transparent: true,
    depthWrite: false,
  });
  material.forceSinglePass = true;
  const mesh = new Mesh(geometry, material);
  mesh.name = "Draped net";
  return mesh;
}

export function goal() {
  const group = new Group();
  group.add(frame(), netting());
  return group;
}
