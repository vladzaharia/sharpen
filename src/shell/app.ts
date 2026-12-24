import type { AppId } from "../core/app-names";

export type GroupId =
  | "games"
  | "team"
  | "ice"
  | "sharpening"
  | "training"
  | "settings"
  | "platform";

/** What each app's list of places holds, in the order people read it. */
export const APP_GROUPS: Record<AppId, readonly GroupId[]> = {
  player: ["games", "team", "ice", "training", "settings"],
  gameday: ["games", "team", "ice", "training", "settings"],
  sharpening: ["sharpening", "settings"],
  dashboard: [
    "games",
    "team",
    "sharpening",
    "ice",
    "training",
    "settings",
    "platform",
  ],
};
