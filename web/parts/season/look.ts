import type { Paint } from "../../../packages/ui/src/paint";
import { contrast, mix } from "../../../packages/ui/src/palette";
import type { MyTeam } from "../../apps/player/api";
import { teamPaint } from "../../apps/player/next/words";

type Colors = { primary: string; secondary: string };
/** What a season is painted with: the field, the block under it, and the bars on that. */
export type Look = {
  hero: Paint;
  foot: Paint;
  goal: string;
  assist: string;
  dark?: Colors;
  light?: Colors;
};
const SNOW = "#f3f7f8";

/** A white or a black trim is no field to stand on. */
function bright({ primary, secondary }: Colors) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) =>
    Number.parseInt(secondary.slice(at, at + 2), 16),
  );
  return (
    Math.max(r, g, b) - Math.min(r, g, b) > 60 &&
    contrast(primary, secondary) >= 4.5
  );
}

/** My own season stands on the bright color of the sweater, another player's on the dark one. */
export function lookOf(
  team: Pick<MyTeam, "color" | "jerseyColors"> | undefined,
  mine: boolean,
): Look {
  const dark = team?.jerseyColors?.home;
  const light = team?.jerseyColors?.away;
  const kits = { dark, light };
  if (dark && bright(dark)) {
    // Each is the ink on the other: the bright one lighter, the dark one darker.
    const strong = {
      team: dark.primary,
      second: mix(dark.secondary, "#ffffff", 0.66),
    };
    const clear = {
      team: dark.secondary,
      second: mix(dark.primary, "#000000", 0.6),
    };
    return mine
      ? {
          hero: clear,
          foot: strong,
          goal: dark.secondary,
          assist: SNOW,
          ...kits,
        }
      : {
          hero: strong,
          foot: clear,
          goal: "var(--ink)",
          assist: "#fff",
          ...kits,
        };
  }
  const paint = teamPaint(team?.color);
  if (typeof paint === "string")
    return {
      hero: paint,
      foot: "black",
      goal: "var(--accent)",
      assist: SNOW,
      ...kits,
    };
  return {
    hero: paint,
    foot: { ...paint, deep: true },
    goal: "var(--ink)",
    assist: "color-mix(in srgb, var(--ink) 55%, var(--block))",
    ...kits,
  };
}
