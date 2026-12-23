import type { Volume } from "../../packages/ui/src/tokens.ts";
import type { Product } from "../core/app-names.ts";
import { playerPaths } from "../core/player-paths.ts";

/** How loud a page starts, from its app and its internal path, with its query.
 * The Worker and the router both ask here, so the first paint is the last. */
export function volumeOf(app: Product, path: string): Volume {
  const [page = "", query] = path.split("?", 2);
  // Settings are a calm sheet over Next or Rally's first page, which stay loud.
  if (
    (app === "player" && page === playerPaths.settings) ||
    (app === "gameday" && page === "/apps/gameday/team/settings")
  )
    return "loud";
  const office = app === "dashboard";
  // The credits are a loud page, though their address is one of Settings.
  if (!office && new URLSearchParams(query).get("tab") === "extra-usage")
    return "loud";
  if (office || /\/(?:settings|setup|platform)(?:\/|$)/.test(page))
    return "calm";
  return app === "sharpening" ? "working" : "loud";
}
