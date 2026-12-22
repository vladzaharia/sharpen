import type { Volume } from "../../packages/ui/src/tokens.ts";
import type { Product } from "../core/app-names.ts";

/** How loud a page starts, from its app, its internal path and what follows it.
 * The Worker and the router both ask here, so the first paint is the last. */
export function volumeOf(app: Product, path: string, search = ""): Volume {
  // A trip keeps the address of the setting that it was.
  if (
    app === "player" &&
    /\/settings\/?$/.test(path) &&
    /[?&]preference=trips(?:[.&]|$)/.test(search)
  )
    return "loud";
  if (app === "dashboard" || /\/(?:settings|setup|platform)(?:\/|$)/.test(path))
    return "calm";
  return app === "sharpening" ? "working" : "loud";
}
