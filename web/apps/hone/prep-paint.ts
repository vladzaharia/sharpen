import type { Paint } from "../../../packages/ui/src/paint";
import { isColor } from "../../../packages/ui/src/palette";

/** A club stands in its own color and its words are light or black on it. One
 * without a color stands on plain steel. */
export const paintOf = (color?: string): Paint =>
  isColor(color) ? { team: color } : "steel";
