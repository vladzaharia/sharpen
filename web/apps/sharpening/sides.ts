import { routePaths } from "../../routes";
import { type Sides, sidePart } from "../../shell/area";

/** What Grind draws beside a page. */
export const grindSides: Sides = {
  find: {
    title: "Find player",
    Side: sidePart(async () => (await import("./scan-tasks")).FindBeside),
    with: routePaths.scan,
  },
};
