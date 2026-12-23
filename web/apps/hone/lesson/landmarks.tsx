import type { Scene } from "../../../../src/training/motion";
import {
  type Area,
  clamp,
  type layout,
  plate,
  round,
  sizeOf,
} from "./geometry";

type Drawing = ReturnType<typeof layout>;
type Label = Area & { name: string; ink: string; turn?: number };
// In the rink's fixed 500×300 display space. A name only belongs on screen
// when its marking is visible and the whole play will stay clear of it.
function names(scene: Scene, { box, actors, places, calls }: Drawing) {
  const { unit } = box;
  const mapX = (x: number) => (x - box.x) / unit;
  const mapY = (y: number) => (y - box.y) / unit;
  const blocked: Area[] = [];
  const labels: Label[] = [];
  for (const { frames, id } of actors) {
    const size = (scene.markerScale ?? 1) * sizeOf(scene, id);
    const [dx, dy] = places.get(id) ?? [0, 0];
    const puck = id === "p";
    for (const [i, [, px, py]] of frames.entries()) {
      const [, a, b] = frames[i - 1] ?? [0, px, py];
      // Short spans also cover the actual skate position and its leader.
      const count = clamp(
        Math.ceil(Math.hypot(px - a, py - b) / (unit * 16)),
        1,
        40,
      );
      for (let j = 1; j <= count; j++) {
        blocked.push({
          x: mapX(a + ((px - a) * j) / count) + (dx * size) / 2,
          y: mapY(b + ((py - b) * j) / count) + (dy * size) / 2,
          w: puck ? 16 : (28 + Math.abs(dx) / 2) * size + 5,
          h: puck ? 16 : (24 + Math.abs(dy) / 2) * size + 5,
        });
      }
    }
  }
  for (const [x, y] of scene.cones ?? [])
    blocked.push({ x: mapX(x), y: mapY(y), w: 11, h: 11 });
  for (const { text, place } of calls) {
    const { x, y, width, height } = plate(place, text);
    const [w, h] = [width / 2, height / 2];
    blocked.push({ x: x + w, y: y + h, w: w + 4, h: h + 3 });
  }
  const blue = "#2a5d89",
    red = "#934055",
    ink = "#385569";
  for (const center of [11, 189]) {
    blocked.push({
      x: mapX(center),
      y: mapY(42.5),
      w: 6.4 / unit,
      h: 4.25 / unit,
    });
  }
  // A caption touching a different line or faceoff dot is ambiguous.
  for (const line of [11, 74.5, 100, 125.5, 189])
    blocked.push({ x: mapX(line), y: 150, w: 5, h: 150 });
  for (const dot of [31, 80, 120, 169])
    for (const y of [20.5, 64.5]) {
      const hash = dot === 31 || dot === 169;
      blocked.push({
        x: mapX(dot),
        y: mapY(y),
        w: (hash ? 6 : 1) / unit,
        h: (hash ? 4.5 : 1) / unit,
      });
    }
  const used = new Set<string>();
  function label(
    name: string,
    color: string,
    x: number,
    y: number,
    turn?: number,
  ) {
    const length = name.length * 4.6 + 4;
    const w = turn ? 12 : length,
      h = turn ? length : 12;
    if (
      used.has(name) ||
      labels.length >= 3 ||
      x < w + 6 ||
      x > 494 - w ||
      y < h + 5 ||
      y > 295 - h
    )
      return;
    const dx = Math.max(0, Math.abs(x - mapX(100)) + w - 72 / unit);
    const dy = Math.max(0, Math.abs(y - mapY(42.5)) + h - 14.5 / unit);
    if (
      Math.hypot(dx, dy) > 28 / unit ||
      blocked.some(
        (a) => Math.abs(x - a.x) < w + a.w && Math.abs(y - a.y) < h + a.h,
      )
    )
      return;
    labels.push({ x, y, w, h, name, ink: color, turn });
    blocked.push({ x, y, w: w + 18, h: h + 15 });
    used.add(name);
  }
  const visible = (x: number, y: number) =>
    x >= 0 && x <= 500 && y >= 0 && y <= 300;
  for (const y of [mapY(0), mapY(85)]) {
    for (const x of [250, 85, 415, 160, 340]) {
      if (visible(x, y) && x >= mapX(28) && x <= mapX(172))
        label("Boards", ink, x, y + (y === mapY(0) ? 18 : -18));
    }
  }
  for (const x of [mapX(0), mapX(200)]) {
    for (const y of [55, 245, 104, 196, 150]) {
      if (visible(x, y) && y >= mapY(28) && y <= mapY(57))
        label(
          "Boards",
          ink,
          x + (x === mapX(0) ? 18 : -18),
          y,
          x === mapX(0) ? -90 : 90,
        );
    }
  }
  for (const side of [1, -1]) {
    const x = mapX(side === 1 ? 11 : 189),
      y = mapY(42.5);
    if (!visible(x, y)) continue;
    for (const sign of [-1, 1])
      label(
        "Net",
        ink,
        x - side * Math.max(29, 1.8 / unit + 7),
        y + sign * (4.25 / unit + 18),
      );
    if (unit < 0.075) label("Net", ink, x - side * (4 / unit + 24), y);
    if (unit < 0.14) label("Crease", blue, x + side * (6.4 / unit + 40), y);
  }
  // The usual heights first, then wherever there is a gap.
  const heights = [32, 268, 82, 218, 146];
  for (let y = 38; y < 268; y += 5) heights.push(y);
  function line(name: string, x: number, color: string) {
    for (const y of heights) {
      if (!visible(x, y) || y < mapY(0) || y > mapY(85)) continue;
      for (const sign of [1, -1])
        label(name, color, x + sign * (name.length * 4.6 + 14), y);
    }
    // Along the line where there is no room beside it.
    for (const y of [54, 246, 100, 200, 150]) {
      if (!visible(x, y) || y < mapY(0) || y > mapY(85)) continue;
      for (const sign of [1, -1]) label(name, color, x + sign * 18, y, -90);
    }
  }
  for (const x of [74.5, 125.5]) line("Blue line", mapX(x), blue);
  line("Center line", mapX(100), red);
  for (const x of [11, 189]) line("Goal line", mapX(x), red);
  for (const x of [31, 169])
    for (const y of [20.5, 64.5]) {
      if (!visible(mapX(x), mapY(y))) continue;
      for (const sign of [1, -1])
        label(
          "Faceoff dot",
          red,
          mapX(x),
          mapY(y) + sign * clamp(5 / unit + 15, 25, 72),
        );
    }
  return labels;
}

export function Landmarks({
  scene,
  drawing,
}: {
  scene: Scene;
  drawing: Drawing;
}) {
  const { x, y, unit } = drawing.box;
  return (
    <g
      transform={`translate(${x} ${y}) scale(${unit})`}
      fontSize={17}
      stroke="#e6f2f7"
      strokeWidth={4}
      strokeLinejoin="round"
      paintOrder="stroke"
    >
      {names(scene, drawing).map((tag) => (
        <text
          key={tag.name}
          transform={`translate(${round(tag.x)} ${round(tag.y)}) rotate(${tag.turn ?? 0})`}
          y={5.5}
          fill={tag.ink}
        >
          {tag.name}
        </text>
      ))}
    </g>
  );
}
