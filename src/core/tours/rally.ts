import type { TourDescriptor, TourStep } from "../tours";

export const RALLY_PAGES = {
  "/apps/gameday": [
    "apps/gameday/home.tsx",
    "apps/gameday/home-game.tsx",
    "apps/gameday/day/groups.tsx",
    "apps/gameday/hero.tsx",
    "apps/gameday/game-actions.tsx",
    "apps/gameday/steps.tsx",
    "apps/gameday/day/chase.tsx",
    "apps/gameday/day/week.tsx",
    "apps/gameday/day/parts.tsx",
    "apps/gameday/day/roll.tsx",
  ],
  "/apps/gameday/$gameId": [
    "apps/gameday/app.tsx",
    "apps/gameday/steps.tsx",
    "apps/gameday/frame.tsx",
    "apps/gameday/alerts.tsx",
    "apps/gameday/board.tsx",
    "apps/gameday/tactics.tsx",
    "apps/gameday/board/people.tsx",
    "apps/gameday/views/find-sub.tsx",
    "apps/gameday/views/ask-task.tsx",
    "apps/gameday/roll.tsx",
    "apps/gameday/wrap-up.tsx",
    "apps/gameday/bench.tsx",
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

function arrivals(route: typeof game): TourStep[] {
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
      // Below the desktop the filters are behind the count of who is left, which opens them.
      narrowAnchor: "gd-roll-left",
      kind: "point",
      title: "Still expected",
      body: "Filter to players without a mark.",
    },
    {
      route,
      anchor: "gd-roll-status",
      kind: "point",
      title: "Mark as",
      body: "Choose a mark, then press a number.",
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
        body: "Check who has answered.",
      },
      {
        route: home,
        anchor: "gd-no-reply",
        kind: "point",
        title: "No reply",
        body: "Sends a reminder.",
      },
    ],
  },
  {
    ...rally,
    id: "rallyGoalie",
    label: "Find a goalie",
    where: game,
    steps: [
      {
        route: game,
        anchor: "gd-goalie-gap",
        kind: "point",
        title: "Open net",
        body: "The lineup needs a goalie.",
      },
      {
        route: game,
        anchor: "gd-goalie-options",
        kind: "point",
        title: "Eligible goalies",
        body: "Check who can be asked.",
      },
      {
        route: game,
        anchor: "gd-goalie-mode",
        kind: "point",
        title: "First to accept",
        body: "One yes is enough.",
      },
      {
        route: game,
        anchor: "gd-goalie-order",
        kind: "point",
        title: "Next in line",
        body: "Ask one by one.",
      },
      {
        route: game,
        anchor: "gd-goalie-filled",
        kind: "point",
        title: "Goalie found",
        body: "Confirm their lineup spot.",
      },
    ],
  },
  {
    ...rally,
    id: "rallyLine",
    label: "Build a lineup",
    where: game,
    steps: [
      {
        route: game,
        anchor: "gd-line-method",
        kind: "point",
        title: "Lineup method",
        body: "Hone learns from past games.",
      },
      {
        route: game,
        anchor: "gd-line-traditional",
        kind: "point",
        title: "Lineup method",
        body: "The strongest line goes first.",
      },
      {
        route: game,
        anchor: "gd-line-in",
        kind: "point",
        title: "Replies",
        body: "Count yes replies.",
      },
      {
        route: game,
        anchor: "gd-line-build",
        kind: "point",
        title: "First draft",
        body: "Build a draft before publishing.",
      },
      {
        route: game,
        anchor: "gd-line-short",
        kind: "point",
        title: "Open spots",
        body: "Show gaps only.",
      },
      {
        route: game,
        anchor: "gd-line-preview",
        kind: "point",
        title: "Check the lines",
        body: "Review each line before publishing.",
      },
      {
        route: game,
        anchor: "gd-line-published",
        kind: "point",
        title: "Published",
        body: "Review changes before updating.",
      },
    ],
  },
  {
    ...rally,
    id: "rallyRoll",
    label: "Mark arrivals",
    where: game,
    steps: arrivals(game),
  },
  {
    ...rally,
    id: "rallyScore",
    label: "Enter the result",
    where: game,
    steps: [
      {
        route: game,
        anchor: "gd-score-fields",
        kind: "point",
        title: "Both teams",
        body: "Match each score to its team.",
      },
      {
        route: game,
        anchor: "gd-score-decision",
        kind: "point",
        title: "How it ended",
        body: "Check for overtime or a shootout before saving.",
      },
      {
        route: game,
        anchor: "gd-enter-score",
        // Nothing can be saved before a score is set, so the tour does not wait for the press.
        kind: "point",
        title: "Wrap-up",
        body: "Save when both scores are right.",
      },
      {
        route: game,
        anchor: "gd-saved-score",
        kind: "point",
        title: "Saved result",
        body: "Compare with the game sheet.",
      },
    ],
  },
];
