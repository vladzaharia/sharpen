import type { Paint } from "../../../packages/ui/src/paint";
import {
  contrast,
  isColor,
  mix,
  readable,
} from "../../../packages/ui/src/palette";

const BLACK = "#000000";
const WHITE = "#ffffff";
/** Black on a club's field: well over 4.5, so its quiet words are read too. */
const FIELD = 6;

/** A club's color as bright as black words need it. The hue stays: a dark one
 * is turned up first, and only what is still too dark takes white. */
export function bright(color: string) {
  if (contrast(color, BLACK) >= FIELD) return color;
  const top = Math.max(
    ...[1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16)),
  );
  if (!top) return readable(color, BLACK, WHITE, FIELD);
  // Away from black by a negative step is the same color with more light.
  const lit = (by: number) => mix(color, BLACK, 1 - by);
  const most = 255 / top;
  if (contrast(lit(most), BLACK) < FIELD)
    return readable(lit(most), BLACK, WHITE, FIELD);
  let from = 1;
  let to = most;
  for (let step = 0; step < 9; step++) {
    const at = (from + to) / 2;
    if (contrast(lit(at), BLACK) >= FIELD) to = at;
    else from = at;
  }
  return lit(to);
}

/** A club without a color of its own stands on plain steel. */
export const paintOf = (color?: string): Paint =>
  isColor(color) ? { team: bright(color) } : "steel";
