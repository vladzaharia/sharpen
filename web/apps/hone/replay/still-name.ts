import { clipStill, highlightStill } from "../film/stills";
import type { Jump } from "./timeline";
import type { Desk } from "./use-desk";

/** The name of the picture of something that happened, if it has one. */
export function stillName(
  entry: Jump,
  id: string,
  highlights: Desk["highlights"],
) {
  if (entry.moment) {
    const { clip, stills } = entry.moment;
    return clip ? clipStill({ id: clip, stills }).picture : undefined;
  }
  const at = entry.highlight ? highlights?.indexOf(entry.highlight) : -1;
  return at !== undefined && at >= 0
    ? highlightStill(id, at).picture
    : undefined;
}
