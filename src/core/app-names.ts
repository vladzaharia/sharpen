/** What each app is called. No server imports, so the client can read it. */
export const APP_NAMES = {
  player: "Stride",
  gameday: "Rally",
  sharpening: "Grind",
  dashboard: "Front Office",
} as const;

export type AppId = keyof typeof APP_NAMES;
export const appMarkPath = (app: AppId) => `/app-icons/${app}/mark.svg`;

/** Installed apps and the shared header use the same ink as the phone status bar. */
export const APP_THEME = "#131619";
export const APP_BACKGROUND = "#f4f5ef";
export const APP_SNOW = "#fcfdf8";
export const APP_ACCENT = "#ff693e";

/** Mark accents only. Pair the deeper shade with ink on light surfaces,
 * the brighter shade with snow on dark ones. Controls keep Sharpen's colour. */
export const APP_MARK_ACCENTS = {
  launcher: { ink: APP_ACCENT, snow: APP_ACCENT },
  player: { ink: "#007bca", snow: "#55c8ff" },
  gameday: { ink: "#e5233f", snow: "#ff3b51" },
  sharpening: { ink: "#00885c", snow: "#36e496" },
  dashboard: { ink: "#ad7700", snow: "#ffd335" },
} as const satisfies Record<AppId | "launcher", { ink: string; snow: string }>;

/** The original mark above stays on the public site and in the guides. */
export const interfaceMarkPath = (
  app: AppId | "launcher" = "launcher",
  variant: "ink" | "snow" = "ink",
) => `/app-icons/${app}/${variant}.svg`;
