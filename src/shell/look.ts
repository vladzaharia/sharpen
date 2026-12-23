import { type Volume, volumes } from "../../packages/ui/src/tokens.ts";
import type { Product } from "../core/app-names.ts";
import { isEdition } from "../core/editions.ts";
import {
  productPalette,
  type Shown,
  startingTeam,
  type TeamPalette,
  type Theme,
  themeOf,
} from "../core/theme.ts";

/** What the document says about itself before a style is read. `team` is null
 * where there is none, and missing until somebody knows. */
export function pageLook(
  app: Product,
  volume: Volume,
  shown: Shown,
  team?: TeamPalette | null,
) {
  const theme = themeOf(shown);
  const dress = typeof shown === "string" ? undefined : shown;
  const scheme = dress?.scheme ?? (theme === "team-light" ? "light" : "dark");
  const palette = productPalette(
    app,
    theme,
    team === undefined ? startingTeam(theme) : (team ?? undefined),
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
      // A special theme, the field its reader wants, and a holiday's edges.
      ...(isEdition(theme) && {
        "data-worn": theme,
        "data-worn-scheme": scheme,
      }),
      ...(dress?.day && { "data-th-day": dress.day }),
    } as {
      "data-app": Product;
      "data-volume": Volume;
      "data-theme": Theme;
      "data-scheme"?: "light" | "dark";
      "data-worn"?: Theme;
      "data-worn-scheme"?: "light" | "dark";
      "data-th-day"?: "first" | "last";
    },
    ground: themed ?? volumes[volume].neutrals.ground,
    /** Light words on the app's own field. */
    darkFill: palette["--primary-ink"] === "#fff",
  };
}
