import {
  Mesh,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  Shape,
  ShapeGeometry,
  Vector2,
} from "three";
import type { XY } from "../../../../src/team/coaching/record/form";
import type { Rink } from "./rink";
import { marks, paint } from "./rink-paint";

type Context = CanvasRenderingContext2D;
const blue = "#2859a4";
const red = "#bd3649";
const ice = "#dce7ed";
const line = 2 / 12;

function drawSpot(ctx: Context, [x, y]: XY, rink: Rink) {
  const neutral = x > rink.blue[0] && x < rink.blue[1];
  const center =
    neutral && Math.hypot(x - rink.length / 2, y - rink.width / 2) < 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = ctx.fillStyle = center ? blue : red;
  ctx.lineWidth = line;
  if (!neutral || center) {
    ctx.beginPath();
    ctx.arc(0, 0, 15, 0, 2 * Math.PI);
    ctx.stroke();
  }
  if (!neutral) {
    // The corner of each L is one foot beyond the spot. The outer hashes
    // start on the circle, five feet seven inches apart.
    const hash = 67 / 24;
    const start = Math.sqrt(15 * 15 - hash * hash);
    for (const a of [-1, 1])
      for (const b of [-1, 1]) {
        ctx.fillRect(a * hash - line / 2, b * start, line, b * 2);
        ctx.fillRect(a * 2, b * 0.75, a * 4, b * line);
        ctx.fillRect(a * 2, b * 0.75, a * line, (b * 34) / 12);
      }
  }
  ctx.beginPath();
  ctx.arc(0, 0, center ? 0.5 : 1, 0, Math.PI * 2);
  ctx.fill();
  if (!center) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.91, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = ice;
    ctx.fillRect(-1, -1, 2, 0.25);
    ctx.fillRect(-1, 0.75, 2, 0.25);
  }
  ctx.restore();
}

