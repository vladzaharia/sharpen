import { useLayoutEffect } from "react";
import { entryApp } from "../src/core/sweater";
import {
  type Product,
  palette,
  type Theme,
  themeColor,
} from "../src/core/theme";
import { internalPath } from "../src/hosts";

function applyPalette(app: Product, fill: string) {
  const root = document.documentElement;
  const colors = palette(fill);
  root.dataset.product = app;
  for (const [token, value] of Object.entries(colors))
    root.style.setProperty(`--palette${token.slice(1)}`, value);
}

/** Portals and native dialogs also need the current palette. A removed
 * header must not leave a team's color behind on an access or loading page. */
export function useProductTheme(
  app: Product,
  team?: string,
  choice: Theme = "app",
) {
  const fill = themeColor(app, choice, team);
  useLayoutEffect(() => {
    applyPalette(app, fill);
    return () => {
      const current =
        entryApp(internalPath(new URL(location.href)) + location.search) ??
        "launcher";
      applyPalette(current, themeColor(current, choice));
    };
  }, [app, fill, choice]);
}
