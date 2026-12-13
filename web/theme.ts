import { useEffect, useLayoutEffect, useState } from "react";
import { entryApp } from "../src/core/sweater";
import {
  type Product,
  palette,
  readTheme,
  type Theme,
  themeColor,
  themeCookie,
} from "../src/core/theme";
import { internalPath } from "../src/hosts";

// Embedded browsers can reject cookies or silently ignore writes. Keep
// just the preference in that window, including across route changes.
let temporary: Theme | undefined;
function readPreference(): Theme {
  if (temporary) return temporary;
  try {
    return readTheme(document.cookie);
  } catch {
    return "app";
  }
}

function savePreference(theme: Theme) {
  temporary = undefined;
  try {
    // biome-ignore lint/suspicious/noDocumentCookie: Safari lacks the Cookie Store API.
    document.cookie = themeCookie(theme, new URL(location.href));
    if (readTheme(document.cookie) === theme) return;
  } catch {}
  temporary = theme;
}

function applyPalette(app: Product, fill: string) {
  const root = document.documentElement;
  const colors = palette(fill);
  root.dataset.product = app;
  root.toggleAttribute("data-dark-fill", colors["--primary-ink"] === "#fff");
  for (const [token, value] of Object.entries(colors))
    root.style.setProperty(`--palette${token.slice(1)}`, value);
}

/** Apply the preference before the first product screen can paint, and
 * clear all team-specific colors while a new workspace is being checked. */
export function resetTheme() {
  const url = new URL(location.href);
  const app = entryApp(internalPath(url) + url.search) ?? "launcher";
  applyPalette(app, themeColor(app, readPreference()));
}

export type ProductTheme = ReturnType<typeof useProductTheme>;
export function useProductTheme(app: Product, activeTeam?: string) {
  const [saved, setSaved] = useState(readPreference);
  const [preview, setPreview] = useState<Theme>();
  const [differentClub, setDifferentClub] = useState(false);
  const team = differentClub ? undefined : activeTeam;
  const choice = preview ?? saved;
  const fill = themeColor(app, choice, team);
  useLayoutEffect(() => {
    applyPalette(app, fill);
  }, [app, fill]);
  useLayoutEffect(() => resetTheme, []);
  useEffect(() => {
    const refresh = () => setSaved(readPreference());
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  return {
    app,
    team,
    choice,
    setPreview,
    setDifferentClub,
    save() {
      savePreference(choice);
      setSaved(choice);
    },
  };
}
