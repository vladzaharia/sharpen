// The part of a picture that is really seen: below the title band's slant,
// above the slant over the row of ways, and left of the page's side column.
// Both the view from above and the 3D view ask here.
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
