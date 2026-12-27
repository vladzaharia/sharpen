import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Vector3Tuple,
} from "three";
import { marks, paint } from "../rink-paint";

// A generic practice facility for the close cameras. The recorded rink, its
// boards and all playing dimensions come from the separate rink model.
const steel = 0x7f909b;
const beam = 0xadb8bc;
const deck = 0x677985;
const shadow = 0x1b2c3e;
const stripe = 0x245764;
const rubber = 0x122133;
const maple = 0xbba27b;
const lamp = 0xf8fdff;
type Visible = (eye: Vector3) => boolean;

const axisX = new Vector3(1, 0, 0);
const upright = new Quaternion();

function trim() {
  // A strip of occlusion below each lip and at the seat/back junctions.
  const box = new BoxGeometry();
  const positions = box.getAttribute("position");
  const shades: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    const light = positions.getY(i) < 0 ? 0.49 : 1.12;
    shades.push(light, light, light);
  }
  box.setAttribute("color", new Float32BufferAttribute(shades, 3));
  return box;
}

// A clerestory over the bleachers, a full-height gallery over the benches.
// Put the interior and reflected ceiling strips behind real mullions.
function gallery(ctx: CanvasRenderingContext2D, low: number) {
  const top = 144;
  const sill = Math.round(((30.5 - low) / 31) * 512);
  ctx.fillStyle = "#152433";
  ctx.fillRect(6, top - 2, 244, sill - top + 5);
  ctx.save();
  ctx.beginPath();
  ctx.rect(8, top + 2, 240, sill - top - 4);
  ctx.clip();
  const glass = ctx.createLinearGradient(0, top, 0, sill);
  glass.addColorStop(0, "#192a36");
  glass.addColorStop(0.25, "#435568");
  glass.addColorStop(0.65, "#354b57");
  glass.addColorStop(0.94, "#233645");
  ctx.fillStyle = glass;
  ctx.fillRect(0, top, 256, sill - top);
  // A few warm lights in the hall beyond the panes.
  for (const x of [36, 114, 208]) {
    const y = top + 18;
    const light = ctx.createRadialGradient(x, y, 3, x, y, 55);
    light.addColorStop(0, "#ffefc194");
    light.addColorStop(1, "#ffefc100");
    ctx.fillStyle = light;
    ctx.fillRect(x - 56, y - 20, 112, 80);
    ctx.fillStyle = "#eee1c5";
    ctx.fillRect(x - 16, y - 1, 32, 2);
  }
  ctx.fillStyle = "#112133ab";
  for (const x of [44, 182]) {
    ctx.fillRect(x, top + 42, 28, sill - top);
    ctx.fillRect(x - 18, top + 41, 62, 2);
  }
  for (let i = 0; i < 9; i++) ctx.fillRect(28 * i, sill - 44, 2, 48);
  ctx.fillRect(0, sill - 45, 256, 4);
  ctx.fillStyle = "#8aa2aa86";
  ctx.fillRect(0, sill - 46, 256, 1.6);
  ctx.fillStyle = "#87bdd42b";
  for (const x of [-28, 120]) {
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x + 67, top);
    ctx.lineTo(x + 145, sill);
    ctx.lineTo(x + 78, sill);
    ctx.fill();
  }
  ctx.fillStyle = "#111d3099";
  ctx.fillRect(0, top + 31, 256, 3);
  ctx.fillRect(0, sill - 20, 256, 21);
  ctx.restore();
}

// The three types of wall share one texture and one material.
const finish = { end: 0, benches: 1, seating: 2 };
function panelShape(wall: keyof typeof finish) {
  const box = new BoxGeometry();
  const uv = box.getAttribute("uv");
  for (let i = 0; i < uv.count; i++)
    uv.setX(i, (finish[wall] + 0.005 + 0.99 * uv.getX(i)) / 3);
  return box;
}

