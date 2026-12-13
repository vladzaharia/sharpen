import type { TourDescriptor } from "../tours";

export const STRIDE_PAGES = {
  "/apps/player/profile": ["apps/player/profile-identity.tsx"],
  "/apps/player/settings": ["apps/player/settings.tsx"],
} as const;

export const STRIDE_TOURS: readonly TourDescriptor[] = [
  {
    id: "strideMessages",
    module: "team",
    surface: "player",
    label: "Set reminders",
    ranks: ["member"],
    version: 1,
    where: "/apps/player/profile",
    steps: [
      {
        route: "/apps/player/profile",
        anchor: "player-settings-link",
        kind: "point",
        title: "Open settings",
        body: "Choose which game messages you want.",
      },
      {
        route: "/apps/player/settings",
        anchor: "player-messages",
        kind: "do",
        title: "Open messages",
        body: "Select this tab to see your reminder choices.",
      },
      {
        route: "/apps/player/settings",
        anchor: "player-reminders",
        kind: "point",
        title: "Essentials",
        body: "Keep lineup, change and cancellation messages.",
      },
      {
        route: "/apps/player/settings",
        anchor: "player-sub-requests",
        kind: "point",
        title: "Sub requests",
        body: "Choose who can ask you to sub.",
      },
    ],
  },
];
