import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import {
  printColor,
  printNumber,
  shirtColors,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { aboveSkates, targetSize } from "./follow";
import type { Camera, Point } from "./lens";

// These are literal fabric samples, independent of a viewer's team theme.
// The same label is also spelled out in the picker and tap targets.
const fabric = [
  "",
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
];

type Box = { left: number; top: number; right: number; bottom: number };

function intersects(a: Box, b: Box) {
  return (
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
  );
}

function reading(spot: ReplaySpot) {
  const n = spot[14];
  return (
    spot.length === 15 &&
    spot[7] === 2 &&
    n != null &&
    Number.isInteger(n) &&
    n >= 0 &&
    n <= 99
  );
}

// Project the actual box. In Auto the helmet and the skates need not be
// aligned, and even a skater with feet outside the crop can obscure a tag.
function skater(
  spot: ReplaySpot,
  project: (x: number, y: number) => Point | null,
) {
  const [, x, y, w, h] = spot;
  if (!(w > 0 && h > 0)) return;
  const head = project(x, y - h);
  const feet = project(x, y);
  if (!head || !feet) return;
  const body = {
    left: Math.min(head[0], feet[0]),
    top: Math.min(head[1], feet[1]),
    right: Math.max(head[0], feet[0]),
    bottom: Math.max(head[1], feet[1]),
  };
  for (const u of [x - w / 2, x + w / 2]) {
    for (const v of [y - h, y]) {
      const p = project(u, v);
      if (!p) continue;
      body.left = Math.min(body.left, p[0]);
      body.top = Math.min(body.top, p[1]);
      body.right = Math.max(body.right, p[0]);
      body.bottom = Math.max(body.bottom, p[1]);
    }
  }
  const whole = x - w / 2 > 0 && x + w / 2 < 3840 && y - h > 0 && y < 1919;
  return { spot, head, feet, body, whole };
}

// The pointer shares the outline so even a dark team color stays distinct
// from the black plate on the way down to the helmet.
function plate(
  ctx: CanvasRenderingContext2D,
  x: number,
  half: number,
  top: number,
  bottom: number,
  accent?: string,
  below = false,
) {
  const left = x - half,
    right = x + half;
  ctx.beginPath();
  ctx.moveTo(x + 4, bottom);
  if (!below) ctx.lineTo(x, bottom + 4);
  ctx.lineTo(x - 4, bottom);
  ctx.arcTo(left, bottom, left, top, 4);
  ctx.arcTo(left, top, right, top, 4);
  if (below) {
    ctx.lineTo(x - 4, top);
    ctx.lineTo(x, top - 4);
    ctx.lineTo(x + 4, top);
  }
  ctx.arcTo(right, top, right, bottom, 4);
  ctx.arcTo(right, bottom, left, bottom, 4);
  ctx.closePath();
  ctx.fillStyle = "black";
  ctx.fill();
  if (accent !== undefined) {
    ctx.lineJoin = "round";
    ctx.strokeStyle = "white";
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

/** The one spot wearing this print. Two that could be it are neither. */
export function onlyPrint(spots: ReplaySpot[], print: number) {
  const hits = spots.filter(
    (s) =>
      reading(s) &&
      s[14] === printNumber(print) &&
      (!validColor(s[8]) ||
        !validColor(printColor(print)) ||
        s[8] === printColor(print)),
  );
  return hits.length === 1 ? hits[0] : undefined;
}

/** Tag text. A number two players wear also says which sweater. */
export function tagText(spot: ReplaySpot, spots: ReplaySpot[]) {
  const shared = spots.some(
    (o) => o !== spot && reading(o) && o[14] === spot[14] && o[8] !== spot[8],
  );
  return shared && validColor(spot[8])
    ? `#${spot[14]} ${shirtColors[spot[8]]}`
    : `#${spot[14]}`;
}

export function paintShirts(
  ctx: CanvasRenderingContext2D,
  spots: ReplaySpot[],
  view: Camera | null,
  width: number,
  height: number,
  density: number,
  font: string,
  accent: string,
  selected?: ReplaySpot,
  /** The film's true colors by color code, where the game's record has them. */
  kits?: Partial<Record<number, string>>,
): void {
  if (!(width > 0 && height > 0 && density > 0) || !spots.some(reading)) return;
  // The caller already translated to the picture. Keep clearance in CSS
  // pixels so the canvas and the overlaid controls agree at every density.
  const w = width / density,
    h = height / density;
  const project = (x: number, y: number): Point | null => {
    if (!view) return [((x + 0.5) * w) / 3840, ((y + 0.5) * h) / 1920];
    const p = view.project(x, y);
    return p && [p[0] * w, p[1] * h];
  };
  const players = spots
    .map((s) => skater(s, project))
    .filter((p) => p !== undefined);
  const corner = 60 - (ctx.canvas.height - height) / (2 * density);
  const busy: Box[] = [{ left: 0, top: 0, right: 60, bottom: corner }];
  if (selected && view) {
    busy.push({
      left: w - (w <= 560 ? 60 : 164),
      top: 0,
      right: w,
      bottom: corner,
    });
  }
  const unit = Math.max(1 / density, Math.min(1.6, w / 720));
  for (const {
    spot,
    body,
    feet: [x, y],
  } of players) {
    busy.push(body);
    if (!spot[7] || x < 0 || x > w || y < 0 || y > h) continue;
    const rx = (view ? 9 : 6) * unit * (spot === selected ? 1.65 : 1);
    busy.push({
      left: x - rx - 2 * unit,
      right: x + rx + 2 * unit,
      top: y - rx * 0.44 - 2 * unit,
      bottom: y + rx * 0.44 + 2 * unit,
    });
    // Reserve the full hit area even while Pano is playing. Pausing to
    // choose a skater should not move a reading onto a different helmet.
    if (!view && spot[7] === 2 && spot[9] === 1)
      busy.push({
        left: x - targetSize / 2,
        right: x + targetSize / 2,
        top: y - aboveSkates,
        bottom: y - aboveSkates + targetSize,
      });
  }

  // Resolve competing tags in favor of the
  // selection, then the center of the shot, independent of detector order.
  players.sort(
    (a, b) =>
      Number(b.spot === selected) - Number(a.spot === selected) ||
      Math.abs(a.head[0] - w / 2) - Math.abs(b.head[0] - w / 2) ||
      a.head[0] - b.head[0] ||
      a.head[1] - b.head[1],
  );
  const size = w < 720 ? 12 : 14;
  let remaining = Math.min(12, Math.ceil(w / 100));
  ctx.save();
  ctx.scale(density, density);
  ctx.font = `700 ${size}px ${font}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const written = new Set<string>();
  for (const player of players) {
    const { spot, head, feet, body, whole } = player;
    if (
      !whole ||
      !reading(spot) ||
      feet[1] - head[1] < 8 ||
      body.left < 0 ||
      body.right > w ||
      body.bottom > h ||
      players.some((other) => other !== player && intersects(body, other.body))
    )
      continue;
    const focus = spot === selected;
    const text = tagText(spot, spots);
    if (written.has(text)) continue;
    const swatch = validColor(spot[8])
      ? (kits?.[spot[8]] ?? fabric[spot[8]])
      : undefined;
    const offset = swatch ? 6 : 0;
    const half =
      Math.ceil(ctx.measureText(text).width / 2) + (focus ? 7 : 5) + offset;
    const margin = focus ? 4 : 2;
    const plateHeight = size + (focus ? 10 : 6);
    // Follow keeps the selected skater centered. The space above their
    // helmet is frequently occupied by the far side of the rink. Prefer
    // the outside of the double ring there, without covering the skates.
    const below = focus && view && feet[0] > w * 0.3 && feet[0] < w * 0.7;
    for (const under of below ? [true, false] : [false]) {
      const anchor = under ? feet : head;
      const x = Math.round(anchor[0] * density) / density;
      const top = under
        ? Math.ceil(Math.max(body.bottom, feet[1] + 9 * unit) * density) /
            density +
          6 +
          margin
        : Math.floor(body.top * density) / density - 5 - margin - plateHeight;
      const bottom = top + plateHeight;
      const tag = {
        left: x - half - margin,
        top: top - margin - (under ? 4 : 0),
        right: x + half + margin,
        bottom: bottom + margin + (under ? 0 : 3),
      };
      if (
        tag.left < 2 ||
        tag.right > w - 2 ||
        tag.top < 2 ||
        tag.bottom > h - 2 ||
        busy.some((zone) => intersects(tag, zone))
      )
        continue;
      busy.push(tag);
      written.add(text);
      // With one picked, everyone else steps back.
      ctx.globalAlpha = selected && !focus ? 0.55 : 1;
      plate(ctx, x, half, top, bottom, focus ? accent : undefined, under);
      if (swatch) {
        ctx.beginPath();
        ctx.arc(
          x - half + (focus ? 11 : 9),
          (top + bottom) / 2,
          3.75,
          0,
          2 * Math.PI,
        );
        ctx.fillStyle = swatch;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = "white";
        ctx.stroke();
      }
      ctx.fillStyle = focus ? "white" : "#dce2e5";
      ctx.fillText(text, x + offset, (top + bottom) / 2 + 0.5);
      remaining--;
      break;
    }
    if (!remaining) break;
  }
  ctx.restore();
}