function cladding() {
  const map = paint("Insulated wall", 768, 512, (ctx) => {
    const random = marks();
    ctx.fillStyle = "#a1a49f";
    ctx.fillRect(0, 0, 256, 512);
    for (let x = 0; x < 256; x += 8) {
      ctx.fillStyle = "#1c2e4240";
      ctx.fillRect(x, 0, 1.15, 332);
      ctx.fillStyle = "#ecf6fa45";
      ctx.fillRect(x + 1, 0, 1, 332);
    }
    ctx.fillStyle = "#334756";
    ctx.fillRect(0, 332, 256, 180);
    for (let row = 0; row < 16; row++) {
      for (let i = -1; i < 12; i++) {
        ctx.fillStyle = random() > 0.5 ? "#60707a" : "#5e6e78";
        ctx.fillRect(i * 22 + (row % 2) * 11, 332 + row * 11, 21.25, 10.25);
      }
    }
    const shade = ctx.createLinearGradient(0, 0, 0, 512);
    for (const [t, alpha] of [
      [0, 0.53],
      [0.31, 0.08],
      [0.6, 0.2],
      [0.67, 0.56],
      [0.77, 0.13],
      [0.95, 0.37],
      [1, 0.92],
    ] as const)
      shade.addColorStop(t, `rgba(16,29,44,${alpha})`);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, 256, 512);
    const shadow = ctx.createLinearGradient(0, 0, 256, 0);
    for (const [t, alpha] of [
      [0, 0.52],
      [0.3, 0],
      [0.7, 0],
      [1, 0.52],
    ] as const)
      shadow.addColorStop(t, `rgba(15,26,43,${alpha})`);
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, 256, 512);
    ctx.fillStyle = "#1325389c";
    ctx.fillRect(0, 420, 256, 9);
    ctx.fillStyle = "#306270";
    ctx.fillRect(0, 416, 256, 4);
    for (let i = 0; i < 5000; i++) {
      ctx.fillStyle = i % 2 ? "#d6eff719" : "#0b192220";
      ctx.fillRect(256 * random(), 512 * random(), 1.15, 1.15);
    }
    const spill = ctx.createRadialGradient(128, 349, 5, 128, 377, 105);
    spill.addColorStop(0, "#e3f1fab5");
    spill.addColorStop(0.48, "#bee9ff2e");
    spill.addColorStop(1, "#bee9ff00");
    ctx.fillStyle = spill;
    ctx.fillRect(0, 349, 256, 163);
    for (const [column, sill] of [
      [finish.benches, 12],
      [finish.seating, 17],
    ] as const) {
      ctx.save();
      ctx.translate(column * 256, 0);
      ctx.drawImage(ctx.canvas, 0, 0, 256, 512, 0, 0, 256, 512);
      gallery(ctx, sill);
      ctx.restore();
    }
  });
  const material = new MeshStandardMaterial({ map, roughness: 0.8 });
  material.addEventListener("dispose", () => map.dispose());
  return material;
}

// Hundreds of seats or braces cost one draw per batch. No runtime lights,
// shadow casters, downloaded images, scores or advertising on the walls.
class Batch {
  private parts: { matrix: Matrix4; color: number }[] = [];

  box(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
    turn = upright,
  ) {
    const matrix = new Matrix4().compose(
      new Vector3(x, y, z),
      turn,
      new Vector3(w, h, d),
    );
    this.parts.push({ matrix, color });
  }

  bar(a: Vector3Tuple, b: Vector3Tuple, t: number, color: number) {
    const vector = new Vector3(...b).sub(new Vector3(...a));
    const distance = vector.length();
    const q = new Quaternion().setFromUnitVectors(axisX, vector.normalize());
    this.box(
      (a[0] + b[0]) / 2,
      (a[1] + b[1]) / 2,
      (a[2] + b[2]) / 2,
      distance,
      t,
      t,
      color,
      q,
    );
  }

  build(
    name: string,
    show: Visible,
    geometry: BufferGeometry = trim(),
    material: Material = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.04,
    }),
  ) {
    const count = this.parts.length;
    const mesh = new InstancedMesh(geometry, material, count);
    mesh.name = name;
    const tint = new Color();
    this.parts.forEach(({ matrix, color }, index) => {
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, tint.setHex(color));
    });
    mesh.computeBoundingSphere();
    const eye = new Vector3();
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      eye.setFromMatrixPosition(camera.matrixWorld);
      mesh.count = show(mesh.worldToLocal(eye)) ? count : 0;
    };
    return mesh;
  }
}

