export type Box = { left: number; top: number; width: number; height: number };
export type Placement = {
  left: number;
  top: number;
  width: number;
  side: "below" | "above" | "right" | "left" | "dock";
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
  {
    across,
    dialog,
    heading,
    keep = [],
    inset = MARGIN,
    rim = 0,
    slope = 0,
  }: {
    across?: boolean;
    dialog?: Box;
    /** The name of the part the anchor belongs to: kept in sight where there is a choice. */
    heading?: Box;
    /** Other controls of the same act, which stay free where there is a choice. */
    keep?: readonly Box[];
    /** The room a phone's card leaves at its sides. */
    inset?: number;
    /** How far the light's edge reaches past the anchor: the card begins with it. */
    rim?: number;
    /** What a slanted line climbs for each pixel to the right; its box is as high as its far end. */
    slope?: number;
  } = {},
): Placement {
  const dock = !across && area.width <= DOCK_WIDTH;
  const side = dock ? inset : MARGIN;
  const right = area.left + area.width - side;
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
    Math.min(anchor.left + anchor.width, right + side) - seen.left,
  );
  seen.height = Math.max(
    0,
    Math.min(anchor.top + anchor.height, bottom + MARGIN) - seen.top,
  );
  const candidates: Placement[] = [];
  const start = area.left + side;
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
  const left = clamp(anchor.left - rim, start, right - width);
  const middle = clamp(
    anchor.top + (anchor.height - height) / 2,
    area.top + MARGIN,
    lowest,
  );
  const after = (around: Box) => {
    if (around.left + around.width + GAP + width <= right)
      candidates.push({
        left: around.left + around.width + GAP,
        top: middle,
        width,
        side: "right",
      });
  };
  const ahead = (around: Box) => {
    if (around.left - GAP - width >= start)
      candidates.push({
        left: around.left - GAP - width,
        top: middle,
        width,
        side: "left",
      });
  };
  /** How far under its box's top a slanted line runs at its highest below a card at `x`. */
  const drop = (box: Box, x: number) =>
    slope * Math.max(0, box.left + box.width - x - width);
  const before = (around: Box, x = left) => {
    // A target scrolled below the room would otherwise take the card with it.
    const top = Math.min(around.top + drop(around, x) - GAP - height, lowest);
    if (top >= area.top + MARGIN)
      candidates.push({ left: x, top, width, side: "above" });
  };
  // Keep a form's fields and Save action together. Prefer space outside
  // the dialog, then the area above its target if the form fills the screen.
  if (dialog) {
    after(dialog);
    ahead(dialog);
    before(dialog);
    before(anchor);
  }
  const under = anchor.top + anchor.height + GAP;
  if (under <= lowest)
    candidates.push({ left, top: under, width, side: "below" });
  if (!dock) after(anchor);
  if (!dialog) before(anchor);
  if (!dock) ahead(anchor);
  // Right above a slanted line, beside what stays free, rather than above all of it.
  if (slope && !dialog)
    for (const box of keep)
      for (const x of [box.left + box.width + GAP, box.left - GAP - width])
        if (x >= start && x + width <= right) before(anchor, x);
  // Past what is kept free, where that stands next to the anchor.
  if (keep.length && !dialog) {
    const all = [anchor, ...keep];
    const top = Math.min(...all.map((box) => box.top));
    const end = Math.max(...all.map((box) => box.top + box.height));
    before({ ...anchor, top, height: end - top });
    if (end + GAP <= lowest)
      candidates.push({ left, top: end + GAP, width, side: "below" });
  }
  candidates.push(
    { left: right - width, top: lowest, width, side: "dock" },
    { left: right - width, top: area.top + MARGIN, width, side: "dock" },
  );
  const covered = (p: Placement) => {
    const under = p.side === "above" ? drop(seen, p.left) : 0;
    return overlap(
      { left: p.left, top: p.top, width: p.width, height },
      {
        top: seen.top + under - GAP,
        left: seen.left - GAP,
        width: seen.width + 2 * GAP,
        height: seen.height - under + 2 * GAP,
      },
    );
  };
  // The anchor comes first, however large the heading it leaves uncovered.
  const cost = (p: Placement) =>
    covered(p) * 1000 +
    keep.reduce(
      (sum, box) =>
        sum +
        overlap({ left: p.left, top: p.top, width: p.width, height }, box),
      0,
    ) *
      30 +
    (heading
      ? overlap({ left: p.left, top: p.top, width: p.width, height }, heading)
      : 0);
  const best = candidates.reduce((best, next) =>
    cost(next) < cost(best) ? next : best,
  );
  const top = area.top + MARGIN;
  const room = Math.max(0, bottom - top);
  if (!covered(best) && height <= room) return best;

  // A phone with enlarged text may have room for only part of the coach.
  // Keep the highlighted action operable while the person reads the step.
  const above = seen.top - GAP - top;
  const below = bottom - seen.top - seen.height - GAP;
  const most = Math.max(above, below);
  const maxHeight = Math.min(room, most >= 48 && covered(best) ? most : room);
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

/** From this height the title and the buttons of a card both fit, with text at twice its size. */
export const LEAST = 128;
/** How much of a target stays in sight above a card that needs its room. */
const SEEN = 56;

/** How much further up a target must go for the card under it to hold its title, one line
 * of its words and its buttons. */
export const pastOf = (
  placed: Placement,
  anchor: Box,
  height: number,
  least = 0,
) =>
  placed.maxHeight !== undefined &&
  placed.maxHeight < Math.max(LEAST, least) &&
  placed.top >= anchor.top + anchor.height
    ? Math.max(
        0,
        Math.min(Math.ceil(height - placed.maxHeight), anchor.height - SEEN),
      )
    : 0;

/** A limited card keeps one line of its words: it takes the rest of the room from the target,
 * growing away from the screen edge it stands on. */
export function withLine(
  placed: Placement,
  least: number,
  anchor: Box,
): Placement {
  if (placed.maxHeight === undefined || placed.maxHeight >= least)
    return placed;
  const under = placed.top > anchor.top;
  return {
    ...placed,
    top: under ? placed.top - (least - placed.maxHeight) : placed.top,
    maxHeight: least,
  };
}
