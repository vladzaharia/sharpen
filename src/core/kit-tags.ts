import { publicUrl } from "../hosts.ts";
import { playerPaths } from "./player-paths.ts";

export const KIT_SHEET = "/docs/player/stride-tags.pdf";
export const kitLabels = { bag: "Pack my bag", rink: "At the rink" } as const;
export type KitKind = keyof typeof kitLabels;

/** A tag can be shared by the whole team. Only a signed-in lookup selects the game. */
export const kitLink = (kind: KitKind, origin: string) =>
  new URL(publicUrl(`${playerPaths.schedule}?kit=${kind}`, origin), origin)
    .href;