function stands(length: number, z: number) {
  const seats = new Batch();
  const sections = 2 * Math.max(2, Math.floor((length - 44) / 46));
  const pitch = 23;
  const total = pitch * sections;
  const tilt = new Quaternion().setFromAxisAngle(axisX, 0.14);
  seats.box(0, 1.18, z + 11, total + 4, 3.46, 18, shadow);
  seats.box(0, 2.95, z + 3, total + 4, 0.1, 2, deck);
  // Low barrier at the front of the seating deck.
  for (let i = 0; i <= sections * 3; i++)
    seats.box(
      (i / 3 - sections / 2) * pitch,
      4.65,
      z + 2.2,
      0.12,
      3.3,
      0.12,
      steel,
    );
  for (const h of [4.7, 6.3]) seats.box(0, h, z + 2.2, total, 0.12, 0.12, beam);
  for (let row = 0; row < 5; row++) {
    const y = 3 + row * 1.76;
    const at = z + 5.3 + row * 2.85;
    seats.box(0, y / 2 + 1, at, total + 4, y - 2, 2.85, deck);
    for (let section = 0; section <= sections; section++) {
      const stair = (section - sections / 2) * pitch;
      seats.box(stair, y - 0.44, at - 2.14, 3.6, 0.88, 1.42, steel);
      seats.box(stair, y + 0.02, at - 1.39, 3.6, 0.06, 0.1, beam);
    }
    for (let section = 0; section < sections; section++) {
      const center = (section - (sections - 1) / 2) * pitch;
      seats.box(center, y + 0.9, at + 0.5, 19.1, 0.6, 0.75, shadow);
      for (const offset of [-8, 0, 8])
        seats.box(center + offset, y + 0.34, at + 0.4, 0.38, 0.68, 0.55, steel);
      for (let place = 0; place < 11; place++) {
        const x = center + (place - 5) * 1.74;
        const tint =
          (place * 13 + section + row * 5) % 7 === 0 ? 0x37556e : 0x25435d;
        seats.box(x, y + 1.34, at, 1.63, 0.26, 1.5, tint);
        seats.box(x, y + 2.06, at + 0.68, 1.58, 1.5, 0.25, tint, tilt);
      }
    }
  }
  for (let section = 0; section <= sections; section++) {
    const x = (section - sections / 2) * pitch + 1.61;
    for (const row of [0, 2, 4])
      seats.box(
        x,
        4.65 + 1.76 * row,
        z + 5.3 + row * 2.85,
        0.14,
        3.3,
        0.14,
        beam,
      );
    seats.bar([x, 6.3, z + 5.3], [x, 13.34, z + 16.7], 0.17, beam);
  }
  return seats.build("Spectator stands", (eye) => eye.z < z);
}

function doubleDoor(wall: Batch, x: number, z: number) {
  wall.box(x, 4, z, 7.4, 8, 0.32, rubber);
  for (const sign of [-1, 1]) {
    const at = x + sign * 1.73;
    wall.box(at, 3.9, z + 0.2, 3.36, 7.69, 0.14, deck);
    wall.box(at, 5.82, z + 0.31, 1.64, 2.42, 0.12, shadow);
    wall.box(at, 6.81, z + 0.39, 1.34, 0.13, 0.06, beam);
    wall.box(at, 3.4, z + 0.39, 2.88, 0.14, 0.23, beam);
    wall.box(at, 0.5, z + 0.3, 3.26, 0.8, 0.1, steel);
  }
}

