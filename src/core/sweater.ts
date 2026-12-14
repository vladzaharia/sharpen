import { ownerOf } from "../hosts.ts";
import type { PlayerIdentity } from "../player/registration.ts";
import { type AppId, interfaceMarkPath, type Product } from "./app-names.ts";

export function entryApp(path: string): AppId | undefined {
  const role = ownerOf(path);
  if (role === "admin") return "dashboard";
  if (role === "player" || role === "gameday" || role === "sharpening")
    return role;
}

/** Keep the clip and pattern local for WebKit. The fabric travels with the
 * sleeves so a slow sprite leaves the destination crest on its own. */
export const SWEATER = "/entry/sweater.svg";

export type SweaterProps = {
  app?: Product;
  identity?: PlayerIdentity;
  guild?: string;
};

/** Only a registered number turns the sweater around. Server colours are a
 * stable visual cue across Home and Account, independent of membership order. */
export function sweaterFor({ app, guild, identity }: SweaterProps) {
  const number = identity?.number;
  if (!number || !/^\d{1,2}$/.test(number))
    return {
      side: "front",
      kit: "dark",
      mark: interfaceMarkPath(app, "snow"),
    } as const;

  const colours = ["light", "dark", "alternate"] as const;
  const kit = guild ? colours[Number(guild.slice(-6)) % 3] : undefined;
  const words = identity.name.trim().toUpperCase().split(/\s+/);
  const last = words.at(-1) ?? "";
  // Keep very long names legible on the plate. The full name is always beside the action.
  const initials = words.length > 1 ? [words[0], last] : [last];
  const label =
    Array.from(last).length > 14
      ? initials.map((word) => Array.from(word ?? "")[0]).join("")
      : last;
  const count = Array.from(label).length;
  const digits = Array.from(number, (digit, index) => ({
    x: number.length === 1 ? 179 : 127 + index * 104,
    href: `${SWEATER}#digit-${digit}`,
  }));
  return {
    side: "back",
    kit: kit ?? "dark",
    label,
    width: count > 4 ? 170 : undefined,
    digits,
  } as const;
}
