export type Box = { left: number; top: number; width: number; height: number };
export type Placement = {
  left: number;
  top: number;
  width: number;
  side: "below" | "above" | "right" | "left" | "dock";
  /** Where the arrow meets the card's edge, from its left; absent when docked or beside. */
  arrow?: number;
  /** When the card cannot fit beside a control, allow it to scroll. */
  maxHeight?: number;
};

const MARGIN = 12;
const GAP = 14;
const CARD = 288;
/** At or below this width the card docks to the top or bottom edge, as on a phone. */
export const DOCK_WIDTH = 600;

function overlap(a: Box, b: Box) {
  const w =
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h =
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}
const clamp = (value: number, low: number, high: number) =>
  Math.min(Math.max(value, low), Math.max(low, high));

/**
 * Where the coach card goes. `area` is the room the card may use: the viewport above the toast
 * lane. The card never leaves it, is never wider than it, and covers the anchor only when no
 * place avoids it, then as little as possible.
 */
export function placeCard(
  area: Box,
  anchor: Box,
  height: number,
  preferredWidth = CARD,
): Placement {
  const right = area.left + area.width - MARGIN;
  const bottom = area.top + area.height - MARGIN;
  // A card taller than the room keeps its top on screen; it scrolls inside.
  const lowest = Math.max(area.top + MARGIN, bottom - height);
  // Only the part of the anchor on screen matters.
  const seen: Box = {
    left: Math.max(anchor.left, area.left),
    top: Math.max(anchor.top, area.top),
    width: 0,
    height: 0,
  };
  seen.width = Math.max(
    0,
    Math.min(anchor.left + anchor.width, right + MARGIN) - seen.left,
  );
  seen.height = Math.max(
    0,
    Math.min(anchor.top + anchor.height, bottom + MARGIN) - seen.top,
  );
  const candidates: Placement[] = [];
  if (area.width <= DOCK_WIDTH) {
    const width = area.width - 2 * MARGIN;
    const left = area.left + MARGIN;
    // Keep a small popover close enough to point at a phone control. Cap
    // the height only when neither complete side fits.
    const below = anchor.top + anchor.height + GAP;
    const above = anchor.top - GAP - height;
    const arrow = clamp(anchor.left + anchor.width / 2 - left, 16, width - 16);
    if (below <= lowest)
      candidates.push({ left, top: below, width, side: "below", arrow });
    if (above >= area.top + MARGIN)
      candidates.push({ left, top: above, width, side: "above", arrow });
    candidates.push(
      { left, top: lowest, width, side: "dock" },
      { left, top: area.top + MARGIN, width, side: "dock" },
    );
  } else {
    const width = Math.min(preferredWidth, area.width - 2 * MARGIN);
    const left = clamp(
      anchor.left + anchor.width - width,
      area.left + MARGIN,
      right - width,
    );
    const arrow = clamp(anchor.left + anchor.width / 2 - left, 16, width - 16);
    const middle = clamp(anchor.top, area.top + MARGIN, lowest);
    const below = anchor.top + anchor.height + GAP;
    const above = anchor.top - GAP - height;
    if (below <= lowest)
      candidates.push({ left, top: below, width, side: "below", arrow });
    if (above >= area.top + MARGIN)
      candidates.push({ left, top: above, width, side: "above", arrow });
    if (anchor.left + anchor.width + GAP + width <= right)
      candidates.push({
        left: anchor.left + anchor.width + GAP,
        top: middle,
        width,
        side: "right",
      });
    if (anchor.left - GAP - width >= area.left + MARGIN)
      candidates.push({
        left: anchor.left - GAP - width,
        top: middle,
        width,
        side: "left",
      });
    candidates.push(
      { left: right - width, top: lowest, width, side: "dock" },
      { left: right - width, top: area.top + MARGIN, width, side: "dock" },
    );
  }
  const covered = (p: Placement) =>
    overlap(
      { left: p.left, top: p.top, width: p.width, height },
      {
        top: seen.top - GAP,
        left: seen.left - GAP,
        width: seen.width + 2 * GAP,
        height: seen.height + 2 * GAP,
      },
    );
  const best = candidates.reduce((best, next) =>
    covered(next) < covered(best) ? next : best,
  );
  const top = area.top + MARGIN;
  const room = Math.max(0, bottom - top);
  if (!covered(best) && height <= room) return best;

  // A phone with enlarged text may have room for only part of the coach.
  // Keep the highlighted action operable while the person reads the step.
  const above = seen.top - GAP - top;
  const below = bottom - seen.top - seen.height - GAP;
  const side = Math.max(above, below);
  const maxHeight = Math.min(room, side >= 48 && covered(best) ? side : room);
  return {
    left: best.left,
    top: below >= above ? bottom - maxHeight : top,
    width: best.width,
    side: "dock",
    maxHeight,
  };
}
