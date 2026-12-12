import type { AppId } from "../../src/core/app-names";

/** What the launcher preloads for an app; the server decides who gets it. */
export const APP_PRELOAD: Partial<Record<AppId, () => Promise<unknown>>> = {
  sharpening: () => import("./sharpening/scan-setup"),
};
