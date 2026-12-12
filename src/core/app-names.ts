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

/** The original mark above stays on the public site and in the guides. */
export const interfaceMarkPath = (
  app: AppId | "launcher" = "launcher",
  variant: "ink" | "snow" = "ink",
) => `/app-icons/${app}/${variant}.svg`;
