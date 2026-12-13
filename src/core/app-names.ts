/** What each app is called. No server imports, so the client can read it. */
export const APP_NAMES = {
  player: "Stride",
  gameday: "Rally",
  sharpening: "Grind",
  dashboard: "Front Office",
} as const;

export type AppId = keyof typeof APP_NAMES;
/** Home and Auth have their own marks without being switcher destinations. */
export type Product = AppId | "launcher" | "auth";
export const appMarkPath = (app: AppId) => `/app-icons/${app}/mark.svg`;

/** Installed apps and the shared header use the same ink as the phone status bar. */
export const APP_THEME = "#101214";
export const APP_BACKGROUND = APP_THEME;
export const APP_SNOW = "#f3f7f8";
export const APP_ACCENT = "#c9fa3d";
const SHARPEN_ACCENTS = { ink: "#638000", snow: APP_ACCENT } as const;

/** Each app keeps its own mark, independent of control colors. */
export const APP_MARK_ACCENTS = {
  launcher: SHARPEN_ACCENTS,
  auth: { ink: "#c04c00", snow: "#ff873d" },
  player: { ink: "#007bca", snow: "#55c8ff" },
  gameday: { ink: "#e5233f", snow: "#ff3b51" },
  sharpening: { ink: "#00885c", snow: "#36e496" },
  dashboard: SHARPEN_ACCENTS,
} as const satisfies Record<Product, { ink: string; snow: string }>;

/** Rally's pennant stays vivid. Give its controls a quieter shade. */
export const APP_DEFAULT_ACCENTS = {
  launcher: APP_MARK_ACCENTS.launcher.snow,
  auth: APP_MARK_ACCENTS.auth.snow,
  player: APP_MARK_ACCENTS.player.snow,
  gameday: "#ed6771",
  sharpening: APP_MARK_ACCENTS.sharpening.snow,
  dashboard: APP_MARK_ACCENTS.dashboard.snow,
} as const satisfies Record<Product, string>;

/** Apps and guides share the product colors. The homepage keeps appMarkPath. */
export const interfaceMarkPath = (
  app: Product = "launcher",
  variant: "ink" | "snow" = "ink",
) => `/app-icons/${app}/${variant}.svg`;
