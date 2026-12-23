import { lazyRouteComponent } from "@tanstack/react-router";
import type { Sides } from "../../shell/area";

/** What opens beside a page of Rally. */
export const rallySides: Sides = {
  rink: {
    title: "Rink guide",
    paint: "accent",
    Side: lazyRouteComponent(() => import("./rinks"), "RinkBeside"),
  },
};
