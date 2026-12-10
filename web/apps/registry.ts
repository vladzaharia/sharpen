import type { AppId } from "./run";

/** What the launcher preloads for an app; the server decides who gets it. */
export const APP_REGISTRY: Record<AppId, { preload?: () => Promise<unknown> }> =
  {
    player: {},
    gameday: {},
    dashboard: {},
    sharpening: {
      preload: () => import("./sharpening/scan-setup"),
    },
  };