function drawCrease(ctx: Context, [x, y]: XY, rink: Rink) {
  ctx.fillStyle = red;
  ctx.fillRect(x - line / 2, 0, line, rink.width);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(x < rink.length / 2 ? 1 : -1, 1);
  const arc = Math.asin(4 / 6);
  ctx.beginPath();
  ctx.moveTo(line / 2, -4);
  ctx.arc(0, 0, 6, -arc, arc);
  ctx.lineTo(line / 2, 4);
  ctx.fillStyle = "#84c5e4";
  ctx.fill();
  ctx.strokeStyle = red;
  ctx.lineWidth = line;
  ctx.stroke();
  ctx.fillStyle = red;
  for (const side of [-1, 1])
    ctx.fillRect(4 - line / 2, 4 * side, line, (-side * 5) / 12);
  // Ambient shade from the back of the frame, skirt and sockets.
  const scale = ctx.canvas.width / rink.length;
  ctx.beginPath();
  ctx.ellipse(0, 0, 3.36, 3.12, Math.PI, -Math.PI / 2, Math.PI / 2);
  ctx.fillStyle = "#20394a18";
  ctx.shadowColor = "#17324e55";
  ctx.shadowBlur = 1.7 * scale;
  ctx.fill();
  ctx.shadowBlur = 0.58 * scale;
  ctx.shadowColor = "#213549cc";
  ctx.lineWidth = 0.31;
  ctx.strokeStyle = "#243747aa";
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(0, side * 3.1, 0.15, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Cut through the painted lines as well as the open ice. */
function scratches(ctx: Context, length: number, width: number) {
  const random = marks();
  for (let pass = 0; pass < 10; pass++) {
    ctx.beginPath();
    for (let i = 0; i < 1200; i++) {
      const x = random() * length;
      const y = random() * width;
      const angle = random() * 2 * Math.PI;
      const span = 1 + random() ** 2 * 16;
      const bend = (random() - 0.5) * 0.65;
      const dx = Math.cos(angle) * span;
      const dy = Math.sin(angle) * span;
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(
        x + 0.5 * dx + dy * bend,
        y + 0.5 * dy - dx * bend,
        x + dx,
        y + dy,
      );
    }
    ctx.lineWidth = pass < 6 ? 0.035 : 0.061;
    ctx.strokeStyle = pass % 2 ? "#ffffff34" : "#55768710";
    ctx.stroke();
  }
}

// Small ridges in the ice catch highlights independently of the markings.
function grooves(length: number, width: number) {
  const map = paint("Skate grooves", 512, 512, (ctx) => {
    const random = marks();
    ctx.fillStyle = "#8080ff";
    ctx.fillRect(0, 0, 512, 512);
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 560; i++) {
      const x = random() * 512;
      const y = random() * 512;
      const a = random() * 2 * Math.PI;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      const span = random() * 180;
      for (const offset of [-1, 1]) {
        ctx.strokeStyle = `rgb(${128 - 22 * dy * offset} ${128 - 22 * dx * offset} 253)`;
        ctx.beginPath();
        ctx.moveTo(x - dy * offset, y + dx * offset);
        ctx.lineTo(x + dx * span - dy * offset, y + dy * span + dx * offset);
        ctx.stroke();
      }
    }
  });
  map.colorSpace = NoColorSpace;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.repeat.set(length / 15, width / 15);
  return map;
}

function surface(rink: Rink, dots: XY[]) {
  const { length, width } = rink;
  const w = Math.round(length * 16);
  const h = Math.round(width * 16);
  const map = paint("Rink paint and skate cuts", w, h, (ctx) => {
    ctx.setTransform(w / length, 0, 0, -h / width, 0, h);
    ctx.fillStyle = ice;
    ctx.fillRect(0, 0, length, width);
    ctx.fillStyle = blue;
    for (const x of rink.blue) ctx.fillRect(x - 0.5, 0, 1, width);
    ctx.fillStyle = red;
    ctx.fillRect(length / 2 - 0.5, 0, 1, width);
    ctx.fillStyle = ice;
    for (let y = width / 2 - Math.ceil(width / 6) * 3; y < width; y += 3)
      ctx.fillRect(length / 2 - 0.27, y - 0.8, 0.54, 1.6);
    ctx.beginPath();
    ctx.arc(length / 2, 0, 10, 0, Math.PI);
    ctx.lineWidth = line;
    ctx.strokeStyle = red;
    ctx.stroke();
    for (const dot of dots) drawSpot(ctx, dot, rink);
    for (const goal of rink.goals) drawCrease(ctx, goal, rink);
    scratches(ctx, length, width);
    // Diffuse shade where the kick plate meets the ice.
    ctx.beginPath();
    ctx.rect(-12, -12, length + 24, width + 24);
    ctx.roundRect(0, 0, length, width, 28);
    ctx.fillStyle = "#37536a";
    ctx.shadowColor = "#1a344e6b";
    ctx.shadowBlur = (3 * w) / length;
    ctx.fill("evenodd");
    ctx.shadowBlur = (0.55 * w) / length;
    ctx.fill("evenodd");
  });
  map.userData.mimeType = "image/jpeg";
  return map;
}

export function sheet(rink: Rink, dots: XY[], perimeter: XY[]) {
  const outline = new Shape(perimeter.map(([x, z]) => new Vector2(x, -z)));
  const geometry = new ShapeGeometry(outline).rotateX(-Math.PI / 2);
  const p = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < p.count; i++)
    uv.setXY(i, 0.5 + p.getX(i) / rink.length, 0.5 - p.getZ(i) / rink.width);
  geometry.computeTangents();
  const floor = new Mesh(
    geometry,
    new MeshStandardMaterial({
      name: "Skated ice",
      color: 0xdfdfdf,
      map: surface(rink, dots),
      normalMap: grooves(rink.length, rink.width),
      roughness: 0.7,
    }),
  );
  floor.name = "Sheet";
  floor.receiveShadow = true;
  return floor;
}
