import type { TourDescriptor, TourStep } from "../tours";

export const RALLY_PAGES = {
  "/apps/gameday": [
    "apps/gameday/home.tsx",
    "apps/gameday/roll-call.tsx",
    "apps/gameday/roll-disc.tsx",
    "apps/gameday/home-game.tsx",
    "apps/gameday/home-manage.tsx",
    "apps/gameday/hero.tsx",
    "apps/gameday/game-actions.tsx",
    "apps/gameday/steps.tsx",
  ],
  "/apps/gameday/$gameId": [
    "apps/gameday/steps.tsx",
    "apps/gameday/frame.tsx",
    "apps/gameday/alerts.tsx",
    "apps/gameday/roll-call.tsx",
    "apps/gameday/roll-disc.tsx",
    "apps/gameday/result.tsx",
    "team/result-form.tsx",
  ],
} as const;

const home = "/apps/gameday";
const game = "/apps/gameday/$gameId";
const rally = {
  module: "team",
  surface: "gameday",
  ranks: ["captain", "alternate"],
  version: 1,
} as const;

// During roll call the game board and the dedicated tab share the same list.
function arrivals(route: typeof game | typeof home): TourStep[] {
  return [
    {
      route,
      anchor: "gd-roll-total",
      kind: "point",
      title: "At the rink",
      body: "Count arrivals separately from replies.",
    },
    {
      route,
      anchor: "gd-roll-filter",
      kind: "point",
      title: "Still expected",
      body: "Filter to players without a mark.",
    },
    {
      route,
      anchor: "gd-roll-status",
      kind: "point",
      title: "Player status",
      body: "Tap to change a mark.",
    },
  ];
}

export const RALLY_TOURS: readonly TourDescriptor[] = [
  {
    ...rally,
    id: "rallyReplies",
    label: "Check replies",
    where: home,
    steps: [
      {
        route: home,
        anchor: "gd-game-time",
        kind: "point",
        title: "Game day",
        body: "Check puck drop.",
      },
      {
        route: home,
        anchor: "gd-reply-counts",
        kind: "point",
        title: "Who’s in",
        body: "These players plan to come.",
      },
      {
        route: home,
        anchor: "gd-no-reply",
        kind: "point",
        title: "No reply",
        body: "Check who would get a reminder.",
      },
    ],
  },
  {
    ...rally,
    id: "rallyRoll",
    label: "Mark arrivals",
    where: game,
    steps: [...arrivals(game), ...arrivals(home)],
  },
  {
    ...rally,
    id: "rallyScore",
    label: "Enter the result",
    where: game,
    steps: [
      {
        route: game,
        anchor: "gd-enter-score",
        kind: "do",
        title: "Wrap-up",
        body: "Open the scorecard.",
      },
      {
        route: game,
        anchor: "gd-score-fields",
        kind: "point",
        within: "dialog",
        title: "Both teams",
        body: "Match each score to its team.",
      },
      {
        route: game,
        anchor: "gd-score-decision",
        kind: "point",
        within: "dialog",
        title: "How it ended",
        body: "Check for overtime or a shootout before saving.",
      },
      {
        route: game,
        anchor: "gd-saved-score",
        kind: "point",
        title: "Saved result",
        body: "Check the score against the game sheet.",
      },
    ],
  },
];
