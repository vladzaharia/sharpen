import { volumes } from "../../packages/ui/src/tokens.ts";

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

/** The dark of icons, marks and artwork. */
export const APP_INK = "#101214";
/** What a page of this app stands on, from its launch image to its status bar. */
export const appGround = (app: Product) =>
  volumes[app === "dashboard" ? "calm" : "loud"].neutrals.ground;
export const APP_SNOW = "#f3f7f8";
export const APP_ACCENT = "#c9fa3d";
const SHARPEN_ACCENTS = { ink: "#638000", snow: APP_ACCENT } as const;

/** Each app keeps its own mark, independent of control colors. */
export const APP_MARK_ACCENTS = {
  launcher: SHARPEN_ACCENTS,
  auth: { ink: "#c04c00", snow: "#ff941a" },
  player: { ink: "#007bca", snow: "#14d6ff" },
  gameday: { ink: "#e5233f", snow: "#ff3b51" },
  sharpening: { ink: "#00885c", snow: "#24fa94" },
  dashboard: SHARPEN_ACCENTS,
} as const satisfies Record<Product, { ink: string; snow: string }>;

/** Rally keeps its red pennant and a distinct rose for controls. */
export const APP_DEFAULT_ACCENTS = {
  launcher: APP_MARK_ACCENTS.launcher.snow,
  auth: APP_MARK_ACCENTS.auth.snow,
  player: APP_MARK_ACCENTS.player.snow,
  gameday: "#ff5064",
  sharpening: APP_MARK_ACCENTS.sharpening.snow,
  dashboard: APP_MARK_ACCENTS.dashboard.snow,
} as const satisfies Record<Product, string>;

/** Apps, guides and the homepage share the same product colors. */
export const interfaceMarkPath = (
  app: Product = "launcher",
  variant: "ink" | "snow" = "ink",
) => `/app-icons/${app}/${variant}.svg`;
