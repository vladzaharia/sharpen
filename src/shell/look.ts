import { type Volume, volumes } from "../../packages/ui/src/tokens.ts";
import type { Product } from "../core/app-names.ts";
import {
  productPalette,
  startingTeam,
  type TeamPalette,
  type Theme,
} from "../core/theme.ts";

/** What the document says about itself before a style is read. `team` is null
 * where there is none, and missing until somebody knows. */
export function pageLook(
  app: Product,
  volume: Volume,
  theme: Theme,
  team?: TeamPalette | null,
) {
  const palette = productPalette(
    app,
    theme,
    team === undefined ? startingTeam : (team ?? undefined),
  );
  const themed = palette["--ground"];
  return {
    attributes: {
      "data-app": app,
      "data-volume": volume,
      "data-theme": theme,
      ...(themed && {
        "data-scheme": theme === "team-light" ? "light" : "dark",
      }),
    } as {
      "data-app": Product;
      "data-volume": Volume;
      "data-theme": Theme;
      "data-scheme"?: "light" | "dark";
    },
    ground: themed ?? volumes[volume].neutrals.ground,
    /** Light words on the app's own field. */
    darkFill: palette["--primary-ink"] === "#fff",
  };
}