// Walkout from the changing rooms. Recess the doors a full corridor length
// behind each entrance so the side walls and railings move in parallax.
function passage(wall: Batch, x: number, z: number) {
  wall.box(x, 5, z + 1.9, 11, 10.25, 0.3, rubber);
  doubleDoor(wall, x, z + 2.15);
  wall.box(x, 0, z + 7, 11, 0.46, 11, rubber);
  for (const sign of [-1, 1]) {
    const at = x + sign * 5;
    wall.box(at, 5, z + 7, 0.58, 10.5, 10, 0x475a68);
    wall.box(at, 4.5, z + 12, 1.16, 9, 0.72, stripe);
    wall.box(at, 4.5, z + 12.44, 0.81, 9, 0.24, shadow);
    wall.box(at, 2.24, z + 12.62, 0.68, 0.47, 0.15, maple);
    wall.box(at - sign * 0.59, 3.34, z + 7, 0.16, 0.15, 9.46, beam);
  }
  wall.box(x, 9.5, z + 7, 11, 0.81, 10, shadow);
  for (const offset of [3.4, 9.7])
    wall.box(x, 9.05, z + offset, 4.4, 0.18, 0.53, 0xffefd1);
  wall.box(x, 9.56, z + 12, 11.6, 1.26, 1.16, shadow);
  wall.box(x, 8.99, z + 12.62, 10.8, 0.13, 0.23, steel);
}

function bench(wall: Batch, x: number, z: number) {
  // Rubber riser, slatted bench and padded back behind the on-ice boards.
  wall.box(x, 0.93, z + 14, 20, 2.2, 4, shadow);
  wall.box(x, 2.13, z + 14, 20.25, 0.22, 4.15, rubber);
  wall.box(x, 4.22, z + 12.59, 19.8, 2.1, 0.39, deck);
  wall.box(x, 5.3, z + 12.7, 19.88, 0.19, 0.82, maple);
  for (const offset of [-8, -4, 0, 4, 8]) {
    const at = x + offset;
    wall.box(at, 3.09, z + 13.3, 0.28, 1.84, 1.09, steel);
    wall.box(at, 4.65, z + 12.88, 3.87, 0.91, 0.22, 0x1f394e);
  }
  for (const offset of [13.24, 13.93])
    wall.box(x, 3.95, z + offset, 19.85, 0.15, 0.61, maple);
  // Open equipment lockers against the wall under the gallery.
  wall.box(x, 4, z + 2.21, 16, 7.7, 0.4, shadow);
  for (const y of [2.1, 6.45, 7.86])
    wall.box(x, y, z + 3.62, 16.5, 0.18, 2.8, maple);
  for (let k = -3; k <= 3; k++) {
    wall.box(x + k * 2.67, 4, z + 3.62, 0.17, 7.78, 2.7, deck);
    if (k < 3)
      wall.box(x + (k + 0.5) * 2.67, 5.7, z + 2.55, 0.17, 0.37, 0.52, steel);
  }
}

function benchSide(wall: Batch, z: number, bay: number) {
  const width = 7 * bay;
  // Cantilevered gallery and narrow guard rail over the players' corridor.
  wall.box(0, 10.72, z + 6.5, width, 1.16, 13, deck);
  wall.box(0, 10.47, z + 13, width, 0.84, 0.52, shadow);
  wall.box(0, 11.12, z + 13.31, width, 0.52, 0.29, stripe);
  wall.box(0, 11.52, z + 13.12, width + 0.26, 0.28, 0.93, beam);
  for (const y of [12.7, 14.55])
    wall.box(0, y, z + 12.7, width, 0.12, 0.18, steel);
  for (let i = -7; i <= 7; i++)
    wall.box((i * bay) / 2, 13.1, z + 12.7, 0.17, 3, 0.17, steel);
  for (let i = -3; i <= 3; i++) {
    wall.box(i * bay, 10.02, z + 8, 8, 0.25, 1.18, shadow);
    wall.box(i * bay, 9.85, z + 8, 7.75, 0.13, 0.89, 0xfff1d6);
  }
  doubleDoor(wall, 0, z + 1);
  for (const sign of [-1, 1]) {
    // The openings in the glass run from 3 to 27 feet either side of center,
    // independent of the rink length or spacing of the roof supports.
    passage(wall, sign * 32, z);
    bench(wall, sign * 15, z);
    for (const k of [2.5, 3.5]) {
      const x = sign * k * bay;
      wall.box(x, 5, z + 10.45, 0.93, 10.3, 1.05, deck);
      wall.box(x, 5, z + 11.08, 1.12, 10.3, 0.21, steel);
      wall.bar([x, 6, z + 10.45], [x, 10.15, z + 5.76], 0.38, steel);
    }
    // Overhead door, window strip and corner guards in the service bay.
    const x = 4 * sign * bay;
    wall.box(x, 4.74, z + 0.62, 13.45, 9.57, 0.55, shadow);
    for (let i = 0; i < 11; i++)
      wall.box(x, 0.45 + 0.85 * i, z + 0.97, 12.4, 0.8, 0.17, 0x788890);
    for (const offset of [-4.5, -1.5, 1.5, 4.5]) {
      wall.box(x + offset, 5.98, z + 1.14, 2.28, 1.06, 0.23, shadow);
      wall.box(x + offset, 6.21, z + 1.28, 1.99, 0.16, 0.12, steel);
    }
    wall.box(x, 9.59, z + 1.1, 14.2, 1.02, 1.27, deck);
    for (const offset of [-6.6, 6.6]) {
      wall.box(x + offset, 4.65, z + 1.19, 0.4, 9.3, 0.74, steel);
      wall.box(x + offset, 2.3, z + 2.32, 0.46, 4.6, 0.46, maple);
    }
  }
}

