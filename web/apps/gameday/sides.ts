import { lazy } from "react";
import type { Sides } from "../../shell/area";

// React's own `lazy`: a route component's suspends by `use`, which fails when a side is pushed.
const rink = lazy(async () => ({
  default: (await import("./rinks")).RinkBeside,
}));

/** What opens beside a page of Rally. */
export const rallySides: Sides = {
  rink: { title: "Rink guide", paint: "accent", Side: rink },
};
