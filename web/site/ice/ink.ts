import {
  APP_ACCENT,
  APP_SNOW,
  APP_THEME,
} from "../../../src/core/app-names.ts";

// Preserve the geometry of the Rinkside drawings. Map the old inks once
// here so Guides, the public page and the motion viewer all use one edition.
const inks: Record<string, string> = {
  "#169b88": APP_ACCENT,
  "#7fd3c2": APP_ACCENT,
  "#0b6e60": "#638000",
  "#f2f5f4": APP_SNOW,
  "#0f161c": APP_THEME,
  "#1f262e": "#222629",
  "#171d23": "#181b1e",
  "#2c353f": "#303539",
};
export const ink = (source: string) =>
  source.replace(
    /#[a-f0-9]{6}\b/gi,
    (value) => inks[value.toLowerCase()] ?? value,
  );
