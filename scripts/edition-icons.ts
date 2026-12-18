import { PRODUCT_NAMES } from "../src/core/app-head.ts";
import type { Product } from "../src/core/app-names.ts";
import { EDITIONS, type Edition } from "../src/core/editions.ts";
import { imageLayers } from "../src/core/icon-layers.ts";
import { holidayArt } from "./holiday-art.ts";

/** Draw one scene for a masked web tile or an opaque, full-bleed iOS asset.
 * Give each layer its own clip so neighboring shapes keep their own edges. */
export function editionDrawing(
  app: Product,
  edition: Edition,
  paths: readonly { accent: boolean; d: string }[],
  rounded = true,
) {
  return imageLayers(
    holidayArt(app, edition, paths),
    rounded,
    `${PRODUCT_NAMES[app]} · ${EDITIONS[edition].label}`,
  );
}
