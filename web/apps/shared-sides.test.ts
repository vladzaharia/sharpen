import { expect, it } from "vitest";
import {
  grindSides as grind,
  officeSides as office,
  playerSides,
  rallySides as rally,
} from "../../src/core/player-paths";
import { rallySides } from "./gameday/sides";
import { officeSides } from "./office/sides";
import { strideSides } from "./player/sides";
import { grindSides } from "./sharpening/sides";

it("keeps every side an app can open when its address is shared or opened in the app", () => {
  for (const [opened, shared] of [
    [strideSides(true), playerSides],
    [rallySides, rally],
    [officeSides, office],
    [grindSides, grind],
  ] as const)
    expect(shared).toEqual(expect.arrayContaining(Object.keys(opened)));
});
