import type { TourDescriptor } from "../tours";

export const RALLY_PAGES = {
  "/apps/gameday": [
    "apps/gameday/home.tsx",
    "apps/gameday/home-game.tsx",
    "apps/gameday/steps.tsx",
  ],
  "/apps/gameday/$gameId": [
    "apps/gameday/steps.tsx",
    "apps/gameday/frame.tsx",
    "apps/gameday/alerts.tsx",
    "apps/gameday/roll-call.tsx",
    "apps/gameday/result.tsx",
  ],
} as const;

export const RALLY_TOURS: readonly TourDescriptor[] = [];
