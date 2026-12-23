import sheets from "../../web/generated/themes.json" with { type: "json" };

/** A special theme is dressed only once its files are on disk: the build lists
 * what it found under `web/themes/`. A test of the calendar fills it. */
export const themeFiles = new Set(Object.keys(sheets));
