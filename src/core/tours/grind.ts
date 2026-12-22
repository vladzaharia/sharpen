import type { TourDescriptor, TourStep } from "../tours";

const bench = "/apps/sharpening";
const walk = "/apps/sharpening/walk-in";
const history = "/apps/sharpening/history";

const workViews = ["player.tsx", "sharpening.tsx"];
const rosterViews = [...workViews, "event-view.tsx", "event-reservations.tsx"];

export const GRIND_PAGES = {
  [bench]: [
    ...rosterViews,
    "apps/sharpening/bench-view.tsx",
    "apps/sharpening/bench/pair.tsx",
    "apps/sharpening/bench/sessions.tsx",
    "apps/sharpening/pair.tsx",
    "apps/sharpening/pair-parts.tsx",
    "apps/sharpening/receipt.tsx",
    "apps/sharpening/bench/walk-in.tsx",
    "apps/sharpening/scan-setup.tsx",
    "apps/sharpening/frame.tsx",
    "shell/bar.tsx",
  ],
  [walk]: [
    ...workViews,
    "apps/sharpening/bench/walk-in.tsx",
    "apps/sharpening/pair.tsx",
    "apps/sharpening/pair-parts.tsx",
    "apps/sharpening/receipt.tsx",
  ],
  [history]: rosterViews,
} as const;

const operator = {
  module: "sharpening",
  surface: "sharpening",
  ranks: ["sharpener"],
  version: 1,
  where: bench,
} as const;

// Keep the selected player's work on the page where the operator opened it.
function pane(
  anchor: string,
  title: string,
  body: string,
  routes: readonly TourStep["route"][] = [bench, walk],
): TourStep[] {
  return routes.map((route) => ({
    route,
    anchor,
    title,
    body,
    kind: "point",
    within: "pane",
  }));
}

function addSteps(route: TourStep["route"], prefix: string): TourStep[] {
  return [
    ["target", "Where to record", "Pick a session, or work outside one."],
    ["label-options", "Without a camera", "Scan also takes a code or image."],
    ["find", "Jersey number", "Type the number on the sweater."],
  ].map(([name, title, body]) => ({
    route,
    anchor: `${prefix}-${name}`,
    kind: "point",
    title: title as string,
    body: body as string,
  }));
}

const openPair: TourStep = {
  route: bench,
  anchor: "grind-open-pair",
  kind: "do",
  title: "Next pair",
  body: "Check the name before opening.",
};
const receiptViews = [bench, walk, history] as const;

export const GRIND_TOURS: readonly TourDescriptor[] = [
  {
    ...operator,
    id: "grindPair",
    label: "Find a pair",
    steps: [
      {
        route: bench,
        anchor: "grind-scan",
        kind: "point",
        title: "Skate label",
        body: "Match the label to this session.",
      },
      // Beside a waiting pair, Scan is in the bar on a phone and under More.
      {
        route: bench,
        anchor: "grind-menu-scan",
        narrowAnchor: "shell-main",
        kind: "point",
        title: "Skate label",
        body: "Match the label to this session.",
      },
      {
        route: bench,
        anchor: "grind-roster-search",
        kind: "point",
        title: "Find a reservation",
        body: "Search by name or exact jersey number.",
      },
      {
        route: bench,
        anchor: "grind-open-pair",
        kind: "point",
        title: "Up next",
        body: "Start with this reservation.",
      },
      {
        route: bench,
        anchor: "grind-up-next",
        kind: "point",
        title: "Up next",
        body: "The next pair stands here.",
      },
      {
        route: bench,
        anchor: "grind-more",
        kind: "point",
        title: "Find a player",
        body: "More has search and other sessions.",
      },
      {
        route: bench,
        anchor: "grind-upcoming",
        kind: "point",
        title: "Upcoming session",
        body: "Check the date before opening a session.",
      },
      {
        route: bench,
        anchor: "grind-walk",
        kind: "do",
        title: "No reservation",
        body: "Walk-in adds a pair by jersey number.",
      },
      {
        route: bench,
        anchor: "grind-empty-walk",
        kind: "do",
        title: "Add a pair",
        body: "Walk-in adds a pair to this session.",
      },
      // Walk-in has its own page and also stands on the bench.
      ...addSteps(walk, "grind"),
      ...addSteps(bench, "grind-add"),
    ],
  },
  {
    ...operator,
    id: "grindHollow",
    label: "Check the hollow",
    steps: [
      openPair,
      ...pane(
        "grind-requested",
        "Booked hollow",
        "Compare the request with the current hollow.",
      ),
      ...pane(
        "grind-preferred",
        "Player hollows",
        "Check the preferred and current hollows.",
      ),
      ...pane("grind-actual", "Ring selection", "Choose the hollow you used."),
      ...pane("grind-passes", "Ring life", "Count two cycles per pass."),
      ...pane(
        "grind-change",
        "Hollow change",
        "A new hollow takes extra passes.",
      ),
    ],
  },
  {
    ...operator,
    id: "grindFinish",
    label: "Finish a pair",
    steps: [
      openPair,
      {
        route: bench,
        anchor: "grind-skater",
        kind: "point",
        title: "Check the player",
        body: "Match the name and jersey to the skates.",
      },
      {
        route: bench,
        anchor: "grind-more",
        kind: "point",
        title: "No work done",
        body: "The menu can mark skates not sharpened.",
      },
      ...pane(
        "grind-identity",
        "Check the player",
        "Match the name and jersey to the skates.",
      ),
      ...pane(
        "grind-outcome",
        "No work done",
        "Use this if the skates weren’t sharpened.",
      ),
      ...pane(
        "grind-complete",
        "Completed work",
        "Record the pair only after finishing both blades.",
      ),
    ],
  },
  {
    ...operator,
    id: "grindReceipt",
    label: "Review a receipt",
    steps: [
      {
        route: bench,
        anchor: "grind-done",
        kind: "do",
        title: "Reviewed skates",
        body: "See outcomes, including skipped pairs.",
      },
      ...([bench, history] as const).flatMap((route): TourStep[] => [
        {
          route,
          anchor: "grind-reviewed-filter",
          kind: "point",
          title: "Reviewed skates",
          body: "See outcomes, including skipped pairs.",
        },
        {
          route,
          anchor: "grind-open-receipt",
          kind: "do",
          title: "Latest in view",
          body: "Open this player’s receipt to check the result.",
        },
      ]),
      ...pane(
        "grind-identity",
        "Recorded player",
        "Match name and jersey first.",
        receiptViews,
      ),
      ...pane(
        "grind-receipt",
        "Cycles used",
        "Only completed work uses cycles.",
        receiptViews,
      ),
      ...pane(
        "grind-walk-receipt",
        "Walk-in receipt",
        "Walk-in receipts cannot be corrected.",
        receiptViews,
      ),
      ...pane(
        "grind-correct",
        "Correction",
        "Check the details before making changes.",
        receiptViews,
      ),
    ],
  },
];
