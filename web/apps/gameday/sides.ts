import { type Sides, sidePart } from "../../shell/area";

const rink = sidePart(async () => (await import("./rinks")).RinkBeside);

/** What opens beside a page of Rally. */
export const rallySides: Sides = {
  rink: { title: "Rink guide", paint: "accent", Side: rink },
};