function sideWall(end: number, z: number, bays: number, material: Material) {
  const wall = new Batch();
  const panels = new Batch();
  const inward = z > 0 ? -1 : 1;
  const bay = (2 * end) / bays;
  const at = (d: number) => z + inward * d;
  wall.box(0, 10.55, at(0.4), 2 * end, 0.55, 0.39, stripe);
  wall.box(0, 11.4, at(0.5), 2 * end, 1.15, 0.5, shadow);
  for (let i = 0; i <= bays; i++) {
    const x = i * bay - end;
    wall.box(x, 15.2, at(0.9), 0.66, 30.9, 1.25, steel);
    wall.box(x, 15.2, at(1.6), 1.1, 30.9, 0.2, beam);
    if (i === bays) break;
    const center = x + bay / 2;
    const tint = i % 4 === 0 ? 0xe0e8eb : i % 4 === 1 ? 0xf4f0e6 : 0xffffff;
    panels.box(center, 15, z, bay, 31, 0.45, tint);
    if (z > 0 || Math.abs(center) < 3.5 * bay || Math.abs(center) > 4.5 * bay) {
      wall.box(center, 9.55, at(0.44), 3.6, 0.48, 0.49, shadow);
      wall.box(center, 9.42, at(0.7), 3.23, 0.22, 0.15, lamp);
    }
    // Recessed panes and clerestory lights. The bench side overlooks the ice.
    const sill = z < 0 ? 12 : 17;
    const tall = 22 - sill;
    wall.box(center, sill, at(0.83), bay - 1, 0.34, 1.16, deck);
    wall.box(center, 22, at(0.54), bay - 1, 0.35, 0.71, shadow);
    for (let k = -1; k <= 1; k++)
      wall.box(
        center + (k * (bay - 1)) / 4,
        sill + tall / 2,
        at(0.42),
        0.19,
        tall,
        0.37,
        deck,
      );
  }
  if (z < 0) benchSide(wall, z, bay);
  const show: Visible = (eye) => (z - eye.z) * inward < -8;
  return [
    wall.build("Viewing gallery", show),
    panels.build(
      "Side cladding",
      show,
      panelShape(z < 0 ? "benches" : "seating"),
      material,
    ),
  ];
}

