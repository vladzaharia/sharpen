import {
  contrastingInk,
  isColor,
  readable,
} from "../../packages/ui/src/palette.ts";
import { sweaterName } from "../../packages/ui/src/sweater-name.ts";
import { ownerOf } from "../hosts.ts";
import type { PlayerIdentity } from "../player/registration.ts";
import {
  APP_INK,
  APP_SNOW,
  type AppId,
  interfaceMarkPath,
  type Product,
} from "./app-names.ts";
import { cleanMark } from "./clean-mark.ts";
import { type JerseyHint, type JerseyPair, jerseyColors } from "./jerseys.ts";

export function entryApp(path: string): AppId | undefined {
  const role = ownerOf(path);
  if (role === "admin") return "dashboard";
  if (role === "player" || role === "gameday" || role === "sharpening")
    return role;
}

/** Keep the clip local for WebKit. The fabric travels with the
 * sleeves so a slow sprite leaves the destination crest on its own. */
export const SWEATER = "/entry/sweater.svg";

export type SweaterProps = {
  app?: Product;
  identity?: PlayerIdentity;
  guild?: string;
  jersey?: JerseyPair;
};

/** Draw one kit per visit, even when the page rerenders or the shirt turns. */
export function chooseJersey(hint?: JerseyHint, random = Math.random()) {
  const colors = jerseyColors(hint?.jerseyColors);
  return colors?.[hint?.expectedSide ?? (random < 0.5 ? "home" : "away")];
}

export function sweaterStyle(pair?: JerseyPair) {
  if (!isColor(pair?.primary) || !isColor(pair?.secondary)) return;
  return {
    "--sweater-fabric": pair.primary,
    "--accent": pair.secondary,
    "--yoke": pair.secondary,
    "--inverse": pair.primary,
    color: contrastingInk(pair.primary),
  };
}

/** The words of a nameplate: the last name, or the initials of a very long one. */
export function plateName(name: string) {
  const written = name.trim().toUpperCase();
  const last = sweaterName(written);
  // Keep very long names legible on the plate. The full name is always beside the action.
  const initials = written === last ? [last] : [written, last];
  return Array.from(last).length > 14
    ? initials.map((word) => Array.from(word)[0]).join("")
    : last;
}

/** Only a registered number turns the sweater around. Server colours are a
 * stable visual cue across Home and Account, independent of membership order. */
export function sweaterFor({ app, guild, identity, jersey }: SweaterProps) {
  const custom = sweaterStyle(jersey);
  const number = identity?.number;
  if (!number || !/^\d{1,2}$/.test(number)) {
    const ink = custom?.color === "#000" ? APP_INK : APP_SNOW;
    return {
      side: "front",
      kit: custom ? "team" : "dark",
      mark:
        custom && jersey
          ? cleanMark(
              app ?? "launcher",
              ink,
              readable(jersey.secondary, jersey.primary, ink, 3.1),
            )
          : interfaceMarkPath(app, "snow"),
    } as const;
  }

  const colours = ["light", "dark", "alternate"] as const;
  const kit = guild ? colours[Number(guild.slice(-6)) % 3] : undefined;
  const label = plateName(identity.name);
  const count = Array.from(label).length;
  const digits = Array.from(number, (digit, index) => ({
    x: number.length === 1 ? 179 : 127 + index * 104,
    href: `${SWEATER}#digit-${digit}`,
  }));
  return {
    side: "back",
    kit: custom ? "team" : (kit ?? "dark"),
    label,
    width: count > 4 ? 170 : undefined,
    digits,
  } as const;
}
