import type { Volume } from "../../packages/ui/src/tokens.ts";
import type { Product } from "../core/app-names.ts";
import { playerPaths } from "../core/player-paths.ts";

/** How loud a page starts, from its app and its internal path without a query.
 * The Worker and the router both ask here, so the first paint is the last. */
export function volumeOf(app: Product, path: string): Volume {
  // Settings are a calm sheet over Next, which stays loud.
  if (
    (app === "player" && path === playerPaths.settings) ||
    (app === "gameday" && path === "/apps/gameday/team/settings")
  )
    return "loud";
  if (app === "dashboard" || /\/(?:settings|setup|platform)(?:\/|$)/.test(path))
    return "calm";
  return app === "sharpening" ? "working" : "loud";
}