function endWall(x: number, span: number, material: Material) {
  const wall = new Batch();
  const panels = new Batch();
  const inward = x > 0 ? -1 : 1;
  const at = (d: number) => x + inward * d;
  wall.box(x, 33.5, 0, 0.38, 6, span * 2, 0x728698);
  wall.box(at(0.41), 10.86, 0, 0.3, 1, span * 2, shadow);
  wall.box(at(0.49), 11.63, 0, 0.32, 0.52, span * 2, stripe);
  // Conduit running below the extract vents.
  for (const y of [17.25, 17.63])
    wall.box(at(1.91), y, 0, 0.21, 0.18, span * 2, deck);
  const bay = span / 4;
  for (let k = -4; k <= 4; k++) {
    const z = k * bay;
    wall.box(at(0.96), 15.4, z, 1.07, 31, 0.56, steel);
    wall.box(at(1.57), 15.4, z, 0.16, 31, 0.96, beam);
    wall.box(at(1.82), 17.46, z, 0.42, 1.06, 0.22, steel);
    if (k === 4) break;
    const center = z + bay / 2;
    panels.box(x, 15, center, 0.38, 31, bay, k % 3 === 0 ? 0xe7e8e3 : 0xffffff);
    if (k !== (inward < 0 ? -3 : 2)) {
      wall.box(at(0.44), 9.55, center, 0.49, 0.48, 3.6, shadow);
      wall.box(at(0.7), 9.42, center, 0.15, 0.22, 3.23, lamp);
    }
    if (k === -3 || k === 2) {
      wall.bar([at(0.95), 12, z], [at(0.95), 26, z + bay], 0.23, beam);
      wall.bar([at(0.95), 26, z], [at(0.95), 12, z + bay], 0.23, beam);
    }
    if (k % 2 === 0) {
      wall.box(at(0.48), 22.9, center, 0.4, 3.05, 8, shadow);
      for (let n = -2; n <= 2; n++)
        wall.box(at(0.76), 22.9 + n * 0.52, center, 0.22, 0.18, 7.7, steel);
    }
  }
  // An insulated service door beyond the corner, kept clear of the goal.
  const center = inward * bay * 2.5;
  wall.box(at(0.58), 6.3, center, 0.4, 12.6, 14.2, shadow);
  for (let i = 0; i < 15; i++)
    wall.box(at(0.84), i * 0.8 + 0.41, center, 0.15, 0.74, 13.2, steel);
  for (const sign of [-1, 1])
    wall.box(at(1.05), 6.2, center + sign * 6.92, 0.42, 12.4, 0.4, deck);
  wall.box(at(1.19), 12.37, center, 1.38, 1.13, 14.62, deck);
  for (const offset of [-4.5, -1.5, 1.5, 4.5]) {
    wall.box(at(1.04), 6.39, center + offset, 0.21, 1.14, 2.56, shadow);
    wall.box(at(1.18), 6.66, center + offset, 0.14, 0.17, 2.18, steel);
  }
  const show: Visible = (eye) => (x - eye.x) * inward < -9;
  return [
    wall.build("End wall", show),
    panels.build("End cladding", show, panelShape("end"), material),
  ];
}

