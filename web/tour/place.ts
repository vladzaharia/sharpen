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
/** With less room the buttons need their own row. */
export const ACROSS_MIN = 380;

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
  { across, dialog }: { across?: boolean; dialog?: Box } = {},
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
  const dock = !across && area.width <= DOCK_WIDTH;
  const start = area.left + MARGIN;
  const spans = right - start;
  // With the controls alongside the text, a shorter line can make room
  // beside an action when the app has a fixed footer in landscape.
  const beside =
    Math.max(anchor.left - start, right - anchor.left - anchor.width) - GAP;
  // A fixed header and footer can leave too little vertical space even
  // for the horizontal layout. Fit a stacked card beside the field instead.
  const stackBeside =
    area.height >= 190 &&
    beside >= 300 &&
    Math.max(anchor.top - area.top, bottom - anchor.top - anchor.height) < 120;
  const width = dock
    ? spans
    : Math.min(
        preferredWidth,
        spans,
        across && (beside >= ACROSS_MIN || stackBeside) ? beside : spans,
      );
  const left = clamp(anchor.left + anchor.width - width, start, right - width);
  const arrow = clamp(anchor.left + anchor.width / 2 - left, 16, width - 16);
  const middle = clamp(
    anchor.top + (anchor.height - height) / 2,
    area.top + MARGIN,
    lowest,
  );
  const sides = (around: Box) => {
    if (around.left + around.width + GAP + width <= right)
      candidates.push({
        left: around.left + around.width + GAP,
        top: middle,
        width,
        side: "right",
      });
    if (around.left - GAP - width >= start)
      candidates.push({
        left: around.left - GAP - width,
        top: middle,
        width,
        side: "left",
      });
  };
  const before = (around: Box) => {
    // A target scrolled below the room would otherwise take the card with it.
    const top = Math.min(around.top - GAP - height, lowest);
    if (top >= area.top + MARGIN)
      candidates.push({ left, top, width, side: "above", arrow });
  };
  // Keep a form's fields and Save action together. Prefer space outside
  // the dialog, then the area above its target if the form fills the screen.
  if (dialog) {
    sides(dialog);
    before(dialog);
    before(anchor);
  }
  const after = anchor.top + anchor.height + GAP;
  if (after <= lowest)
    candidates.push({ left, top: after, width, side: "below", arrow });
  if (!dialog) before(anchor);
  if (!dock) sides(anchor);
  candidates.push(
    { left: right - width, top: lowest, width, side: "dock" },
    { left: right - width, top: area.top + MARGIN, width, side: "dock" },
  );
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

/** How much lower a target must start for a card limited above it to show all its words. */
export const shortOf = (placed: Placement, anchor: Box, height: number) =>
  placed.maxHeight !== undefined && placed.top + placed.maxHeight <= anchor.top
    ? Math.ceil(height - placed.maxHeight)
    : 0;
