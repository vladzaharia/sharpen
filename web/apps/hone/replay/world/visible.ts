// The part of a picture that is really seen: below the title band's slant,
// above the slant over the row of ways, and left of the page's side column.
// Both the view from above and the 3D view ask here.
import type { XY } from "../../../../../src/team/coaching/record/form";
import type { Box } from "./seen";

/** How far the slants reach in from the top and bottom, and the column from
 * the right, in pixels. */
export type Safe = { x: number; y: number };
type Stage = { w: number; h: number };

const part = (x: number, w: number) => Math.min(1, Math.max(0, x / w));

/** Whether all of the box is seen. Both slants rise to the right. */
export function whole(box: Box, { w, h }: Stage, safe: Safe): boolean {
  const right = box.x + box.w;
  return (
    box.x >= 0 &&
    right <= w - safe.x &&
    box.y >= safe.y * (1 - part(box.x, w)) &&
    box.y + box.h <= h - safe.y * part(right, w)
  );
}

/** The least change that brings every box wholly into what is seen: their
 * places drawn together about the middle by `k`, then moved by `dx`, `dy`.
 * Their own sizes are left as they are. */
export function keep(boxes: Box[], stage: Stage, safe: Safe) {
  const { w, h } = stage;
  const near = (lo: number, hi: number) =>
    lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, 0));
  for (let k = 1; ; k = Math.round((k - 0.05) * 100) / 100) {
    const at = boxes.map((box) => ({
      ...box,
      x: w / 2 + (box.x + box.w / 2 - w / 2) * k - box.w / 2,
      y: h / 2 + (box.y + box.h / 2 - h / 2) * k - box.h / 2,
    }));
    const left = Math.max(...at.map((b) => -b.x));
    const right = Math.min(...at.map((b) => w - safe.x - b.x - b.w));
    const dx = near(left, right);
    const top = Math.max(
      ...at.map((b) => safe.y * (1 - part(b.x + dx, w)) - b.y),
    );
    const bottom = Math.min(
      ...at.map((b) => h - safe.y * part(b.x + dx + b.w, w) - b.y - b.h),
    );
    // Far enough together, or as far as it goes.
    if (!at.length) return { k: 1, dx: 0, dy: 0 };
    if ((left <= right + 0.5 && top <= bottom + 0.5) || k <= 0.5)
      return { k, dx, dy: near(top, bottom) };
  }
}

type Point = { x: number; y: number };
export type Line = [Point, Point];
// The segment and box only intersect if their projections overlap on both
// screen axes and on the perpendicular to the line. Leave room for its stroke.
function crosses(box: Box, [a, b]: Line) {
  const x = box.x + box.w / 2,
    y = box.y + box.h / 2;
  const dx = (b.x - a.x) / 2,
    dy = (b.y - a.y) / 2;
  const ox = x - a.x - dx,
    oy = y - a.y - dy;
  const w = box.w / 2 + 4,
    h = box.h / 2 + 4;
  return (
    Math.abs(ox) <= w + Math.abs(dx) &&
    Math.abs(oy) <= h + Math.abs(dy) &&
    Math.abs(ox * dy - oy * dx) <= w * Math.abs(dy) + h * Math.abs(dx)
  );
}

export function clear(at: Box, taken: Box[], lines: Line[]) {
  return (
    taken.every(
      (b) =>
        at.x >= b.x + b.w ||
        at.x + at.w <= b.x ||
        at.y >= b.y + b.h ||
        at.y + at.h <= b.y,
    ) && lines.every((line) => !crosses(at, line))
  );
}

/** Place a measurement right by the corresponding sweater, or omit it. */
export function place(
  [x, y]: XY,
  { w, h }: Stage,
  sweater: number,
  stage: Stage,
  taken: Box[],
  lines: Line[],
) {
  const side = sweater / 2 + 3 + w / 2;
  const down = sweater / 2 + 3 + h / 2;
  const tries: XY[] = [
    [side, 0],
    [-side, 0],
    [0, down],
    [0, -down],
    [side, down],
    [-side, down],
    [side, -down],
    [-side, -down],
  ];
  for (const [dx, dy] of tries) {
    const box = {
      x: Math.min(stage.w - w, Math.max(0, x + dx - w / 2)),
      y: Math.min(stage.h - h, Math.max(0, y + dy - h / 2)),
      w,
      h,
    };
    if (clear(box, taken, lines)) return box;
  }
}