function roof(end: number, span: number, bays: number) {
  const trusses = new Batch();
  const lamps = new Batch();
  const ducts = new Batch();
  const rise = 5.6;
  const bay = (end * 2) / bays;
  const ridge = (z: number) => 30.6 + rise * (1 - Math.abs(z) / span);
  for (const side of [-1, 1]) {
    const slope = new Quaternion().setFromAxisAngle(
      axisX,
      side * Math.atan(rise / span),
    );
    // Lapped metal roof panels rising to a central ridge.
    for (let i = 0; i < 16; i++) {
      const z = (side * (i + 0.5) * span) / 16;
      trusses.box(
        0,
        ridge(z),
        z,
        end * 2,
        0.45,
        Math.hypot(span, rise) / 16 + 0.02,
        i % 2 ? 0x697d86 : 0x607079,
        slope,
      );
      if (i % 2) {
        const seam = (side * i * span) / 16;
        trusses.box(
          0,
          ridge(seam) - 0.3,
          seam,
          end * 2,
          0.16,
          0.12,
          steel,
          slope,
        );
      }
    }
    const duct = side * span * 0.63;
    ducts.box(0, 24.4, duct, 2 * end, 1.94, 1.94, 0x8598a2);
    for (let i = 0; i < bays; i++) {
      const x = (i + 0.5) * bay - end;
      ducts.box(x, 24.4, duct, 0.24, 2.08, 2.08, deck);
      trusses.box(x + 2.3, 24.07, duct - 0.78 * side, 2.58, 0.61, 0.62, steel);
      trusses.box(x + 2.3, 24.08, duct - 1.11 * side, 2.32, 0.37, 0.08, shadow);
    }
    // Tie the inner trusses together and carry power to the suspended lamps.
    for (const ratio of [0.15, 0.45])
      trusses.box(0, 26.35, ratio * side * span, 2 * end, 0.17, 0.44, deck);
    for (const i of [1, bays - 2]) {
      const x = i * bay - end;
      for (const sign of [-1, 1]) {
        const start = sign > 0 ? x : x + bay;
        trusses.bar(
          [start, 26.52, 0],
          [start + bay * sign, 26.52, side * span * 0.45],
          0.15,
          steel,
        );
        trusses.bar(
          [start, 26.52, side * span * 0.45],
          [start + bay * sign, 26.52, side * span],
          0.15,
          steel,
        );
      }
    }
  }
  for (let i = -8; i <= 8; i++) {
    const z = (i * span) / 8;
    trusses.box(0, ridge(z) - 0.53, z, 2 * end, 0.6, 0.32, deck);
  }
  for (let i = 0; i <= bays; i++) {
    const x = i * bay - end;
    trusses.box(x, 26.7, 0, 0.63, 0.55, span * 2, beam);
    trusses.box(x, 31.2, 0, 0.29, 9.2, 0.29, steel);
    for (const side of [-1, 1]) {
      trusses.box(x, 25.7, side * span * 0.63, 0.14, 2, 0.25, steel);
      trusses.bar(
        [x, 22.62, side * (span - 1.22)],
        [x, 26.7, side * (span - 7.8)],
        0.34,
        steel,
      );
    }
    for (const sign of [-1, 1])
      trusses.bar([x, 30.1, span * sign], [x, ridge(0) - 0.5, 0], 0.5, beam);
    for (let n = -8; n < 8; n++) {
      const z = (n * span) / 8;
      const next = ((n + 1) * span) / 8;
      trusses.bar(
        [x, n % 2 ? 26.7 : ridge(z) - 0.5, z],
        [x, n % 2 ? ridge(next) - 0.5 : 26.7, next],
        0.25,
        beam,
      );
    }
    if (i === 0 || i === bays) continue;
    for (const ratio of [-0.45, -0.15, 0.15, 0.45]) {
      const z = ratio * span;
      for (const sign of [-1, 1])
        trusses.bar([x, 26.7, z], [x + 2.4 * sign, 24.43, z], 0.06, steel);
      trusses.box(x, 24.25, z, 6.92, 0.39, 1.66, deck);
      for (const offset of [-0.38, 0.38])
        lamps.box(x, 24, z + offset, 6.6, 0.18, 0.57, lamp);
    }
  }
  const low = (eye: Vector3) => eye.y < 22;
  const round = new CylinderGeometry(0.5, 0.5, 1, 12).rotateZ(Math.PI / 2);
  return [
    trusses.build("Steel trusses", low),
    lamps.build("Rink lights", low, new BoxGeometry(), new MeshBasicMaterial()),
    ducts.build(
      "Ducts",
      low,
      round,
      new MeshStandardMaterial({ roughness: 0.6, metalness: 0.2 }),
    ),
  ];
}

/** In feet, with +Z on the camera side. Omit the group for the overview. */
export function arena(lengthFt: number, widthFt: number): Group {
  const hall = new Group();
  hall.name = "Practice rink";
  const end = lengthFt / 2 + 14;
  const span = widthFt / 2 + 26;
  // Choose the odd bay count closest to a 21-foot span. Keep a central bay
  // over the two benches and four more either side for the service doors.
  const bays = Math.max(9, 2 * Math.floor(end / 21) + 1);
  const material = cladding();
  for (const sign of [-1, 1]) {
    hall.add(
      ...sideWall(end, span * sign, bays, material),
      ...endWall(end * sign, span, material),
    );
  }
  const base = new Batch();
  base.box(0, -0.52, 0, end * 2, 0.6, span * 2, shadow);
  hall.add(
    base.build("Apron", () => true),
    stands(lengthFt, widthFt / 2 + 2),
    ...roof(end, span, bays),
  );
  return hall;
}
