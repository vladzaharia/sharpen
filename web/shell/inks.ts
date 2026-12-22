import type { CSSProperties } from "react";
import { ICE } from "../../packages/ui/src/ice";
import { mix } from "../../packages/ui/src/palette";

/** What a drawing of the rink is painted with. */
export const rinkInks = {
  "--ice": ICE.sheet,
  "--on-ice": ICE.ink,
  "--ice-line": ICE.blue,
  "--paint": ICE.crease,
  "--mark": ICE.red,
  "--mesh": ICE.boards,
  "--kick": ICE.open,
  "--glass": mix(ICE.sheet, ICE.ink, 0.1),
} as CSSProperties;
